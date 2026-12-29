-- ============================================================
-- 21-one-material-list.sql
-- خامة واحدة بس: المخزن والمنيو بيقروا من نفس القائمة.
--
-- اللي كان: جدولين للخامات — inventory_items في المخزن، وmenu_ingredients في
-- إدارة المنيو — ومفيش بينهم أي ربط إلا «ربط يدوي» اختياري في شاشة الوصفات.
-- وصفة فيها خامة مش مربوطة كانت بتتخطى وقت الخصم من غير ما حد يعرف.
--
-- اللي بقى: مصدر واحد للحقيقة هو inventory_items.
--   • used_in_recipes = true  → الخامة بتظهر في قائمة خامات المنيو وتصلح لوصفة.
--   • used_in_recipes = false → خامة مخزن بس (أكواب، منظفات، سبراي) وبتفضل في
--     المخزن زي ما هي، ومش بتظهر في قائمة الوصفات أصلًا.
--   • recipe_items بقى بيشاور على inventory_items مباشرة، فكل سطر وصفة لازم
--     يشاور على خامة موجودة فعلًا في المخزن (مفتاح أجنبي، مش اتفاق).
--
-- الترحيل:
--   • كل خامة كانت في menu_ingredients بتتحول لخامة مخزن: لو فيه خامة مخزن
--     بنفس الاسم بتتربط بيها، ولو مفيش بتتعمل جديدة — مفيش خامة بتضيع.
--   • لو أكتر من خامة منيو طلعت على نفس خامة المخزن (أو نفس الاسم اتكرر)،
--     السطور بتتدمج في سطر واحد لكل خامة في الوصفة، والدمج بيتسجل في
--     material_merge_log عشان الشاشة تقول له إيه اللي اتدمج.
--   • الخامات اللي وصفاتها موجودة بتتعلّم used_in_recipes = true، والباقي
--     بيفضل مخزن بس: أكواب المنظفات مش هتدخل المنيو لوحدها.
--
-- الملف آمن لو اشتغل أكتر من مرة، ومضاف في REPAIR_MIGRATIONS عشان الأجهزة
-- اللي عدّت النسخة القديمة تاخد الترحيل مع أول تشغيل بعد التحديث.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) علم «تستخدم في الوصفات» ----------
alter table public.inventory_items
  add column if not exists used_in_recipes boolean not null default false;

comment on column public.inventory_items.used_in_recipes is
  'الخامة دي بتدخل وصفات المنيو؟ اللي true بس هي اللي بتظهر في قائمة خامات المنيو وفي اختيار خامات الوصفة. المخزن ممكن يشيل خامات مش بتدخل وصفات خالص (أكواب، منظفات) ودي بتفضل false.';

-- ---------- 2) سجل الدمج ----------
create table if not exists public.material_merge_log (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  merged_name text not null,
  kept_name text not null,
  recipe_lines integer not null default 0,
  created_at timestamp with time zone not null default now()
);

comment on table public.material_merge_log is
  'كل مرة خامتين من خامات المنيو بيتحولوا لخامة مخزن واحدة وقت توحيد القايمة، بيتسجل سطر هنا عشان الشاشة تقول للمالك إيه اللي اتدمج.';

alter table public.material_merge_log enable row level security;

drop policy if exists "active app users only" on public.material_merge_log;
create policy "active app users only" on public.material_merge_log as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "egsoft_permission_select" on public.material_merge_log;
create policy "egsoft_permission_select" on public.material_merge_log as restrictive for select to authenticated
  using (private.has_any_app_permission(array['menu.view','menu.ingredients.view','menu.ingredients.manage','inventory.view','inventory.items.manage']::text[]));

drop policy if exists "egsoft_permission_insert" on public.material_merge_log;
create policy "egsoft_permission_insert" on public.material_merge_log as restrictive for insert to authenticated
  with check (private.has_any_app_permission(array['menu.ingredients.manage','inventory.items.manage']::text[]));

grant select, insert on public.material_merge_log to authenticated;

-- ---------- 3) كل خامة منيو ليها خامة مخزن ----------
-- الاسم بيتقارن بعد تقليم المسافات وتوحيد الحروف الصغيرة، لأن نفس الخامة كانت
-- بتتكتب «موتزاريلا» و« موتزاريلا » في المكانين.
do $$
declare
  v_ing record;
  v_item uuid;
  v_name text;
  v_unit text;
begin
  if to_regclass('public.menu_ingredients') is null then
    return;
  end if;

  for v_ing in
    select * from public.menu_ingredients order by created_at, id
  loop
    v_name := btrim(regexp_replace(coalesce(v_ing.name, ''), '\s+', ' ', 'g'));
    if v_name = '' then
      continue;
    end if;
    v_unit := nullif(btrim(coalesce(v_ing.base_unit, '')), '');
    v_item := null;

    -- مربوط بصنف مخزن موجود؟
    if v_ing.inventory_item_id is not null then
      select id into v_item from public.inventory_items where id = v_ing.inventory_item_id;
    end if;

    -- نفس الاسم في المخزن؟
    if v_item is null then
      select id into v_item
      from public.inventory_items
      where restaurant_id = v_ing.restaurant_id
        and lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = lower(v_name)
      order by created_at, id
      limit 1;
    end if;

    -- مفيش: بتتعمل خامة مخزن جديدة بنفس الاسم والوحدة
    if v_item is null then
      insert into public.inventory_items (restaurant_id, name, base_unit, reorder_level, is_active, notes, used_in_recipes)
      values (v_ing.restaurant_id, v_name, coalesce(v_unit, 'جرام'), 0, v_ing.is_active, 'خامة وصفة اتوحّدت مع المخزن', true)
      returning id into v_item;
    end if;

    update public.menu_ingredients
       set inventory_item_id = v_item
     where id = v_ing.id
       and inventory_item_id is distinct from v_item;
  end loop;
end
$$;

-- ---------- 4) سطور الوصفات بتشاور على خامة المخزن ----------
alter table public.recipe_items
  add column if not exists inventory_item_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'recipe_items_inventory_item_id_fkey'
      and conrelid = 'public.recipe_items'::regclass
  ) then
    alter table public.recipe_items
      add constraint recipe_items_inventory_item_id_fkey
      foreign key (inventory_item_id) references public.inventory_items(id) on delete restrict;
  end if;
end
$$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'recipe_items' and column_name = 'menu_ingredient_id'
  ) then
    execute 'update public.recipe_items ri
                set inventory_item_id = mi.inventory_item_id
               from public.menu_ingredients mi
              where mi.id = ri.menu_ingredient_id
                and ri.inventory_item_id is null';
  end if;
end
$$;

-- ---------- 5) دمج السطور المكررة لنفس الخامة في نفس الوصفة ----------
-- لو خامتين منيو اتحولوا لنفس خامة المخزن، الوصفة كان ممكن يبقى فيها سطرين
-- لنفس الخامة. بنجمعهم في سطر واحد: نفس الوحدة → جمع الكميات، وحدات مختلفة →
-- تحويل لوحدة المخزن، ولو التحويل مش ممكن بنسيب أول سطر والدمج بيتسجل.
do $$
declare
  v_group record;
  v_keep record;
  v_lines integer;
  v_units integer;
  v_total numeric;
  v_converted numeric;
  v_base text;
  v_item_name text;
  v_restaurant uuid;
  v_all boolean;
  v_line record;
begin
  for v_group in
    select recipe_id, inventory_item_id
    from public.recipe_items
    where inventory_item_id is not null
    group by recipe_id, inventory_item_id
    having count(*) > 1
  loop
    select * into v_keep
    from public.recipe_items
    where recipe_id = v_group.recipe_id and inventory_item_id = v_group.inventory_item_id
    order by sort_order, created_at, id
    limit 1;

    select count(*), count(distinct unit) into v_lines, v_units
    from public.recipe_items
    where recipe_id = v_group.recipe_id and inventory_item_id = v_group.inventory_item_id;

    select base_unit, name, restaurant_id into v_base, v_item_name, v_restaurant
    from public.inventory_items where id = v_group.inventory_item_id;

    if v_units = 1 then
      select sum(quantity) into v_total
      from public.recipe_items
      where recipe_id = v_group.recipe_id and inventory_item_id = v_group.inventory_item_id;
    else
      v_total := 0;
      v_all := true;
      for v_line in
        select quantity, unit from public.recipe_items
        where recipe_id = v_group.recipe_id and inventory_item_id = v_group.inventory_item_id
      loop
        v_converted := public.recipe_quantity_in_stock_unit(v_line.quantity, v_line.unit, v_base);
        if v_converted is null then
          v_all := false;
          exit;
        end if;
        v_total := v_total + v_converted;
      end loop;
      if v_all then
        v_base := v_base;
      else
        v_total := v_keep.quantity;
        v_base := v_keep.unit;
      end if;
    end if;

    update public.recipe_items
       set quantity = v_total,
           unit = case when v_units = 1 then v_keep.unit else v_base end,
           updated_at = now()
     where id = v_keep.id;

    delete from public.recipe_items
     where recipe_id = v_group.recipe_id
       and inventory_item_id = v_group.inventory_item_id
       and id <> v_keep.id;

    insert into public.material_merge_log (restaurant_id, merged_name, kept_name, recipe_lines)
    values (v_restaurant, v_item_name, v_item_name, v_lines);
  end loop;
end
$$;

-- ---------- 6) القيود والفهارس الجديدة ----------
alter table public.recipe_items drop constraint if exists recipe_items_recipe_id_menu_ingredient_id_key;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'recipe_items_recipe_id_inventory_item_id_key'
      and conrelid = 'public.recipe_items'::regclass
  ) then
    alter table public.recipe_items
      add constraint recipe_items_recipe_id_inventory_item_id_key unique (recipe_id, inventory_item_id);
  end if;
end
$$;

create index if not exists recipe_items_inventory_item_idx
  on public.recipe_items (inventory_item_id);

-- كل سطر وصفة لازم يشاور على خامة، ومفيش سطر بلا خامة.
do $$
begin
  if exists (select 1 from public.recipe_items where inventory_item_id is null) then
    raise exception 'فيه سطور وصفات من غير خامة مخزن بعد التوحيد — الترحيل اتحبس بدل ما يمسح سطر.';
  end if;
  alter table public.recipe_items alter column inventory_item_id set not null;
end
$$;

-- الخامات اللي وصفاتها موجودة بس هي اللي بتظهر في المنيو.
update public.inventory_items ii
   set used_in_recipes = true, updated_at = now()
 where ii.used_in_recipes is distinct from true
   and exists (select 1 from public.recipe_items ri where ri.inventory_item_id = ii.id);

-- ---------- 7) حارس: مينفعش أخلي خامة مستخدمة في وصفة «مخزن بس» ----------
create or replace function public.guard_inventory_item_recipe_flag() returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if coalesce(new.used_in_recipes, false) = false and coalesce(old.used_in_recipes, false) = true then
    if exists (select 1 from public.recipe_items ri where ri.inventory_item_id = new.id) then
      raise exception 'الخامة «%» داخلة في وصفة. شيلها من الوصفة الأول، وبعدها تقدر تخليها للمخزن بس.', new.name;
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists inventory_items_guard_recipe_flag on public.inventory_items;
create trigger inventory_items_guard_recipe_flag
  before update of used_in_recipes on public.inventory_items
  for each row execute function public.guard_inventory_item_recipe_flag();

-- ---------- 8) العمود القديم والجدول القديم ----------
alter table public.recipe_items drop column if exists menu_ingredient_id;

drop table if exists public.menu_ingredients cascade;

-- ---------- 9) خصم خامات الأوردر من القايمة الواحدة ----------
-- نفس منطق apply_order_recipe_stock القديم بالحرف، بس من غير الجدول القديم:
-- الخامة بقت inventory_items مباشرة، فمفيش «خامة مش مربوطة» تتخطى في صمت.
CREATE OR REPLACE FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb" DEFAULT '[]'::jsonb) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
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
  join public.recipe_items ritem on ritem.inventory_item_id=ii.id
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
   select ri.inventory_item_id,ii.name ingredient_name,
          ii.name stock_name,ii.base_unit stock_unit,ri.quantity,ri.unit
   from public.recipe_items ri
   join public.inventory_items ii on ii.id=ri.inventory_item_id
   where ri.recipe_id=v_recipe_id
  loop
   if exists(
    select 1 from jsonb_array_elements(v_exclusions) e
    where e->>'product_id'=v_oi.product_id::text
      and coalesce(e->>'variant_id','')=coalesce(v_oi.variant_id::text,'')
      and e->>'inventory_item_id'=v_line.inventory_item_id::text
   ) then continue; end if;

   v_req:=public.recipe_quantity_in_stock_unit(v_line.quantity::numeric*v_oi.quantity,v_line.unit,v_line.stock_unit);
   if v_req is null then
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
     'product_id',v_oi.product_id,'variant_id',v_oi.variant_id,
     'inventory_item_id',v_line.inventory_item_id,
     'ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,
     'reason','unit_mismatch'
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
     ri.inventory_item_id,
     ii.name as ingredient_name,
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
    join public.inventory_items ii on ii.id=ri.inventory_item_id
    where oi.order_id=p_order_id
      and oi.id=any(p_order_item_ids)
      and ii.id=v_key::uuid
      and not exists(select 1 from public.order_item_stock_processing sp where sp.order_item_id=oi.id)
      and not exists(
       select 1 from jsonb_array_elements(v_exclusions) e
       where e->>'product_id'=oi.product_id::text
         and coalesce(e->>'variant_id','')=coalesce(oi.variant_id::text,'')
         and e->>'inventory_item_id'=ri.inventory_item_id::text
      )
    group by oi.product_id,oi.variant_id,ri.inventory_item_id,ii.name,ii.base_unit
    order by oi.product_id,oi.variant_id,ri.inventory_item_id
   loop
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object(
     'product_id',v_line.product_id,
     'variant_id',v_line.variant_id,
     'inventory_item_id',v_line.inventory_item_id,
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
    select ri.inventory_item_id,
           sum(public.recipe_quantity_in_stock_unit(ri.quantity::numeric*v_oi.quantity,ri.unit,ii.base_unit)) total_required
    from public.recipe_items ri
    join public.inventory_items ii on ii.id=ri.inventory_item_id
    where ri.recipe_id=v_recipe_id
      and not exists(
       select 1 from jsonb_array_elements(v_exclusions) e
       where e->>'product_id'=v_oi.product_id::text
         and coalesce(e->>'variant_id','')=coalesce(v_oi.variant_id::text,'')
         and e->>'inventory_item_id'=ri.inventory_item_id::text
      )
    group by ri.inventory_item_id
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

 return jsonb_build_object('ok',true,'needs_confirmation',false,'processed',v_processed,'missing','[]'::jsonb);
end $$;

-- ---------- 10) معاينة النواقص من القايمة الواحدة ----------
CREATE OR REPLACE FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare x jsonb; v_line record; v_recipe_id uuid; v_req numeric; v_key text; v_usage jsonb:='[]'::jsonb; v_use jsonb;
 v_requirements jsonb:='{}'::jsonb; v_missing jsonb:='[]'::jsonb; v_avail numeric;
begin
 for x in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
  v_recipe_id:=null;
  select r.id into v_recipe_id from public.recipes r where r.product_id=(x->>'product_id')::uuid and r.variant_id is not distinct from nullif(x->>'variant_id','')::uuid and r.is_active limit 1;
  if v_recipe_id is null and nullif(x->>'variant_id','') is not null then select r.id into v_recipe_id from public.recipes r where r.product_id=(x->>'product_id')::uuid and r.variant_id is null and r.is_active limit 1; end if;
  if v_recipe_id is null then continue; end if;
  for v_line in
   select ri.inventory_item_id,ii.name ingredient_name,ii.name stock_name,ii.base_unit stock_unit,ri.quantity,ri.unit
   from public.recipe_items ri join public.inventory_items ii on ii.id=ri.inventory_item_id where ri.recipe_id=v_recipe_id
  loop
   v_req:=public.recipe_quantity_in_stock_unit(v_line.quantity::numeric*(x->>'quantity')::numeric,v_line.unit,v_line.stock_unit);
   if v_req is null then
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object('product_id',x->>'product_id','variant_id',x->>'variant_id','inventory_item_id',v_line.inventory_item_id,'ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,'required',v_line.quantity::numeric*(x->>'quantity')::numeric,'unit',v_line.unit,'available',0,'reason','unit_mismatch'));
   else
    v_key:=v_line.inventory_item_id::text;
    v_requirements:=jsonb_set(v_requirements,array[v_key],to_jsonb(coalesce((v_requirements->>v_key)::numeric,0)+v_req),true);
    v_usage:=v_usage||jsonb_build_array(jsonb_build_object('inventory_item_id',v_key,'product_id',x->>'product_id','variant_id',x->>'variant_id','ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,'required',v_req,'unit',v_line.stock_unit));
   end if;
  end loop;
 end loop;
 for v_key in select jsonb_object_keys(v_requirements) loop
  select coalesce(sum(sm.quantity_delta),0) into v_avail from public.stock_movements sm where sm.inventory_item_id=v_key::uuid;
  if v_avail < (v_requirements->>v_key)::numeric then
   for v_use in select value from jsonb_array_elements(v_usage) where value->>'inventory_item_id'=v_key loop
    v_missing:=v_missing||jsonb_build_array(v_use||jsonb_build_object('available',v_avail,'total_required',(v_requirements->>v_key)::numeric,'reason','insufficient'));
   end loop;
  end if;
 end loop;
 return jsonb_build_object('ok',jsonb_array_length(v_missing)=0,'missing',v_missing);
end $$;

commit;

notify pgrst, 'reload schema';
