-- ============================================================================
-- 39) تحويل أوردر من طيار لطيار تاني
--
-- قبل كده: أول ما الأوردر يتسجل «خرج مع الطيار»، التريجر كان بيمنع تغيير الطيار
-- خالص. صاحب المحل عايز يحوّل الأوردر من طيار لطيار تاني (مثال: كان على عمر وراح
-- لتامر)، والفلوس والعمولة تتحرك مع الأوردر للطيار الجديد.
--
-- القواعد:
--   • التحويل مسموح والأوردر لسه مفتوح (مش مقفول ولا ملغي ولا عليه طلب إلغاء).
--   • عمولة الطيار لو اتدفعت خلاص (سطر payment_method = 'driver_commission')
--     مفيش تحويل، عشان الفلوس خرجت بالفعل.
--   • لو الأوردر كان خرج مع الطيار القديم، وقت التسليم بيتختم من جديد على وقت
--     التحويل، فالسطر بيقول الحقيقة: مين أخده وامتى.
--   • التريجر بيتخطى التحويل ده بس، من خلال علامة داخلية الدالة هي اللي بتحطها.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.prevent_delivery_driver_reassignment() returns "trigger"
    language "plpgsql"
    set "search_path" to 'public'
    as $$
DECLARE
  v_day_status text;
BEGIN
  IF old.delivery_driver_received IS TRUE THEN
    SELECT status INTO v_day_status
    FROM public.business_days
    WHERE id = old.business_day_id;

    IF v_day_status = 'open'
       AND coalesce(current_setting('egsoft.allow_driver_reassign', true), 'off') <> 'on'
       AND (
         new.delivery_driver_received IS DISTINCT FROM TRUE
         OR new.delivery_driver_id IS DISTINCT FROM old.delivery_driver_id
       ) THEN
      RAISE EXCEPTION 'الأوردر خرج بالفعل مع الطيار الحالي، ولا يمكن تسليمه لطيار آخر';
    END IF;
  END IF;

  IF new.delivery_driver_received IS TRUE
     AND (new.delivery_driver_id IS NULL OR new.order_type <> 'delivery') THEN
    RAISE EXCEPTION 'لازم تحدد طيار لأوردر دليفري قبل تسجيل استلامه';
  END IF;

  IF new.delivery_driver_received IS TRUE AND old.delivery_driver_received IS DISTINCT FROM TRUE THEN
    IF new.status IN ('paid','cancelled','cancel_pending_review') THEN
      RAISE EXCEPTION 'لا يمكن تسليم أوردر مقفول أو ملغي أو عليه طلب إلغاء للطيار';
    END IF;

    IF new.kds_completed_at IS NULL AND (
      NOT EXISTS (
        SELECT 1 FROM public.order_items
        WHERE order_id = new.id AND kds_partition_id IS NOT NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.order_items
        WHERE order_id = new.id
          AND kds_partition_id IS NOT NULL
          AND kds_status IS DISTINCT FROM 'delivered'
      )
    ) THEN
      RAISE EXCEPTION 'مينفعش تسليم الأوردر للطيار قبل ما كل أقسام التجهيز تسلّم الأصناف';
    END IF;
  END IF;

  RETURN new;
END;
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
  if not private.has_any_app_permission(array['orders.assign_driver','orders.edit']::text[]) then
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

comment on function public.reassign_order_driver(uuid, uuid) is
  'تحويل أوردر دليفري من طيار لطيار تاني قبل السداد وقبل دفع عمولة الطيار. الفلوس والعمولة بتمشي مع الأوردر.';

revoke all on function public.reassign_order_driver(uuid, uuid) from public;
grant execute on function public.reassign_order_driver(uuid, uuid) to authenticated;

commit;
