-- ============================================================================
-- 42) خصم على الأوردر في السداد النقدي (العميل خد الأوردر من المحل)
--
-- نفس منطق التيك أواي: مفيش رسوم توصيل ومفيش طيار، والخصم بيتطبق على قيمة
-- الأوردر قبل التحصيل. الإجمالي بيتظبط بالفرق بس، عشان الضريبة والخدمة متحسبش تاني.
-- ============================================================================
set search_path to public, extensions;

begin;

drop function if exists public.settle_delivery_cash_at_counter(uuid, text);

create or replace function public.settle_delivery_cash_at_counter(
  p_order_id uuid,
  p_device_id text default null,
  p_discount numeric default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_due numeric;
  v_day text;
  v_discount numeric;
begin
  if not private.has_any_app_permission(array['orders.pay','orders.edit','pos.all']::text[]) then
    raise exception 'مش مسموح بسداد الأوردر';
  end if;
  if p_discount is not null and p_discount < 0 then raise exception 'الخصم مش ممكن يكون بالسالب'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if v_order.order_type <> 'delivery' then raise exception 'الأوردر ده مش دليفري'; end if;
  if v_order.status = 'cancelled' then raise exception 'الأوردر ملغي'; end if;
  if v_order.status = 'paid' then raise exception 'الأوردر مسدد بالفعل'; end if;
  if v_order.delivery_driver_received or v_order.delivery_driver_id is not null then
    raise exception 'الأوردر خرج مع طيار، فمينفعش يتسدد نقدي في المحل';
  end if;
  select status into v_day from public.business_days where id = v_order.business_day_id;
  if v_day is distinct from 'open' then raise exception 'اليوم مقفول'; end if;

  v_discount := coalesce(p_discount, v_order.discount, 0);
  -- مفيش رسوم توصيل في الحالة دي، والخصم بيتطبق على قيمة الأوردر.
  update public.orders
     set delivery_fee = 0,
         discount = v_discount,
         total = round(greatest(0,
           total - coalesce(delivery_fee, 0) - (v_discount - coalesce(discount, 0))
         ), 2),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;

  v_due := round(greatest(0, v_order.total - coalesce(v_order.paid_amount, 0)), 2);
  if v_due > 0 then
    insert into public.order_payments(order_id, payment_method, amount, notes)
    values (p_order_id, 'cash', v_due, 'سداد نقدي في المحل — العميل خد الأوردر');
  end if;
  update public.orders
     set paid_amount = total,
         status = 'paid',
         closed_by_device_id = coalesce(closed_by_device_id, nullif(btrim(coalesce(p_device_id, '')), '')),
         closed_at = coalesce(closed_at, now()),
         settled_by_user_id = coalesce(settled_by_user_id, auth.uid()),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;
  return v_order;
end;
$$;

comment on function public.settle_delivery_cash_at_counter(uuid, text, numeric) is
  'سداد أوردر دليفري نقدي في المحل: بيشيل رسوم التوصيل، بيطبّق الخصم على قيمة الأوردر، الفلوس بتدخل الدرج، ومفيش طيار.';

revoke all on function public.settle_delivery_cash_at_counter(uuid, text, numeric) from public;
grant execute on function public.settle_delivery_cash_at_counter(uuid, text, numeric) to authenticated;

commit;
