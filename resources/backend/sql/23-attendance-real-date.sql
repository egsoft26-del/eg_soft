-- ============================================================
-- 23-attendance-real-date.sql
-- الحضور بيتسجل وبيترفع بتاريخ الموظف الحقيقي: تاريخ ساعة الدخول في القاهرة.
-- المشكلة: يوم الحضور كان بيتحسب «تاريخ النهارده ناقص يوم لو الساعة أقل من
-- attendance_cutoff_hour (افتراضي 6 الصبح)». فاللي بيسجل 5 الفجر بيتسجل على
-- اليوم اللي قبله، والرفع بيقول النهارده، والموقع بيشوف تاريخين مختلفين.
-- الحل: v_work_date := v_local::date — تاريخ الدخول نفسه، من غير أي قطع.
-- يوم التشغيل مالمسناهوش: بيفضل يمشي بالإقفالات زي ما هو، والحضور مابيعتمدش عليه.
-- (الدالتين دول نسخة من 02-schema.sql بعد ما اتشال منهن القص بالساعة.)
-- ============================================================

begin;

CREATE OR REPLACE FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_user_id uuid := auth.uid();
  v_match_count integer;
  v_employee public.employees%rowtype;
  v_attendance public.employee_attendance%rowtype;
  v_attempt public.employee_pin_attempts%rowtype;
  v_local timestamp := now() at time zone 'Africa/Cairo';
  v_cutoff integer;
  v_work_date date;
  v_action text;
begin
  if v_user_id is null then return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام');
  end if;

  insert into public.employee_pin_attempts(user_id,failed_count,updated_at)
  values(v_user_id,0,now()) on conflict(user_id) do nothing;
  select * into v_attempt from public.employee_pin_attempts where user_id=v_user_id for update;
  if v_attempt.locked_until is not null and v_attempt.locked_until>now() then
    return jsonb_build_object('error','محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة');
  end if;

  select count(*) into v_match_count
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash);

  if v_match_count=0 then
    update public.employee_pin_attempts
    set failed_count=failed_count+1,
        locked_until=case when failed_count+1>=5 then now()+interval '15 minutes' else null end,
        updated_at=now()
    where user_id=v_user_id;
    return jsonb_build_object('error',case when v_attempt.failed_count+1>=5
      then 'محاولات كثيرة. تم إيقاف التسجيل لمدة 15 دقيقة' else 'الرقم السري غير صحيح' end);
  elsif v_match_count>1 then
    return jsonb_build_object('error','هذا الرقم السري مستخدم لأكثر من موظف. يرجى تعيين رقم مختلف');
  end if;

  select e.* into v_employee
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash)
  limit 1;

  select coalesce(r.attendance_cutoff_hour,6) into v_cutoff
  from public.restaurants r where r.id=v_employee.restaurant_id;
  v_cutoff := coalesce(v_cutoff,6);
  v_work_date := v_local::date;

  select * into v_attendance
  from public.employee_attendance a
  where a.employee_id=v_employee.id
    and a.status='present' and a.check_in_at is not null and a.check_out_at is null
  order by a.work_date desc limit 1;

  if found then
    if v_attendance.work_date < v_work_date then
      v_action := 'close_previous_and_check_in';
    else
      v_action := 'check_out';
    end if;
  else
    select * into v_attendance from public.employee_attendance a
    where a.employee_id=v_employee.id and a.work_date=v_work_date;
    if found then
      if v_attendance.status='absent' and not p_missing_checkin then
        v_action := 'check_in_after_absence';
      elsif v_attendance.status='absent' then
        return jsonb_build_object('error','اليوم مسجل غياب بالفعل. لا يمكن تسجيل انصراف بدون حضور بعد اعتماد الغياب.');
      else
        return jsonb_build_object('error','تم تسجيل حركة لهذا اليوم بالفعل. اطلب من المدير مراجعة السجل');
      end if;
    else
      v_action := case when p_missing_checkin then 'missing_checkin' else 'check_in' end;
    end if;
  end if;

  return jsonb_build_object(
    'employee_name',v_employee.name,
    'work_date',v_work_date,
    'action',v_action,
    'action_at',now(),
    'previous_work_date',case when v_action='close_previous_and_check_in' then v_attendance.work_date else null end
  );
end;
$_$;


ALTER FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."process_employee_attendance_absences_unchecked"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_now timestamptz := now(); v_local timestamp := now() at time zone 'Africa/Cairo'; v_employee record; v_cutoff integer; v_work_date date; v_business_start timestamp; v_latest public.employee_attendance%rowtype; v_count integer := 0; v_inserted integer := 0;
begin
  for v_employee in
    select e.id,e.restaurant_id,e.branch_id,e.shift_hours,r.attendance_cutoff_hour
    from public.employees e join public.restaurants r on r.id=e.restaurant_id
    where e.is_active=true and r.is_active=true and e.employee_type in ('employee','driver')
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_employee.id::text, 0));
    v_cutoff:=coalesce(v_employee.attendance_cutoff_hour,6);
    v_work_date:=v_local::date;
    v_business_start:=v_work_date::timestamp+make_time(v_cutoff,0,0);
    select a.* into v_latest from public.employee_attendance a where a.employee_id=v_employee.id and a.status in ('present','completed','missing_checkin','missing_checkout','absent') order by greatest(coalesce(a.check_out_at,'-infinity'::timestamptz),coalesce(a.check_in_at,'-infinity'::timestamptz),coalesce(a.updated_at,a.created_at)) desc,a.work_date desc limit 1 for update;
    if not found then if v_local<v_business_start+interval '16 hours' then continue; end if;
    elsif v_latest.status='present' and v_latest.check_in_at is not null and v_latest.check_out_at is null then
      if v_now<v_latest.check_in_at+interval '36 hours' then continue; end if;
      update public.employee_attendance set status='missing_checkout',actual_minutes=0,overtime_minutes=0,shortage_minutes=scheduled_minutes,late_minutes=0,early_leave_minutes=0,updated_at=v_now where id=v_latest.id;
    elsif v_latest.status in ('completed','missing_checkin') and v_latest.check_out_at is not null then if v_now<v_latest.check_out_at+interval '24 hours' then continue; end if;
    elsif v_latest.status='absent' then if v_now<v_latest.created_at+interval '24 hours' then continue; end if;
    elsif v_latest.status='missing_checkout' then if v_now<v_latest.updated_at+interval '24 hours' then continue; end if;
    else continue; end if;
    insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,created_at,updated_at)
    values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,round(coalesce(v_employee.shift_hours,8)*60)::integer,0,null,null,'absent',0,0,0,0,round(coalesce(v_employee.shift_hours,8)*60)::integer,v_now,v_now)
    on conflict(employee_id,work_date) do nothing;
    get diagnostics v_count=row_count; v_inserted:=v_inserted+v_count;
  end loop;
  return v_inserted;
end; $$;


ALTER FUNCTION "public"."process_employee_attendance_absences_unchecked"() OWNER TO "postgres";

commit;
