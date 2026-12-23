
drop view if exists public.employee_attendance_directory;
create view public.employee_attendance_directory as
select id,restaurant_id,employee_type,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array[
  'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage'
]::text[]);
grant select on public.employee_attendance_directory to authenticated;

create or replace view public.employee_public_directory as
select id,restaurant_id,branch_id,employee_type,employee_code,name,job_title,department,
       phone,landline,address,hire_date,emergency_contact_name,emergency_contact_phone,
       notes,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.view','employees.create','employees.edit','employees.delete',
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print',
  'employees.drivers.manage'
]::text[]);

drop policy if exists egsoft_permission_select on public.employees;
create policy egsoft_permission_select on public.employees as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'employees.view','employees.create','employees.edit','employees.delete',
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print',
  'employees.drivers.manage'
]::text[]));
