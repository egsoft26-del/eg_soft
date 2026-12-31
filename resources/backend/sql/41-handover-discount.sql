-- ============================================================================
-- 41) خصم على الأوردر وقت تسليمه للطيار
--
-- الخصم على الأوردر/العميل، مش على الطيار: العميل بيدفع الأقل، والطيار بيسلّم
-- الأقل كمان، لكن عمولته زي ما هي. مثال: أوردر 100 + توصيل 20 = 120، خصم 20 →
-- العميل بيدفع 100، والطيار بيسلّم 100 ناقص عمولته.
--
-- النسخة القديمة (بدون p_discount) بتتشال، عشان النداء بثلاث معاملات ما يبقاش
-- ملخبط بين نسختين.
-- ============================================================================
set search_path to public, extensions;

begin;

drop function if exists public.hand_order_to_courier(uuid, uuid, numeric);

create or replace function public.hand_order_to_courier(
  p_order_id uuid,
  p_driver_id uuid,
  p_delivery_fee numeric default null,
  p_discount numeric default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_day text;
  v_rate numeric;
  v_fee numeric;
  v_discount numeric;
  v_paid_commission numeric;
begin
  if not private.has_any_app_permission(array['orders.assign_driver','orders.edit']::text[]) then
    raise exception 'مش مسموح بتسليم الأوردر لطيار';
  end if;
  if p_driver_id is null then raise exception 'اختار الطيار'; end if;
  if p_delivery_fee is not null and p_delivery_fee < 0 then raise exception 'رسوم التوصيل مش ممكن تكون بالسالب'; end if;
  if p_discount is not null and p_discount < 0 then raise exception 'الخصم مش ممكن يكون بالسالب'; end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if v_order.order_type <> 'delivery' then raise exception 'الأوردر ده مش دليفري'; end if;
  if v_order.status in ('paid','cancelled','cancel_pending_review') then
    raise exception 'مينفعش تسلّم أوردر مقفول أو ملغي أو عليه طلب إلغاء';
  end if;
  select status into v_day from public.business_days where id = v_order.business_day_id;
  if v_day is distinct from 'open' then raise exception 'اليوم مقفول، مفيش تسليم لطيار بعد الإقفال'; end if;

  select coalesce(sum(amount),0) into v_paid_commission
  from public.order_payments where order_id = p_order_id and payment_method = 'driver_commission';
  if v_paid_commission > 0 then
    raise exception 'عمولة الطيار اتدفعت خلاص على الأوردر ده، مفيش تحويل بعد كده';
  end if;

  if not exists (select 1 from public.employee_driver_assignment_directory d where d.id = p_driver_id) then
    raise exception 'الطيار مش موجود في قايمة الطيارين';
  end if;
  select coalesce(e.delivery_commission_per_order, 0) into v_rate
  from public.employees e where e.id = p_driver_id;

  -- رسوم التوصيل والخصم بيتظبطوا بالفرق بس، عشان الضريبة والخدمة متحسبش تاني.
  v_fee := coalesce(p_delivery_fee, v_order.delivery_fee, 0);
  v_discount := coalesce(p_discount, v_order.discount, 0);
  perform set_config('egsoft.allow_driver_reassign', 'on', true);
  update public.orders
     set delivery_fee = v_fee,
         discount = v_discount,
         total = round(greatest(0,
           total - coalesce(delivery_fee, 0) + v_fee - (v_discount - coalesce(discount, 0))
         ), 2),
         delivery_driver_id = p_driver_id,
         delivery_driver_received = true,
         delivery_driver_received_at = now(),
         delivery_driver_commission_amount = coalesce(v_rate, 0),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;
  perform set_config('egsoft.allow_driver_reassign', 'off', true);
  return v_order;
end;
$$;

comment on function public.hand_order_to_courier(uuid, uuid, numeric, numeric) is
  'تسليم أوردر دليفري لطيار: رسوم التوصيل والخصم على الأوردر (بالفرق)، وقت التسليم، وعمولة الطيار من نسبته. الخصم بيقلّل اللي بيدفعه العميل واللي بيسلّمه الطيار، ومابيلمسش العمولة.';

revoke all on function public.hand_order_to_courier(uuid, uuid, numeric, numeric) from public;
grant execute on function public.hand_order_to_courier(uuid, uuid, numeric, numeric) to authenticated;

commit;
