
create or replace view public.employee_attendance_directory as
select id,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array['attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage']::text[]);

create or replace view public.employee_public_directory as
select id,restaurant_id,branch_id,employee_type,employee_code,name,job_title,department,
       phone,landline,address,hire_date,emergency_contact_name,emergency_contact_phone,
       notes,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.view','employees.create','employees.edit','employees.delete',
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print',
  'employees.drivers.manage','attendance.view','attendance.manage','attendance.audit.view','attendance.cutoff.manage'
]::text[]);

drop policy if exists egsoft_permission_select on public.order_item_stock_processing;
create policy egsoft_permission_select on public.order_item_stock_processing as restrictive
for select to authenticated
using (
  private.has_any_app_permission(array[
    'inventory.view','inventory.movements.view','inventory.waste.view','inventory.waste.manage',
    'inventory.stocktake.post','inventory.print','orders.cancel'
  ]::text[])
  or exists (
    select 1 from public.order_items oi where oi.id=order_item_stock_processing.order_item_id
  )
);

drop policy if exists egsoft_permission_select on public.products;
create policy egsoft_permission_select on public.products as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete',
  'menu.charges.view','menu.recipes.view','orders.create','orders.edit','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));

drop policy if exists egsoft_permission_select on public.product_variants;
create policy egsoft_permission_select on public.product_variants as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete',
  'menu.charges.view','menu.recipes.view','orders.create','orders.edit','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));

drop policy if exists egsoft_permission_select on public.menu_categories;
create policy egsoft_permission_select on public.menu_categories as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'menu.view','menu.categories.view','menu.categories.manage','menu.products.view',
  'menu.charges.view','menu.charges.manage','menu.recipes.view','orders.create','orders.edit',
  'pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));

drop policy if exists egsoft_permission_select on public.menu_partitions;
create policy egsoft_permission_select on public.menu_partitions as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'menu.view','menu.partitions.view','menu.partitions.manage','menu.products.view',
  'menu.categories.view','menu.categories.manage','menu.charges.view','menu.charges.manage',
  'menu.recipes.view','receipts.view','receipts.manage','orders.create','orders.edit',
  'pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','kds.view','kds.manage','kds.orders.update'
]::text[]));

drop policy if exists egsoft_permission_select on public.printers;
create policy egsoft_permission_select on public.printers as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'printers.view','printers.manage','printers.test','menu.products.view','menu.products.create',
  'menu.products.edit','menu.products.delete','receipts.view','receipts.manage','orders.create','orders.edit',
  'pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));

drop policy if exists egsoft_permission_select on public.dining_tables;
create policy egsoft_permission_select on public.dining_tables as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','tables.view','tables.manage','halls.view','halls.manage','orders.edit'
]::text[]));

drop policy if exists egsoft_permission_select on public.dining_halls;
create policy egsoft_permission_select on public.dining_halls as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','halls.view','halls.manage','orders.edit'
]::text[]));

drop policy if exists egsoft_permission_select on public.dining_areas;
create policy egsoft_permission_select on public.dining_areas as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','halls.view','halls.manage','tables.view','tables.manage','orders.edit'
]::text[]));
