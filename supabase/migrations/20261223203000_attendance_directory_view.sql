create or replace view public.employee_attendance_directory as
select id,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array['attendance.view','attendance.manage']::text[]);
grant select on public.employee_attendance_directory to authenticated;