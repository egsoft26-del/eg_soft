-- ============================================================
-- 08-shop-screens.sql
-- شاشات المحل بقت تتقفل وتتفتح من الإعدادات بمفتاح واحد:
--   • مفتاح واحد للمحل كله: مقفول = شاشة المطبخ (KDS) والريسيبشن والمخزن بيتقفلوا مع بعض،
--     ومفتوح = بيرجعوا كلهم. الكاشير مش منهم، شغال دايمًا.
--   • التخزين على 3 أعمدة في صف المطعم (المفتاح الواحد بيكتبهم كلهم بنفس القيمة)،
--     فكل أجهزة المحل (الرئيسي والفرعي) بتقرا نفس القيمة، وأي جهاز لسه بيقرا الأعمدة
--     لوحده بيلاقيها متفقة.
--   • الافتراضي «مفتوحة»، فالمحل اللي مش بيلمس الإعداد مابيتغيّرش عنده أي حاجة.
--   • الشاشات مقفولة معناها إن مفيش حاجة تستنى تأكيد المطبخ: تسليم الأوردر للطيار
--     بقى مش بيتشرط عليه تسليم الأقسام.
-- الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

alter table public.restaurants add column if not exists kitchen_screen_enabled boolean not null default true;
alter table public.restaurants add column if not exists reception_screen_enabled boolean not null default true;
alter table public.restaurants add column if not exists inventory_enabled boolean not null default true;

comment on column public.restaurants.kitchen_screen_enabled is 'شاشة المطبخ (أقسام التحضير) مفتوحة في المحل ده. مقفولة = مفيش انتظار لتأكيد المطبخ.';
comment on column public.restaurants.reception_screen_enabled is 'شاشة الريسيبشن (استلام الأوردرات الجاهزة) مفتوحة في المحل ده.';
comment on column public.restaurants.inventory_enabled is 'المخزن مفتوح في المحل ده. مقفول = مفيش خصم خامات ولا تحذير أرصدة وقت الأوردر.';

-- نفس دالة تسليم الأوردر للطيار، بس بشرط المطبخ: لو الشاشة مقفولة مفيش حاجة توقف التسليم.
CREATE OR REPLACE FUNCTION "public"."prevent_delivery_driver_reassignment"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_day_status text;
  v_screens_on boolean;
BEGIN
  IF old.delivery_driver_received IS TRUE THEN
    SELECT status INTO v_day_status
    FROM public.business_days
    WHERE id = old.business_day_id;

    IF v_day_status = 'open' AND (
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

    -- شاشات المحل مقفولة: مفيش أقسام تحضير مستنية تسليم، فالأوردر بيمشي من الكاشير.
    -- المفتاح واحد بيكتب التلات أعمدة مع بعض، فالمحل مفتوح بس لما التلاتة مفتوحين.
    SELECT coalesce(r.kitchen_screen_enabled, true)
       AND coalesce(r.reception_screen_enabled, true)
       AND coalesce(r.inventory_enabled, true)
      INTO v_screens_on
    FROM public.restaurants r
    WHERE r.id = new.restaurant_id;

    IF coalesce(v_screens_on, true) AND new.kds_completed_at IS NULL AND (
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


ALTER FUNCTION "public"."prevent_delivery_driver_reassignment"() OWNER TO "postgres";

commit;
