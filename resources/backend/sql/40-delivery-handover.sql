-- ============================================================================
-- 40) فلوس الدليفري: سداد نقدي في المحل، أو تسليم للطيار برسوم التوصيل
--
-- حالين بس لأوردر الدليفري:
--   • العميل جه خد الأوردر بنفسه → «سداد نقدي»: مفيش رسوم توصيل خالص، ومفيش طيار،
--     والفلوس بتدخل الدرج زي التيك أواي.
--   • الأوردر خرج مع طيار → «تسليم الأوردر للطيار»: بيتضاف رسوم التوصيل على الأوردر،
--     وبيتختار الطيار، وبيتختم وقت التسليم، وعمولة الطيار بتتسجل من نسبة الطيار في
--     شؤون الموظفين. الفلوس بتتحصل من الطيار وقت تصفية حسابه، مش وقت الطلب.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.hand_order_to_courier(p_order_id uuid, p_driver_id uuid, p_delivery_fee numeric default null)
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
  v_paid_commission numeric;
begin
  if not private.has_any_app_permission(array['orders.assign_driver','orders.edit']::text[]) then
    raise exception 'مش مسموح بتسليم الأوردر لطيار';
  end if;
  if p_driver_id is null then raise exception 'اختار الطيار'; end if;
  if p_delivery_fee is not null and p_delivery_fee < 0 then raise exception 'رسوم التوصيل مش ممكن تكون بالسالب'; end if;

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

  -- رسوم التوصيل بتتضاف على الأوردر وقت التسليم، والإجمالي بيتظبط بالفرق بس،
  -- عشان أي خصم أو ضريبة متحسبش تاني.
  v_fee := coalesce(p_delivery_fee, v_order.delivery_fee, 0);
  perform set_config('egsoft.allow_driver_reassign', 'on', true);
  update public.orders
     set delivery_fee = v_fee,
         total = round(greatest(0, total - coalesce(delivery_fee, 0) + v_fee), 2),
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

comment on function public.hand_order_to_courier(uuid, uuid, numeric) is
  'تسليم أوردر دليفري لطيار: بيضيف رسوم التوصيل، ويختم وقت التسليم، ويسجّل عمولة الطيار من نسبته، ويحوّل الأوردر لو كان مع طيار تاني.';

-- العميل جه خد الأوردر: سداد نقدي زي التيك أواي، مفيش رسوم توصيل ومفيش طيار.
create or replace function public.settle_delivery_cash_at_counter(p_order_id uuid, p_device_id text default null)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_due numeric;
  v_day text;
begin
  if not private.has_any_app_permission(array['orders.pay','orders.edit','pos.all']::text[]) then
    raise exception 'مش مسموح بسداد الأوردر';
  end if;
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

  -- مفيش رسوم توصيل في الحالة دي: العميل خد الأوردر بنفسه.
  update public.orders
     set delivery_fee = 0,
         total = round(greatest(0, total - coalesce(delivery_fee, 0)), 2),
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

comment on function public.settle_delivery_cash_at_counter(uuid, text) is
  'سداد أوردر دليفري نقدي في المحل (العميل خد الأوردر): بيشيل رسوم التوصيل، بيدخل الفلوس الدرج، ومفيش طيار.';

revoke all on function public.hand_order_to_courier(uuid, uuid, numeric) from public;
grant execute on function public.hand_order_to_courier(uuid, uuid, numeric) to authenticated;
revoke all on function public.settle_delivery_cash_at_counter(uuid, text) from public;
grant execute on function public.settle_delivery_cash_at_counter(uuid, text) to authenticated;

commit;
