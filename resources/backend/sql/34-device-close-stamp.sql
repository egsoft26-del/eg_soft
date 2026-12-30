-- ============================================================================
-- ختم الجهاز على الفاتورة المقفولة: من قاعدة البيانات نفسها.
--
-- قبل كده الواجهة كانت بتنده mark_order_closed_by_device بعد السداد، ولو النداء
-- اتأخر أو الطريق كان مختلف الفاتورة بتفضل من غير جهاز، فتاب «مبيعات الجهاز ده»
-- يقرا صفر. دلوقتي التحصيل نفسه بياخد رقم الجهاز وبيختمه على الأوردر لحظة ما
-- الحالة تبقى paid — أي طريق سداد بيمشي على الدالة دي.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.add_order_payment(p_order_id uuid, p_amount numeric, p_method text, p_notes text DEFAULT NULL::text, p_device_id text DEFAULT NULL::text)
RETURNS public.orders
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
declare
  v_order public.orders;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'مبلغ التحصيل لازم يكون أكبر من صفر';
  end if;
  if p_method not in ('cash','card','wallet') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الطلب غير موجود'; end if;
  if v_order.status = 'cancelled' then raise exception 'لا يمكن تحصيل طلب ملغي'; end if;
  if p_amount > v_order.total - v_order.paid_amount then
    raise exception 'مبلغ التحصيل أكبر من المبلغ المتبقي';
  end if;
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values (p_order_id,p_method,p_amount,p_notes);
  update public.orders
    set paid_amount = paid_amount + p_amount,
        status = case when paid_amount + p_amount >= total then 'paid' else 'confirmed' end,
        -- الجهاز اللي قفل الفاتورة بيمسك فلوسها (محلي، ما بيترفعش للموقع).
        closed_by_device_id = case when paid_amount + p_amount >= total
                                   then coalesce(closed_by_device_id, nullif(trim(coalesce(p_device_id, '')), ''))
                                   else closed_by_device_id end,
        closed_at = case when paid_amount + p_amount >= total
                         then coalesce(closed_at, now())
                         else closed_at end,
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  return v_order;
end;
$$;

REVOKE ALL ON FUNCTION public.add_order_payment(uuid, numeric, text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_order_payment(uuid, numeric, text, text, text) TO "authenticated";
GRANT ALL ON FUNCTION public.add_order_payment(uuid, numeric, text, text, text) TO "service_role";

-- النسخة القديمة (بدون رقم الجهاز) بتتشال خالص: وجودها جنب النسخة اللي ليها قيمة
-- افتراضية كان بيخلي النداء بأربع معاملات ملخبط بين النسختين. النداء القديم بيمشي
-- على النسخة الجديدة عادي لأن رقم الجهاز له قيمة افتراضية.
DROP FUNCTION IF EXISTS public.add_order_payment(uuid, numeric, text, text);
