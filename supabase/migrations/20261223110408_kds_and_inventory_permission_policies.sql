
drop policy if exists egsoft_permission_select on public.business_days;
create policy egsoft_permission_select on public.business_days as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement',
  'revenue.close_day','inventory.view'
]::text[]));

drop policy if exists egsoft_permission_update on public.orders;
create policy egsoft_permission_update on public.orders as restrictive
for update to authenticated
using (private.has_any_app_permission(array[
  'orders.edit','orders.pay','orders.discount','orders.cancel','orders.assign_driver',
  'orders.receive_driver','kds.orders.update'
]::text[]))
with check (private.has_any_app_permission(array[
  'orders.edit','orders.pay','orders.discount','orders.cancel','orders.assign_driver',
  'orders.receive_driver','kds.orders.update'
]::text[]));

drop policy if exists egsoft_permission_update on public.order_items;
create policy egsoft_permission_update on public.order_items as restrictive
for update to authenticated
using (private.has_any_app_permission(array[
  'orders.edit','orders.cancel','orders.comment','orders.transfer','orders.pay',
  'orders.discount','orders.assign_driver','orders.receive_driver','kds.orders.update'
]::text[]))
with check (private.has_any_app_permission(array[
  'orders.edit','orders.cancel','orders.comment','orders.transfer','orders.pay',
  'orders.discount','orders.assign_driver','orders.receive_driver','kds.orders.update'
]::text[]));
