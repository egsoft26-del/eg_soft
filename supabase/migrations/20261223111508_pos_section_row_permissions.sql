
alter table public.orders
  add column if not exists created_by_user_id uuid references auth.users(id);
alter table public.orders
  alter column created_by_user_id set default auth.uid();
create index if not exists orders_created_by_user_id_idx on public.orders(created_by_user_id);

drop policy if exists egsoft_permission_select on public.orders;
create policy egsoft_permission_select on public.orders as restrictive
for select to authenticated
using (
  private.has_any_app_permission(array[
    'orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay',
    'orders.print','orders.export','orders.assign_driver','orders.receive_driver','orders.comment',
    'pos.view','pos.all',
    'revenue.view','revenue.history.view','revenue.print','revenue.driver_settlement','revenue.close_day',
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
        private.has_any_app_permission(array['pos.view','pos.all']::text[])
        or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
        or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
        or (order_type='delivery' and private.has_any_app_permission(array['pos.delivery']::text[]))
      )
    )
  )
);

drop policy if exists egsoft_permission_update on public.orders;
create policy egsoft_permission_update on public.orders as restrictive
for update to authenticated
using (
  private.has_any_app_permission(array[
    'orders.edit','orders.pay','orders.discount','orders.cancel',
    'orders.assign_driver','orders.receive_driver','kds.orders.update'
  ]::text[])
  or (created_by_user_id=auth.uid() and status='open'
      and private.has_any_app_permission(array['orders.create']::text[]))
)
with check (
  private.has_any_app_permission(array[
    'orders.edit','orders.pay','orders.discount','orders.cancel',
    'orders.assign_driver','orders.receive_driver','kds.orders.update'
  ]::text[])
  or (created_by_user_id=auth.uid() and status in ('open','confirmed')
      and private.has_any_app_permission(array['orders.create']::text[]))
);

drop policy if exists egsoft_permission_select on public.order_items;
create policy egsoft_permission_select on public.order_items as restrictive
for select to authenticated
using (exists (
  select 1 from public.orders o where o.id=order_items.order_id
));

drop policy if exists egsoft_permission_insert on public.order_items;
create policy egsoft_permission_insert on public.order_items as restrictive
for insert to authenticated
with check (
  private.has_any_app_permission(array['orders.edit']::text[])
  or exists (
    select 1 from public.orders o
    where o.id=order_items.order_id and o.created_by_user_id=auth.uid()
      and o.status='open'
      and private.has_any_app_permission(array['orders.create']::text[])
  )
);

drop policy if exists egsoft_permission_update on public.order_items;
create policy egsoft_permission_update on public.order_items as restrictive
for update to authenticated
using (
  private.has_any_app_permission(array[
    'orders.edit','orders.cancel','orders.comment','orders.transfer','orders.pay',
    'orders.discount','orders.assign_driver','orders.receive_driver','kds.orders.update'
  ]::text[])
  or exists (
    select 1 from public.orders o
    where o.id=order_items.order_id and o.created_by_user_id=auth.uid()
      and o.status='open'
      and private.has_any_app_permission(array['orders.create']::text[])
  )
)
with check (
  private.has_any_app_permission(array[
    'orders.edit','orders.cancel','orders.comment','orders.transfer','orders.pay',
    'orders.discount','orders.assign_driver','orders.receive_driver','kds.orders.update'
  ]::text[])
  or exists (
    select 1 from public.orders o
    where o.id=order_items.order_id and o.created_by_user_id=auth.uid()
      and o.status in ('open','confirmed')
      and private.has_any_app_permission(array['orders.create']::text[])
  )
);

drop policy if exists egsoft_permission_delete on public.order_items;
create policy egsoft_permission_delete on public.order_items as restrictive
for delete to authenticated
using (
  private.has_any_app_permission(array['orders.edit','orders.cancel']::text[])
  or exists (
    select 1 from public.orders o
    where o.id=order_items.order_id and o.created_by_user_id=auth.uid()
      and o.status='open'
      and private.has_any_app_permission(array['orders.create']::text[])
  )
);

drop policy if exists egsoft_permission_select on public.order_payments;
create policy egsoft_permission_select on public.order_payments as restrictive
for select to authenticated
using (exists (
  select 1 from public.orders o where o.id=order_payments.order_id
));

drop policy if exists egsoft_permission_select on public.customers;
create policy egsoft_permission_select on public.customers as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount',
  'orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver',
  'orders.receive_driver','orders.comment','revenue.view','revenue.history.view',
  'revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));

drop policy if exists egsoft_permission_insert on public.customers;
create policy egsoft_permission_insert on public.customers as restrictive
for insert to authenticated
with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.view','pos.all','pos.delivery']::text[])
);

drop policy if exists egsoft_permission_update on public.customers;
create policy egsoft_permission_update on public.customers as restrictive
for update to authenticated
using (private.has_any_app_permission(array['orders.edit']::text[]))
with check (private.has_any_app_permission(array['orders.edit']::text[]));

drop policy if exists egsoft_permission_delete on public.customers;
create policy egsoft_permission_delete on public.customers as restrictive
for delete to authenticated
using (private.has_any_app_permission(array['orders.edit']::text[]));

drop policy if exists egsoft_permission_select on public.customer_addresses;
create policy egsoft_permission_select on public.customer_addresses as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount',
  'orders.transfer','orders.pay','orders.print','orders.export','orders.assign_driver',
  'orders.receive_driver','orders.comment','revenue.view','revenue.history.view',
  'revenue.print','revenue.driver_settlement','revenue.close_day'
]::text[]));

drop policy if exists egsoft_permission_insert on public.customer_addresses;
create policy egsoft_permission_insert on public.customer_addresses as restrictive
for insert to authenticated
with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.view','pos.all','pos.delivery']::text[])
);

drop policy if exists egsoft_permission_update on public.customer_addresses;
create policy egsoft_permission_update on public.customer_addresses as restrictive
for update to authenticated
using (private.has_any_app_permission(array['orders.edit']::text[]))
with check (private.has_any_app_permission(array['orders.edit']::text[]));

drop policy if exists egsoft_permission_delete on public.customer_addresses;
create policy egsoft_permission_delete on public.customer_addresses as restrictive
for delete to authenticated
using (private.has_any_app_permission(array['orders.edit']::text[]));

drop policy if exists egsoft_permission_select on public.dining_tables;
create policy egsoft_permission_select on public.dining_tables as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','tables.view','tables.manage','halls.view','halls.manage'
]::text[]));

drop policy if exists egsoft_permission_select on public.dining_halls;
create policy egsoft_permission_select on public.dining_halls as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','halls.view','halls.manage'
]::text[]));

drop policy if exists egsoft_permission_select on public.dining_areas;
create policy egsoft_permission_select on public.dining_areas as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'pos.view','pos.all','pos.hall','halls.view','halls.manage','tables.view','tables.manage'
]::text[]));
