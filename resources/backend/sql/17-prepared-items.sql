-- ============================================================
-- 17-prepared-items.sql
-- الأصناف المحضّرة: صنف بيتعمل جوه المطبخ من خامات، وبيبقى ليه رصيد لوحده.
--
-- الفكرة زي ما صاحب المحل طلبها:
--   • الصنف المحضّر ليه وصفة: خامات وكميات داخلة، وكمية ناتجة واحدة.
--     مثال: 3 كيلو لبن + 1 كيلو كريمة = 6 كيلو صوص أبيض.
--   • لما تتحضّر دفعة، الخامات بتتخصم من المخزن والناتج بيتضاف للرصيد.
--   • بعد كده وصفة المنيو (المكرونة) بتشاور على «صوص أبيض» كخامة، فبيتهاكل
--     من رصيد الصوص الجاهز مش من اللبن والكريمة.
--
-- القرارات المهمة:
--   • مفيش عمود رصيد جديد: رصيد الصنف المحضّر هو مجموع حركات المخزن زي أي صنف
--     تاني، فمفيش مصدرين للحقيقة ومفيش رقم بيتكتب مرتين.
--   • حركة التحضير movement_type = 'preparation': سالبة للخامات (reference_type
--     'preparation_input') وموجبة للناتج ('preparation_output')، والـreference_id
--     هو رقم الدفعة، فالدفعة وتفاصيلها بيتربطوا ببعض من الحركة نفسها.
--   • الخامات الداخلة لازم تكون أصناف مخزن عادية مش أصناف محضّرة: مستوى واحد بس،
--     عشان مفيش دورة (صوص من صوص من صوص) ومفيش استنزاف لا نهائي وقت التحضير.
--   • حفظ الوصفة بيعمل/بيصلّح خامة المنيو اللي بنفس الاسم وبيوصلها بالصنف المحضّر،
--     عشان وصفة المنيو تلاقي «صوص أبيض» وتخصم من رصيده من غير خطوة يدوية زيادة.
--   • الصوص مش بيتحضّر لوحده وقت البيع: البيع بيخصم الصنف المحضّر زي ما هو،
--     والتحضير هو اللي بيستهلك اللبن والكريمة. كده دفعات المطبخ بتتفق مع الاستهلاك.
--
-- الملف آمن لو اشتغل أكتر من مرة، ومضاف في REPAIR_MIGRATIONS عشان الأجهزة اللي
-- عدّت النسخة القديمة تاخد الجداول والدوال مع أول تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) وصفة الصنف المحضّر ----------
create table if not exists public.prepared_item_recipes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  inventory_item_id uuid not null unique references public.inventory_items(id) on delete cascade,
  output_quantity numeric(14,3) not null,
  notes text,
  is_active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint prepared_item_recipes_output_quantity_check check (output_quantity > 0)
);

comment on table public.prepared_item_recipes is
  'وصفة صنف محضّر: كمية الناتج اللي بتطلع من مجموعة الخامات اللي في prepared_item_recipe_lines.';
comment on column public.prepared_item_recipes.output_quantity is
  'كمية الناتج بوحدة الصنف نفسه في المخزن (مثال: 6 كيلو صوص).';

create table if not exists public.prepared_item_recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.prepared_item_recipes(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete restrict,
  quantity numeric(14,3) not null,
  unit text not null,
  sort_order integer not null default 0,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint prepared_item_recipe_lines_quantity_check check (quantity > 0),
  constraint prepared_item_recipe_lines_unit_check check (length(btrim(unit)) > 0),
  constraint prepared_item_recipe_lines_unique_input unique (recipe_id, inventory_item_id)
);

comment on table public.prepared_item_recipe_lines is
  'خامات وصفة الصنف المحضّر: كل سطر صنف مخزن وكميته بوحدة السطر (بتتحول لوحدة المخزن وقت التحضير).';

-- ---------- 2) دفعات التحضير ----------
create table if not exists public.prepared_item_batches (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete restrict,
  output_quantity numeric(14,3) not null,
  business_day_id uuid references public.business_days(id),
  notes text,
  created_at timestamp with time zone not null default now(),
  constraint prepared_item_batches_output_quantity_check check (output_quantity > 0)
);

comment on table public.prepared_item_batches is
  'كل مرة اتحضّرت فيها دفعة: الناتج والملاحظات، وحركات المخزن بتشاور عليها بـreference_id.';

create index if not exists prepared_item_batches_item_idx
  on public.prepared_item_batches (inventory_item_id, created_at desc);
create index if not exists prepared_item_recipe_lines_recipe_idx
  on public.prepared_item_recipe_lines (recipe_id);

-- ---------- 3) نوع حركة جديد للمخزن ----------
alter table public.stock_movements drop constraint if exists stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check
  check (movement_type = any (array['purchase'::text, 'sale'::text, 'adjustment'::text, 'return'::text, 'waste'::text, 'preparation'::text]));

-- ---------- 4) تحديث وقت التعديل ----------
drop trigger if exists prepared_item_recipes_set_updated_at on public.prepared_item_recipes;
create trigger prepared_item_recipes_set_updated_at before update on public.prepared_item_recipes
  for each row execute function public.set_updated_at();
drop trigger if exists prepared_item_recipe_lines_set_updated_at on public.prepared_item_recipe_lines;
create trigger prepared_item_recipe_lines_set_updated_at before update on public.prepared_item_recipe_lines
  for each row execute function public.set_updated_at();

-- ---------- 5) الأمان: RLS زي جداول المخزن التانية ----------
alter table public.prepared_item_recipes enable row level security;
alter table public.prepared_item_recipe_lines enable row level security;
alter table public.prepared_item_batches enable row level security;

drop policy if exists "active app users only" on public.prepared_item_recipes;
create policy "active app users only" on public.prepared_item_recipes as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());
drop policy if exists "active app users only" on public.prepared_item_recipe_lines;
create policy "active app users only" on public.prepared_item_recipe_lines as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());
drop policy if exists "active app users only" on public.prepared_item_batches;
create policy "active app users only" on public.prepared_item_batches as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "authenticated prepared item access" on public.prepared_item_recipes;
create policy "authenticated prepared item access" on public.prepared_item_recipes to authenticated
  using (true) with check (true);
drop policy if exists "authenticated prepared item access" on public.prepared_item_recipe_lines;
create policy "authenticated prepared item access" on public.prepared_item_recipe_lines to authenticated
  using (true) with check (true);
drop policy if exists "authenticated prepared item access" on public.prepared_item_batches;
create policy "authenticated prepared item access" on public.prepared_item_batches to authenticated
  using (true) with check (true);

drop policy if exists "egsoft_permission_select" on public.prepared_item_recipes;
create policy "egsoft_permission_select" on public.prepared_item_recipes as restrictive for select to authenticated
  using (private.has_any_app_permission('{inventory.view,inventory.items.manage,inventory.movements.view,inventory.waste.manage,inventory.print,menu.recipes.manage,menu.recipes.view}'::text[]));
drop policy if exists "egsoft_permission_select" on public.prepared_item_recipe_lines;
create policy "egsoft_permission_select" on public.prepared_item_recipe_lines as restrictive for select to authenticated
  using (private.has_any_app_permission('{inventory.view,inventory.items.manage,inventory.movements.view,inventory.waste.manage,inventory.print,menu.recipes.manage,menu.recipes.view}'::text[]));
drop policy if exists "egsoft_permission_select" on public.prepared_item_batches;
create policy "egsoft_permission_select" on public.prepared_item_batches as restrictive for select to authenticated
  using (private.has_any_app_permission('{inventory.view,inventory.items.manage,inventory.movements.view,inventory.waste.manage,inventory.print}'::text[]));

drop policy if exists "egsoft_permission_insert" on public.prepared_item_recipes;
create policy "egsoft_permission_insert" on public.prepared_item_recipes as restrictive for insert to authenticated
  with check (private.has_any_app_permission('{inventory.items.manage}'::text[]));
drop policy if exists "egsoft_permission_insert" on public.prepared_item_recipe_lines;
create policy "egsoft_permission_insert" on public.prepared_item_recipe_lines as restrictive for insert to authenticated
  with check (private.has_any_app_permission('{inventory.items.manage}'::text[]));
drop policy if exists "egsoft_permission_update" on public.prepared_item_recipes;
create policy "egsoft_permission_update" on public.prepared_item_recipes as restrictive for update to authenticated
  using (private.has_any_app_permission('{inventory.items.manage}'::text[]))
  with check (private.has_any_app_permission('{inventory.items.manage}'::text[]));
drop policy if exists "egsoft_permission_update" on public.prepared_item_recipe_lines;
create policy "egsoft_permission_update" on public.prepared_item_recipe_lines as restrictive for update to authenticated
  using (private.has_any_app_permission('{inventory.items.manage}'::text[]))
  with check (private.has_any_app_permission('{inventory.items.manage}'::text[]));
drop policy if exists "egsoft_permission_delete" on public.prepared_item_recipes;
create policy "egsoft_permission_delete" on public.prepared_item_recipes as restrictive for delete to authenticated
  using (private.has_any_app_permission('{inventory.items.manage}'::text[]));
drop policy if exists "egsoft_permission_delete" on public.prepared_item_recipe_lines;
create policy "egsoft_permission_delete" on public.prepared_item_recipe_lines as restrictive for delete to authenticated
  using (private.has_any_app_permission('{inventory.items.manage}'::text[]));

-- ---------- 6) الصلاحيات ----------
-- 04-credentials.sql بيدّي egsoft_api صلاحيات على الجداول اللي موجودة وقت تشغيله،
-- والجداول دي بتتعمل بعده، فلازم نديها الصلاحيات هنا وإلا البرنامج نفسه مايشوفهاش.
grant select, insert, update, delete on table public.prepared_item_recipes to egsoft_api;
grant select, insert, update, delete on table public.prepared_item_recipe_lines to egsoft_api;
grant select, insert, update, delete on table public.prepared_item_batches to egsoft_api;
grant all on table public.prepared_item_recipes to authenticated;
grant all on table public.prepared_item_recipe_lines to authenticated;
grant all on table public.prepared_item_batches to authenticated;
grant all on table public.prepared_item_recipes to service_role;
grant all on table public.prepared_item_recipe_lines to service_role;
grant all on table public.prepared_item_batches to service_role;

-- ---------- 7) حفظ وصفة الصنف المحضّر ----------
-- الحفظ كله في دالة واحدة: التحقق من السطور ومسح القديم وكتابة الجديد في نفس المعاملة،
-- عشان وصفة ما تفضلش نص قديم ونص جديد لو النت قطع في النص.
create or replace function public.save_prepared_item_recipe(
  p_inventory_item_id uuid,
  p_output_quantity numeric,
  p_lines jsonb,
  p_notes text default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_item record;
  v_recipe_id uuid;
  v_line jsonb;
  v_input record;
  v_count integer := 0;
  v_seen uuid[] := '{}';
  v_ingredient_id uuid;
begin
  if p_inventory_item_id is null then
    raise exception 'لازم تحدد الصنف اللي بيتحضّر';
  end if;
  if p_output_quantity is null or p_output_quantity <= 0 then
    raise exception 'كمية الناتج لازم تكون أكبر من صفر';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'لازم تضيف خامة واحدة على الأقل للوصفة';
  end if;

  select id, restaurant_id, name, base_unit, is_active into v_item
  from public.inventory_items where id = p_inventory_item_id;
  if not found then
    raise exception 'الصنف مش موجود في المخزن';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    if coalesce(v_line->>'inventory_item_id', '') = '' then
      raise exception 'فيه سطر من غير خامة';
    end if;
    if (v_line->>'inventory_item_id')::uuid = p_inventory_item_id then
      raise exception 'الصنف مايتحضّرش من نفسه';
    end if;
    if (v_line->>'inventory_item_id')::uuid = any(v_seen) then
      raise exception 'الخامة مكررة في الوصفة؛ اجمع كميتها في سطر واحد';
    end if;
    if coalesce((v_line->>'quantity')::numeric, 0) <= 0 then
      raise exception 'كمية كل خامة لازم تكون أكبر من صفر';
    end if;
    if coalesce(btrim(v_line->>'unit'), '') = '' then
      raise exception 'لازم تحدد وحدة القياس لكل خامة';
    end if;

    select id, restaurant_id, name, is_active into v_input
    from public.inventory_items where id = (v_line->>'inventory_item_id')::uuid;
    if not found then
      raise exception 'خامة من الوصفة مش موجودة في المخزن';
    end if;
    if v_input.restaurant_id <> v_item.restaurant_id then
      raise exception 'خامة من الوصفة مش تابعة لنفس المطعم';
    end if;
    -- مستوى واحد بس: الصنف المحضّر بيتحضّر من خامات مخزن، مش من صنف محضّر تاني.
    if exists (select 1 from public.prepared_item_recipes r where r.inventory_item_id = v_input.id) then
      raise exception 'الصنف «%» محضّر هو كمان؛ الوصفة بتتكون من خامات مخزن مباشرة', v_input.name;
    end if;

    v_seen := array_append(v_seen, (v_line->>'inventory_item_id')::uuid);
    v_count := v_count + 1;
  end loop;

  insert into public.prepared_item_recipes (restaurant_id, inventory_item_id, output_quantity, notes, is_active)
  values (v_item.restaurant_id, p_inventory_item_id, p_output_quantity, nullif(btrim(coalesce(p_notes, '')), ''), true)
  on conflict (inventory_item_id) do update
    set output_quantity = excluded.output_quantity,
        notes = excluded.notes,
        is_active = true,
        updated_at = now()
  returning id into v_recipe_id;

  delete from public.prepared_item_recipe_lines where recipe_id = v_recipe_id;

  insert into public.prepared_item_recipe_lines (recipe_id, inventory_item_id, quantity, unit, sort_order)
  select v_recipe_id,
         (l->>'inventory_item_id')::uuid,
         (l->>'quantity')::numeric,
         btrim(l->>'unit'),
         (row_number() over ())::integer - 1
  from jsonb_array_elements(p_lines) l;

  -- خامة المنيو اللي بنفس اسم الصنف المحضّر: بنوصلها بالصنف عشان وصفة المنيو
  -- تخصم من رصيد الصوص الجاهز. لو فيه خامة بنفس الاسم من غير ربط بنربطها،
  -- ولو مربوطة بصنف تاني مابنلمسهاش وبنعمل خامة جديدة باسم الصنف.
  select id into v_ingredient_id
  from public.menu_ingredients
  where restaurant_id = v_item.restaurant_id
    and inventory_item_id = p_inventory_item_id
  limit 1;

  if v_ingredient_id is null then
    select id into v_ingredient_id
    from public.menu_ingredients
    where restaurant_id = v_item.restaurant_id
      and btrim(name) = btrim(v_item.name)
      and inventory_item_id is null
    limit 1;
    if v_ingredient_id is not null then
      update public.menu_ingredients set inventory_item_id = p_inventory_item_id, updated_at = now()
      where id = v_ingredient_id;
    end if;
  end if;

  if v_ingredient_id is null then
    insert into public.menu_ingredients (restaurant_id, name, base_unit, inventory_item_id, is_active)
    values (v_item.restaurant_id, btrim(v_item.name), v_item.base_unit, p_inventory_item_id, true)
    returning id into v_ingredient_id;
  end if;

  return jsonb_build_object('ok', true, 'recipe_id', v_recipe_id, 'lines', v_count,
                            'menu_ingredient_id', v_ingredient_id);
end;
$$;

comment on function public.save_prepared_item_recipe(uuid, numeric, jsonb, text) is
  'حفظ وصفة صنف محضّر: خامات وكميات داخلة وكمية ناتجة، مع ربط خامة المنيو اللي بنفس الاسم بالصنف.';

-- ---------- 8) تحضير دفعة ----------
-- الخصم والإضافة حركات مخزن، وبتتحقق من الرصيد الأول. لو خامة مش كفاية،
-- مفيش أي كتابة: الدالة بترجع needs_confirmation مع النواقص والشاشة بتقول للكاشير.
create or replace function public.prepare_inventory_batch(
  p_inventory_item_id uuid,
  p_batches numeric,
  p_notes text default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_recipe record;
  v_item record;
  v_line record;
  v_lock record;
  v_input_json jsonb;
  v_required numeric;
  v_available numeric;
  v_output numeric;
  v_batch_id uuid;
  v_missing jsonb := '[]'::jsonb;
  v_inputs jsonb := '[]'::jsonb;
  v_batch_label text;
begin
  if p_inventory_item_id is null then
    raise exception 'لازم تحدد الصنف المحضّر';
  end if;
  if p_batches is null or p_batches <= 0 then
    raise exception 'عدد الدفعات لازم يكون أكبر من صفر';
  end if;

  select r.id, r.output_quantity into v_recipe
  from public.prepared_item_recipes r
  where r.inventory_item_id = p_inventory_item_id and r.is_active;
  if not found then
    raise exception 'الصنف ده مفيش له وصفة تحضير محفوظة';
  end if;

  select id, restaurant_id, name, base_unit, is_active into v_item
  from public.inventory_items where id = p_inventory_item_id;
  if not found then
    raise exception 'الصنف المحضّر مش موجود في المخزن';
  end if;
  if not v_item.is_active then
    raise exception 'الصنف المحضّر متوقف؛ فعّله قبل التحضير';
  end if;

  v_output := round(v_recipe.output_quantity * p_batches, 3);
  if v_output <= 0 then
    raise exception 'كمية الناتج لازم تكون أكبر من صفر';
  end if;

  -- أقفال بترتيب ثابت: خامات الوصفة + الصنف الناتج، عشان اتنين يحضّروا في نفس
  -- الوقت ما يستنوش على بعض.
  for v_lock in
    select x.id from (
      select p_inventory_item_id as id
      union
      select l.inventory_item_id from public.prepared_item_recipe_lines l where l.recipe_id = v_recipe.id
    ) x
    order by x.id
  loop
    perform 1 from public.inventory_items where id = v_lock.id for update;
  end loop;

  for v_line in
    select l.inventory_item_id, l.quantity, l.unit, ii.name, ii.base_unit
    from public.prepared_item_recipe_lines l
    join public.inventory_items ii on ii.id = l.inventory_item_id
    where l.recipe_id = v_recipe.id
    order by l.sort_order, l.id
  loop
    v_required := public.recipe_quantity_in_stock_unit(v_line.quantity * p_batches, v_line.unit, v_line.base_unit);
    if v_required is null then
      raise exception 'وحدة «%» في الوصفة مش متوافقة مع وحدة المخزن (%)', v_line.name, v_line.base_unit;
    end if;
    v_required := round(v_required, 3);

    select coalesce(sum(sm.quantity_delta), 0) into v_available
    from public.stock_movements sm
    where sm.inventory_item_id = v_line.inventory_item_id;

    if v_available < v_required then
      v_missing := v_missing || jsonb_build_array(jsonb_build_object(
        'inventory_item_id', v_line.inventory_item_id,
        'name', v_line.name,
        'required', v_required,
        'available', v_available,
        'unit', v_line.base_unit
      ));
    end if;

    v_inputs := v_inputs || jsonb_build_array(jsonb_build_object(
      'inventory_item_id', v_line.inventory_item_id,
      'name', v_line.name,
      'quantity', v_required,
      'unit', v_line.base_unit,
      'available', v_available
    ));
  end loop;

  if jsonb_array_length(v_missing) > 0 then
    return jsonb_build_object(
      'ok', false, 'needs_confirmation', true,
      'missing', v_missing, 'inputs', v_inputs,
      'output_quantity', v_output, 'output_unit', v_item.base_unit
    );
  end if;

  insert into public.prepared_item_batches (restaurant_id, inventory_item_id, output_quantity, notes)
  values (v_item.restaurant_id, p_inventory_item_id, v_output, nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_batch_id;

  v_batch_label := 'تحضير ' || v_item.name || ' (' || trim(to_char(p_batches, 'FM999999990.###')) || ' دفعة)';

  for v_input_json in select value from jsonb_array_elements(v_inputs)
  loop
    insert into public.stock_movements (inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes)
    values ((v_input_json->>'inventory_item_id')::uuid, 'preparation',
            -((v_input_json->>'quantity')::numeric), 'preparation_input', v_batch_id,
            v_batch_label || ' — خامة مصروفة');
  end loop;

  insert into public.stock_movements (inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes)
  values (p_inventory_item_id, 'preparation', v_output, 'preparation_output', v_batch_id,
          v_batch_label || ' — ناتج جاهز للمخزن');

  return jsonb_build_object(
    'ok', true, 'batch_id', v_batch_id,
    'output_quantity', v_output, 'output_unit', v_item.base_unit,
    'inputs', v_inputs
  );
end;
$$;

comment on function public.prepare_inventory_batch(uuid, numeric, text) is
  'تحضير دفعة من صنف محضّر: خصم الخامات من المخزن وإضافة الناتج، بحركات مخزن مرتبطة برقم الدفعة.';

revoke all on function public.save_prepared_item_recipe(uuid, numeric, jsonb, text) from public;
revoke all on function public.prepare_inventory_batch(uuid, numeric, text) from public;
grant execute on function public.save_prepared_item_recipe(uuid, numeric, jsonb, text) to authenticated;
grant execute on function public.save_prepared_item_recipe(uuid, numeric, jsonb, text) to service_role;
grant execute on function public.save_prepared_item_recipe(uuid, numeric, jsonb, text) to egsoft_api;
grant execute on function public.prepare_inventory_batch(uuid, numeric, text) to authenticated;
grant execute on function public.prepare_inventory_batch(uuid, numeric, text) to service_role;
grant execute on function public.prepare_inventory_batch(uuid, numeric, text) to egsoft_api;

commit;
