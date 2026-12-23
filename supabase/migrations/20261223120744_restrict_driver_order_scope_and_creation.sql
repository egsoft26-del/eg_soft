drop policy if exists egsoft_permission_select on public.orders;
create policy egsoft_permission_select on public.orders as restrictive
for select to authenticated
using (
  private.has_any_app_permission(array[
    'orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer','orders.pay',
    'orders.print','orders.export','orders.comment','pos.all',
    'revenue.view','revenue.history.view','revenue.print','revenue.close_day',
    'kds.view','kds.manage','kds.orders.update'
  ]::text[])
  or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
  or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
  or (order_type='delivery' and private.has_any_app_permission(array[
    'pos.delivery','orders.assign_driver','orders.receive_driver','revenue.driver_settlement'
  ]::text[]))
  or (created_by_user_id=auth.uid() and private.has_any_app_permission(array['orders.create']::text[]))
);
drop policy if exists egsoft_permission_insert on public.orders;
create policy egsoft_permission_insert on public.orders as restrictive
for insert to authenticated
with check (
  created_by_user_id=auth.uid()
  and private.has_any_app_permission(array['orders.create']::text[])
  and (
    private.has_any_app_permission(array['pos.all']::text[])
    or (order_type='dine_in' and private.has_any_app_permission(array['pos.hall']::text[]))
    or (order_type='takeaway' and private.has_any_app_permission(array['pos.takeaway']::text[]))
    or (order_type='delivery' and private.has_any_app_permission(array['pos.delivery']::text[]))
  )
);
drop policy if exists egsoft_permission_select on public.customers;
create policy egsoft_permission_select on public.customers as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer',
  'orders.pay','orders.print','orders.export','orders.comment',
  'revenue.view','revenue.history.view','revenue.print','revenue.close_day'
]::text[]));
drop policy if exists egsoft_permission_select on public.customer_addresses;
create policy egsoft_permission_select on public.customer_addresses as restrictive
for select to authenticated using (private.has_any_app_permission(array[
  'pos.all','pos.delivery','orders.view','orders.edit','orders.cancel','orders.discount','orders.transfer',
  'orders.pay','orders.print','orders.export','orders.comment',
  'revenue.view','revenue.history.view','revenue.print','revenue.close_day'
]::text[]));
create or replace view public.employee_driver_assignment_directory as
select id,name,phone,employee_type,branch_id,delivery_commission_per_order,is_active
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array[
    'orders.assign_driver','orders.receive_driver','revenue.driver_settlement'
  ]::text[]);
grant select on public.employee_driver_assignment_directory to authenticated;