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

create or replace view public.employee_salary_directory as
select id,base_salary,overtime_hour_rate,shortage_hour_rate,paid_leave_days,
       shift_start,shift_end,shift_hours,break_minutes,grace_minutes
from public.employees
where private.has_any_app_permission(array[
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print'
]::text[]);