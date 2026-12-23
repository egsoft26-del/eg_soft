drop view if exists public.employee_attendance_directory;
create view public.employee_attendance_directory as
select id,restaurant_id,employee_type,name,job_title,is_active
from public.employees
where employee_type <> 'external_driver'
  and private.has_any_app_permission(array[
    'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage'
  ]::text[]);
grant select on public.employee_attendance_directory to authenticated;