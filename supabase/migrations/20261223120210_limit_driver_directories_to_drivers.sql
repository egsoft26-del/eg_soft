create or replace view public.employee_driver_commission_directory as
select id,delivery_commission_per_order
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array['employees.drivers.manage']::text[]);

create or replace view public.employee_driver_directory as
select id,name,employee_type,is_active,branch_id
from public.employees
where employee_type in ('driver','external_driver')
  and private.has_any_app_permission(array[
    'revenue.view','revenue.driver_settlement','revenue.history.view','revenue.print','revenue.close_day',
    'orders.assign_driver','orders.receive_driver'
  ]::text[]);