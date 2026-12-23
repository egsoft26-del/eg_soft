drop policy if exists egsoft_permission_select on public.printers;
create policy egsoft_permission_select on public.printers as restrictive
for select to authenticated
using (private.has_any_app_permission(array[
  'printers.view','printers.manage','printers.test',
  'menu.products.create','menu.products.edit',
  'receipts.view','receipts.manage','orders.print'
]::text[]));