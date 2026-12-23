drop policy if exists egsoft_permission_select on public.employees;
create policy egsoft_permission_select on public.employees as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'employees.view','employees.edit','employees.delete',
  'attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day',
  'orders.assign_driver','orders.receive_driver'
]::text[]));