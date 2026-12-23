create or replace view public.employee_driver_assignment_directory as
select id,name,phone,employee_type,branch_id,delivery_commission_per_order,is_active,restaurant_id
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array[
    'orders.assign_driver','orders.receive_driver','revenue.driver_settlement'
  ]::text[]);
grant select on public.employee_driver_assignment_directory to authenticated;