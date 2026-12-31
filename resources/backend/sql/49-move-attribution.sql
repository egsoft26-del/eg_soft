-- ============================================================================
-- 49) نسبة التسليم وإلغاء الخصم لمين وعلى أي جهاز
--
-- كل حركة بتلمس فلوس لازم تتسجل على اللي عملها: التسليم للطيار بيتختم باسم
-- المستخدم والجهاز اللي سلّم، وإلغاء الخصم باسم المستخدم والجهاز اللي لغاه.
-- ده بيمنع إن جهاز يسلّم والفلوس تتحسب على جهاز تاني، أو يظهر اسم مستخدم
-- على شغل حد تاني.
-- ============================================================================
set search_path to public, extensions;

begin;

alter table public.orders add column if not exists handed_over_by_user_id uuid;
alter table public.orders add column if not exists handed_over_by_device_id text;
alter table public.orders add column if not exists discount_cleared_by_user_id uuid;
alter table public.orders add column if not exists discount_cleared_by_device_id text;

drop function if exists public.hand_order_to_courier(uuid, uuid, numeric, numeric);
drop function if exists public.clear_order_discount(uuid);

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

comment on function public.hand_order_to_courier(uuid, uuid, numeric, numeric, text) is
  'تسليم أوردر دليفري لطيار: رسوم التوصيل والخصم على الأوردر (بالفرق)، وقت التسليم، وعمولة الطيار من نسبته، وبختم اللي سلّم وعلى أي جهاز.';

revoke all on function public.hand_order_to_courier(uuid, uuid, numeric, numeric, text) from public;
grant execute on function public.hand_order_to_courier(uuid, uuid, numeric, numeric, text) to authenticated;

-- إلغاء الخصم: نفس القواعد، وختم اللي لغاه والجهاز
create or replace function public.clear_order_discount(p_order_id uuid, p_device_id text default null)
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

  update public.orders
     set discount = 0,
         total = v_gross,
         discount_cleared_by_user_id = auth.uid(),
         discount_cleared_by_device_id = nullif(btrim(coalesce(p_device_id, '')), ''),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;
  return v_order;
end;
$$;

comment on function public.clear_order_discount(uuid, text) is
  'إلغاء الخصم المسجل على أوردر لسه متحسمش، وبختم اللي لغاه وعلى أي جهاز.';

revoke all on function public.clear_order_discount(uuid, text) from public;
grant execute on function public.clear_order_discount(uuid, text) to authenticated;

commit;
