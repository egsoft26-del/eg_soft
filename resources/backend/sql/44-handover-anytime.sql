-- ============================================================================
-- 44) التسليم للطيار قرار الكاشير، من غير شرط أقسام التجهيز
--
-- القرار النهائي: الكاشير يسلّم الأوردر للطيار في أي لحظة — سواء المطبخ خلّص
-- الأصناف أو لسه، وسواء المحل فيه أقسام تجهيز أصلًا أو لأ. شرط «كل أقسام التجهيز
-- تسلّم الأول» اتشال من التريجر خالص.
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

  END IF;

  RETURN new;
END;
$$;

commit;
