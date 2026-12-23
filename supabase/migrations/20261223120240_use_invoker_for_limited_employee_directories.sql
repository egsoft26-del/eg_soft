drop policy if exists egsoft_permission_select on public.employees;
create policy egsoft_permission_select on public.employees as restrictive
for select to authenticated
using (
  private.has_any_app_permission(array[
    'employees.view','employees.edit','employees.delete',
    'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print'
  ]::text[])
  or (
    employee_type <> 'external_driver'
    and private.has_any_app_permission(array[
      'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage'
    ]::text[])
  )
  or (
    employee_type in ('driver','external_driver')
    and private.has_any_app_permission(array[
      'employees.drivers.manage','revenue.view','revenue.history.view','revenue.print',
      'revenue.driver_settlement','revenue.close_day','orders.assign_driver','orders.receive_driver'
    ]::text[])
  )
);
create or replace view public.employee_attendance_directory
with (security_invoker=true) as
select id,restaurant_id,employee_type,name,job_title,is_active
from public.employees
where employee_type <> 'external_driver'
  and private.has_any_app_permission(array[
    'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage'
  ]::text[]);
create or replace view public.employee_payroll_directory
with (security_invoker=true) as
select id,restaurant_id,employee_type,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print'
]::text[]);
drop view public.employee_driver_management_directory;
create view public.employee_driver_management_directory
with (security_invoker=true) as
select id,restaurant_id,branch_id,employee_type,name,job_title,is_active
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array['employees.drivers.manage']::text[]);
create or replace view public.employee_driver_directory
with (security_invoker=true) as
select id,name,employee_type,is_active,branch_id
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array[
    'revenue.view','revenue.driver_settlement','revenue.history.view','revenue.print','revenue.close_day',
    'orders.assign_driver','orders.receive_driver'
  ]::text[]);
grant select on public.employee_attendance_directory,public.employee_payroll_directory,
  public.employee_driver_management_directory,public.employee_driver_directory to authenticated;