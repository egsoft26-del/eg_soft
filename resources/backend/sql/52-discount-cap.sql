-- ============================================================================
-- 52) الخصم مايعديش قيمة الأوردر — في القاعدة نفسها
--
-- 1) دالة التسليم للطيار بترفض خصم أكبر من (الأصناف + رسوم التوصيل).
-- 2) قيد على جدول الأوردرات بيمنع أي خصم أكبر من (الأصناف + التوصيل + الخدمة + الضريبة
--    + الواي فاي) مهما كان الطريق اللي الخصم جه منه: الشاشة، المنيو، QR، أو أي نداء مباشر.
--    القيد بيتضاف NOT VALID الأول عشان الأوردرات القديمة ما تمنعش الترحيل، وبعدين
--    بيتحقق لو البيانات القديمة سليمة.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.hand_order_to_courier(
  p_order_id uuid,
  p_driver_id uuid,
  p_delivery_fee numeric default null,
  p_discount numeric default null,
  p_device_id text default null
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
  -- الخصم مايعديش قيمة الأوردر: الأصناف + رسوم التوصيل. القاعدة بترفض بنفسها، مش الشاشة بس.
  if v_discount > round(coalesce(v_order.subtotal,0) + v_fee, 2) then
    raise exception 'الخصم أكبر من قيمة الأوردر: الأقصى % جنيه', round(coalesce(v_order.subtotal,0) + v_fee, 2);
  end if;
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
         handed_over_by_user_id = auth.uid(),
         handed_over_by_device_id = nullif(btrim(coalesce(p_device_id, '')), ''),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;
  perform set_config('egsoft.allow_driver_reassign', 'off', true);
  return v_order;
end;
$$;

-- قيد عام على أي خصم في أي مسار
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_discount_within_gross' and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders add constraint orders_discount_within_gross
      check (
        coalesce(discount,0) >= 0
        and coalesce(discount,0) <= coalesce(subtotal,0) + coalesce(delivery_fee,0)
            + coalesce(service_amount,0) + coalesce(tax_amount,0) + coalesce(wifi_amount,0) + 0.01
      ) not valid;
  end if;
end $$;

do $$
begin
  begin
    alter table public.orders validate constraint orders_discount_within_gross;
  exception when others then
    raise notice 'القيد اتضاف على الجديد بس: فيه أوردرات قديمة بخصم أكبر من قيمتها';
  end;
end $$;

commit;
