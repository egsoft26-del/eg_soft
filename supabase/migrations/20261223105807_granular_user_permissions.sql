
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.has_any_app_permission(p_keys text[])
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.app_users u
    where u.id = auth.uid() and u.is_active = true
      and (u.is_owner = true or exists (
        select 1 from public.app_user_permissions p
        where p.user_id = u.id and p.permission_key = any(coalesce(p_keys, array[]::text[]))
      ))
  );
$function$;
revoke all on function private.has_any_app_permission(text[]) from public, anon;
grant execute on function private.has_any_app_permission(text[]) to authenticated;

create or replace function private.guard_employee_field_permissions()
returns trigger language plpgsql set search_path = ''
as $function$
declare
  v_can_edit boolean := private.has_any_app_permission(array['employees.edit']::text[]);
  v_can_edit_salary boolean := private.has_any_app_permission(array['employees.salary.edit']::text[]);
  v_can_edit_driver boolean := private.has_any_app_permission(array['employees.drivers.manage']::text[]);
begin
  if tg_op = 'INSERT' then
    if not v_can_edit_salary and (
      coalesce(new.base_salary,0) <> 0 or coalesce(new.overtime_hour_rate,0) <> 0
      or coalesce(new.shortage_hour_rate,0) <> 0 or coalesce(new.paid_leave_days,0) <> 0
      or coalesce(new.shift_hours,8) <> 8 or new.shift_start is not null or new.shift_end is not null
      or coalesce(new.break_minutes,0) <> 0 or coalesce(new.grace_minutes,0) <> 0
    ) then raise exception 'ليس لديك صلاحية تحديد بيانات الراتب أو ساعات العمل'; end if;
    if not v_can_edit_driver and coalesce(new.delivery_commission_per_order,0) <> 0 then
      raise exception 'ليس لديك صلاحية تحديد عمولة الطيار'; end if;
    return new;
  end if;

  if not v_can_edit and (
    new.employee_type is distinct from old.employee_type
    or new.employee_code is distinct from old.employee_code
    or new.name is distinct from old.name
    or new.job_title is distinct from old.job_title
    or new.department is distinct from old.department
    or new.phone is distinct from old.phone
    or new.landline is distinct from old.landline
    or new.address is distinct from old.address
    or new.hire_date is distinct from old.hire_date
    or new.branch_id is distinct from old.branch_id
    or new.emergency_contact_name is distinct from old.emergency_contact_name
    or new.emergency_contact_phone is distinct from old.emergency_contact_phone
    or new.notes is distinct from old.notes
    or new.is_active is distinct from old.is_active
  ) then raise exception 'ليس لديك صلاحية تعديل بيانات الموظف'; end if;

  if not v_can_edit_salary and (
    new.base_salary is distinct from old.base_salary
    or new.overtime_hour_rate is distinct from old.overtime_hour_rate
    or new.shortage_hour_rate is distinct from old.shortage_hour_rate
    or new.paid_leave_days is distinct from old.paid_leave_days
    or new.shift_hours is distinct from old.shift_hours
    or new.shift_start is distinct from old.shift_start
    or new.shift_end is distinct from old.shift_end
    or new.break_minutes is distinct from old.break_minutes
    or new.grace_minutes is distinct from old.grace_minutes
  ) then raise exception 'ليس لديك صلاحية تعديل الراتب أو ساعات العمل أو الإجازات المدفوعة'; end if;

  if not v_can_edit_driver and new.delivery_commission_per_order is distinct from old.delivery_commission_per_order then
    raise exception 'ليس لديك صلاحية تعديل عمولة الطيار'; end if;
  return new;
end;
$function$;
revoke all on function private.guard_employee_field_permissions() from public, anon;
drop trigger if exists employees_permission_field_guard on public.employees;
create trigger employees_permission_field_guard before insert or update on public.employees
for each row execute function private.guard_employee_field_permissions();

do $policies$
declare cfg record; select_expr text; insert_expr text; update_expr text; delete_expr text;
begin
  for cfg in select * from (values ('app_users',ARRAY['users.view','users.manage']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],'id = auth.uid()'),
('app_user_permissions',ARRAY['users.view','users.manage']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],'user_id = auth.uid()'),
('branches',ARRAY['pos.view','menu.view','inventory.view','revenue.view','employees.view','attendance.view','printers.view','users.view','employees.create','employees.edit','inventory.purchases.view','inventory.stocktake.view']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],ARRAY['users.manage']::text[],null),
('business_days',ARRAY['pos.view','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day']::text[],ARRAY['pos.view']::text[],ARRAY['revenue.close_day']::text[],ARRAY['revenue.close_day']::text[],null),
('customer_addresses',ARRAY['orders.view','pos.view','orders.create','orders.edit']::text[],ARRAY['orders.create']::text[],ARRAY['orders.edit']::text[],ARRAY['orders.edit']::text[],null),
('customers',ARRAY['orders.view','pos.view','orders.create','orders.edit']::text[],ARRAY['orders.create']::text[],ARRAY['orders.edit']::text[],ARRAY['orders.edit']::text[],null),
('dining_areas',ARRAY['pos.view','halls.view','tables.view','printers.view','halls.manage','tables.manage']::text[],ARRAY['halls.manage']::text[],ARRAY['halls.manage','tables.manage']::text[],ARRAY['halls.manage','tables.manage']::text[],null),
('dining_halls',ARRAY['pos.view','halls.view','printers.view','halls.manage']::text[],ARRAY['halls.manage']::text[],ARRAY['halls.manage']::text[],ARRAY['halls.manage']::text[],null),
('dining_tables',ARRAY['pos.view','tables.view','printers.view','tables.manage']::text[],ARRAY['tables.manage']::text[],ARRAY['tables.manage']::text[],ARRAY['tables.manage']::text[],null),
('employee_attendance',ARRAY['attendance.view','attendance.manage','employees.view','employees.payroll.view','employees.payroll.print']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],null),
('employee_attendance_audit',ARRAY['attendance.audit.view','attendance.view','attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],null),
('employee_attendance_months',ARRAY['attendance.view','attendance.manage','employees.view','employees.payroll.view','employees.payroll.print']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],null),
('employee_pin_attempts',ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],ARRAY['attendance.manage']::text[],null),
('employee_pin_credentials',ARRAY['attendance.manage','employees.edit','employees.create']::text[],ARRAY['employees.create']::text[],ARRAY['employees.edit']::text[],ARRAY['employees.delete']::text[],null),
('employees',ARRAY['employees.view','employees.create','employees.edit','employees.delete','employees.drivers.manage','employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print']::text[],ARRAY['employees.create']::text[],ARRAY['employees.edit','employees.salary.edit','employees.drivers.manage']::text[],ARRAY['employees.delete']::text[],null),
('inventory_items',ARRAY['inventory.items.view','inventory.view','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.items.manage','inventory.print','menu.recipes.view']::text[],ARRAY['inventory.items.create','inventory.items.manage']::text[],ARRAY['inventory.items.edit','inventory.items.manage']::text[],ARRAY['inventory.items.delete','inventory.items.manage']::text[],null),
('inventory_stocktake_items',ARRAY['inventory.stocktake.view','inventory.view','inventory.stocktake','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.print']::text[],ARRAY['inventory.stocktake.create','inventory.stocktake']::text[],ARRAY['inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake']::text[],ARRAY['inventory.stocktake.post','inventory.stocktake']::text[],null),
('inventory_stocktakes',ARRAY['inventory.stocktake.view','inventory.view','inventory.stocktake','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.print']::text[],ARRAY['inventory.stocktake.create','inventory.stocktake']::text[],ARRAY['inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake']::text[],ARRAY['inventory.stocktake.post','inventory.stocktake']::text[],null),
('inventory_units',ARRAY['inventory.items.view','inventory.view','inventory.units.manage','inventory.items.manage']::text[],ARRAY['inventory.units.manage','inventory.items.manage']::text[],ARRAY['inventory.units.manage','inventory.items.manage']::text[],ARRAY['inventory.units.manage','inventory.items.manage']::text[],null),
('kds_stations',ARRAY['kds.view','kds.manage','pos.view']::text[],ARRAY['kds.manage']::text[],ARRAY['kds.manage']::text[],ARRAY['kds.manage']::text[],null),
('menu_categories',ARRAY['menu.categories.view','menu.products.view','menu.view','pos.view','menu.categories.manage']::text[],ARRAY['menu.categories.manage']::text[],ARRAY['menu.categories.manage']::text[],ARRAY['menu.categories.manage']::text[],null),
('menu_ingredients',ARRAY['menu.ingredients.view','menu.recipes.view','menu.view','menu.ingredients.manage']::text[],ARRAY['menu.ingredients.manage']::text[],ARRAY['menu.ingredients.manage']::text[],ARRAY['menu.ingredients.manage']::text[],null),
('menu_partitions',ARRAY['menu.partitions.view','menu.products.view','menu.view','pos.view','menu.partitions.manage']::text[],ARRAY['menu.partitions.manage']::text[],ARRAY['menu.partitions.manage']::text[],ARRAY['menu.partitions.manage']::text[],null),
('order_item_stock_processing',ARRAY['orders.view','pos.view','inventory.movements.view','inventory.view','inventory.waste.view','orders.cancel','inventory.waste.manage']::text[],ARRAY['orders.cancel','inventory.waste.manage','inventory.stocktake.post']::text[],ARRAY['orders.cancel','inventory.waste.manage','inventory.stocktake.post']::text[],ARRAY['orders.cancel','inventory.waste.manage']::text[],null),
('order_items',ARRAY['orders.view','pos.view','orders.create','orders.edit','orders.print','orders.export','orders.pay','orders.discount','orders.cancel','orders.assign_driver','orders.receive_driver']::text[],ARRAY['orders.create','orders.edit']::text[],ARRAY['orders.edit','orders.cancel','orders.comment','orders.transfer','orders.pay','orders.discount','orders.assign_driver','orders.receive_driver']::text[],ARRAY['orders.edit','orders.cancel']::text[],null),
('order_payments',ARRAY['orders.view','pos.view','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','orders.pay']::text[],ARRAY['orders.pay','revenue.driver_settlement']::text[],ARRAY['orders.pay','revenue.driver_settlement']::text[],ARRAY['orders.pay','revenue.driver_settlement']::text[],null),
('orders',ARRAY['orders.view','pos.view','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','orders.create','orders.edit','orders.print','orders.export','orders.pay','orders.discount','orders.cancel','orders.assign_driver','orders.receive_driver']::text[],ARRAY['orders.create']::text[],ARRAY['orders.edit','orders.pay','orders.discount','orders.cancel','orders.assign_driver','orders.receive_driver']::text[],ARRAY['orders.cancel']::text[],null),
('printers',ARRAY['printers.view','printers.manage','printers.test','menu.products.view','pos.view','orders.create']::text[],ARRAY['printers.manage']::text[],ARRAY['printers.manage']::text[],ARRAY['printers.manage']::text[],null),
('product_variants',ARRAY['menu.products.view','menu.view','pos.view','orders.create','menu.products.create','menu.products.edit','menu.products.delete']::text[],ARRAY['menu.products.create']::text[],ARRAY['menu.products.edit']::text[],ARRAY['menu.products.delete']::text[],null),
('products',ARRAY['menu.products.view','menu.view','pos.view','orders.create','menu.products.create','menu.products.edit','menu.products.delete']::text[],ARRAY['menu.products.create']::text[],ARRAY['menu.products.edit']::text[],ARRAY['menu.products.delete']::text[],null),
('purchase_order_items',ARRAY['inventory.purchases.view','inventory.view','inventory.purchases.manage','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.print']::text[],ARRAY['inventory.purchases.create','inventory.purchases.manage']::text[],ARRAY['inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage']::text[],ARRAY['inventory.purchases.cancel','inventory.purchases.manage']::text[],null),
('purchase_orders',ARRAY['inventory.purchases.view','inventory.view','inventory.purchases.manage','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.print']::text[],ARRAY['inventory.purchases.create','inventory.purchases.manage']::text[],ARRAY['inventory.purchases.receive','inventory.purchases.cancel','inventory.purchases.manage']::text[],ARRAY['inventory.purchases.cancel','inventory.purchases.manage']::text[],null),
('receipt_print_settings',ARRAY['receipts.view','printers.view','printers.manage','receipts.manage','pos.view']::text[],ARRAY['receipts.manage']::text[],ARRAY['receipts.manage']::text[],ARRAY['receipts.manage']::text[],null),
('recipe_items',ARRAY['menu.recipes.view','menu.view','pos.view','orders.create','menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],null),
('recipes',ARRAY['menu.recipes.view','menu.view','pos.view','orders.create','menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],ARRAY['menu.recipes.manage']::text[],null),
('restaurant_billing_settings',ARRAY['billing.view','billing.update']::text[],ARRAY['billing.update']::text[],ARRAY['billing.update']::text[],ARRAY['billing.update']::text[],null),
('restaurant_charge_rules',ARRAY['menu.charges.view','menu.view','pos.view','orders.create','menu.charges.manage']::text[],ARRAY['menu.charges.manage']::text[],ARRAY['menu.charges.manage']::text[],ARRAY['menu.charges.manage']::text[],null),
('restaurants',ARRAY['pos.view','menu.view','inventory.view','revenue.view','employees.view','attendance.view','printers.view','billing.view','users.view','users.manage','orders.view','menu.products.view','menu.ingredients.view','menu.recipes.view','menu.charges.view','wifi.view','wifi.manage','halls.view','tables.view','receipts.view','inventory.items.view','inventory.purchases.view','inventory.stocktake.view','inventory.waste.view','inventory.movements.view','employees.salary.view','employees.payroll.view','attendance.manage','revenue.close_day','revenue.print','revenue.driver_settlement','kds.view','kds.manage','menu.partitions.manage','menu.categories.manage','menu.products.create','menu.products.edit','menu.products.delete','menu.ingredients.manage','menu.recipes.manage','menu.charges.manage','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.purchases.create','inventory.purchases.receive','inventory.purchases.cancel','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.waste.manage','inventory.print','employees.create','employees.edit','employees.delete','employees.salary.edit','employees.drivers.manage','printers.manage','printers.test','halls.manage','tables.manage','receipts.manage','wifi.manage','wifi.sessions.manage','orders.create','orders.edit','orders.pay','orders.cancel','orders.discount','orders.assign_driver','orders.receive_driver','orders.print','orders.export']::text[],ARRAY['billing.update']::text[],ARRAY['billing.update']::text[],ARRAY['users.manage']::text[],null),
('stock_movements',ARRAY['inventory.movements.view','inventory.waste.view','inventory.view','inventory.print','inventory.waste.manage','inventory.stocktake.post','orders.cancel']::text[],ARRAY['inventory.waste.manage','inventory.stocktake.post','orders.cancel']::text[],ARRAY['inventory.waste.manage']::text[],ARRAY['inventory.waste.manage']::text[],null),
('wifi_price_tiers',ARRAY['wifi.view','wifi.manage','pos.view']::text[],ARRAY['wifi.manage']::text[],ARRAY['wifi.manage']::text[],ARRAY['wifi.manage']::text[],null),
('wifi_sessions',ARRAY['wifi.view','wifi.manage','wifi.sessions.manage','pos.view','orders.create','orders.pay']::text[],ARRAY['wifi.sessions.manage','orders.create']::text[],ARRAY['wifi.sessions.manage','orders.pay']::text[],ARRAY['wifi.sessions.manage']::text[],null),
('wifi_settings',ARRAY['wifi.view','wifi.manage','pos.view']::text[],ARRAY['wifi.manage']::text[],ARRAY['wifi.manage']::text[],ARRAY['wifi.manage']::text[],null)) as permissions(table_name,select_keys,insert_keys,update_keys,delete_keys,select_extra)
  loop
    if to_regclass('public.' || cfg.table_name) is null then continue; end if;
    execute format('alter table public.%I enable row level security',cfg.table_name);
    select_expr:=format('private.has_any_app_permission(%L::text[])',cfg.select_keys);
    if cfg.select_extra is not null then select_expr:='('||select_expr||' or '||cfg.select_extra||')'; end if;
    insert_expr:=format('private.has_any_app_permission(%L::text[])',cfg.insert_keys);
    update_expr:=format('private.has_any_app_permission(%L::text[])',cfg.update_keys);
    delete_expr:=format('private.has_any_app_permission(%L::text[])',cfg.delete_keys);
    execute format('drop policy if exists egsoft_permission_select on public.%I',cfg.table_name);
    execute format('create policy egsoft_permission_select on public.%I as restrictive for select to authenticated using (%s)',cfg.table_name,select_expr);
    execute format('drop policy if exists egsoft_permission_insert on public.%I',cfg.table_name);
    execute format('create policy egsoft_permission_insert on public.%I as restrictive for insert to authenticated with check (%s)',cfg.table_name,insert_expr);
    execute format('drop policy if exists egsoft_permission_update on public.%I',cfg.table_name);
    execute format('create policy egsoft_permission_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',cfg.table_name,update_expr,update_expr);
    execute format('drop policy if exists egsoft_permission_delete on public.%I',cfg.table_name);
    execute format('create policy egsoft_permission_delete on public.%I as restrictive for delete to authenticated using (%s)',cfg.table_name,delete_expr);
  end loop;
end;
$policies$;
