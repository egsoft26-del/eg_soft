
do $rename$
begin
  if to_regprocedure('public.close_business_day(uuid,jsonb)') is not null
     and to_regprocedure('public.close_business_day_unchecked(uuid,jsonb)') is null then
    alter function public.close_business_day(uuid,jsonb) rename to close_business_day_unchecked;
  end if;
  if to_regprocedure('public.manager_update_employee_attendance(uuid,time,time)') is not null
     and to_regprocedure('public.manager_update_employee_attendance_unchecked(uuid,time,time)') is null then
    alter function public.manager_update_employee_attendance(uuid,time,time) rename to manager_update_employee_attendance_unchecked;
  end if;
  if to_regprocedure('public.set_employee_attendance_cutoff(uuid,smallint)') is not null
     and to_regprocedure('public.set_employee_attendance_cutoff_unchecked(uuid,smallint)') is null then
    alter function public.set_employee_attendance_cutoff(uuid,smallint) rename to set_employee_attendance_cutoff_unchecked;
  end if;
  if to_regprocedure('public.set_employee_pin(uuid,text)') is not null
     and to_regprocedure('public.set_employee_pin_unchecked(uuid,text)') is null then
    alter function public.set_employee_pin(uuid,text) rename to set_employee_pin_unchecked;
  end if;
  if to_regprocedure('public.process_employee_attendance_absences()') is not null
     and to_regprocedure('public.process_employee_attendance_absences_unchecked()') is null then
    alter function public.process_employee_attendance_absences() rename to process_employee_attendance_absences_unchecked;
  end if;
  if to_regprocedure('public.ensure_employee_attendance_months()') is not null
     and to_regprocedure('public.ensure_employee_attendance_months_unchecked()') is null then
    alter function public.ensure_employee_attendance_months() rename to ensure_employee_attendance_months_unchecked;
  end if;
end;
$rename$;

revoke all on function public.close_business_day_unchecked(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.manager_update_employee_attendance_unchecked(uuid,time,time) from public,anon,authenticated;
revoke all on function public.set_employee_attendance_cutoff_unchecked(uuid,smallint) from public,anon,authenticated;
revoke all on function public.set_employee_pin_unchecked(uuid,text) from public,anon,authenticated;
revoke all on function public.process_employee_attendance_absences_unchecked() from public,anon,authenticated;
revoke all on function public.ensure_employee_attendance_months_unchecked() from public,anon,authenticated;
revoke all on function public.ensure_employee_attendance_month(uuid,date) from public,anon,authenticated;
grant execute on function public.process_employee_attendance_absences_unchecked() to service_role;
grant execute on function public.ensure_employee_attendance_months_unchecked() to service_role;
grant execute on function public.ensure_employee_attendance_month(uuid,date) to service_role;

create or replace function public.close_business_day(p_business_day_id uuid,p_closing_report jsonb default '{}'::jsonb)
returns public.business_days language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['revenue.close_day']::text[]) then
    raise exception 'ليس لديك صلاحية إقفال يوم التشغيل' using errcode='42501';
  end if;
  return public.close_business_day_unchecked(p_business_day_id,p_closing_report);
end;
$function$;
revoke all on function public.close_business_day(uuid,jsonb) from public,anon;
grant execute on function public.close_business_day(uuid,jsonb) to authenticated;

create or replace function public.manager_update_employee_attendance(p_attendance_id uuid,p_check_in_time time,p_check_out_time time)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل سجل الحضور والانصراف' using errcode='42501';
  end if;
  return public.manager_update_employee_attendance_unchecked(p_attendance_id,p_check_in_time,p_check_out_time);
end;
$function$;
revoke all on function public.manager_update_employee_attendance(uuid,time,time) from public,anon;
grant execute on function public.manager_update_employee_attendance(uuid,time,time) to authenticated;

create or replace function public.set_employee_attendance_cutoff(p_restaurant_id uuid,p_cutoff_hour smallint)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['attendance.cutoff.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل بداية يوم العمل' using errcode='42501';
  end if;
  perform public.set_employee_attendance_cutoff_unchecked(p_restaurant_id,p_cutoff_hour);
end;
$function$;
revoke all on function public.set_employee_attendance_cutoff(uuid,smallint) from public,anon;
grant execute on function public.set_employee_attendance_cutoff(uuid,smallint) to authenticated;

create or replace function public.set_employee_pin(p_employee_id uuid,p_pin text)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['employees.create','employees.edit']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل الرقم السري للموظف' using errcode='42501';
  end if;
  perform public.set_employee_pin_unchecked(p_employee_id,p_pin);
end;
$function$;
revoke all on function public.set_employee_pin(uuid,text) from public,anon;
grant execute on function public.set_employee_pin(uuid,text) to authenticated;

create or replace function public.process_employee_attendance_absences()
returns integer language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is not null and not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية معالجة الغياب' using errcode='42501';
  end if;
  return public.process_employee_attendance_absences_unchecked();
end;
$function$;
revoke all on function public.process_employee_attendance_absences() from public,anon;
grant execute on function public.process_employee_attendance_absences() to authenticated,service_role;

create or replace function public.ensure_employee_attendance_months()
returns integer language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is not null and not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تجهيز أشهر الحضور' using errcode='42501';
  end if;
  return public.ensure_employee_attendance_months_unchecked();
end;
$function$;
revoke all on function public.ensure_employee_attendance_months() from public,anon;
grant execute on function public.ensure_employee_attendance_months() to authenticated,service_role;
