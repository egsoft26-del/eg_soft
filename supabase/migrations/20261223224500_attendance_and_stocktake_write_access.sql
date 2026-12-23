create or replace view public.employee_public_directory as
select id,restaurant_id,branch_id,employee_type,employee_code,name,job_title,department,
       phone,landline,address,hire_date,emergency_contact_name,emergency_contact_phone,
       notes,is_active
from public.employees
where private.has_any_app_permission(array[
  'employees.view','employees.create','employees.edit','employees.delete',
  'employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print',
  'employees.drivers.manage','attendance.view','attendance.manage'
]::text[]);

drop policy if exists egsoft_permission_update on public.inventory_stocktakes;
create policy egsoft_permission_update on public.inventory_stocktakes as restrictive
for update to authenticated
using (private.has_any_app_permission(array[
  'inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake'
]::text[]))
with check (private.has_any_app_permission(array[
  'inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake'
]::text[]));

drop policy if exists egsoft_permission_update on public.inventory_stocktake_items;
create policy egsoft_permission_update on public.inventory_stocktake_items as restrictive
for update to authenticated
using (private.has_any_app_permission(array[
  'inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake'
]::text[]))
with check (private.has_any_app_permission(array[
  'inventory.stocktake.create','inventory.stocktake.edit','inventory.stocktake.post','inventory.stocktake'
]::text[]));