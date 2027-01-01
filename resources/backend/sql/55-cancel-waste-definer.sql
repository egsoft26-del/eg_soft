-- ============================================================================
-- 55) حرق الخامة عند إلغاء الأوردر كان بيتعدّل صفر صف في صمت
--
-- الدالة بتحدّث حركة المخزون من «مصروف لصنف» لـ«هالك» لما المسؤول يقرر إن الصنف
-- اتحرق. التحديث ده كان بيتنفذ بمستخدم الكاشير، وRLS على stock_movements بتمنع
-- التعديل إلا بصلاحية inventory.waste.manage، فالتحديث كان بيمسك صفر صف بدون أي
-- خطأ: الخامة تفضل مسجلة مصروف عادي والهالك مايتسجلش.
-- الحل: الدالة بقت SECURITY DEFINER (بصلاحية المالك) وبتفحص صلاحية الإلغاء بنفسها.
-- ============================================================================
set search_path to public, extensions;

begin;

drop function if exists public.cancel_hall_order_with_stock(uuid, jsonb, text);

CREATE OR REPLACE FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_order public.orders%rowtype;
  v_item record;
  v_returned integer := 0;
  v_wasted integer := 0;
  v_missing integer := 0;
  v_item_count integer;
  v_decision_count integer;
BEGIN
  -- الدالة بتشتغل بصلاحية المالك لأنها بتعدّل حركة مخزون (تحويل المصروف لهالك)،
  -- وRLS على stock_movements بيمنع التعديل لأي مستخدم مش عنده صلاحية الهالك —
  -- وكانت بتعدّل صفر صف في صمت، فالحرق مايتسجلش. الصلاحية هنا صريحة بدلها.
  IF NOT private.has_any_app_permission(array['orders.cancel','pos.all']::text[]) THEN
    RAISE EXCEPTION 'مش مسموح بإلغاء الأوردر';
  END IF;
  IF nullif(btrim(p_cancel_reason), '') IS NULL THEN
    RAISE EXCEPTION 'اكتب سبب إلغاء الأوردر';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الأوردر غير موجود'; END IF;
  IF v_order.status = 'cancelled' THEN RAISE EXCEPTION 'الأوردر ملغي بالفعل'; END IF;
  IF v_order.status = 'paid' THEN RAISE EXCEPTION 'لا يمكن إلغاء أوردر مقفول من زر إلغاء الطلب'; END IF;
  IF coalesce(v_order.cancel_review_status, '') NOT IN ('awaiting_response','pending_review') THEN
    RAISE EXCEPTION 'لا يوجد طلب إلغاء نشط للمراجعة';
  END IF;
  IF jsonb_typeof(coalesce(p_item_decisions,'null'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'حدد حالة الخامات لكل صنف في الأوردر';
  END IF;

  SELECT count(*) INTO v_item_count FROM public.order_items WHERE order_id = p_order_id;
  SELECT count(*) INTO v_decision_count FROM jsonb_array_elements(p_item_decisions);
  IF v_item_count <> v_decision_count THEN
    RAISE EXCEPTION 'لازم تحدد حرق أو لم تحرق لكل صنف في الأوردر';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_item_decisions) d
    WHERE nullif(d->>'order_item_id','') IS NULL
       OR coalesce(d->>'burn','') NOT IN ('true','false')
  ) THEN RAISE EXCEPTION 'اختيار حالة الخامة غير صحيح'; END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_item_decisions) d
    LEFT JOIN public.order_items oi
      ON oi.id = (d->>'order_item_id')::uuid AND oi.order_id = p_order_id
    WHERE oi.id IS NULL
  ) THEN RAISE EXCEPTION 'يوجد صنف لا يتبع هذا الأوردر'; END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_item_decisions) d
    JOIN public.order_items oi ON oi.id = (d->>'order_item_id')::uuid AND oi.order_id = p_order_id
    WHERE oi.cancel_burned IS DISTINCT FROM (d->>'burn')::boolean
  ) THEN RAISE EXCEPTION 'لازم المسؤول يسجل حالة كل صنف من شاشة المراجعة أولاً'; END IF;

  FOR v_item IN
    SELECT oi.id, oi.product_name, oi.quantity, coalesce((d->>'burn')::boolean,false) AS burn
    FROM public.order_items oi
    JOIN jsonb_array_elements(p_item_decisions) d ON oi.id = (d->>'order_item_id')::uuid
    WHERE oi.order_id = p_order_id
    ORDER BY oi.created_at, oi.id
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.stock_movements sm
      WHERE sm.reference_id = v_item.id AND sm.reference_type = 'order_item_recipe'
    ) THEN
      IF v_item.burn THEN
        UPDATE public.stock_movements
        SET movement_type = 'waste',
            reference_type = 'order_cancel_waste',
            notes = 'هالك إلغاء أوردر SH' || v_order.invoice_number::text || ' - ' || v_item.product_name
        WHERE reference_id = v_item.id AND reference_type = 'order_item_recipe';
        v_wasted := v_wasted + 1;
      ELSE
        INSERT INTO public.stock_movements (
          inventory_item_id, movement_type, quantity_delta,
          reference_type, reference_id, notes, business_day_id
        )
        SELECT sm.inventory_item_id, 'adjustment', abs(sm.quantity_delta),
               'order_cancel_return', v_item.id,
               'إرجاع خامات صنف ' || v_item.product_name || ' بسبب إلغاء الأوردر SH' || v_order.invoice_number::text,
               sm.business_day_id
        FROM public.stock_movements sm
        WHERE sm.reference_id = v_item.id AND sm.reference_type = 'order_item_recipe'
        ON CONFLICT DO NOTHING;
        v_returned := v_returned + 1;
      END IF;
    ELSE
      v_missing := v_missing + 1;
    END IF;
  END LOOP;

  UPDATE public.orders
  SET status = 'cancelled', cancel_reason = btrim(p_cancel_reason), updated_at = now()
  WHERE id = p_order_id;

  RETURN jsonb_build_object('ok', true, 'returned_items', v_returned, 'wasted_items', v_wasted, 'without_stock_deduction', v_missing);
END;
$$;

revoke all on function public.cancel_hall_order_with_stock(uuid, jsonb, text) from public;
grant execute on function public.cancel_hall_order_with_stock(uuid, jsonb, text) to authenticated;

commit;
