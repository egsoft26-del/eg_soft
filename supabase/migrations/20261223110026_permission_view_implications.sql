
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
              and p.permission_key like left(required.key,length(required.key)-5) || '.%'
          )
        )
      ))
  );
$function$;

create or replace view public.employee_driver_directory as
select id,name,employee_type
from public.employees
where private.has_any_app_permission(array['revenue.view','revenue.driver_settlement']::text[]);
grant select on public.employee_driver_directory to authenticated;

do $$
declare
  v_table text;
  v_keys text[];
  v_expr text;
begin
  for v_table,v_keys in
    select * from (values
      ('branches',array['pos.view','menu.view','inventory.view','revenue.view','employees.view','attendance.view','printers.view','users.view','halls.view','tables.view','receipts.view','kds.view']::text[]),
      ('menu_partitions',array['menu.partitions.view','menu.products.view','menu.view','pos.view','revenue.view','receipts.view','kds.view']::text[]),
      ('menu_categories',array['menu.categories.view','menu.products.view','menu.view','pos.view','revenue.view']::text[]),
      ('products',array['menu.products.view','menu.view','pos.view','orders.create','revenue.view']::text[]),
      ('order_items',array['orders.view','pos.view','revenue.view','kds.view','orders.create','orders.edit','orders.print','orders.export','orders.pay','orders.discount','orders.cancel','orders.assign_driver','orders.receive_driver']::text[]),
      ('orders',array['orders.view','pos.view','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','orders.create','orders.edit','orders.print','orders.export','orders.pay','orders.discount','orders.cancel','orders.assign_driver','orders.receive_driver','kds.view']::text[]),
      ('printers',array['printers.view','printers.manage','printers.test','menu.products.view','pos.view','orders.create','receipts.view']::text[]),
      ('inventory_items',array['inventory.items.view','inventory.view','inventory.items.create','inventory.items.edit','inventory.items.delete','inventory.items.manage','inventory.print','menu.recipes.view','menu.ingredients.view']::text[]),
      ('kds_stations',array['kds.view','kds.manage','pos.view']::text[]),
      ('restaurants',array['pos.view','menu.view','inventory.view','revenue.view','employees.view','attendance.view','printers.view','billing.view','users.view','users.manage','orders.view','menu.products.view','menu.ingredients.view','menu.recipes.view','menu.charges.view','wifi.view','wifi.manage','halls.view','tables.view','receipts.view','inventory.items.view','inventory.purchases.view','inventory.stocktake.view','inventory.waste.view','inventory.movements.view','employees.salary.view','employees.payroll.view','attendance.manage','revenue.close_day','revenue.print','revenue.driver_settlement','kds.view','kds.manage']::text[])
    ) as config(table_name,keys)
  loop
    v_expr:=format('private.has_any_app_permission(%L::text[])',v_keys);
    execute format('drop policy if exists egsoft_permission_select on public.%I',v_table);
    execute format('create policy egsoft_permission_select on public.%I as restrictive for select to authenticated using (%s)',v_table,v_expr);
  end loop;
end $$;
