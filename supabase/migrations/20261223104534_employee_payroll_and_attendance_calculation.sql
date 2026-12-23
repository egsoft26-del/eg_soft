alter table public.employees
  add column if not exists paid_leave_days integer not null default 0;

alter table public.employees
  drop constraint if exists employees_paid_leave_days_nonnegative;

alter table public.employees
  add constraint employees_paid_leave_days_nonnegative check (paid_leave_days >= 0);

create or replace function public.calculate_employee_attendance_metrics(
  p_work_date date, p_check_in_at timestamptz, p_check_out_at timestamptz,
  p_scheduled_minutes integer, p_break_minutes integer,
  p_shift_start time, p_shift_end time, p_grace_minutes integer
)
returns table (actual_minutes integer, late_minutes integer, early_leave_minutes integer, overtime_minutes integer, shortage_minutes integer)
language plpgsql set search_path = ''
as $function$
declare
  v_check_in timestamp; v_check_out timestamp; v_shift_start timestamp; v_shift_end timestamp;
  v_work_start timestamp; v_work_end timestamp;
  v_actual integer := 0; v_late integer := 0; v_early integer := 0;
  v_overtime integer := 0; v_shortage integer := 0;
begin
  if p_check_in_at is null or p_check_out_at is null then
    return query select 0,0,0,0,greatest(coalesce(p_scheduled_minutes,0),0); return;
  end if;
  v_check_in := p_check_in_at at time zone 'Africa/Cairo';
  v_check_out := p_check_out_at at time zone 'Africa/Cairo';
  if p_shift_start is not null and p_shift_end is not null then
    v_shift_start := p_work_date::timestamp + p_shift_start;
    v_shift_end := p_work_date::timestamp + p_shift_end;
    if p_shift_end <= p_shift_start then v_shift_end := v_shift_end + interval '1 day'; end if;
    v_late := greatest(0,floor(extract(epoch from (v_check_in-(v_shift_start+make_interval(mins=>greatest(coalesce(p_grace_minutes,0),0)))))/60)::integer);
    v_early := greatest(0,floor(extract(epoch from (v_shift_end-v_check_out))/60)::integer);
    v_overtime := greatest(0,floor(extract(epoch from (v_check_out-v_shift_end))/60)::integer);
    v_work_start := greatest(v_check_in,v_shift_start);
    v_work_end := least(v_check_out,v_shift_end);
    v_actual := greatest(0,floor(extract(epoch from (v_work_end-v_work_start))/60)::integer-greatest(coalesce(p_break_minutes,0),0));
    v_shortage := v_late+v_early;
  else
    v_actual := greatest(0,floor(extract(epoch from (v_check_out-v_check_in))/60)::integer-greatest(coalesce(p_break_minutes,0),0));
    v_overtime := greatest(0,v_actual-greatest(coalesce(p_scheduled_minutes,0),0));
    v_shortage := greatest(0,greatest(coalesce(p_scheduled_minutes,0),0)-v_actual);
  end if;
  return query select v_actual,v_late,v_early,v_overtime,v_shortage;
end;
$function$;

revoke all on function public.calculate_employee_attendance_metrics(date,timestamptz,timestamptz,integer,integer,time,time,integer) from public;

create or replace function public.manager_update_employee_attendance(p_attendance_id uuid,p_check_in_time time,p_check_out_time time)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_row public.employee_attendance%rowtype; v_employee public.employees%rowtype;
  v_check_in timestamptz; v_check_out timestamptz; v_scheduled integer:=0;
  v_actual integer:=0; v_late integer:=0; v_early integer:=0; v_overtime integer:=0; v_shortage integer:=0;
  v_status text; v_old jsonb; v_new jsonb; v_email text:=auth.jwt()->>'email';
begin
  if v_user_id is null then raise exception 'يجب تسجيل دخول الإدارة أولاً'; end if;
  select * into v_row from public.employee_attendance where id=p_attendance_id for update;
  if not found then raise exception 'سجل الحضور غير موجود'; end if;
  select * into v_employee from public.employees where id=v_row.employee_id;
  v_scheduled:=coalesce(nullif(v_row.scheduled_minutes,0),round(coalesce(v_employee.shift_hours,8)*60)::integer);
  if p_check_in_time is not null then v_check_in:=((v_row.work_date::timestamp+p_check_in_time) at time zone 'Africa/Cairo'); end if;
  if p_check_out_time is not null then
    if p_check_in_time is not null and p_check_out_time<p_check_in_time then
      v_check_out:=(((v_row.work_date+1)::timestamp+p_check_out_time) at time zone 'Africa/Cairo');
    else v_check_out:=((v_row.work_date::timestamp+p_check_out_time) at time zone 'Africa/Cairo'); end if;
  end if;
  if v_check_in is not null and v_check_out is not null then
    select m.actual_minutes,m.late_minutes,m.early_leave_minutes,m.overtime_minutes,m.shortage_minutes
    into v_actual,v_late,v_early,v_overtime,v_shortage
    from public.calculate_employee_attendance_metrics(v_row.work_date,v_check_in,v_check_out,v_scheduled,v_row.break_minutes,
      v_employee.shift_start,v_employee.shift_end,v_employee.grace_minutes) m;
    v_status:='completed';
  elsif v_check_in is not null then v_status:='present';
  elsif v_check_out is not null then v_status:='missing_checkin'; v_shortage:=v_scheduled;
  else v_status:='absent'; v_shortage:=v_scheduled; end if;
  v_old:=jsonb_build_object('check_in_at',v_row.check_in_at,'check_out_at',v_row.check_out_at,'status',v_row.status,
    'actual_minutes',v_row.actual_minutes,'overtime_minutes',v_row.overtime_minutes,'shortage_minutes',v_row.shortage_minutes);
  v_new:=jsonb_build_object('check_in_at',v_check_in,'check_out_at',v_check_out,'status',v_status,
    'actual_minutes',v_actual,'late_minutes',v_late,'early_leave_minutes',v_early,'overtime_minutes',v_overtime,'shortage_minutes',v_shortage);
  update public.employee_attendance set check_in_at=v_check_in,check_out_at=v_check_out,status=v_status,scheduled_minutes=v_scheduled,
    actual_minutes=v_actual,late_minutes=v_late,early_leave_minutes=v_early,overtime_minutes=v_overtime,shortage_minutes=v_shortage,updated_at=now()
    where id=v_row.id;
  insert into public.employee_attendance_audit(restaurant_id,employee_id,attendance_id,manager_user_id,manager_email,old_values,new_values)
  values(v_row.restaurant_id,v_row.employee_id,v_row.id,v_user_id,v_email,v_old,v_new);
  return jsonb_build_object('success',true,'status',v_status);
end;
$function$;

create or replace function public.record_employee_attendance_confirmed(p_pin text,p_missing_checkin boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_match_count integer; v_employee public.employees%rowtype;
  v_attendance public.employee_attendance%rowtype; v_attempt public.employee_pin_attempts%rowtype;
  v_local timestamp:=now() at time zone 'Africa/Cairo'; v_now timestamptz:=now();
  v_cutoff integer; v_work_date date; v_scheduled integer;
  v_actual integer:=0; v_late integer:=0; v_early integer:=0; v_overtime integer:=0; v_shortage integer:=0;
  v_action text; v_previous_date date;
begin
  if v_user_id is null then return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام'); end if;
  insert into public.employee_pin_attempts(user_id,failed_count,updated_at) values(v_user_id,0,now()) on conflict(user_id) do nothing;
  select * into v_attempt from public.employee_pin_attempts where user_id=v_user_id for update;
  if v_attempt.locked_until is not null and v_attempt.locked_until>now() then return jsonb_build_object('error','محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة'); end if;
  select count(*) into v_match_count from public.employee_pin_credentials c join public.employees e on e.id=c.employee_id
    where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash);
  if v_match_count=0 then
    update public.employee_pin_attempts set failed_count=failed_count+1,
      locked_until=case when failed_count+1>=5 then now()+interval '15 minutes' else null end,updated_at=now() where user_id=v_user_id;
    return jsonb_build_object('error',case when v_attempt.failed_count+1>=5 then 'محاولات كثيرة. تم إيقاف التسجيل لمدة 15 دقيقة' else 'الرقم السري غير صحيح' end);
  elsif v_match_count>1 then return jsonb_build_object('error','هذا الرقم السري مستخدم لأكثر من موظف. يرجى تعيين رقم مختلف'); end if;
  update public.employee_pin_attempts set failed_count=0,locked_until=null,updated_at=now() where user_id=v_user_id;
  select e.* into v_employee from public.employee_pin_credentials c join public.employees e on e.id=c.employee_id
    where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash) limit 1;
  select coalesce(r.attendance_cutoff_hour,6) into v_cutoff from public.restaurants r where r.id=v_employee.restaurant_id;
  v_cutoff:=coalesce(v_cutoff,6);
  v_work_date:=v_local::date-case when v_local::time<make_time(v_cutoff,0,0) then 1 else 0 end;
  v_scheduled:=round(coalesce(v_employee.shift_hours,8)*60)::integer;
  select * into v_attendance from public.employee_attendance a where a.employee_id=v_employee.id
    and a.status='present' and a.check_in_at is not null and a.check_out_at is null
    order by a.work_date desc limit 1 for update;
  if found then
    if v_attendance.work_date<v_work_date then
      v_previous_date:=v_attendance.work_date;
      update public.employee_attendance set status='missing_checkout',actual_minutes=0,overtime_minutes=0,
        shortage_minutes=scheduled_minutes,late_minutes=0,early_leave_minutes=0,updated_at=v_now where id=v_attendance.id;
      insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,created_at,updated_at)
      values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,v_employee.break_minutes,
        v_now,null,'present',0,0,0,0,0,v_now,v_now) returning * into v_attendance;
      v_action:='check_in_after_missing_checkout';
    else
      select m.actual_minutes,m.late_minutes,m.early_leave_minutes,m.overtime_minutes,m.shortage_minutes
      into v_actual,v_late,v_early,v_overtime,v_shortage
      from public.calculate_employee_attendance_metrics(v_attendance.work_date,v_attendance.check_in_at,v_now,
        v_attendance.scheduled_minutes,v_attendance.break_minutes,v_employee.shift_start,v_employee.shift_end,v_employee.grace_minutes) m;
      update public.employee_attendance set check_out_at=v_now,actual_minutes=v_actual,late_minutes=v_late,
        early_leave_minutes=v_early,overtime_minutes=v_overtime,shortage_minutes=v_shortage,status='completed',updated_at=v_now
        where id=v_attendance.id returning * into v_attendance;
      v_action:='check_out';
    end if;
  else
    select * into v_attendance from public.employee_attendance a where a.employee_id=v_employee.id and a.work_date=v_work_date for update;
    if found then
      if v_attendance.status='absent' and not p_missing_checkin then
        update public.employee_attendance set status='present',check_in_at=v_now,check_out_at=null,actual_minutes=0,
          late_minutes=0,early_leave_minutes=0,overtime_minutes=0,shortage_minutes=0,updated_at=v_now
          where id=v_attendance.id returning * into v_attendance;
        v_action:='check_in_after_absence';
      elsif v_attendance.status='absent' then return jsonb_build_object('error','اليوم مسجل غياب بالفعل. لا يمكن تسجيل انصراف بدون حضور بعد اعتماد الغياب.');
      else return jsonb_build_object('error','تم تسجيل حركة لهذا اليوم بالفعل. اطلب من المدير مراجعة السجل'); end if;
    elsif p_missing_checkin then
      insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,created_at,updated_at)
      values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,0,
        null,v_now,'missing_checkin',0,0,0,0,v_scheduled,v_now,v_now) returning * into v_attendance;
      v_action:='missing_checkin';
    else
      insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,created_at,updated_at)
      values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,v_employee.break_minutes,
        v_now,null,'present',0,0,0,0,0,v_now,v_now) returning * into v_attendance;
      v_action:='check_in';
    end if;
  end if;
  return jsonb_build_object('action',v_action,'employee_name',v_employee.name,'work_date',v_attendance.work_date,
    'check_in_at',v_attendance.check_in_at,'check_out_at',v_attendance.check_out_at,'actual_minutes',v_attendance.actual_minutes,
    'overtime_minutes',v_attendance.overtime_minutes,'shortage_minutes',v_attendance.shortage_minutes,'previous_work_date',v_previous_date);
end;
$function$;
