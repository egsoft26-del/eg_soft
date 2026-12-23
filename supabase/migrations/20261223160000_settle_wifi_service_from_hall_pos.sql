-- Treat Wi-Fi service as a billable POS line and include it in order totals.
create or replace function public.sync_order_totals_from_items()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  v_subtotal numeric(12,2);
  v_service numeric(12,2);
  v_tax numeric(12,2);
begin
  select coalesce(sum(line_total),0), coalesce(sum(service_amount),0), coalesce(sum(tax_amount),0)
    into v_subtotal, v_service, v_tax
  from public.order_items
  where order_id = new.id;

  new.subtotal := v_subtotal;
  new.service_amount := v_service;
  new.tax_amount := v_tax;
  new.total := round(v_subtotal + coalesce(new.delivery_fee,0) + coalesce(new.wifi_amount,0) + v_service + v_tax - coalesce(new.discount,0), 2);
  new.service_enabled := v_service > 0;
  new.service_rate := 0;
  new.tax_enabled := v_tax > 0;
  new.tax_rate := 0;
  return new;
end;
$function$;

create or replace function public.settle_wifi_only_session(
 p_wifi_session_id uuid,
 p_amount numeric,
 p_discount numeric default 0,
 p_method text default 'cash',
 p_notes text default null
) returns jsonb
language plpgsql
set search_path = public
as $function$
declare
 v_session public.wifi_sessions;
 v_order public.orders;
 v_net numeric;
begin
 if p_amount is null or p_amount < 0 then
  raise exception 'قيمة خدمة الإنترنت غير صحيحة';
 end if;
 if p_discount is null or p_discount < 0 or p_discount > p_amount then
  raise exception 'قيمة الخصم غير صحيحة';
 end if;
 if p_method not in ('cash','card','wallet') then
  raise exception 'طريقة الدفع غير صحيحة';
 end if;

 select * into v_session
 from public.wifi_sessions
 where id=p_wifi_session_id
 for update;

 if not found then raise exception 'جلسة الإنترنت غير موجودة'; end if;
 if v_session.status not in ('running','stopped') then
  raise exception 'جلسة الإنترنت تم تسويتها بالفعل أو إلغاؤها';
 end if;
 if v_session.order_id is not null then
  raise exception 'جلسة الإنترنت مرتبطة بأوردر؛ استخدم تسديد الأوردر';
 end if;

 v_net:=round(p_amount-p_discount,2);

 insert into public.orders(
  restaurant_id,branch_id,order_type,table_id,status,
  subtotal,discount,service_amount,tax_amount,total,paid_amount,
  service_enabled,service_rate,tax_enabled,tax_rate,wifi_amount,notes
 ) values (
  v_session.restaurant_id,v_session.branch_id,'dine_in',v_session.table_id,'paid',
  0,p_discount,0,0,v_net,v_net,
  false,0,false,0,p_amount,
  coalesce(p_notes,'تسوية خدمة واي فاي للطاولة')
 ) returning * into v_order;

 if v_net > 0 then
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values(v_order.id,p_method,v_net,coalesce(p_notes,'تحصيل خدمة واي فاي'));
 end if;

 update public.wifi_sessions
 set status='billed',
     ended_at=coalesce(ended_at,now()),
     charged_amount=p_amount,
     order_id=v_order.id
 where id=v_session.id;

 return jsonb_build_object(
  'ok',true,'order_id',v_order.id,'invoice_number',v_order.invoice_number,
  'total',v_net,'wifi_amount',p_amount,'discount',p_discount,
  'session_id',v_session.id,'status','billed'
 );
end
$function$;
