-- Preserve every missing recipe ingredient as a separate exclusion target.
-- This prevents multiple shortages that share an inventory item from collapsing into one row.
CREATE OR REPLACE FUNCTION public.apply_order_recipe_stock(p_order_id uuid, p_order_item_ids uuid[], p_exclusions jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
 v_oi record;
 v_line record;
 v_lock record;
 v_order_number bigint;
 v_recipe_id uuid;
 v_req numeric;
 v_key text;
 v_avail numeric;
 v_requirements jsonb:='{}'::jsonb;
 v_missing jsonb:='[]'::jsonb;
 v_exclusions jsonb:=coalesce(p_exclusions,'[]'::jsonb);
 v_processed integer:=0;
begin
 perform 1 from public.orders where id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select order_number into v_order_number from public.orders where id=p_order_id;

 for v_lock in
  select distinct ii.id
  from public.inventory_items ii
  join public.menu_ingredients mi on mi.inventory_item_id=ii.id
  join public.recipe_items ritem on ritem.menu_ingredient_id=mi.id
  join public.recipes r on r.id=ritem.recipe_id and r.is_active
  join public.order_items oitem on oitem.product_id=r.product_id and (r.variant_id is null or r.variant_id=oitem.variant_id)
  where oitem.order_id=p_order_id and oitem.id=any(p_order_item_ids)
  order by ii.id
 loop
  perform 1 from public.inventory_items where id=v_lock.id for update;
 end loop;

 for v_oi in
  select oi.*
  from public.order_items oi
  where oi.order_id=p_order_id
    and oi.id=any(p_order_item_ids)
    and not exists(select 1 from public.order_item_stock_processing sp where sp.order_item_id=oi.id)
  order by oi.created_at,oi.id
 loop
  v_recipe_id:=null;
  select r.id into v_recipe_id
  from public.recipes r
  where r.product_id=v_oi.product_id
    and r.variant_id is not distinct from v_oi.variant_id
    and r.is_active
  limit 1;
  if v_recipe_id is null and v_oi.variant_id is not null then
   select r.id into v_recipe_id
   from public.recipes r
   where r.product_id=v_oi.product_id and r.variant_id is null and r.is_active
   limit 1;
  end if;
  if v_recipe_id is null then continue; end if;

  for v_line in
   select ri.menu_ingredient_id,mi.name ingredient_name,mi.inventory_item_id,
          ii.name stock_name,ii.base_unit stock_unit,ri.quantity,ri.unit
   from public.recipe_items ri
   join public.menu_ingredients mi on mi.id=ri.menu_ingredient_id
   left join public.inventory_items ii on ii.id=mi.inventory_item_id
   where ri.recipe_id=v_recipe_id
  loop
   if exists(
    select 1 from jsonb_array_elements(v_exclusions) e
    where e->>'product_id'=v_oi.product_id::text
      and coalesce(e->>'variant_id','')=coalesce(v_oi.variant_id::text,'')
      and e->>'menu_ingredient_id'=v_line.menu_ingredient_id::text
   ) then continue; end if;

   v_req:=public.recipe_quantity_in_stock_unit(v_line.quantity::numeric*v_oi.quantity,v_line.unit,v_line.stock_unit);
   if v_line.inventory_item_id is null or v_req is null then
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
     'product_id',v_oi.product_id,'variant_id',v_oi.variant_id,
     'menu_ingredient_id',v_line.menu_ingredient_id,
     'ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,
     'reason',case when v_line.inventory_item_id is null then 'not_linked' else 'unit_mismatch' end
    ));
   else
    v_key:=v_line.inventory_item_id::text;
    v_requirements:=jsonb_set(v_requirements,array[v_key],
      to_jsonb(coalesce((v_requirements->>v_key)::numeric,0)+v_req),true);
   end if;
  end loop;
 end loop;

 for v_key in select jsonb_object_keys(v_requirements)
 loop
  select coalesce(sum(sm.quantity_delta),0) into v_avail
  from public.stock_movements sm
  where sm.inventory_item_id=v_key::uuid;

  if v_avail < (v_requirements->>v_key)::numeric then
   for v_line in
    select
     oi.product_id,
     oi.variant_id,
     ri.menu_ingredient_id,
     mi.name as ingredient_name,
     ii.name as stock_name,
     ii.base_unit as stock_unit,
     sum(public.recipe_quantity_in_stock_unit(ri.quantity::numeric*oi.quantity,ri.unit,ii.base_unit)) as line_required
    from public.order_items oi
    join lateral (
     select r.id
     from public.recipes r
     where r.product_id=oi.product_id
       and r.is_active
       and (
        r.variant_id is not distinct from oi.variant_id
        or (
         oi.variant_id is not null
         and r.variant_id is null
         and not exists(
          select 1 from public.recipes exact_recipe
          where exact_recipe.product_id=oi.product_id
            and exact_recipe.variant_id=oi.variant_id
            and exact_recipe.is_active
         )
        )
       )
     order by (r.variant_id is null)
     limit 1
    ) chosen_recipe on true
    join public.recipe_items ri on ri.recipe_id=chosen_recipe.id
    join public.menu_ingredients mi on mi.id=ri.menu_ingredient_id
    join public.inventory_items ii on ii.id=mi.inventory_item_id
    where oi.order_id=p_order_id
      and oi.id=any(p_order_item_ids)
      and ii.id=v_key::uuid
      and not exists(select 1 from public.order_item_stock_processing sp where sp.order_item_id=oi.id)
      and not exists(
       select 1 from jsonb_array_elements(v_exclusions) e
       where e->>'product_id'=oi.product_id::text
         and coalesce(e->>'variant_id','')=coalesce(oi.variant_id::text,'')
         and e->>'menu_ingredient_id'=ri.menu_ingredient_id::text
      )
    group by oi.product_id,oi.variant_id,ri.menu_ingredient_id,mi.name,ii.name,ii.base_unit
    order by oi.product_id,oi.variant_id,ri.menu_ingredient_id
   loop
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
     'product_id',v_line.product_id,
     'variant_id',v_line.variant_id,
     'menu_ingredient_id',v_line.menu_ingredient_id,
     'ingredient_name',v_line.ingredient_name,
     'stock_name',v_line.stock_name,
     'required',v_line.line_required,
     'total_required',v_line.line_required,
     'available',v_avail,
     'unit',v_line.stock_unit,
     'reason','insufficient'
    ));
   end loop;
  end if;
 end loop;

 if jsonb_array_length(v_missing)>0 then
  return jsonb_build_object('ok',false,'needs_confirmation',true,'missing',v_missing);
 end if;

 for v_oi in
  select oi.*
  from public.order_items oi
  where oi.order_id=p_order_id
    and oi.id=any(p_order_item_ids)
    and not exists(select 1 from public.order_item_stock_processing sp where sp.order_item_id=oi.id)
  order by oi.created_at,oi.id
 loop
  v_recipe_id:=null;
  select r.id into v_recipe_id
  from public.recipes r
  where r.product_id=v_oi.product_id
    and r.variant_id is not distinct from v_oi.variant_id
    and r.is_active
  limit 1;
  if v_recipe_id is null and v_oi.variant_id is not null then
   select r.id into v_recipe_id
   from public.recipes r
   where r.product_id=v_oi.product_id and r.variant_id is null and r.is_active
   limit 1;
  end if;

  if v_recipe_id is not null then
   for v_line in
    select mi.inventory_item_id,
           sum(public.recipe_quantity_in_stock_unit(ri.quantity::numeric*v_oi.quantity,ri.unit,ii.base_unit)) total_required
    from public.recipe_items ri
    join public.menu_ingredients mi on mi.id=ri.menu_ingredient_id
    join public.inventory_items ii on ii.id=mi.inventory_item_id
    where ri.recipe_id=v_recipe_id
      and not exists(
       select 1 from jsonb_array_elements(v_exclusions) e
       where e->>'product_id'=v_oi.product_id::text
         and coalesce(e->>'variant_id','')=coalesce(v_oi.variant_id::text,'')
         and e->>'menu_ingredient_id'=ri.menu_ingredient_id::text
      )
    group by mi.inventory_item_id
   loop
    insert into public.stock_movements(inventory_item_id,movement_type,quantity_delta,reference_type,reference_id,notes)
    values(v_line.inventory_item_id,'sale',-v_line.total_required,'order_item_recipe',v_oi.id,
      'خصم خامات وصفة من الأوردر رقم '||coalesce(v_order_number::text,p_order_id::text))
    on conflict (reference_id,inventory_item_id)
    where reference_type='order_item_recipe' and reference_id is not null
    do nothing;
   end loop;
  end if;

  insert into public.order_item_stock_processing(order_item_id,exclusions)
  values(v_oi.id,v_exclusions);
  v_processed:=v_processed+1;
 end loop;

 return jsonb_build_object('ok',true,'processed_items',v_processed,'excluded',v_exclusions);
end
$function$;
