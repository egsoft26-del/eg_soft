
drop view if exists public.employee_driver_directory;
create view public.employee_driver_directory as
select id,name,employee_type,is_active,branch_id
from public.employees
where private.has_any_app_permission(array[
  'revenue.view','revenue.driver_settlement','revenue.history.view','revenue.print','revenue.close_day',
  'orders.assign_driver','orders.receive_driver'
]::text[]);
grant select on public.employee_driver_directory to authenticated;

drop policy if exists egsoft_permission_select on public.printers;
create policy egsoft_permission_select on public.printers as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'printers.view','printers.manage','printers.test','menu.products.view','menu.products.create',
  'menu.products.edit','menu.products.delete','receipts.view','receipts.manage','orders.create',
  'orders.edit','orders.print','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));

drop policy if exists egsoft_permission_select on public.receipt_print_settings;
create policy egsoft_permission_select on public.receipt_print_settings as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'receipts.view','receipts.manage','printers.view','printers.manage','printers.test',
  'orders.print','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));
