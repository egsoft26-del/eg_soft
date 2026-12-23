
create or replace function private.has_any_app_permission(p_keys text[])
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.app_users u
    where u.id = auth.uid() and u.is_active = true
      and (u.is_owner = true or exists (
        select 1 from public.app_user_permissions p
        where p.user_id = u.id and (
          p.permission_key = any(coalesce(p_keys,array[]::text[]))
          or exists (
            select 1 from unnest(coalesce(p_keys,array[]::text[])) required(key)
            where right(required.key,5) = '.view'
              and array_length(string_to_array(required.key,'.'),1) >= 3
              and p.permission_key like left(required.key,length(required.key)-5) || '.%'
          )
        )
      ))
  );
$function$;
revoke all on function private.has_any_app_permission(text[]) from public,anon;
grant execute on function private.has_any_app_permission(text[]) to authenticated;

do $policies$
declare cfg record; select_expr text;
begin
  for cfg in select * from (values ('app_users',ARRAY['users.view','users.manage']::text[],'id = auth.uid()'),
('app_user_permissions',ARRAY['users.view','users.manage']::text[],'user_id = auth.uid()'),
('branches',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','employees.view','employees.create','employees.edit','employees.delete','employees.drivers.manage','employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print','attendance.view','attendance.manage','attendance.cutoff.manage','attendance.audit.view','inventory.view','inventory.items.view','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.items.manage','inventory.purchases.view','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.waste.view','inventory.waste.manage','inventory.movements.view','inventory.print','inventory.units.manage','menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete','menu.categories.view','menu.categories.manage','menu.partitions.view','menu.partitions.manage','menu.ingredients.view','menu.ingredients.manage','menu.recipes.view','menu.recipes.manage','menu.charges.view','menu.charges.manage','printers.view','printers.manage','printers.test','halls.view','halls.manage','tables.view','tables.manage','receipts.view','receipts.manage','wifi.view','wifi.manage','wifi.sessions.manage','kds.view','kds.manage','kds.orders.update','billing.view','billing.update','users.view','users.manage']::text[],null),
('business_days',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','inventory.view','inventory.waste.view','inventory.waste.manage','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.movements.view','inventory.print']::text[],null),
('customer_addresses',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment']::text[],null),
('customers',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment']::text[],null),
('dining_areas',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','halls.view','halls.manage','tables.view','tables.manage']::text[],null),
('dining_halls',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','halls.view','halls.manage']::text[],null),
('dining_tables',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','tables.view','tables.manage']::text[],null),
('employee_attendance',ARRAY['attendance.view','attendance.manage','attendance.cutoff.manage','attendance.audit.view','employees.view','employees.payroll.view','employees.payroll.print']::text[],null),
('employee_attendance_audit',ARRAY['attendance.audit.view','attendance.manage']::text[],null),
('employee_attendance_months',ARRAY['attendance.view','attendance.manage','attendance.cutoff.manage','attendance.audit.view','employees.view','employees.payroll.view','employees.payroll.print']::text[],null),
('employee_pin_attempts',ARRAY['attendance.manage']::text[],null),
('employee_pin_credentials',ARRAY['attendance.manage','employees.create','employees.edit']::text[],null),
('employees',ARRAY['employees.view','employees.create','employees.edit','employees.delete','employees.drivers.manage','employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print','attendance.view','attendance.manage','attendance.cutoff.manage','attendance.audit.view']::text[],null),
('inventory_items',ARRAY['inventory.view','inventory.items.view','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.items.manage','inventory.purchases.view','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.waste.view','inventory.waste.manage','inventory.movements.view','inventory.print','inventory.units.manage','menu.ingredients.view','menu.recipes.view']::text[],null),
('inventory_stocktake_items',ARRAY['inventory.view','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.print']::text[],null),
('inventory_stocktakes',ARRAY['inventory.view','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.print']::text[],null),
('inventory_units',ARRAY['inventory.view','inventory.items.view','inventory.items.manage','inventory.units.manage']::text[],null),
('kds_stations',ARRAY['kds.view','kds.manage','kds.orders.update','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all']::text[],null),
('menu_categories',ARRAY['menu.view','menu.categories.view','menu.categories.manage','menu.products.view','menu.charges.view','menu.charges.manage','menu.recipes.view','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','orders.create']::text[],null),
('menu_ingredients',ARRAY['menu.view','menu.ingredients.view','menu.ingredients.manage','menu.recipes.view','menu.recipes.manage']::text[],null),
('menu_partitions',ARRAY['menu.view','menu.partitions.view','menu.partitions.manage','menu.products.view','menu.categories.view','menu.categories.manage','menu.charges.view','menu.charges.manage','menu.recipes.view','receipts.view','receipts.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','kds.view','kds.manage','kds.orders.update']::text[],null),
('order_item_stock_processing',ARRAY['orders.view','orders.cancel','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','inventory.view','inventory.movements.view','inventory.waste.view','inventory.waste.manage','inventory.stocktake.post']::text[],null),
('order_items',ARRAY['orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','kds.view','kds.manage','kds.orders.update']::text[],null),
('order_payments',ARRAY['orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day']::text[],null),
('orders',ARRAY['orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','kds.view','kds.manage','kds.orders.update']::text[],null),
('printers',ARRAY['printers.view','printers.manage','printers.test','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete','receipts.view','receipts.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create']::text[],null),
('product_variants',ARRAY['menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete','menu.charges.view','menu.recipes.view','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','orders.create']::text[],null),
('products',ARRAY['menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete','menu.charges.view','menu.recipes.view','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','orders.create']::text[],null),
('purchase_order_items',ARRAY['inventory.view','inventory.print','inventory.purchases.view','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage']::text[],null),
('purchase_orders',ARRAY['inventory.view','inventory.print','inventory.purchases.view','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage']::text[],null),
('receipt_print_settings',ARRAY['receipts.view','receipts.manage','printers.view','printers.manage','printers.test','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all']::text[],null),
('recipe_items',ARRAY['menu.view','menu.recipes.view','menu.recipes.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create']::text[],null),
('recipes',ARRAY['menu.view','menu.recipes.view','menu.recipes.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create']::text[],null),
('restaurant_billing_settings',ARRAY['billing.view','billing.update']::text[],null),
('restaurant_charge_rules',ARRAY['menu.view','menu.charges.view','menu.charges.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create']::text[],null),
('restaurants',ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','employees.view','employees.create','employees.edit','employees.delete','employees.drivers.manage','employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print','attendance.view','attendance.manage','attendance.cutoff.manage','attendance.audit.view','inventory.view','inventory.items.view','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.items.manage','inventory.purchases.view','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.waste.view','inventory.waste.manage','inventory.movements.view','inventory.print','inventory.units.manage','menu.view','menu.products.view','menu.products.create','menu.products.edit','menu.products.delete','menu.categories.view','menu.categories.manage','menu.partitions.view','menu.partitions.manage','menu.ingredients.view','menu.ingredients.manage','menu.recipes.view','menu.recipes.manage','menu.charges.view','menu.charges.manage','printers.view','printers.manage','printers.test','halls.view','halls.manage','tables.view','tables.manage','receipts.view','receipts.manage','wifi.view','wifi.manage','wifi.sessions.manage','kds.view','kds.manage','kds.orders.update','billing.view','billing.update','users.view','users.manage']::text[],null),
('stock_movements',ARRAY['inventory.view','inventory.movements.view','inventory.waste.view','inventory.waste.manage','inventory.stocktake.post','inventory.print','orders.cancel']::text[],null),
('wifi_price_tiers',ARRAY['wifi.view','wifi.manage','wifi.sessions.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all']::text[],null),
('wifi_sessions',ARRAY['wifi.view','wifi.manage','wifi.sessions.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.create','orders.pay']::text[],null),
('wifi_settings',ARRAY['wifi.view','wifi.manage','wifi.sessions.manage','pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all']::text[],null)) as permissions(table_name,select_keys,select_extra)
  loop
    if to_regclass('public.'||cfg.table_name) is null then continue; end if;
    select_expr:=format('private.has_any_app_permission(%L::text[])',cfg.select_keys);
    if cfg.select_extra is not null then select_expr:='('||select_expr||' or '||cfg.select_extra||')'; end if;
    execute format('drop policy if exists egsoft_permission_select on public.%I',cfg.table_name);
    execute format('create policy egsoft_permission_select on public.%I as restrictive for select to authenticated using (%s)',cfg.table_name,select_expr);
  end loop;
end;
$policies$;

create or replace view public.employee_attendance_directory as
select id,name,job_title,is_active
from public.employees
where private.has_any_app_permission(array['attendance.view','attendance.manage','attendance.audit.view']::text[]);

create or replace view public.employee_driver_directory as
select id,name,employee_type
from public.employees
where private.has_any_app_permission(array[
  'revenue.view','revenue.driver_settlement','revenue.history.view','revenue.print','revenue.close_day'
]::text[]);

create or replace view public.employee_public_directory as
select id,restaurant_id,branch_id,employee_type,employee_code,name,job_title,department,
       phone,landline,address,hire_date,emergency_contact_name,emergency_contact_phone,
       notes,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.view','employees.create','employees.edit','employees.delete',
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print',
  'employees.drivers.manage','attendance.view','attendance.manage','attendance.audit.view'
]::text[]);
