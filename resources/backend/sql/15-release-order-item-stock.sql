-- ============================================================
-- 15-release-order-item-stock.sql
-- إرجاع خامات الوصفة لما الكاشير يشيل صنف من الأوردر أو يقلل كميته.
-- الشاشة بتنادي الدالة دي قبل الحذف أو التقليل، لأن الخصم متسجل على سطر الصنف،
-- ولازم السطر يفضل موجود لحد ما الإرجاع يتم.
--
-- المنطق ماشي عكس apply_order_recipe_stock بالظبط:
--   • الخصم بيتسجل حركة مخزون واحدة لكل خامة على سطر الصنف (reference_type
--     'order_item_recipe'، وreference_id = سطر الصنف)، ومفيش عمود رصيد في
--     inventory_items: الرصيد هو مجموع حركات المخزون.
--   • الإرجاع حركة مخزون عكسية (movement_type 'return') بنفس الطريقة، فمفيش رقم
--     بيتكتب في مكان تاني ومفيش مصدرين للحقيقة.
--   • بنرجّع نسبة اللي اتشال من كمية السطر من الخصم اللي لسه على الصنف، مش من
--     الوصفة الحالية: لو الوصفة اتعدلت بعد البيع، الإرجاع بيفضل على اللي اتخصم فعلًا.
--   • لو الوصفة اتخصمت مرتين على نفس السطر (نداء مكرر)، الخصم متسجل مرة واحدة
--     (unique index على سطر الصنف والخامة)، فالإرجاع برضه بيحصل مرة واحدة.
--   • سطر order_item_stock_processing بيفضل زي ما هو: هو اللي بيمنع خصم تاني
--     لنفس السطر، ومجموع الحركات هو اللي بيقول فاضل كام متخصوم.
-- الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

create or replace function public.release_order_item_stock(
  p_order_item_id uuid,
  p_removed_qty numeric,
  p_original_qty numeric
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_oi record;
  v_lock record;
  v_line record;
  v_ratio numeric;
  v_order_number bigint;
  v_net numeric;
  v_qty numeric;
  v_items jsonb := '[]'::jsonb;
begin
  if p_order_item_id is null then
    raise exception 'لازم سطر الصنف اللي بيتشال';
  end if;

  -- كمية صفر أو سالبة معناها مفيش حاجة تتشال، ومفيش حاجة ترجع للمخزن.
  if p_removed_qty is null or p_removed_qty <= 0 then
    return jsonb_build_object('ok', true, 'returned_items', 0, 'items', v_items);
  end if;

  if p_original_qty is null or p_original_qty <= 0 then
    raise exception 'كمية الصنف الأصلية لازم تكون أكبر من صفر';
  end if;

  -- نسبة اللي اتشال من كمية السطر وقت الحذف.
  v_ratio := least(1::numeric, p_removed_qty / p_original_qty);

  select oi.id, oi.order_id, o.order_number
    into v_oi
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  where oi.id = p_order_item_id
  for update of oi;

  if not found then
    raise exception 'الصنف مش موجود في الأوردر، مفيش حاجة ترجع للمخزن';
  end if;

  -- نفس ترتيب أقفال apply_order_recipe_stock: خامات السطر بالترتيب، عشان اتنين
  -- بيعدلوا على نفس الأوردر ما يستنوش على بعض للأبد.
  for v_lock in
    select distinct sm.inventory_item_id as id
    from public.stock_movements sm
    where sm.reference_id = p_order_item_id
      and sm.reference_type in ('order_item_recipe', 'order_item_return')
    order by 1
  loop
    perform 1 from public.inventory_items where id = v_lock.id for update;
  end loop;

  -- الخصم اللي لسه على الصنف: مجموع حركات الخصم والإرجاع عليه بالسالب.
  for v_line in
    select sm.inventory_item_id, sum(sm.quantity_delta) as net_delta
    from public.stock_movements sm
    where sm.reference_id = p_order_item_id
      and sm.reference_type in ('order_item_recipe', 'order_item_return')
    group by sm.inventory_item_id
    order by 1
  loop
    v_net := -v_line.net_delta;
    if v_net is null or v_net <= 0 then
      continue;
    end if;

    v_qty := round(v_net * v_ratio, 3);
    -- عمرنا ما بنرجّع أكتر من اللي متخصوم فعلًا.
    if v_qty > v_net then
      v_qty := v_net;
    end if;
    if v_qty <= 0 then
      continue;
    end if;

    insert into public.stock_movements(
      inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes
    ) values (
      v_line.inventory_item_id, 'return', v_qty, 'order_item_return', p_order_item_id,
      'إرجاع خامات وصفة من الأوردر رقم ' || coalesce(v_order_number::text, v_oi.order_id::text)
    );

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'inventory_item_id', v_line.inventory_item_id,
      'quantity', v_qty
    ));
  end loop;

  return jsonb_build_object('ok', true, 'returned_items', jsonb_array_length(v_items), 'items', v_items);
end;
$$;

comment on function public.release_order_item_stock(uuid, numeric, numeric) is
  'إرجاع خامات الوصفة لما سطر صنف يتشال أو كميته تقل: حركة مخزون عكسية بنسبة اللي اتشال من الخصم اللي لسه على السطر.';

commit;
