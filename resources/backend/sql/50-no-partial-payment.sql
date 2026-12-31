-- ============================================================================
-- 50) مفيش سداد جزئي: الأوردر بيتدفع كامل مرة واحدة
--
-- صاحب المطعم طلب إلغاء السداد الجزئي: الأوردر إما مدفوع بالكامل أو مش مدفوع.
-- الدالة بترفض أي مبلغ أقل من المتبقي (أو أكتر منه) وبترجع المتبقي في الرسالة،
-- والأوردر بيتقفل «مدفوع» على طول. الأوردرات القديمة اللي اتسجل عليها جزئي
-- بتفضل زي ما هي (مفيش رجع تاريخي).
-- ============================================================================
set search_path to public, extensions;

begin;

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
  if round(p_amount, 2) <> round(v_order.total - v_order.paid_amount, 2) then
    raise exception 'السداد لازم يكون كامل: المتبقي على الأوردر % جنيه', round(v_order.total - v_order.paid_amount, 2);
  end if;
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values (p_order_id,v_method,p_amount,p_notes);
  update public.orders
    set paid_amount = paid_amount + p_amount,
        status = 'paid',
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
