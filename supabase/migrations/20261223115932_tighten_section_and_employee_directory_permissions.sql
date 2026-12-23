-- Keep the POS page permission separate from access to each POS section.
drop policy if exists egsoft_permission_select on public.orders;
create policy egsoft_permission_select on public.orders as restrictive
for select to authenticated
using (
  private.has_any_app_permission(array[
    'orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay',
    'orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment',
    'pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day',
    'kds.view','kds.manage','kds.orders.update'
  ]::text[])
  or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
  or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
  or (order_type='delivery' and private.has_any_app_permission(array['pos.delivery']::text[]))
  or (created_by_user_id=auth.uid() and private.has_any_app_permission(array['orders.create']::text[]))
);
drop policy if exists egsoft_permission_insert on public.orders;
create policy egsoft_permission_insert on public.orders as restrictive
for insert to authenticated
with check (
  created_by_user_id=auth.uid()
  and (
    private.has_any_app_permission(array['orders.edit']::text[])
    or (
      private.has_any_app_permission(array['orders.create']::text[])
      and (
        private.has_any_app_permission(array['pos.all']::text[])
        or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
        or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
        or (order_type='delivery' and private.has_any_app_permission(array['pos.delivery']::text[]))
      )
    )
  )
);
drop policy if exists egsoft_permission_select on public.customers;
create policy egsoft_permission_select on public.customers as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer',
  'orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_insert on public.customers;
create policy egsoft_permission_insert on public.customers as restrictive
for insert to authenticated with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.all','pos.delivery']::text[])
);
drop policy if exists egsoft_permission_select on public.customer_addresses;
create policy egsoft_permission_select on public.customer_addresses as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer',
  'orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_insert on public.customer_addresses;
create policy egsoft_permission_insert on public.customer_addresses as restrictive
for insert to authenticated with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.all','pos.delivery']::text[])
);
drop policy if exists egsoft_permission_select on public.dining_tables;
create policy egsoft_permission_select on public.dining_tables as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.hall','tables.view','tables.manage','halls.view','halls.manage','orders.edit'
]::text[]));
drop policy if exists egsoft_permission_select on public.dining_halls;
create policy egsoft_permission_select on public.dining_halls as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.hall','halls.view','halls.manage','tables.view','tables.manage','orders.edit'
]::text[]));
drop policy if exists egsoft_permission_select on public.dining_areas;
create policy egsoft_permission_select on public.dining_areas as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.hall','halls.view','halls.manage','tables.view','tables.manage','orders.edit'
]::text[]));
drop policy if exists egsoft_permission_select on public.business_days;
create policy egsoft_permission_select on public.business_days as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel',
  'orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver',
  'orders.receive_driver','orders.comment','revenue.view','revenue.history.view','revenue.print',
  'revenue.driver_settlement','revenue.close_day','inventory.view','inventory.waste.view','inventory.waste.manage',
  'inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post',
  'inventory.stocktake','inventory.movements.view','inventory.print','kds.view','kds.manage','kds.orders.update'
]::text[]));
drop policy if exists egsoft_permission_insert on public.business_days;
create policy egsoft_permission_insert on public.business_days as restrictive
for insert to authenticated with check (private.has_any_app_permission(array[
  'pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));
drop policy if exists egsoft_permission_select on public.products;
create policy egsoft_permission_select on public.products as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete',
  'menu.charges.view','menu.recipes.view','orders.create','orders.edit','pos.hall','pos.takeaway','pos.delivery','pos.all',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_select on public.product_variants;
create policy egsoft_permission_select on public.product_variants as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete',
  'menu.charges.view','menu.recipes.view','orders.create','orders.edit','pos.hall','pos.takeaway','pos.delivery','pos.all',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_select on public.menu_categories;
create policy egsoft_permission_select on public.menu_categories as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.categories.view','menu.categories.manage','menu.products.view','menu.charges.view',
  'menu.charges.manage','menu.recipes.view','orders.create','orders.edit','pos.hall','pos.takeaway','pos.delivery','pos.all',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_select on public.menu_partitions;
create policy egsoft_permission_select on public.menu_partitions as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.partitions.view','menu.partitions.manage','menu.products.view','menu.categories.view',
  'menu.categories.manage','menu.charges.view','menu.charges.manage','menu.recipes.view','receipts.view',
  'receipts.manage','orders.create','orders.edit','pos.hall','pos.takeaway','pos.delivery','pos.all',
  'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day',
  'kds.view','kds.manage','kds.orders.update'
]::text[]));
drop policy if exists egsoft_permission_select on public.recipe_items;
create policy egsoft_permission_select on public.recipe_items as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.recipes.view','menu.recipes.manage','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create'
]::text[]));
drop policy if exists egsoft_permission_select on public.recipes;
create policy egsoft_permission_select on public.recipes as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.recipes.view','menu.recipes.manage','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create'
]::text[]));
drop policy if exists egsoft_permission_select on public.restaurant_charge_rules;
create policy egsoft_permission_select on public.restaurant_charge_rules as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'menu.view','menu.charges.view','menu.charges.manage','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create'
]::text[]));
drop policy if exists egsoft_permission_select on public.kds_stations;
create policy egsoft_permission_select on public.kds_stations as restrictive
for select to authenticated using (private.has_any_app_permission(array['kds.view','kds.manage','kds.orders.update']::text[]));
drop policy if exists egsoft_permission_select on public.receipt_print_settings;
create policy egsoft_permission_select on public.receipt_print_settings as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'receipts.view','receipts.manage','printers.view','printers.manage','printers.test','orders.print'
]::text[]));
drop policy if exists egsoft_permission_select on public.wifi_price_tiers;
create policy egsoft_permission_select on public.wifi_price_tiers as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'wifi.view','wifi.manage','wifi.sessions.manage','pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));
drop policy if exists egsoft_permission_select on public.wifi_settings;
create policy egsoft_permission_select on public.wifi_settings as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'wifi.view','wifi.manage','wifi.sessions.manage','pos.hall','pos.takeaway','pos.delivery','pos.all'
]::text[]));
drop policy if exists egsoft_permission_select on public.wifi_sessions;
create policy egsoft_permission_select on public.wifi_sessions as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'wifi.view','wifi.manage','wifi.sessions.manage','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create','orders.pay'
]::text[]));
create or replace view public.employee_public_directory as
select id,restaurant_id,branch_id,employee_type,employee_code,name,job_title,department,phone,landline,
       address,hire_date,emergency_contact_name,emergency_contact_phone,notes,is_active
from public.employees
where private.has_any_app_permission(array['employees.view','employees.create','employees.edit','employees.delete']::text[]);
create or replace view public.employee_payroll_directory as
select id,restaurant_id,employee_type,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print'
]::text[]);
create or replace view public.employee_driver_management_directory as
select id,restaurant_id,branch_id,employee_type,name,job_title,is_active,delivery_commission_per_order
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array['employees.drivers.manage']::text[]);
grant select on public.employee_public_directory,public.employee_payroll_directory,
  public.employee_driver_management_directory to authenticated;