-- ============================================================================
-- طلبيات التوريد حاجة، والمشتريات حاجة تانية
--
-- اللي كان: الاتنين في جدول واحد (purchase_orders) مع مفتاح «خامة / غير خامة»،
-- فطلبية التوريد اللي بتيجي من مخزن المحل (من غير أي فلوس) كانت بتتعامل زي المشترى.
--
-- اللي بقى:
--   • purchase_orders / purchase_order_items = طلبيات التوريد بس: اسم الخامة
--     والوحدة والكمية، وبتدخل المخزن على طول، ومفيش فلوس ولا درج.
--   • purchases / purchase_lines = المشتريات اللي بتتدفع فلوس: البيان والمبلغ،
--     و«مدفوع من الدرج» بيتخصم من المتوقع في الدرج آخر اليوم.
--       - خامة: بتتحرك في المخزن (سطور بالصنف والكمية وسعر الوحدة).
--       - غير خامة: مصروف بس، مفيش أي حركة مخزن.
--
-- كل اللي اتسجل قبل كده بيفضل مكانه: طلبيات التوريد زي ما هي، وأي طلبية كان
-- فيها سعر أو كانت «غير خامة» بتتحول لمشترى في الجدول الجديد (legacy_order_id
-- بيمنع التكرار لو الملف اشتغل أكتر من مرة).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.purchases (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id    uuid NOT NULL,
  branch_id        uuid,
  business_day_id  uuid,
  purchase_date    date NOT NULL DEFAULT CURRENT_DATE,
  kind             text NOT NULL DEFAULT 'other',
  description      text,
  supplier         text,
  amount           numeric(12,2) NOT NULL DEFAULT 0,
  paid_from_drawer boolean NOT NULL DEFAULT true,
  notes            text,
  created_by       text,
  legacy_order_id  uuid UNIQUE,
  created_at       timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT purchases_kind_check CHECK (kind IN ('raw', 'other')),
  CONSTRAINT purchases_amount_check CHECK (amount >= 0)
);

CREATE TABLE IF NOT EXISTS public.purchase_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id       uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id),
  quantity          numeric(14,3) NOT NULL,
  unit_cost         numeric(14,2) NOT NULL DEFAULT 0,
  created_at        timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT purchase_lines_quantity_check CHECK (quantity > 0),
  CONSTRAINT purchase_lines_unit_cost_check CHECK (unit_cost >= 0)
);

CREATE INDEX IF NOT EXISTS purchases_day_idx ON public.purchases (restaurant_id, purchase_date);
CREATE INDEX IF NOT EXISTS purchase_lines_purchase_idx ON public.purchase_lines (purchase_id);

ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "active app users only" ON public.purchases;
CREATE POLICY "active app users only" ON public.purchases AS RESTRICTIVE TO "authenticated"
  USING (public.is_active_app_user()) WITH CHECK (public.is_active_app_user());

DROP POLICY IF EXISTS "active app users only" ON public.purchase_lines;
CREATE POLICY "active app users only" ON public.purchase_lines AS RESTRICTIVE TO "authenticated"
  USING (public.is_active_app_user()) WITH CHECK (public.is_active_app_user());

DROP POLICY IF EXISTS "authenticated purchase access" ON public.purchases;
CREATE POLICY "authenticated purchase access" ON public.purchases TO "authenticated" USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "authenticated purchase line access" ON public.purchase_lines;
CREATE POLICY "authenticated purchase line access" ON public.purchase_lines TO "authenticated" USING (true) WITH CHECK (true);

-- صلاحيات الشاشة: نفس مفاتيح المشتريات اللي كانت على الطلبيات.
DROP POLICY IF EXISTS "egsoft_permission_select" ON public.purchases;
CREATE POLICY "egsoft_permission_select" ON public.purchases AS RESTRICTIVE FOR SELECT TO "authenticated"
  USING (private.has_any_app_permission(ARRAY['inventory.view','inventory.print','inventory.purchases.view','inventory.purchases.create','inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_select" ON public.purchase_lines;
CREATE POLICY "egsoft_permission_select" ON public.purchase_lines AS RESTRICTIVE FOR SELECT TO "authenticated"
  USING (private.has_any_app_permission(ARRAY['inventory.view','inventory.print','inventory.purchases.view','inventory.purchases.create','inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_insert" ON public.purchases;
CREATE POLICY "egsoft_permission_insert" ON public.purchases AS RESTRICTIVE FOR INSERT TO "authenticated"
  WITH CHECK (private.has_any_app_permission(ARRAY['inventory.purchases.create','inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_insert" ON public.purchase_lines;
CREATE POLICY "egsoft_permission_insert" ON public.purchase_lines AS RESTRICTIVE FOR INSERT TO "authenticated"
  WITH CHECK (private.has_any_app_permission(ARRAY['inventory.purchases.create','inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_update" ON public.purchases;
CREATE POLICY "egsoft_permission_update" ON public.purchases AS RESTRICTIVE FOR UPDATE TO "authenticated"
  USING (private.has_any_app_permission(ARRAY['inventory.purchases.manage']::text[]))
  WITH CHECK (private.has_any_app_permission(ARRAY['inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_delete" ON public.purchases;
CREATE POLICY "egsoft_permission_delete" ON public.purchases AS RESTRICTIVE FOR DELETE TO "authenticated"
  USING (private.has_any_app_permission(ARRAY['inventory.purchases.cancel','inventory.purchases.manage']::text[]));

DROP POLICY IF EXISTS "egsoft_permission_delete" ON public.purchase_lines;
CREATE POLICY "egsoft_permission_delete" ON public.purchase_lines AS RESTRICTIVE FOR DELETE TO "authenticated"
  USING (private.has_any_app_permission(ARRAY['inventory.purchases.cancel','inventory.purchases.manage']::text[]));

-- ----------------------------------------------------------------------------
-- تسجيل مشترى في خطوة واحدة: السجل + السطور + حركة المخزون لو خامة.
-- المبلغ بيتجمع من السطور لو خامة، وبيتاخد زي ما هو لو مصروف.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_purchase(
  p_restaurant_id    uuid,
  p_purchase_date    date,
  p_kind             text,
  p_description      text DEFAULT NULL,
  p_supplier         text DEFAULT NULL,
  p_amount           numeric DEFAULT 0,
  p_paid_from_drawer boolean DEFAULT true,
  p_notes            text DEFAULT NULL,
  p_lines            jsonb DEFAULT '[]'::jsonb,
  p_branch_id        uuid DEFAULT NULL,
  p_business_day_id  uuid DEFAULT NULL,
  p_created_by       text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_id     uuid;
  v_kind   text := lower(coalesce(trim(p_kind), ''));
  v_lines  jsonb := coalesce(p_lines, '[]'::jsonb);
  v_amount numeric := 0;
  v_line   jsonb;
BEGIN
  IF p_restaurant_id IS NULL THEN
    RAISE EXCEPTION 'المحل غير محدد';
  END IF;
  IF v_kind NOT IN ('raw', 'other') THEN
    RAISE EXCEPTION 'نوع المشترى غير صحيح';
  END IF;

  IF v_kind = 'raw' THEN
    IF jsonb_array_length(v_lines) = 0 THEN
      RAISE EXCEPTION 'المشترى الخامة لازم يكون فيه صنف واحد على الأقل';
    END IF;
    SELECT coalesce(sum((line->>'quantity')::numeric * coalesce((line->>'unit_cost')::numeric, 0)), 0)
    INTO v_amount
    FROM jsonb_array_elements(v_lines) AS line;
  ELSE
    v_amount := round(coalesce(p_amount, 0), 2);
    IF v_amount <= 0 THEN
      RAISE EXCEPTION 'اكتب مبلغ المشترى';
    END IF;
  END IF;

  INSERT INTO public.purchases
    (restaurant_id, branch_id, business_day_id, purchase_date, kind, description, supplier,
     amount, paid_from_drawer, notes, created_by)
  VALUES
    (p_restaurant_id, p_branch_id, p_business_day_id, coalesce(p_purchase_date, CURRENT_DATE), v_kind,
     nullif(trim(coalesce(p_description, '')), ''), nullif(trim(coalesce(p_supplier, '')), ''),
     round(v_amount, 2), coalesce(p_paid_from_drawer, true),
     nullif(trim(coalesce(p_notes, '')), ''), p_created_by)
  RETURNING id INTO v_id;

  IF v_kind = 'raw' THEN
    FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines)
    LOOP
      IF coalesce((v_line->>'quantity')::numeric, 0) <= 0 THEN
        RAISE EXCEPTION 'كمية غير صحيحة في سطر مشترى';
      END IF;
      INSERT INTO public.purchase_lines (purchase_id, inventory_item_id, quantity, unit_cost)
      VALUES (v_id, (v_line->>'inventory_item_id')::uuid, (v_line->>'quantity')::numeric,
              coalesce((v_line->>'unit_cost')::numeric, 0));

      INSERT INTO public.stock_movements
        (inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes)
      VALUES ((v_line->>'inventory_item_id')::uuid, 'purchase', (v_line->>'quantity')::numeric,
              'purchase', v_id, 'مشترى خامة - ' || coalesce(p_purchase_date, CURRENT_DATE)::text);
    END LOOP;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_purchase(uuid, date, text, text, text, numeric, boolean, text, jsonb, uuid, uuid, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_purchase(uuid, date, text, text, text, numeric, boolean, text, jsonb, uuid, uuid, text) TO "authenticated";
GRANT ALL ON FUNCTION public.record_purchase(uuid, date, text, text, text, numeric, boolean, text, jsonb, uuid, uuid, text) TO "service_role";

-- ----------------------------------------------------------------------------
-- اللي اتسجل قبل كده بفلوس بيتحول لمشترى، والطلبيات من غير فلوس بتفضل طلبيات.
-- paid_from_drawer = false للسجلات القديمة: عشان حسابات الدرج اللي فاتت ما تتغيرش.
-- ----------------------------------------------------------------------------
INSERT INTO public.purchases
  (restaurant_id, branch_id, purchase_date, kind, description, amount, paid_from_drawer, notes, created_at, legacy_order_id)
SELECT
  po.restaurant_id,
  po.branch_id,
  po.order_date,
  CASE WHEN po.kind = 'other' THEN 'other' ELSE 'raw' END,
  coalesce(nullif(trim(po.notes), ''), CASE WHEN po.kind = 'other' THEN 'مشترى قديم' ELSE 'مشترى خامة قديم' END),
  round(coalesce(sum(coalesce(poi.quantity, 0) * coalesce(poi.unit_cost, 0)), 0), 2),
  false,
  'مرحّل من طلبيات التوريد',
  po.created_at,
  po.id
FROM public.purchase_orders po
LEFT JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
WHERE po.kind = 'other'
   OR EXISTS (SELECT 1 FROM public.purchase_order_items x WHERE x.purchase_order_id = po.id AND coalesce(x.unit_cost, 0) > 0)
GROUP BY po.id
ON CONFLICT (legacy_order_id) DO NOTHING;

-- سطور المشتريات الخام القديمة (اللي كان ليها سعر) عشان المخزون والتقارير تفضل مفهومة.
INSERT INTO public.purchase_lines (purchase_id, inventory_item_id, quantity, unit_cost)
SELECT p.id, poi.inventory_item_id, poi.quantity, coalesce(poi.unit_cost, 0)
FROM public.purchases p
JOIN public.purchase_order_items poi ON poi.purchase_order_id = p.legacy_order_id
WHERE p.legacy_order_id IS NOT NULL
  AND p.kind = 'raw'
  AND coalesce(poi.unit_cost, 0) > 0
  AND NOT EXISTS (SELECT 1 FROM public.purchase_lines l WHERE l.purchase_id = p.id);
