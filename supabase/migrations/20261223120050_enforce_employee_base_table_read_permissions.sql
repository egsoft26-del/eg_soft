-- Base-table reads must not bypass the permission-filtered employee directory views.
create policy egsoft_permission_select_guard on public.employees as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'employees.view','employees.edit','employees.delete',
  'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage',
  'employees.drivers.manage',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day',
  'orders.assign_driver','orders.receive_driver'
]::text[]));

-- Keep only operational identity columns directly readable from employees.
-- Personal and compensation fields remain available through permission-filtered views.
revoke select (employee_code,department,phone,landline,address,hire_date,
  emergency_contact_name,emergency_contact_phone,notes)
on public.employees from authenticated, anon;