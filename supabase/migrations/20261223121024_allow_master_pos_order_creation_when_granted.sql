drop policy if exists egsoft_permission_insert on public.orders;
create policy egsoft_permission_insert on public.orders as restrictive
for insert to authenticated
with check (
  created_by_user_id=auth.uid()
  and private.has_any_app_permission(array['orders.create']::text[])
  and (
    private.has_any_app_permission(array['pos.view','pos.all']::text[])
    or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
    or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
    or (order_type='delivery' and private.has_any_app_permission(array['pos.delivery']::text[]))
  )
);
drop policy if exists egsoft_permission_insert on public.customers;
create policy egsoft_permission_insert on public.customers as restrictive
for insert to authenticated with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.view','pos.all','pos.delivery']::text[])
);
drop policy if exists egsoft_permission_insert on public.customer_addresses;
create policy egsoft_permission_insert on public.customer_addresses as restrictive
for insert to authenticated with check (
  private.has_any_app_permission(array['orders.create']::text[])
  and private.has_any_app_permission(array['pos.view','pos.all','pos.delivery']::text[])
);