-- المشتريات: نفس أمر الشراء بيفرّق بين خامة وغير خامة.
--
-- خامة (kind = 'raw'): الكميات بتتحرك على رصيد الخامة في المخزن وقت الاستلام، زي ما كان بالظبط.
-- غير خامة (kind = 'other'): بتتسجل مصروف بس، مفيش أي حركة مخزون، والبند بيتكتب بحرية
--   (اسم + وحدة) من غير ما يتربط بصنف مخزن.
--
-- الأوامر القديمة كلها كانت وارد مخزن، فالافتراضي 'raw' معناها إن مفيش أي بيانات قديمة
-- اتغير معناها ولا محتاجة ترحيل.
ALTER TABLE public.purchase_orders ADD COLUMN IF NOT EXISTS kind text DEFAULT 'raw' NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_kind_check') THEN
    ALTER TABLE public.purchase_orders
      ADD CONSTRAINT purchase_orders_kind_check CHECK (kind IN ('raw', 'other'));
  END IF;
END $$;

-- البند ممكن يكون خامة موجودة، أو بند حر (أسطوانة غاز، قلم...) بيتكتب باسمه ووحدته.
ALTER TABLE public.purchase_order_items ALTER COLUMN inventory_item_id DROP NOT NULL;
ALTER TABLE public.purchase_order_items ADD COLUMN IF NOT EXISTS item_name text;
ALTER TABLE public.purchase_order_items ADD COLUMN IF NOT EXISTS unit text;

CREATE OR REPLACE FUNCTION "public"."receive_purchase_order"("p_order_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_order public.purchase_orders%rowtype;
begin
  select * into v_order
  from public.purchase_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'سجل الوارد غير موجود';
  end if;
  if v_order.status <> 'draft' then
    raise exception 'تم تسجيل هذا الوارد للمخزن بالفعل';
  end if;
  if not exists (select 1 from public.purchase_order_items where purchase_order_id = p_order_id) then
    raise exception 'سجل الوارد لا يحتوي على أصناف';
  end if;

  -- غير الخامة مصروف بس: مفيش أي حركة مخزون، بنعلّم الاستلام وبنقفل.
  if coalesce(v_order.kind, 'raw') = 'raw' then
    insert into public.stock_movements
      (inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes)
    select
      poi.inventory_item_id, 'purchase', poi.quantity, 'purchase_order', p_order_id,
      'وارد مخزن - ' || v_order.order_date::text
    from public.purchase_order_items poi
    where poi.purchase_order_id = p_order_id
      and poi.inventory_item_id is not null;
  end if;

  update public.purchase_orders
  set status = 'received', received_at = now(), updated_at = now()
  where id = p_order_id;
end;
$$;
