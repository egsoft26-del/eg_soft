-- ============================================================================
-- 47) الخصم نهائي بعد السداد أو التسليم للطيار + طرق السداد الكاملة في التحصيل
--
-- 1) إلغاء الخصم مسموح بس والأوردر لسه متحسمش: مش مدفوع، ومحدش من الطيارين خده.
--    بعد كده الخصم نهائي — في الصالة والتيك أواي والدليفري.
-- 2) add_order_payment كانت بتقبل نقدي/فيزا/محفظة بس، فانستا باي والتحويل البنكي
--    كانوا بيترفضوا في التحصيل عند الشباك رغم إن الشاشة بتعرضهم.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.clear_order_discount(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_gross numeric;
  v_day text;
begin
  if not private.has_any_app_permission(array['orders.discount','orders.edit','pos.all']::text[]) then
    raise exception 'مش مسموح بإلغاء الخصم';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if v_order.status = 'cancelled' then raise exception 'الأوردر ملغي، مفيش خصم يتلغى'; end if;
  if v_order.status <> 'open' or coalesce(v_order.paid_amount,0) > 0 then
    raise exception 'الخصم بقى نهائي بعد السداد — مينفعش يتلغى';
  end if;
  if v_order.delivery_driver_id is not null or coalesce(v_order.delivery_driver_received,false) then
    raise exception 'الخصم بقى نهائي بعد التسليم للطيار — مينفعش يتلغى';
  end if;
  select status into v_day from public.business_days where id = v_order.business_day_id;
  if v_day is distinct from 'open' then raise exception 'اليوم مقفول'; end if;

  v_gross := round(
    coalesce(v_order.subtotal,0) + coalesce(v_order.delivery_fee,0)
    + coalesce(v_order.service_amount,0) + coalesce(v_order.tax_amount,0), 2);
  if v_gross + 0.01 < coalesce(v_order.paid_amount,0) then
    raise exception 'المدفوع على الأوردر أكبر من إجماليه الأصلي، فمينفعش يتلغى الخصم';
  end if;

  update public.orders
     set discount = 0, total = v_gross, updated_at = now()
   where id = p_order_id
   returning * into v_order;
  return v_order;
end;
$$;

comment on function public.clear_order_discount(uuid) is
  'إلغاء الخصم المسجل على أوردر لسه متحسمش (مش مدفوع ومحدش من الطيارين خده).';

revoke all on function public.clear_order_discount(uuid) from public;
grant execute on function public.clear_order_discount(uuid) to authenticated;

-- التحصيل عند الشباك بكل الطرق اللي الشاشة بتعرضها
CREATE OR REPLACE FUNCTION public.add_order_payment(p_order_id uuid, p_amount numeric, p_method text, p_notes text DEFAULT NULL::text, p_device_id text DEFAULT NULL::text)
 RETURNS public.orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order public.orders;
  v_method text := lower(btrim(coalesce(p_method,'')));
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'مبلغ التحصيل لازم يكون أكبر من صفر';
  end if;
  v_method := case
    when v_method in ('visa','credit_card','debit_card','bank_card') then 'card'
    when v_method in ('vodafone_cash','vodafone','mobile_wallet','wallet') then 'wallet'
    when v_method in ('insta_pay','insta-pay','ipn','انستا باي') then 'instapay'
    when v_method in ('bank','transfer','wire','bank-transfer','banktransfer','تحويل بنكي') then 'bank_transfer'
    else v_method end;
  if v_method not in ('cash','card','wallet','instapay','bank_transfer') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الطلب غير موجود'; end if;
  if v_order.status = 'cancelled' then raise exception 'لا يمكن تحصيل طلب ملغي'; end if;
  if p_amount > v_order.total - v_order.paid_amount then
    raise exception 'مبلغ التحصيل أكبر من المبلغ المتبقي';
  end if;
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values (p_order_id,v_method,p_amount,p_notes);
  update public.orders
    set paid_amount = paid_amount + p_amount,
        status = case when paid_amount + p_amount >= total then 'paid' else 'confirmed' end,
        closed_by_device_id = coalesce(nullif(btrim(coalesce(p_device_id,'')),''), closed_by_device_id),
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  return v_order;
end;
$function$;

revoke all on function public.add_order_payment(uuid, numeric, text, text, text) from public;
grant execute on function public.add_order_payment(uuid, numeric, text, text, text) to authenticated;

commit;
