-- ============================================================================
-- 57) تثبيت إزالة شرط أقسام التجهيز من تريجر تسليم الطيار
--
-- السبب: 08-shop-screens.sql كان بيتنفذ مع كل تشغيل (REPAIR_MIGRATIONS) وبيرجّع
-- نسخة قديمة من prevent_delivery_driver_reassignment فيها شرط «كل أقسام التجهيز
-- تسلّم الأصناف»، فبيمسح 44-handover-anytime.sql. الملف 08 اتصلّح، والملف ده
-- بيعيد تثبيت النسخة الصح على أي قاعدة اتشغّلت عليها النسخة القديمة.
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
