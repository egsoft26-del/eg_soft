-- ============================================================================
-- 43) التسليم للطيار في محل مش شغّال بشاشة المطبخ
--
-- التريجر كان بيرفض تسليم أي أوردر للطيار لو مفيش أقسام تجهيز متسجلة على أصنافه،
-- وده حال أي محل مابيستخدمش شاشة المطبخ: التسليم كان بيقف برسالة «مينفعش تسليم
-- الأوردر للطيار قبل ما كل أقسام التجهيز تسلّم الأصناف» — والواجهة كانت بتوريها
-- كـ«تعذر إتمام العملية». القاعدة بقت: الشرط بيتطبق بس لو فيه أقسام تجهيز.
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

    -- شرط أقسام التجهيز بيتطبق بس على الأوردر اللي فيه أقسام تجهيز فعلًا.
    -- محل مش شغّال بشاشة المطبخ (مفيش kds_partition_id على الأصناف) كان بيتقفل
    -- عليه التسليم للطيار خالص، وده اللي كان بيوقفه.
    IF new.kds_completed_at IS NULL AND EXISTS (
      SELECT 1 FROM public.order_items
      WHERE order_id = new.id AND kds_partition_id IS NOT NULL
    ) AND EXISTS (
      SELECT 1 FROM public.order_items
      WHERE order_id = new.id
        AND kds_partition_id IS NOT NULL
        AND kds_status IS DISTINCT FROM 'delivered'
    ) THEN
      RAISE EXCEPTION 'مينفعش تسليم الأوردر للطيار قبل ما كل أقسام التجهيز تسلّم الأصناف';
    END IF;
  END IF;

  RETURN new;
END;
$$;

commit;
