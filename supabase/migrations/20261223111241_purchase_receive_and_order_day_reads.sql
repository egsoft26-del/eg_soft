
drop policy if exists egsoft_permission_select on public.business_days;
create policy egsoft_permission_select on public.business_days as restrictive
for select to authenticated
using (private.has_any_app_permission(ARRAY['pos.view','pos.hall','pos.takeaway','pos.delivery','pos.all','orders.view','orders.create','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment','revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day','inventory.view','inventory.waste.view','inventory.waste.manage','inventory.stocktake.view','inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake','inventory.movements.view','inventory.print','kds.view','kds.manage','kds.orders.update']::text[]));

drop policy if exists egsoft_permission_insert on public.stock_movements;
create policy egsoft_permission_insert on public.stock_movements as restrictive
for insert to authenticated
with check (private.has_any_app_permission(ARRAY['inventory.purchases.receive','inventory.waste.manage','inventory.stocktake.post','orders.cancel']::text[]));
