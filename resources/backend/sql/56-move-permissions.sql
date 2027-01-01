-- ============================================================================
-- 56) صلاحية مستقلة لكل حركة في الدليفري والخصم
--
--   orders.handover        تسليم أوردر لطيار
--   orders.switch_driver   تحويل أوردر من طيار لطيار تاني
--   orders.discount.clear  إلغاء خصم مسجل على أوردر
--   orders.settle_counter  سداد أوردر دليفري نقدي في المحل
--
-- كل صلاحية بتتفتح للمستخدمين الحاليين اللي معاهم الصلاحية القديمة المكافئة.
-- ============================================================================
set search_path to public, extensions;

begin;

-- أي نسخة قديمة من الدوال دي بتتشال الأول (كان فيه نسختين لسداد الدليفري فبقى النداء ملخبط)
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('settle_delivery_cash_at_counter','reassign_order_driver','hand_order_to_courier','clear_order_discount')
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;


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
  if not private.has_any_app_permission(array['orders.handover','orders.assign_driver','pos.all']::text[]) then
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
  if not private.has_any_app_permission(array['orders.discount.clear','orders.discount','pos.all']::text[]) then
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

create or replace function public.reassign_order_driver(p_order_id uuid, p_driver_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_day text;
  v_paid numeric;
begin
  if not private.has_any_app_permission(array['orders.switch_driver','orders.assign_driver','pos.all']::text[]) then
    raise exception 'مش مسموح بتحويل الأوردر لطيار تاني';
  end if;
  if p_driver_id is null then
    raise exception 'اختار الطيار الجديد';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if v_order.order_type <> 'delivery' then raise exception 'الأوردر ده مش دليفري'; end if;
  if v_order.status in ('paid','cancelled','cancel_pending_review') then
    raise exception 'مينفعش تحوّل أوردر مقفول أو ملغي أو عليه طلب إلغاء';
  end if;
  if v_order.delivery_driver_id = p_driver_id then return v_order; end if;

  select status into v_day from public.business_days where id = v_order.business_day_id;
  if v_day is distinct from 'open' then
    raise exception 'اليوم مقفول، مفيش تحويل بين الطيارين بعد الإقفال';
  end if;

  if not exists (
    select 1 from public.employee_driver_assignment_directory d where d.id = p_driver_id
  ) then
    raise exception 'الطيار الجديد مش موجود في قايمة الطيارين';
  end if;

  select coalesce(sum(amount), 0) into v_paid
  from public.order_payments
  where order_id = p_order_id and payment_method = 'driver_commission';
  if v_paid > 0 then
    raise exception 'عمولة الطيار اتدفعت خلاص على الأوردر ده، مفيش تحويل بعد كده';
  end if;

  -- العلامة دي بتسمح للتريجر بالتحويل من جوه الدالة بس، ومابتفضلش بعد النداء.
  perform set_config('egsoft.allow_driver_reassign', 'on', true);
  update public.orders
     set delivery_driver_id = p_driver_id,
         delivery_driver_received_at = case when delivery_driver_received then now() else delivery_driver_received_at end,
         updated_at = now()
   where id = p_order_id
   returning * into v_order;
  perform set_config('egsoft.allow_driver_reassign', 'off', true);
  return v_order;
end;
$$;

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
  if not private.has_any_app_permission(array['orders.settle_counter','orders.pay','pos.all']::text[]) then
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

do $$
declare
  v_map text[][] := array[
    ['orders.handover', 'orders.assign_driver'],
    ['orders.switch_driver', 'orders.assign_driver'],
    ['orders.discount.clear', 'orders.discount'],
    ['orders.settle_counter', 'orders.pay'],
    ['orders.move_items', 'orders.transfer'],
    ['orders.move_order', 'orders.transfer'],
    ['orders.merge_tables', 'orders.transfer'],
    ['orders.add_to_table', 'orders.create']
  ];
  v_pair text[];
begin
  foreach v_pair slice 1 in array v_map loop
    insert into public.app_user_permissions (user_id, permission_key)
    select p.user_id, v_pair[1]
    from public.app_user_permissions p
    join public.app_users u on u.id = p.user_id
    where p.permission_key = v_pair[2] and u.is_active
      and not exists (select 1 from public.app_user_permissions q where q.user_id = p.user_id and q.permission_key = v_pair[1]);
    insert into public.app_user_permissions (user_id, permission_key)
    select u.id, v_pair[1] from public.app_users u
    where u.is_owner
      and not exists (select 1 from public.app_user_permissions q where q.user_id = u.id and q.permission_key = v_pair[1]);
  end loop;
end $$;

commit;
