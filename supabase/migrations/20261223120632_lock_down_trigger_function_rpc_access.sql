-- Trigger functions are invoked by PostgreSQL triggers, not by the Data API.
-- Remove direct RPC execution while preserving trigger execution.
revoke all on function public.assign_order_business_day() from public, anon, authenticated;
revoke all on function public.create_employee_current_attendance_month() from public, anon, authenticated;
revoke all on function public.link_employee_attendance_month() from public, anon, authenticated;
revoke all on function public.reject_external_driver_attendance() from public, anon, authenticated;
revoke all on function public.reject_external_driver_pin() from public, anon, authenticated;

create or replace function public.sync_order_item_charge_amounts()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.service_rate := coalesce(new.service_rate, 0);
  new.tax_rate := coalesce(new.tax_rate, 0);
  new.service_amount := round(coalesce(new.line_total, 0) * new.service_rate / 100, 2);
  new.tax_amount := round(coalesce(new.line_total, 0) * new.tax_rate / 100, 2);
  return new;
end;
$function$;
revoke all on function public.sync_order_item_charge_amounts() from public, anon, authenticated;