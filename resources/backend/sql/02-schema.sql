-- ============================================================
-- 02-schema.sql
-- ده نفس ملف الـschema اللي انت صدّرته من سوبابيز بالحرف (schema-849913af.sql).
-- التغيير الوحيد: تلات سطور بس بتاعت CREATE EXTENSION اتعلّق عليها
--   pg_cron و pg_stat_statements و supabase_vault
-- لأنها إضافات سوبابيز ومش موجودة في بوستجريس العادي.
-- مفيش أي بوليسي أو جدول أو دالة اتغيّر فيهم حرف.
-- ============================================================




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


-- (معطّل: مش متاح على بوستجريس عادي) CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";






CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


COMMENT ON SCHEMA "public" IS 'standard public schema';



-- (معطّل: مش متاح على بوستجريس عادي) CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






-- (معطّل: مش متاح على بوستجريس عادي) CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "private"."guard_employee_field_permissions"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_can_edit boolean := private.has_any_app_permission(array['employees.edit']::text[]);
  v_can_edit_salary boolean := private.has_any_app_permission(array['employees.salary.edit']::text[]);
  v_can_edit_driver boolean := private.has_any_app_permission(array['employees.drivers.manage']::text[]);
begin
  if tg_op = 'INSERT' then
    if not v_can_edit_salary and (
      coalesce(new.base_salary,0) <> 0 or coalesce(new.overtime_hour_rate,0) <> 0
      or coalesce(new.shortage_hour_rate,0) <> 0 or coalesce(new.paid_leave_days,0) <> 0
      or coalesce(new.shift_hours,8) <> 8 or new.shift_start is not null or new.shift_end is not null
      or coalesce(new.break_minutes,0) <> 0 or coalesce(new.grace_minutes,0) <> 0
    ) then raise exception 'ليس لديك صلاحية تحديد بيانات الراتب أو ساعات العمل'; end if;
    if not v_can_edit_driver and coalesce(new.delivery_commission_per_order,0) <> 0 then
      raise exception 'ليس لديك صلاحية تحديد عمولة الطيار'; end if;
    return new;
  end if;

  if not v_can_edit and (
    new.employee_type is distinct from old.employee_type
    or new.employee_code is distinct from old.employee_code
    or new.name is distinct from old.name
    or new.job_title is distinct from old.job_title
    or new.department is distinct from old.department
    or new.phone is distinct from old.phone
    or new.landline is distinct from old.landline
    or new.address is distinct from old.address
    or new.hire_date is distinct from old.hire_date
    or new.branch_id is distinct from old.branch_id
    or new.emergency_contact_name is distinct from old.emergency_contact_name
    or new.emergency_contact_phone is distinct from old.emergency_contact_phone
    or new.notes is distinct from old.notes
    or new.is_active is distinct from old.is_active
  ) then raise exception 'ليس لديك صلاحية تعديل بيانات الموظف'; end if;

  if not v_can_edit_salary and (
    new.base_salary is distinct from old.base_salary
    or new.overtime_hour_rate is distinct from old.overtime_hour_rate
    or new.shortage_hour_rate is distinct from old.shortage_hour_rate
    or new.paid_leave_days is distinct from old.paid_leave_days
    or new.shift_hours is distinct from old.shift_hours
    or new.shift_start is distinct from old.shift_start
    or new.shift_end is distinct from old.shift_end
    or new.break_minutes is distinct from old.break_minutes
    or new.grace_minutes is distinct from old.grace_minutes
  ) then raise exception 'ليس لديك صلاحية تعديل الراتب أو ساعات العمل أو الإجازات المدفوعة'; end if;

  if not v_can_edit_driver and new.delivery_commission_per_order is distinct from old.delivery_commission_per_order then
    raise exception 'ليس لديك صلاحية تعديل عمولة الطيار'; end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_employee_field_permissions"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."has_any_app_permission"("p_keys" "text"[]) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.app_users u
    where u.id = auth.uid() and u.is_active = true
      and (u.is_owner = true or exists (
        select 1 from public.app_user_permissions p
        where p.user_id = u.id and (
          p.permission_key = any(coalesce(p_keys,array[]::text[]))
          or exists (
            select 1 from unnest(coalesce(p_keys,array[]::text[])) required(key)
            where right(required.key,5) = '.view'
              and array_length(string_to_array(required.key,'.'),1) >= 3
              and p.permission_key like left(required.key,length(required.key)-5) || '.%'
          )
        )
      ))
  );
$$;


ALTER FUNCTION "private"."has_any_app_permission"("p_keys" "text"[]) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "invoice_number" bigint NOT NULL,
    "order_number" bigint NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid" NOT NULL,
    "order_type" "text" NOT NULL,
    "table_id" "uuid",
    "customer_name" "text",
    "customer_phone" "text",
    "customer_address" "text",
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "subtotal" numeric(12,2) DEFAULT 0 NOT NULL,
    "discount" numeric(12,2) DEFAULT 0 NOT NULL,
    "service_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "total" numeric(12,2) DEFAULT 0 NOT NULL,
    "paid_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "printed_at" timestamp with time zone,
    "service_enabled" boolean DEFAULT true NOT NULL,
    "service_rate" numeric(7,4) DEFAULT 12 NOT NULL,
    "tax_enabled" boolean DEFAULT true NOT NULL,
    "tax_rate" numeric(7,4) DEFAULT 14 NOT NULL,
    "customer_id" "uuid",
    "customer_address_id" "uuid",
    "customer_landline" "text",
    "customer_secondary_phone" "text",
    "business_day_id" "uuid",
    "delivery_driver_id" "uuid",
    "delivery_driver_received" boolean DEFAULT false NOT NULL,
    "delivery_driver_received_at" timestamp with time zone,
    "delivery_driver_commission_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "delivery_fee" numeric(12,2) DEFAULT 0 NOT NULL,
    "cancel_reason" "text",
    "kds_completed_at" timestamp with time zone,
    "cancel_requested_at" timestamp with time zone,
    "cancel_requested_by" "uuid",
    "cancel_review_status" "text",
    "cancel_reviewed_at" timestamp with time zone,
    "cancel_reviewed_by" "uuid",
    "wifi_amount" numeric DEFAULT 0 NOT NULL,
    "created_by_user_id" "uuid" DEFAULT "auth"."uid"(),
    CONSTRAINT "orders_cancel_review_status_check" CHECK ((("cancel_review_status" IS NULL) OR ("cancel_review_status" = ANY (ARRAY['awaiting_response'::"text", 'pending_review'::"text", 'reviewed'::"text"])))),
    CONSTRAINT "orders_check" CHECK (((("order_type" = 'dine_in'::"text") AND ("table_id" IS NOT NULL)) OR (("order_type" <> 'dine_in'::"text") AND ("table_id" IS NULL)))),
    CONSTRAINT "orders_delivery_driver_commission_nonnegative" CHECK (("delivery_driver_commission_amount" >= (0)::numeric)),
    CONSTRAINT "orders_delivery_fee_nonnegative" CHECK (("delivery_fee" >= (0)::numeric)),
    CONSTRAINT "orders_discount_check" CHECK (("discount" >= (0)::numeric)),
    CONSTRAINT "orders_order_type_check" CHECK (("order_type" = ANY (ARRAY['dine_in'::"text", 'takeaway'::"text", 'delivery'::"text"]))),
    CONSTRAINT "orders_paid_amount_check" CHECK (("paid_amount" >= (0)::numeric)),
    CONSTRAINT "orders_service_amount_check" CHECK (("service_amount" >= (0)::numeric)),
    CONSTRAINT "orders_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'confirmed'::"text", 'paid'::"text", 'cancelled'::"text", 'cancel_pending_review'::"text"]))),
    CONSTRAINT "orders_subtotal_check" CHECK (("subtotal" >= (0)::numeric)),
    CONSTRAINT "orders_tax_amount_check" CHECK (("tax_amount" >= (0)::numeric)),
    CONSTRAINT "orders_total_check" CHECK (("total" >= (0)::numeric)),
    CONSTRAINT "orders_wifi_amount_check" CHECK (("wifi_amount" >= (0)::numeric))
);


ALTER TABLE "public"."orders" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."add_order_payment"("p_order_id" "uuid", "p_amount" numeric, "p_method" "text", "p_notes" "text" DEFAULT NULL::"text") RETURNS "public"."orders"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_order public.orders;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'مبلغ التحصيل لازم يكون أكبر من صفر';
  end if;
  if p_method not in ('cash','card','wallet') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الطلب غير موجود'; end if;
  if v_order.status = 'cancelled' then raise exception 'لا يمكن تحصيل طلب ملغي'; end if;
  if p_amount > v_order.total - v_order.paid_amount then
    raise exception 'مبلغ التحصيل أكبر من المبلغ المتبقي';
  end if;
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values (p_order_id,p_method,p_amount,p_notes);
  update public.orders
    set paid_amount = paid_amount + p_amount,
        status = case when paid_amount + p_amount >= total then 'paid' else 'confirmed' end,
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  return v_order;
end;
$$;


ALTER FUNCTION "public"."add_order_payment"("p_order_id" "uuid", "p_amount" numeric, "p_method" "text", "p_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "jsonb"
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
$$;


ALTER FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."assign_order_business_day"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_day public.business_days;
  v_device text := nullif(btrim(coalesce(new.device_id, '')), '');
  v_ends_on date;
  v_opened_on date;
begin
  if new.business_day_id is null then
    select * into v_day
    from public.business_days
    where branch_id = new.branch_id and status = 'open'
    order by opened_at desc
    limit 1
    for update;

    if not found then
      insert into public.business_days(branch_id)
      values (new.branch_id)
      returning * into v_day;
    end if;
  else
    select * into v_day
    from public.business_days
    where id = new.business_day_id and branch_id = new.branch_id
    for update;

    if not found then
      raise exception 'Business day does not belong to this branch';
    end if;
    if v_day.status <> 'open' then
      raise exception 'Cannot create an order in a closed business day';
    end if;
  end if;

  -- الترخيص بيتحاسب على يوم التشغيل اللي الأوردر بيتسجل فيه، مش على تاريخ النهارده:
  -- اليوم المفتوح بيكمّل لحد ما يتقفل، وأول يوم جديد بعد الانتهاء هو اللي بيترفض.
  if v_device is not null then
    select l.ends_on into v_ends_on from public.app_licence l where l.device_id = v_device;

    if v_ends_on is null then
      raise exception 'مفيش ترخيص مسجل للجهاز ده. شغّل ملف licence.bat اللي جنب البرنامج على الجهاز ده واكتب فترة الترخيص.'
        using errcode = 'LIC01';
    end if;

    v_opened_on := (v_day.opened_at at time zone 'Africa/Cairo')::date;

    if v_opened_on > v_ends_on then
      raise exception 'انتهت صلاحية ترخيص البرنامج على الجهاز ده في %. أول يوم تشغيل جديد بعد التاريخ ده مابيفتحش غير بعد التجديد، والمحل لازم يكلم المورّد.',
        to_char(v_ends_on, 'YYYY-MM-DD')
        using errcode = 'LIC01';
    end if;
  end if;

  new.business_day_id := v_day.id;
  new.order_number := v_day.next_order_number;
  new.invoice_number := v_day.next_invoice_number;

  update public.business_days
  set next_order_number = next_order_number + 1,
      next_invoice_number = next_invoice_number + 1
  where id = v_day.id;

  return new;
end;
$$;


ALTER FUNCTION "public"."assign_order_business_day"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."assign_stock_movement_business_day"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_restaurant_id uuid;
  v_branch_id uuid;
  v_day_id uuid;
begin
  if new.business_day_id is not null then
    return new;
  end if;
  select restaurant_id into v_restaurant_id
  from public.inventory_items where id = new.inventory_item_id;
  select id into v_branch_id
  from public.branches
  where restaurant_id = v_restaurant_id and is_active = true
  order by created_at asc
  limit 1;
  if v_branch_id is not null then
    select id into v_day_id
    from public.business_days
    where branch_id = v_branch_id and status = 'open'
    order by opened_at desc limit 1;
  end if;
  new.business_day_id := v_day_id;
  return new;
end;
$$;


ALTER FUNCTION "public"."assign_stock_movement_business_day"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) RETURNS TABLE("actual_minutes" integer, "late_minutes" integer, "early_leave_minutes" integer, "overtime_minutes" integer, "shortage_minutes" integer)
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_check_in timestamp;
  v_check_out timestamp;
  v_shift_start timestamp;
  v_shift_end timestamp;
  v_work_start timestamp;
  v_work_end timestamp;
  v_actual integer := 0;
  v_late integer := 0;
  v_early integer := 0;
  v_overtime integer := 0;
  v_shortage integer := 0;
begin
  if p_check_in_at is null or p_check_out_at is null then
    return query select 0, 0, 0, 0, greatest(coalesce(p_scheduled_minutes,0),0);
    return;
  end if;

  v_check_in := p_check_in_at at time zone 'Africa/Cairo';
  v_check_out := p_check_out_at at time zone 'Africa/Cairo';

  if p_shift_start is not null and p_shift_end is not null then
    v_shift_start := p_work_date::timestamp + p_shift_start;
    v_shift_end := p_work_date::timestamp + p_shift_end;
    if p_shift_end <= p_shift_start then
      v_shift_end := v_shift_end + interval '1 day';
    end if;

    v_late := greatest(0, floor(extract(epoch from (
      v_check_in - (v_shift_start + make_interval(mins => greatest(coalesce(p_grace_minutes,0),0)))
    )) / 60)::integer);
    v_early := greatest(0, floor(extract(epoch from (v_shift_end - v_check_out)) / 60)::integer);
    v_overtime := greatest(0, floor(extract(epoch from (v_check_out - v_shift_end)) / 60)::integer);

    v_work_start := greatest(v_check_in, v_shift_start);
    v_work_end := least(v_check_out, v_shift_end);
    v_actual := greatest(0, floor(extract(epoch from (v_work_end - v_work_start)) / 60)::integer - greatest(coalesce(p_break_minutes,0),0));
    v_shortage := v_late + v_early;
  else
    v_actual := greatest(0, floor(extract(epoch from (v_check_out - v_check_in)) / 60)::integer - greatest(coalesce(p_break_minutes,0),0));
    v_overtime := greatest(0, v_actual - greatest(coalesce(p_scheduled_minutes,0),0));
    v_shortage := greatest(0, greatest(coalesce(p_scheduled_minutes,0),0) - v_actual);
  end if;

  return query select v_actual, v_late, v_early, v_overtime, v_shortage;
end;
$$;


ALTER FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql"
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


ALTER FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_order_when_last_item_removed"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (select 1 from public.order_items where order_id = old.order_id) then
    update public.orders
       set status = 'cancelled',
           subtotal = 0,
           service_amount = 0,
           tax_amount = 0,
           discount = 0,
           total = 0,
           updated_at = now()
     where id = old.order_id
       and status in ('open', 'confirmed')
       and paid_amount = 0;
  end if;
  return old;
end;
$$;


ALTER FUNCTION "public"."cancel_order_when_last_item_removed"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."business_days" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "branch_id" "uuid" NOT NULL,
    "business_day_number" bigint NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "opened_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "closed_at" timestamp with time zone,
    "closing_report" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "next_order_number" bigint DEFAULT 1 NOT NULL,
    "next_invoice_number" bigint DEFAULT 100 NOT NULL,
    CONSTRAINT "business_days_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'closed'::"text"]))),
    CONSTRAINT "business_days_status_dates_check" CHECK (((("status" = 'open'::"text") AND ("closed_at" IS NULL)) OR (("status" = 'closed'::"text") AND ("closed_at" IS NOT NULL))))
);


ALTER TABLE "public"."business_days" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."close_business_day"("p_business_day_id" "uuid", "p_closing_report" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "public"."business_days"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['revenue.close_day']::text[]) then
    raise exception 'ليس لديك صلاحية إقفال يوم التشغيل' using errcode='42501';
  end if;
  return public.close_business_day_unchecked(p_business_day_id,p_closing_report);
end;
$$;


ALTER FUNCTION "public"."close_business_day"("p_business_day_id" "uuid", "p_closing_report" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."close_business_day_unchecked"("p_business_day_id" "uuid", "p_closing_report" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "public"."business_days"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_day public.business_days;
  v_inventory_report jsonb;
  v_open_orders_count integer;
begin
  select * into v_day
  from public.business_days
  where id = p_business_day_id and status = 'open'
  for update;

  if not found then
    raise exception 'يوم التشغيل غير موجود أو تم إقفاله بالفعل';
  end if;

  -- اللي بيمنع الإقفال بس: أي أوردر صالة لسه مفتوح، وأي أوردر دليفري لسه مفتوح (سواء الطيار
  -- استلمه أو لسه)، لأن الدليفري بيتقفل لما يحصل حساب مع الطيار. التيك أواي مابيمنعش الإقفال،
  -- وكذلك جلسات الواي فاي وطلبات الإلغاء المستنية.
  -- نفس القاعدة موجودة في الواجهة في lib/dayClose.ts.
  select count(*) into v_open_orders_count
  from public.orders
  where business_day_id = p_business_day_id
    and status not in ('paid', 'cancelled')
    and order_type in ('dine_in', 'delivery');

  if v_open_orders_count > 0 then
    raise exception 'مينفعش تقفل اليوم؛ فيه % أوردر صالة أو دليفري لسه مفتوح. اقفلهم الأول.', v_open_orders_count;
  end if;

  select jsonb_build_object(
    'movement_count', count(*),
    'waste_count', count(*) filter (where sm.movement_type = 'waste'),
    'waste_quantity', coalesce(sum(abs(sm.quantity_delta)) filter (where sm.movement_type = 'waste'), 0),
    'incoming_quantity', coalesce(sum(sm.quantity_delta) filter (where sm.quantity_delta > 0), 0),
    'outgoing_quantity', coalesce(sum(abs(sm.quantity_delta)) filter (where sm.quantity_delta < 0), 0),
    'movements', coalesce(jsonb_agg(jsonb_build_object(
      'id', sm.id, 'item', ii.name, 'unit', ii.base_unit, 'type', sm.movement_type,
      'quantity_delta', sm.quantity_delta, 'notes', sm.notes, 'created_at', sm.created_at
    ) order by sm.created_at), '[]'::jsonb)
  )
  into v_inventory_report
  from public.stock_movements sm
  join public.inventory_items ii on ii.id = sm.inventory_item_id
  where sm.business_day_id = p_business_day_id;

  update public.business_days
  set status = 'closed', closed_at = now(),
      closing_report = coalesce(p_closing_report, '{}'::jsonb) ||
        jsonb_build_object('inventory', coalesce(v_inventory_report, '{}'::jsonb))
  where id = p_business_day_id and status = 'open'
  returning * into v_day;

  if not found then
    raise exception 'يوم التشغيل غير موجود أو تم إقفاله بالفعل';
  end if;

  update public.orders
  set delivery_driver_id = null,
      delivery_driver_received = false,
      delivery_driver_received_at = null
  where business_day_id = p_business_day_id and delivery_driver_id is not null;

  insert into public.business_days(branch_id) values (v_day.branch_id);
  return v_day;
end;
$$;


ALTER FUNCTION "public"."close_business_day_unchecked"("p_business_day_id" "uuid", "p_closing_report" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_employee_current_attendance_month"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  perform public.ensure_employee_attendance_month(new.id,(now() at time zone 'Africa/Cairo')::date);
  return new;
end;
$$;


ALTER FUNCTION "public"."create_employee_current_attendance_month"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_user_id uuid := auth.uid();
  v_match_count integer;
  v_employee public.employees%rowtype;
  v_attendance public.employee_attendance%rowtype;
  v_attempt public.employee_pin_attempts%rowtype;
  v_local timestamp := now() at time zone 'Africa/Cairo';
  v_cutoff integer;
  v_work_date date;
  v_action text;
begin
  if v_user_id is null then return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام');
  end if;

  insert into public.employee_pin_attempts(user_id,failed_count,updated_at)
  values(v_user_id,0,now()) on conflict(user_id) do nothing;
  select * into v_attempt from public.employee_pin_attempts where user_id=v_user_id for update;
  if v_attempt.locked_until is not null and v_attempt.locked_until>now() then
    return jsonb_build_object('error','محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة');
  end if;

  select count(*) into v_match_count
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash);

  if v_match_count=0 then
    update public.employee_pin_attempts
    set failed_count=failed_count+1,
        locked_until=case when failed_count+1>=5 then now()+interval '15 minutes' else null end,
        updated_at=now()
    where user_id=v_user_id;
    return jsonb_build_object('error',case when v_attempt.failed_count+1>=5
      then 'محاولات كثيرة. تم إيقاف التسجيل لمدة 15 دقيقة' else 'الرقم السري غير صحيح' end);
  elsif v_match_count>1 then
    return jsonb_build_object('error','هذا الرقم السري مستخدم لأكثر من موظف. يرجى تعيين رقم مختلف');
  end if;

  select e.* into v_employee
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash)
  limit 1;

  select coalesce(r.attendance_cutoff_hour,6) into v_cutoff
  from public.restaurants r where r.id=v_employee.restaurant_id;
  v_cutoff := coalesce(v_cutoff,6);
  v_work_date := v_local::date - case when v_local::time < make_time(v_cutoff,0,0) then 1 else 0 end;

  select * into v_attendance
  from public.employee_attendance a
  where a.employee_id=v_employee.id
    and a.status='present' and a.check_in_at is not null and a.check_out_at is null
  order by a.work_date desc limit 1;

  if found then
    if v_attendance.work_date < v_work_date then
      v_action := 'close_previous_and_check_in';
    else
      v_action := 'check_out';
    end if;
  else
    select * into v_attendance from public.employee_attendance a
    where a.employee_id=v_employee.id and a.work_date=v_work_date;
    if found then
      if v_attendance.status='absent' and not p_missing_checkin then
        v_action := 'check_in_after_absence';
      elsif v_attendance.status='absent' then
        return jsonb_build_object('error','اليوم مسجل غياب بالفعل. لا يمكن تسجيل انصراف بدون حضور بعد اعتماد الغياب.');
      else
        return jsonb_build_object('error','تم تسجيل حركة لهذا اليوم بالفعل. اطلب من المدير مراجعة السجل');
      end if;
    else
      v_action := case when p_missing_checkin then 'missing_checkin' else 'check_in' end;
    end if;
  end if;

  return jsonb_build_object(
    'employee_name',v_employee.name,
    'work_date',v_work_date,
    'action',v_action,
    'action_at',now(),
    'previous_work_date',case when v_action='close_previous_and_check_in' then v_attendance.work_date else null end
  );
end;
$_$;


ALTER FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ensure_employee_attendance_month"("p_employee_id" "uuid", "p_work_date" "date") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_employee public.employees%rowtype;
  v_month_id uuid;
  v_month_start date := date_trunc('month', p_work_date)::date;
begin
  select * into v_employee from public.employees where id=p_employee_id;
  if not found then raise exception 'الموظف غير موجود'; end if;

  insert into public.employee_attendance_months(
    restaurant_id,branch_id,employee_id,month_start,status
  ) values (
    v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_month_start,
    case when v_month_start < date_trunc('month', now() at time zone 'Africa/Cairo')::date then 'closed' else 'open' end
  )
  on conflict(employee_id,month_start) do nothing;

  select id into v_month_id from public.employee_attendance_months
  where employee_id=p_employee_id and month_start=v_month_start;
  return v_month_id;
end;
$$;


ALTER FUNCTION "public"."ensure_employee_attendance_month"("p_employee_id" "uuid", "p_work_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ensure_employee_attendance_months"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is not null and not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تجهيز أشهر الحضور' using errcode='42501';
  end if;
  return public.ensure_employee_attendance_months_unchecked();
end;
$$;


ALTER FUNCTION "public"."ensure_employee_attendance_months"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ensure_employee_attendance_months_unchecked"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_month_start date := date_trunc('month',now() at time zone 'Africa/Cairo')::date;
  v_count integer := 0;
begin
  update public.employee_attendance_months
  set status='closed',closed_at=coalesce(closed_at,now())
  where month_start < v_month_start and status<>'closed';

  insert into public.employee_attendance_months(restaurant_id,branch_id,employee_id,month_start,status)
  select e.restaurant_id,e.branch_id,e.id,v_month_start,'open'
  from public.employees e
  join public.restaurants r on r.id=e.restaurant_id
  where r.is_active=true
  on conflict(employee_id,month_start) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


ALTER FUNCTION "public"."ensure_employee_attendance_months_unchecked"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."finalize_inventory_stocktake"("p_stocktake_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_stocktake public.inventory_stocktakes%rowtype;
  v_line record;
begin
  select * into v_stocktake
  from public.inventory_stocktakes
  where id = p_stocktake_id
  for update;

  if not found then
    raise exception 'الجرد غير موجود';
  end if;

  if v_stocktake.status <> 'draft' then
    raise exception 'لا يمكن اعتماد جرد إلا إذا كان مسودة';
  end if;

  if not exists (
    select 1 from public.inventory_stocktake_items
    where stocktake_id = p_stocktake_id
  ) then
    raise exception 'لا توجد أصناف في الجرد';
  end if;

  if exists (
    select 1 from public.inventory_stocktake_items
    where stocktake_id = p_stocktake_id and actual_quantity is null
  ) then
    raise exception 'يجب إدخال الكمية الفعلية لكل الأصناف قبل الاعتماد';
  end if;

  for v_line in
    select id, inventory_item_id, difference_quantity
    from public.inventory_stocktake_items
    where stocktake_id = p_stocktake_id
      and difference_quantity <> 0
  loop
    insert into public.stock_movements (
      inventory_item_id, movement_type, quantity_delta,
      reference_type, reference_id, notes
    ) values (
      v_line.inventory_item_id, 'adjustment', v_line.difference_quantity,
      'stocktake', p_stocktake_id, 'تسوية ناتجة عن اعتماد الجرد'
    );
  end loop;

  update public.inventory_stocktakes
  set status = 'posted', posted_at = now()
  where id = p_stocktake_id;
end;
$$;


ALTER FUNCTION "public"."finalize_inventory_stocktake"("p_stocktake_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_app_permission"("p_permission_key" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  select exists (
    select 1
    from public.app_users u
    where u.id = (select auth.uid())
      and u.is_active = true
      and (
        u.is_owner = true
        or exists (
          select 1 from public.app_user_permissions p
          where p.user_id = u.id and p.permission_key = p_permission_key
        )
      )
  );
$$;


ALTER FUNCTION "public"."has_app_permission"("p_permission_key" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_active_app_user"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  select exists (
    select 1 from public.app_users u
    where u.id = (select auth.uid()) and u.is_active = true
  );
$$;


ALTER FUNCTION "public"."is_active_app_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."link_employee_attendance_month"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  new.attendance_month_id := public.ensure_employee_attendance_month(new.employee_id,new.work_date);
  return new;
end;
$$;


ALTER FUNCTION "public"."link_employee_attendance_month"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."manager_update_employee_attendance"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل سجل الحضور والانصراف' using errcode='42501';
  end if;
  return public.manager_update_employee_attendance_unchecked(p_attendance_id,p_check_in_time,p_check_out_time);
end;
$$;


ALTER FUNCTION "public"."manager_update_employee_attendance"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."manager_update_employee_attendance_unchecked"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_user_id uuid := auth.uid();
  v_row public.employee_attendance%rowtype;
  v_employee public.employees%rowtype;
  v_check_in timestamptz;
  v_check_out timestamptz;
  v_scheduled integer := 0;
  v_actual integer := 0;
  v_late integer := 0;
  v_early integer := 0;
  v_overtime integer := 0;
  v_shortage integer := 0;
  v_status text;
  v_old jsonb;
  v_new jsonb;
  v_email text := auth.jwt()->>'email';
begin
  if v_user_id is null then raise exception 'يجب تسجيل دخول الإدارة أولاً'; end if;

  select * into v_row from public.employee_attendance where id=p_attendance_id for update;
  if not found then raise exception 'سجل الحضور غير موجود'; end if;

  select * into v_employee from public.employees where id=v_row.employee_id;
  v_scheduled := coalesce(nullif(v_row.scheduled_minutes,0),round(coalesce(v_employee.shift_hours,8)*60)::integer);

  if p_check_in_time is not null then
    v_check_in := ((v_row.work_date::timestamp + p_check_in_time) at time zone 'Africa/Cairo');
  end if;
  if p_check_out_time is not null then
    if p_check_in_time is not null and p_check_out_time < p_check_in_time then
      v_check_out := (((v_row.work_date + 1)::timestamp + p_check_out_time) at time zone 'Africa/Cairo');
    else
      v_check_out := ((v_row.work_date::timestamp + p_check_out_time) at time zone 'Africa/Cairo');
    end if;
  end if;

  if v_check_in is not null and v_check_out is not null then
    select m.actual_minutes,m.late_minutes,m.early_leave_minutes,m.overtime_minutes,m.shortage_minutes
    into v_actual,v_late,v_early,v_overtime,v_shortage
    from public.calculate_employee_attendance_metrics(
      v_row.work_date,v_check_in,v_check_out,v_scheduled,v_row.break_minutes,
      v_employee.shift_start,v_employee.shift_end,v_employee.grace_minutes
    ) m;
    v_status := 'completed';
  elsif v_check_in is not null then
    v_status := 'present';
  elsif v_check_out is not null then
    v_status := 'missing_checkin';
    v_shortage := v_scheduled;
  else
    v_status := 'absent';
    v_shortage := v_scheduled;
  end if;

  v_old := jsonb_build_object(
    'check_in_at',v_row.check_in_at,'check_out_at',v_row.check_out_at,
    'status',v_row.status,'actual_minutes',v_row.actual_minutes,
    'overtime_minutes',v_row.overtime_minutes,'shortage_minutes',v_row.shortage_minutes
  );
  v_new := jsonb_build_object(
    'check_in_at',v_check_in,'check_out_at',v_check_out,'status',v_status,
    'actual_minutes',v_actual,'late_minutes',v_late,'early_leave_minutes',v_early,
    'overtime_minutes',v_overtime,'shortage_minutes',v_shortage
  );

  update public.employee_attendance
  set check_in_at=v_check_in,check_out_at=v_check_out,status=v_status,
      scheduled_minutes=v_scheduled,actual_minutes=v_actual,
      late_minutes=v_late,early_leave_minutes=v_early,
      overtime_minutes=v_overtime,shortage_minutes=v_shortage,updated_at=now()
  where id=v_row.id;

  insert into public.employee_attendance_audit(
    restaurant_id,employee_id,attendance_id,manager_user_id,manager_email,old_values,new_values
  ) values (
    v_row.restaurant_id,v_row.employee_id,v_row.id,v_user_id,v_email,v_old,v_new
  );

  return jsonb_build_object('success',true,'status',v_status);
end;
$$;


ALTER FUNCTION "public"."manager_update_employee_attendance_unchecked"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_hall_order_cancellation_pending_review"("p_order_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if coalesce(v_order.cancel_review_status, '') <> 'awaiting_response' or v_order.cancel_requested_at is null then
    raise exception 'لا يوجد طلب إلغاء منتظر رد المسؤول';
  end if;
  if v_order.status in ('paid','cancelled') then
    raise exception 'الأوردر اتقفل أو اتلغى بالفعل';
  end if;
  if now() < v_order.cancel_requested_at + interval '3 minutes' then
    raise exception 'لا يمكن إكمال الإلغاء قبل مرور 3 دقائق';
  end if;
  update public.orders
  set status = 'cancel_pending_review',
      cancel_review_status = 'pending_review',
      updated_at = now()
  where id = p_order_id;
  return jsonb_build_object('ok', true, 'status', 'pending_review');
end;
$$;


ALTER FUNCTION "public"."mark_hall_order_cancellation_pending_review"("p_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."normalize_missing_checkout_attendance"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if new.status='missing_checkout' then
    new.actual_minutes:=0;
    new.overtime_minutes:=0;
    new.shortage_minutes:=new.scheduled_minutes;
    new.late_minutes:=0;
    new.early_leave_minutes:=0;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."normalize_missing_checkout_attendance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_delivery_driver_reassignment"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_day_status text;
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

    IF new.kds_completed_at IS NULL AND (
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


CREATE OR REPLACE FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare x jsonb; v_line record; v_item record; v_recipe_id uuid; v_req numeric; v_key text; v_usage jsonb:='[]'::jsonb; v_use jsonb;
 v_requirements jsonb:='{}'::jsonb; v_missing jsonb:='[]'::jsonb; v_avail numeric;
begin
 for x in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
  v_recipe_id:=null;
  select r.id into v_recipe_id from public.recipes r where r.product_id=(x->>'product_id')::uuid and r.variant_id is not distinct from nullif(x->>'variant_id','')::uuid and r.is_active limit 1;
  if v_recipe_id is null and nullif(x->>'variant_id','') is not null then select r.id into v_recipe_id from public.recipes r where r.product_id=(x->>'product_id')::uuid and r.variant_id is null and r.is_active limit 1; end if;
  if v_recipe_id is null then continue; end if;
  for v_line in
   select ri.menu_ingredient_id,mi.name ingredient_name,mi.inventory_item_id,ii.name stock_name,ii.base_unit stock_unit,ri.quantity,ri.unit
   from public.recipe_items ri join public.menu_ingredients mi on mi.id=ri.menu_ingredient_id left join public.inventory_items ii on ii.id=mi.inventory_item_id where ri.recipe_id=v_recipe_id
  loop
   v_req:=public.recipe_quantity_in_stock_unit(v_line.quantity::numeric*(x->>'quantity')::numeric,v_line.unit,v_line.stock_unit);
   if v_line.inventory_item_id is null or v_req is null then
    v_missing:=v_missing||jsonb_build_array(jsonb_build_object('product_id',x->>'product_id','variant_id',x->>'variant_id','menu_ingredient_id',v_line.menu_ingredient_id,'ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,'required',v_line.quantity::numeric*(x->>'quantity')::numeric,'unit',v_line.unit,'available',0,'reason',case when v_line.inventory_item_id is null then 'not_linked' else 'unit_mismatch' end));
   else
    v_key:=v_line.inventory_item_id::text;
    v_requirements:=jsonb_set(v_requirements,array[v_key],to_jsonb(coalesce((v_requirements->>v_key)::numeric,0)+v_req),true);
    v_usage:=v_usage||jsonb_build_array(jsonb_build_object('inventory_item_id',v_key,'product_id',x->>'product_id','variant_id',x->>'variant_id','menu_ingredient_id',v_line.menu_ingredient_id,'ingredient_name',v_line.ingredient_name,'stock_name',v_line.stock_name,'required',v_req,'unit',v_line.stock_unit));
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


ALTER FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."process_employee_attendance_absences"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is not null and not private.has_any_app_permission(array['attendance.manage']::text[]) then
    raise exception 'ليس لديك صلاحية معالجة الغياب' using errcode='42501';
  end if;
  return public.process_employee_attendance_absences_unchecked();
end;
$$;


ALTER FUNCTION "public"."process_employee_attendance_absences"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."process_employee_attendance_absences_unchecked"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_now timestamptz := now(); v_local timestamp := now() at time zone 'Africa/Cairo'; v_employee record; v_cutoff integer; v_work_date date; v_business_start timestamp; v_latest public.employee_attendance%rowtype; v_count integer := 0; v_inserted integer := 0;
begin
  for v_employee in
    select e.id,e.restaurant_id,e.branch_id,e.shift_hours,r.attendance_cutoff_hour
    from public.employees e join public.restaurants r on r.id=e.restaurant_id
    where e.is_active=true and r.is_active=true and e.employee_type in ('employee','driver')
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_employee.id::text, 0));
    v_cutoff:=coalesce(v_employee.attendance_cutoff_hour,6);
    v_work_date:=v_local::date-case when v_local::time<make_time(v_cutoff,0,0) then 1 else 0 end;
    v_business_start:=v_work_date::timestamp+make_time(v_cutoff,0,0);
    select a.* into v_latest from public.employee_attendance a where a.employee_id=v_employee.id and a.status in ('present','completed','missing_checkin','missing_checkout','absent') order by greatest(coalesce(a.check_out_at,'-infinity'::timestamptz),coalesce(a.check_in_at,'-infinity'::timestamptz),coalesce(a.updated_at,a.created_at)) desc,a.work_date desc limit 1 for update;
    if not found then if v_local<v_business_start+interval '16 hours' then continue; end if;
    elsif v_latest.status='present' and v_latest.check_in_at is not null and v_latest.check_out_at is null then
      if v_now<v_latest.check_in_at+interval '36 hours' then continue; end if;
      update public.employee_attendance set status='missing_checkout',actual_minutes=0,overtime_minutes=0,shortage_minutes=scheduled_minutes,late_minutes=0,early_leave_minutes=0,updated_at=v_now where id=v_latest.id;
    elsif v_latest.status in ('completed','missing_checkin') and v_latest.check_out_at is not null then if v_now<v_latest.check_out_at+interval '24 hours' then continue; end if;
    elsif v_latest.status='absent' then if v_now<v_latest.created_at+interval '24 hours' then continue; end if;
    elsif v_latest.status='missing_checkout' then if v_now<v_latest.updated_at+interval '24 hours' then continue; end if;
    else continue; end if;
    insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,created_at,updated_at)
    values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,round(coalesce(v_employee.shift_hours,8)*60)::integer,0,null,null,'absent',0,0,0,0,round(coalesce(v_employee.shift_hours,8)*60)::integer,v_now,v_now)
    on conflict(employee_id,work_date) do nothing;
    get diagnostics v_count=row_count; v_inserted:=v_inserted+v_count;
  end loop;
  return v_inserted;
end; $$;


ALTER FUNCTION "public"."process_employee_attendance_absences_unchecked"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."process_expired_hall_order_cancellations"() RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare v_count integer;
begin
  update public.orders
  set status = 'cancel_pending_review',
      cancel_review_status = 'pending_review',
      updated_at = now()
  where order_type = 'dine_in'
    and status in ('open','confirmed')
    and cancel_review_status = 'awaiting_response'
    and cancel_requested_at is not null
    and cancel_requested_at <= now() - interval '3 minutes';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


ALTER FUNCTION "public"."process_expired_hall_order_cancellations"() OWNER TO "postgres";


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

  insert into public.stock_movements
    (inventory_item_id, movement_type, quantity_delta, reference_type, reference_id, notes)
  select
    poi.inventory_item_id, 'purchase', poi.quantity, 'purchase_order', p_order_id,
    'وارد مخزن - ' || v_order.order_date::text
  from public.purchase_order_items poi
  where poi.purchase_order_id = p_order_id;

  update public.purchase_orders
  set status = 'received', received_at = now(), updated_at = now()
  where id = p_order_id;
end;
$$;


ALTER FUNCTION "public"."receive_purchase_order"("p_order_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."recipe_quantity_in_stock_unit"("p_quantity" numeric, "p_recipe_unit" "text", "p_stock_unit" "text") RETURNS numeric
    LANGUAGE "plpgsql" IMMUTABLE
    SET "search_path" TO 'public'
    AS $$
declare r text:=lower(trim(p_recipe_unit)); s text:=lower(trim(p_stock_unit)); q numeric:=p_quantity;
begin
 if r=s then return q; end if;
 if r in ('جرام','جم','g','gram','grams') and s in ('كيلو','كجم','kg','كيلوجرام') then return q/1000; end if;
 if r in ('كيلو','كجم','kg','كيلوجرام') and s in ('جرام','جم','g','gram','grams') then return q*1000; end if;
 if r in ('مل','مليلتر','ml','milliliter','milliliters') and s in ('لتر','l','liter','liters') then return q/1000; end if;
 if r in ('لتر','l','liter','liters') and s in ('مل','مليلتر','ml','milliliter','milliliters') then return q*1000; end if;
 return null;
end $$;


ALTER FUNCTION "public"."recipe_quantity_in_stock_unit"("p_quantity" numeric, "p_recipe_unit" "text", "p_stock_unit" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_employee_attendance"("p_pin" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_user_id uuid:=auth.uid(); v_match_count integer; v_employee public.employees%rowtype;
  v_today date:=(now() at time zone 'Africa/Cairo')::date; v_work_date date;
  v_attendance public.employee_attendance%rowtype; v_now timestamptz:=now();
  v_local_time time; v_local_timestamp timestamp; v_scheduled integer:=0; v_actual integer:=0;
  v_late integer:=0; v_early integer:=0; v_overtime integer:=0; v_shortage integer:=0;
  v_shift_end timestamp; v_shift_start timestamp; v_action text;
  v_attempt public.employee_pin_attempts%rowtype; v_open_found boolean:=false;
begin
  if v_user_id is null then return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام'); end if;
  insert into public.employee_pin_attempts(user_id,failed_count,updated_at) values(v_user_id,0,now()) on conflict(user_id) do nothing;
  select * into v_attempt from public.employee_pin_attempts where user_id=v_user_id for update;
  if v_attempt.locked_until is not null and v_attempt.locked_until>now() then
    return jsonb_build_object('error','محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة');
  end if;
  select count(*) into v_match_count from public.employee_pin_credentials c join public.employees e on e.id=c.employee_id
    where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash);
  if v_match_count=0 then
    update public.employee_pin_attempts set failed_count=failed_count+1,
      locked_until=case when failed_count+1>=5 then now()+interval '15 minutes' else null end,updated_at=now()
      where user_id=v_user_id;
    return jsonb_build_object('error',case when v_attempt.failed_count+1>=5 then 'محاولات كثيرة. تم إيقاف التسجيل لمدة 15 دقيقة' else 'الرقم السري غير صحيح' end);
  elsif v_match_count>1 then
    return jsonb_build_object('error','هذا الرقم السري مستخدم لأكثر من موظف. يرجى تعيين رقم مختلف لكل موظف');
  end if;
  update public.employee_pin_attempts set failed_count=0,locked_until=null,updated_at=now() where user_id=v_user_id;
  select e.* into v_employee from public.employee_pin_credentials c join public.employees e on e.id=c.employee_id
    where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash) limit 1;
  select * into v_attendance from public.employee_attendance a
    where a.employee_id=v_employee.id and a.check_out_at is null and a.work_date between v_today-1 and v_today
    order by a.work_date desc limit 1 for update;
  v_open_found:=found; v_local_timestamp:=v_now at time zone 'Africa/Cairo'; v_local_time:=v_local_timestamp::time;
  if v_open_found then
    v_work_date:=v_attendance.work_date;
    v_actual:=greatest(0,(extract(epoch from(v_now-v_attendance.check_in_at))/60)::integer-v_attendance.break_minutes);
    if v_employee.shift_start is not null and v_employee.shift_end is not null then
      v_shift_end:=v_work_date+v_employee.shift_end;
      if v_employee.shift_end<=v_employee.shift_start then v_shift_end:=v_shift_end+interval '1 day'; end if;
      v_early:=greatest(0,(extract(epoch from(v_shift_end-v_local_timestamp))/60)::integer);
    end if;
    v_overtime:=greatest(0,v_actual-v_attendance.scheduled_minutes);
    v_shortage:=greatest(0,v_attendance.scheduled_minutes-v_actual);
    update public.employee_attendance set check_out_at=v_now,actual_minutes=v_actual,early_leave_minutes=v_early,
      overtime_minutes=v_overtime,shortage_minutes=v_shortage,updated_at=now()
      where id=v_attendance.id returning * into v_attendance;
    v_action:='check_out';
  else
    select * into v_attendance from public.employee_attendance a where a.employee_id=v_employee.id and a.work_date=v_today limit 1;
    if found then return jsonb_build_object('error','تم تسجيل الحضور والانصراف لهذا اليوم بالفعل'); end if;
    v_work_date:=v_today;
    v_scheduled:=round(coalesce(v_employee.shift_hours,8)*60)::integer;
    if v_employee.shift_start is not null then
      v_late:=greatest(0,(extract(epoch from(v_local_time-v_employee.shift_start))/60)::integer-v_employee.grace_minutes);
    end if;
    insert into public.employee_attendance(restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,check_in_at,status,late_minutes)
      values(v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_today,v_scheduled,v_employee.break_minutes,v_now,'present',v_late)
      returning * into v_attendance;
    v_action:='check_in';
  end if;
  return jsonb_build_object('action',v_action,'employee_name',v_employee.name,'work_date',v_attendance.work_date,
    'check_in_at',v_attendance.check_in_at,'check_out_at',v_attendance.check_out_at,'actual_minutes',v_attendance.actual_minutes,
    'late_minutes',v_attendance.late_minutes,'early_leave_minutes',v_attendance.early_leave_minutes,
    'overtime_minutes',v_attendance.overtime_minutes,'shortage_minutes',v_attendance.shortage_minutes);
end;
$_$;


ALTER FUNCTION "public"."record_employee_attendance"("p_pin" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_employee_attendance_action"("p_pin" "text", "p_action" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_employee_id uuid;
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_has_open boolean := false;
  v_has_today boolean := false;
begin
  if auth.uid() is null then
    return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً');
  end if;
  if p_action not in ('check_in','check_out') then
    return jsonb_build_object('error','اختار تسجيل حضور أو تسجيل انصراف');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام');
  end if;

  select e.id into v_employee_id
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash)
  limit 1;

  if v_employee_id is null then
    return public.record_employee_attendance(p_pin);
  end if;

  select exists(
    select 1 from public.employee_attendance a
    where a.employee_id=v_employee_id and a.check_out_at is null
      and a.work_date between v_today-1 and v_today
  ) into v_has_open;

  select exists(
    select 1 from public.employee_attendance a
    where a.employee_id=v_employee_id and a.work_date=v_today
  ) into v_has_today;

  if p_action='check_in' and v_has_open then
    return jsonb_build_object('error','يوجد تسجيل حضور مفتوح بالفعل. اختار تسجيل انصراف أو راجع المدير');
  end if;
  if p_action='check_out' and not v_has_open then
    return jsonb_build_object('error','مفيش تسجيل حضور مفتوح للانصراف. اختار تسجيل حضور أو اطلب من المدير تصحيح السجل');
  end if;
  if p_action='check_in' and v_has_today then
    return jsonb_build_object('error','تم تسجيل حركة لهذا اليوم بالفعل. راجع المدير لو محتاج تعديل');
  end if;

  return public.record_employee_attendance(p_pin);
end;
$_$;


ALTER FUNCTION "public"."record_employee_attendance_action"("p_pin" "text", "p_action" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_employee_attendance_confirmed"("p_pin" "text", "p_missing_checkin" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_user_id uuid := auth.uid();
  v_match_count integer;
  v_employee public.employees%rowtype;
  v_attendance public.employee_attendance%rowtype;
  v_attempt public.employee_pin_attempts%rowtype;
  v_local timestamp := now() at time zone 'Africa/Cairo';
  v_now timestamptz := now();
  v_cutoff integer;
  v_work_date date;
  v_scheduled integer;
  v_actual integer := 0;
  v_late integer := 0;
  v_early integer := 0;
  v_overtime integer := 0;
  v_shortage integer := 0;
  v_action text;
  v_previous_date date;
begin
  if v_user_id is null then return jsonb_build_object('error','يجب تسجيل دخول النظام أولاً'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    return jsonb_build_object('error','اكتب الرقم السري المكوّن من 4 إلى 8 أرقام');
  end if;

  insert into public.employee_pin_attempts(user_id,failed_count,updated_at)
  values(v_user_id,0,now()) on conflict(user_id) do nothing;
  select * into v_attempt from public.employee_pin_attempts where user_id=v_user_id for update;
  if v_attempt.locked_until is not null and v_attempt.locked_until>now() then
    return jsonb_build_object('error','محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة');
  end if;

  select count(*) into v_match_count
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash);

  if v_match_count=0 then
    update public.employee_pin_attempts
    set failed_count=failed_count+1,
        locked_until=case when failed_count+1>=5 then now()+interval '15 minutes' else null end,
        updated_at=now()
    where user_id=v_user_id;
    return jsonb_build_object('error',case when v_attempt.failed_count+1>=5
      then 'محاولات كثيرة. تم إيقاف التسجيل لمدة 15 دقيقة' else 'الرقم السري غير صحيح' end);
  elsif v_match_count>1 then
    return jsonb_build_object('error','هذا الرقم السري مستخدم لأكثر من موظف. يرجى تعيين رقم مختلف');
  end if;

  update public.employee_pin_attempts
  set failed_count=0,locked_until=null,updated_at=now()
  where user_id=v_user_id;

  select e.* into v_employee
  from public.employee_pin_credentials c
  join public.employees e on e.id=c.employee_id
  where e.is_active=true and c.pin_hash=extensions.crypt(p_pin,c.pin_hash)
  limit 1;

  select coalesce(r.attendance_cutoff_hour,6) into v_cutoff
  from public.restaurants r where r.id=v_employee.restaurant_id;
  v_cutoff := coalesce(v_cutoff,6);
  v_work_date := v_local::date - case when v_local::time < make_time(v_cutoff,0,0) then 1 else 0 end;
  v_scheduled := round(coalesce(v_employee.shift_hours,8)*60)::integer;

  select * into v_attendance
  from public.employee_attendance a
  where a.employee_id=v_employee.id
    and a.status='present' and a.check_in_at is not null and a.check_out_at is null
  order by a.work_date desc limit 1 for update;

  if found then
    if v_attendance.work_date < v_work_date then
      v_previous_date := v_attendance.work_date;
      update public.employee_attendance
      set status='missing_checkout',actual_minutes=0,overtime_minutes=0,
          shortage_minutes=scheduled_minutes,late_minutes=0,early_leave_minutes=0,updated_at=v_now
      where id=v_attendance.id;

      insert into public.employee_attendance(
        restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,
        overtime_minutes,shortage_minutes,created_at,updated_at
      ) values (
        v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,v_employee.break_minutes,
        v_now,null,'present',0,0,0,0,0,v_now,v_now
      ) returning * into v_attendance;
      v_action := 'check_in_after_missing_checkout';
    else
      select m.actual_minutes,m.late_minutes,m.early_leave_minutes,m.overtime_minutes,m.shortage_minutes
      into v_actual,v_late,v_early,v_overtime,v_shortage
      from public.calculate_employee_attendance_metrics(
        v_attendance.work_date,v_attendance.check_in_at,v_now,v_attendance.scheduled_minutes,
        v_attendance.break_minutes,v_employee.shift_start,v_employee.shift_end,v_employee.grace_minutes
      ) m;

      update public.employee_attendance
      set check_out_at=v_now,actual_minutes=v_actual,late_minutes=v_late,
          early_leave_minutes=v_early,overtime_minutes=v_overtime,shortage_minutes=v_shortage,
          status='completed',updated_at=v_now
      where id=v_attendance.id returning * into v_attendance;
      v_action := 'check_out';
    end if;
  else
    select * into v_attendance from public.employee_attendance a
    where a.employee_id=v_employee.id and a.work_date=v_work_date
    for update;

    if found then
      if v_attendance.status='absent' and not p_missing_checkin then
        update public.employee_attendance
        set status='present',check_in_at=v_now,check_out_at=null,
            actual_minutes=0,late_minutes=0,early_leave_minutes=0,
            overtime_minutes=0,shortage_minutes=0,updated_at=v_now
        where id=v_attendance.id returning * into v_attendance;
        v_action := 'check_in_after_absence';
      elsif v_attendance.status='absent' then
        return jsonb_build_object('error','اليوم مسجل غياب بالفعل. لا يمكن تسجيل انصراف بدون حضور بعد اعتماد الغياب.');
      else
        return jsonb_build_object('error','تم تسجيل حركة لهذا اليوم بالفعل. اطلب من المدير مراجعة السجل');
      end if;
    elsif p_missing_checkin then
      insert into public.employee_attendance(
        restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,
        overtime_minutes,shortage_minutes,created_at,updated_at
      ) values (
        v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,0,
        null,v_now,'missing_checkin',0,0,0,0,v_scheduled,v_now,v_now
      ) returning * into v_attendance;
      v_action := 'missing_checkin';
    else
      insert into public.employee_attendance(
        restaurant_id,branch_id,employee_id,work_date,scheduled_minutes,break_minutes,
        check_in_at,check_out_at,status,actual_minutes,late_minutes,early_leave_minutes,
        overtime_minutes,shortage_minutes,created_at,updated_at
      ) values (
        v_employee.restaurant_id,v_employee.branch_id,v_employee.id,v_work_date,v_scheduled,v_employee.break_minutes,
        v_now,null,'present',0,0,0,0,0,v_now,v_now
      ) returning * into v_attendance;
      v_action := 'check_in';
    end if;
  end if;

  return jsonb_build_object(
    'action',v_action,'employee_name',v_employee.name,'work_date',v_attendance.work_date,
    'check_in_at',v_attendance.check_in_at,'check_out_at',v_attendance.check_out_at,
    'actual_minutes',v_attendance.actual_minutes,'overtime_minutes',v_attendance.overtime_minutes,
    'shortage_minutes',v_attendance.shortage_minutes,'previous_work_date',v_previous_date
  );
end;
$_$;


ALTER FUNCTION "public"."record_employee_attendance_confirmed"("p_pin" "text", "p_missing_checkin" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_inventory_waste"("p_inventory_item_id" "uuid", "p_quantity" numeric, "p_reason" "text", "p_notes" "text" DEFAULT NULL::"text", "p_waste_date" "date" DEFAULT CURRENT_DATE) RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_balance numeric;
  v_movement_id uuid;
  v_item_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'كمية الهالك يجب أن تكون أكبر من صفر';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'حدد سبب الهالك';
  end if;
  if p_waste_date is null then
    raise exception 'حدد تاريخ الهالك';
  end if;

  select id into v_item_id
  from public.inventory_items
  where id = p_inventory_item_id and is_active = true
  for update;
  if v_item_id is null then
    raise exception 'الصنف غير موجود أو متوقف';
  end if;

  select coalesce(sum(quantity_delta), 0)
  into v_balance
  from public.stock_movements
  where inventory_item_id = p_inventory_item_id;
  if p_quantity > v_balance then
    raise exception 'كمية الهالك أكبر من الرصيد الحالي (%).', v_balance;
  end if;

  insert into public.stock_movements (
    inventory_item_id, movement_type, quantity_delta, reference_type, notes, created_at
  )
  values (
    p_inventory_item_id, 'waste', -p_quantity, 'waste',
    btrim(p_reason) || case when nullif(btrim(coalesce(p_notes, '')), '') is null then '' else ' - ' || btrim(p_notes) end,
    p_waste_date::timestamp with time zone
  )
  returning id into v_movement_id;
  return v_movement_id;
end;
$$;


ALTER FUNCTION "public"."record_inventory_waste"("p_inventory_item_id" "uuid", "p_quantity" numeric, "p_reason" "text", "p_notes" "text", "p_waste_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reject_external_driver_attendance"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if exists(select 1 from public.employees e where e.id=new.employee_id and e.employee_type='external_driver') then
    raise exception 'الطيار الخارجي لا يوجد له حضور أو انصراف';
  end if;
  return new;
end; $$;


ALTER FUNCTION "public"."reject_external_driver_attendance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reject_external_driver_pin"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if exists(select 1 from public.employees e where e.id=new.employee_id and e.employee_type='external_driver') then
    raise exception 'الطيار الخارجي لا يحتاج إلى رقم PIN للحضور والانصراف';
  end if;
  return new;
end; $$;


ALTER FUNCTION "public"."reject_external_driver_pin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."request_hall_order_cancellation"("p_order_id" "uuid", "p_cancel_reason" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_order public.orders%rowtype;
  v_item_decisions jsonb;
  v_preparation_complete boolean := false;
  v_auto_burn boolean := false;
  v_result jsonb;
BEGIN
  IF nullif(btrim(p_cancel_reason), '') IS NULL THEN
    RAISE EXCEPTION 'اكتب سبب إلغاء الأوردر';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الأوردر غير موجود'; END IF;
  IF v_order.status IN ('paid','cancelled') THEN
    RAISE EXCEPTION 'لا يمكن إلغاء أوردر مقفول أو ملغي';
  END IF;
  IF v_order.cancel_review_status IN ('awaiting_response','pending_review') THEN
    RAISE EXCEPTION 'يوجد طلب إلغاء مفتوح بالفعل';
  END IF;

  SELECT
    (v_order.kds_completed_at IS NOT NULL)
    OR (
      EXISTS (SELECT 1 FROM public.order_items WHERE order_id = p_order_id AND kds_partition_id IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM public.order_items
        WHERE order_id = p_order_id
          AND kds_partition_id IS NOT NULL
          AND kds_status IS DISTINCT FROM 'delivered'
      )
    )
  INTO v_preparation_complete;

  v_auto_burn := coalesce(v_order.delivery_driver_received, false) OR coalesce(v_preparation_complete, false);

  UPDATE public.orders
  SET status = 'cancel_pending_review',
      cancel_requested_at = now(),
      cancel_requested_by = auth.uid(),
      cancel_review_status = 'pending_review',
      cancel_reviewed_at = NULL,
      cancel_reviewed_by = NULL,
      cancel_reason = btrim(p_cancel_reason),
      kds_completed_at = CASE WHEN v_auto_burn THEN kds_completed_at ELSE NULL END,
      updated_at = now()
  WHERE id = p_order_id;

  IF v_auto_burn THEN
    UPDATE public.order_items
    SET cancel_burned = true,
        cancel_reviewed_at = now(),
        cancel_reviewed_by = NULL
    WHERE order_id = p_order_id;

    SELECT jsonb_agg(
      jsonb_build_object('order_item_id', id, 'burn', true)
      ORDER BY created_at, id
    )
    INTO v_item_decisions
    FROM public.order_items
    WHERE order_id = p_order_id;

    v_result := public.cancel_hall_order_with_stock(
      p_order_id,
      coalesce(v_item_decisions, '[]'::jsonb),
      btrim(p_cancel_reason)
    );

    UPDATE public.orders
    SET cancel_review_status = 'reviewed',
        cancel_reviewed_at = now(),
        cancel_reviewed_by = NULL,
        updated_at = now()
    WHERE id = p_order_id;

    RETURN coalesce(v_result, '{}'::jsonb)
      || jsonb_build_object('ok', true, 'status', 'cancelled', 'auto_burned', true);
  END IF;

  UPDATE public.order_items
  SET cancel_burned = NULL, cancel_reviewed_at = NULL, cancel_reviewed_by = NULL
  WHERE order_id = p_order_id;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'pending_review',
    'auto_burned', false,
    'requested_at', now(),
    'review_status', 'pending_review'
  );
END;
$$;


ALTER FUNCTION "public"."request_hall_order_cancellation"("p_order_id" "uuid", "p_cancel_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."review_hall_order_cancel_item"("p_order_item_id" "uuid", "p_burned" boolean) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_order public.orders%rowtype;
  v_order_id uuid;
  v_remaining integer;
  v_decisions jsonb;
  v_result jsonb;
begin
  select oi.order_id into v_order_id
  from public.order_items oi
  where oi.id = p_order_item_id;
  if v_order_id is null then raise exception 'الصنف غير موجود'; end if;

  select * into v_order from public.orders where id = v_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if coalesce(v_order.cancel_review_status, '') not in ('awaiting_response','pending_review') then
    raise exception 'طلب الإلغاء غير نشط أو تمت مراجعته بالفعل';
  end if;
  if v_order.status in ('paid','cancelled') then raise exception 'الأوردر مقفول أو ملغي بالفعل'; end if;

  update public.order_items
  set cancel_burned = p_burned,
      cancel_reviewed_at = now(),
      cancel_reviewed_by = auth.uid()
  where id = p_order_item_id and order_id = v_order_id;

  select count(*) into v_remaining
  from public.order_items
  where order_id = v_order_id and cancel_burned is null;

  if v_remaining > 0 then
    return jsonb_build_object('ok', true, 'completed', false, 'remaining_items', v_remaining);
  end if;

  select jsonb_agg(jsonb_build_object('order_item_id', id, 'burn', cancel_burned) order by created_at, id)
  into v_decisions
  from public.order_items where order_id = v_order_id;

  v_result := public.cancel_hall_order_with_stock(v_order_id, v_decisions, v_order.cancel_reason);

  update public.orders
  set cancel_review_status = 'reviewed',
      cancel_reviewed_at = now(),
      cancel_reviewed_by = auth.uid(),
      updated_at = now()
  where id = v_order_id;

  return coalesce(v_result, '{}'::jsonb) || jsonb_build_object('completed', true, 'remaining_items', 0);
end;
$$;


ALTER FUNCTION "public"."review_hall_order_cancel_item"("p_order_item_id" "uuid", "p_burned" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_customer_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_customer_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_employee_attendance_cutoff"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['attendance.cutoff.manage']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل بداية يوم العمل' using errcode='42501';
  end if;
  perform public.set_employee_attendance_cutoff_unchecked(p_restaurant_id,p_cutoff_hour);
end;
$$;


ALTER FUNCTION "public"."set_employee_attendance_cutoff"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_employee_attendance_cutoff_unchecked"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null then raise exception 'يجب تسجيل دخول الإدارة أولاً'; end if;
  if p_cutoff_hour is null or p_cutoff_hour < 0 or p_cutoff_hour > 23 then
    raise exception 'ساعة بداية يوم العمل يجب أن تكون بين 0 و23';
  end if;
  update public.restaurants
  set attendance_cutoff_hour=p_cutoff_hour,updated_at=now()
  where id=p_restaurant_id and is_active=true;
  if not found then raise exception 'المطعم غير موجود أو غير نشط'; end if;
end;
$$;


ALTER FUNCTION "public"."set_employee_attendance_cutoff_unchecked"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_employee_pin"("p_employee_id" "uuid", "p_pin" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is null or not private.has_any_app_permission(array['employees.create','employees.edit']::text[]) then
    raise exception 'ليس لديك صلاحية تعديل الرقم السري للموظف' using errcode='42501';
  end if;
  perform public.set_employee_pin_unchecked(p_employee_id,p_pin);
end;
$$;


ALTER FUNCTION "public"."set_employee_pin"("p_employee_id" "uuid", "p_pin" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_employee_pin_unchecked"("p_employee_id" "uuid", "p_pin" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_restaurant_id uuid;
  v_duplicate boolean;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل دخول الإدارة أولاً';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    raise exception 'الرقم السري لازم يكون من 4 إلى 8 أرقام';
  end if;
  select e.restaurant_id into v_restaurant_id
  from public.employees e
  where e.id = p_employee_id;
  if v_restaurant_id is null then
    raise exception 'الموظف غير موجود';
  end if;
  select exists(
    select 1 from public.employee_pin_credentials c
    where c.employee_id <> p_employee_id
      and c.restaurant_id = v_restaurant_id
      and c.pin_hash = extensions.crypt(p_pin, c.pin_hash)
  ) into v_duplicate;
  if v_duplicate then
    raise exception 'الرقم السري مستخدم لموظف آخر. اختار رقم مختلف';
  end if;
  insert into public.employee_pin_credentials(employee_id, restaurant_id, pin_hash, updated_at)
  values (p_employee_id, v_restaurant_id, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), now())
  on conflict (employee_id) do update
    set restaurant_id = excluded.restaurant_id,
        pin_hash = excluded.pin_hash,
        updated_at = now();
end;
$_$;


ALTER FUNCTION "public"."set_employee_pin_unchecked"("p_employee_id" "uuid", "p_pin" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric DEFAULT 0, "p_cash_amount" numeric DEFAULT 0, "p_card_amount" numeric DEFAULT 0) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_order public.orders%rowtype;
  v_due numeric;
  v_commission numeric;
  v_commission_paid numeric;
  v_actual_due numeric;
  v_remaining numeric;
  v_wallet numeric := coalesce(p_wallet_amount, 0);
  v_cash numeric := coalesce(p_cash_amount, 0);
  v_card numeric := coalesce(p_card_amount, 0);
  v_take numeric;
  v_order_count integer := 0;
  v_total_due numeric := 0;
  v_commission_total numeric := 0;
  v_cancelled_commissions integer := 0;
BEGIN
  IF v_wallet < 0 OR v_cash < 0 OR v_card < 0 THEN
    RAISE EXCEPTION 'مبالغ السداد لا يمكن أن تكون سالبة';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.business_days
    WHERE id = p_business_day_id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'يوم التشغيل غير موجود أو مغلق';
  END IF;

  SELECT
    count(*) FILTER (
      WHERE (o.status <> 'cancelled' AND o.paid_amount < o.total)
         OR (o.status = 'cancelled' AND greatest(
           coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0
         ) > 0)
    ),
    coalesce(sum(greatest(o.total - o.paid_amount, 0))
      FILTER (WHERE o.status <> 'cancelled' AND o.paid_amount < o.total), 0),
    coalesce(sum(
      CASE
        WHEN o.status = 'cancelled' THEN greatest(
          coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0
        )
        WHEN o.status <> 'cancelled' AND o.paid_amount < o.total THEN least(
          greatest(o.total - o.paid_amount, 0),
          greatest(coalesce(o.delivery_driver_commission_amount,0) - coalesce(cp.paid_commission,0), 0)
        )
        ELSE 0
      END
    ), 0)
  INTO v_order_count, v_total_due, v_commission_total
  FROM public.orders o
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(op.amount),0) AS paid_commission
    FROM public.order_payments op
    WHERE op.order_id = o.id AND op.payment_method = 'driver_commission'
  ) cp ON true
  WHERE o.business_day_id = p_business_day_id
    AND o.delivery_driver_id = p_driver_id
    AND o.order_type = 'delivery'
    AND o.delivery_driver_received = true;

  v_total_due := round(v_total_due, 2);
  v_commission_total := round(v_commission_total, 2);
  v_actual_due := greatest(0, v_total_due - v_commission_total);

  IF v_order_count = 0 OR (v_total_due <= 0 AND v_commission_total <= 0) THEN
    RAISE EXCEPTION 'لا توجد أوردرات مفتوحة على هذا الطيار';
  END IF;

  IF (v_wallet + v_cash + v_card) + 0.01 < v_actual_due THEN
    RAISE EXCEPTION 'مجموع طرق السداد أقل من المستحق بعد خصم العمولة: %', v_actual_due;
  END IF;

  FOR v_order IN
    SELECT * FROM public.orders
    WHERE business_day_id = p_business_day_id
      AND delivery_driver_id = p_driver_id
      AND order_type = 'delivery'
      AND delivery_driver_received = true
      AND status = 'cancelled'
    ORDER BY created_at, order_number
    FOR UPDATE
  LOOP
    SELECT coalesce(sum(amount),0) INTO v_commission_paid
    FROM public.order_payments
    WHERE order_id = v_order.id AND payment_method = 'driver_commission';

    v_commission := greatest(
      coalesce(v_order.delivery_driver_commission_amount,0) - v_commission_paid, 0
    );

    IF v_commission > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'driver_commission', v_commission, 'عمولة مستحقة للطيار عن أوردر تم استلامه ثم إلغاؤه بعد خروجه');
      v_cancelled_commissions := v_cancelled_commissions + 1;
    END IF;
  END LOOP;

  FOR v_order IN
    SELECT * FROM public.orders
    WHERE business_day_id = p_business_day_id
      AND delivery_driver_id = p_driver_id
      AND order_type = 'delivery'
      AND delivery_driver_received = true
      AND status <> 'cancelled'
      AND paid_amount < total
    ORDER BY created_at, order_number
    FOR UPDATE
  LOOP
    v_due := round(greatest(v_order.total - v_order.paid_amount, 0), 2);

    SELECT coalesce(sum(amount),0) INTO v_commission_paid
    FROM public.order_payments
    WHERE order_id = v_order.id AND payment_method = 'driver_commission';

    v_commission := round(least(
      v_due,
      greatest(coalesce(v_order.delivery_driver_commission_amount,0) - v_commission_paid, 0)
    ), 2);
    v_remaining := greatest(0, v_due - v_commission);

    IF v_commission > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'driver_commission', v_commission, 'خصم عمولة الطيار عن استلام الأوردر');
    END IF;

    v_take := least(v_wallet, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'wallet', v_take, 'تصفية حساب الطيار');
      v_wallet := v_wallet - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    v_take := least(v_cash, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'cash', v_take, 'تصفية حساب الطيار');
      v_cash := v_cash - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    v_take := least(v_card, v_remaining);
    IF v_take > 0 THEN
      INSERT INTO public.order_payments(order_id, payment_method, amount, notes)
      VALUES (v_order.id, 'card', v_take, 'تصفية حساب الطيار');
      v_card := v_card - v_take;
      v_remaining := v_remaining - v_take;
    END IF;

    IF v_remaining > 0.01 THEN
      RAISE EXCEPTION 'تعذر توزيع مبلغ السداد على أوردرات الطيار';
    END IF;

    UPDATE public.orders
    SET paid_amount = total, status = 'paid', updated_at = now()
    WHERE id = v_order.id;
  END LOOP;

  RETURN jsonb_build_object(
    'driver_id', p_driver_id,
    'orders_closed', v_order_count - v_cancelled_commissions,
    'cancelled_commissions_settled', v_cancelled_commissions,
    'gross_due', v_total_due,
    'commission_total', v_commission_total,
    'total_settled', v_actual_due,
    'wallet', coalesce(p_wallet_amount, 0) - v_wallet,
    'cash', coalesce(p_cash_amount, 0) - v_cash,
    'card', coalesce(p_card_amount, 0) - v_card,
    'change_wallet', v_wallet,
    'change_cash', v_cash,
    'change_card', v_card,
    'change_total', v_wallet + v_cash + v_card
  );
END;
$$;


ALTER FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric, "p_cash_amount" numeric, "p_card_amount" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."settle_wifi_only_session"("p_wifi_session_id" "uuid", "p_amount" numeric, "p_discount" numeric DEFAULT 0, "p_method" "text" DEFAULT 'cash'::"text", "p_notes" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
 v_session public.wifi_sessions;
 v_order public.orders;
 v_net numeric;
begin
 if p_amount is null or p_amount < 0 then
  raise exception 'قيمة خدمة الإنترنت غير صحيحة';
 end if;
 if p_discount is null or p_discount < 0 or p_discount > p_amount then
  raise exception 'قيمة الخصم غير صحيحة';
 end if;
 if p_method not in ('cash','card','wallet') then
  raise exception 'طريقة الدفع غير صحيحة';
 end if;

 select * into v_session
 from public.wifi_sessions
 where id=p_wifi_session_id
 for update;

 if not found then raise exception 'جلسة الإنترنت غير موجودة'; end if;
 if v_session.status not in ('running','stopped') then
  raise exception 'جلسة الإنترنت تم تسويتها بالفعل أو إلغاؤها';
 end if;
 if v_session.order_id is not null then
  raise exception 'جلسة الإنترنت مرتبطة بأوردر؛ استخدم تسديد الأوردر';
 end if;

 v_net:=round(p_amount-p_discount,2);

 insert into public.orders(
  restaurant_id,branch_id,order_type,table_id,status,
  subtotal,discount,service_amount,tax_amount,total,paid_amount,
  service_enabled,service_rate,tax_enabled,tax_rate,wifi_amount,notes
 ) values (
  v_session.restaurant_id,v_session.branch_id,'dine_in',v_session.table_id,'paid',
  0,p_discount,0,0,v_net,v_net,
  false,0,false,0,p_amount,
  coalesce(p_notes,'تسوية خدمة واي فاي للطاولة')
 ) returning * into v_order;

 if v_net > 0 then
  insert into public.order_payments(order_id,payment_method,amount,notes)
  values(v_order.id,p_method,v_net,coalesce(p_notes,'تحصيل خدمة واي فاي'));
 end if;

 update public.wifi_sessions
 set status='billed',
     ended_at=coalesce(ended_at,now()),
     charged_amount=p_amount,
     order_id=v_order.id
 where id=v_session.id;

 return jsonb_build_object(
  'ok',true,'order_id',v_order.id,'invoice_number',v_order.invoice_number,
  'total',v_net,'wifi_amount',p_amount,'discount',p_discount,
  'session_id',v_session.id,'status','billed'
 );
end
$$;


ALTER FUNCTION "public"."settle_wifi_only_session"("p_wifi_session_id" "uuid", "p_amount" numeric, "p_discount" numeric, "p_method" "text", "p_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_order_item_charge_amounts"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  new.service_rate := coalesce(new.service_rate, 0);
  new.tax_rate := coalesce(new.tax_rate, 0);
  new.service_amount := round(coalesce(new.line_total, 0) * new.service_rate / 100, 2);
  new.tax_amount := round(coalesce(new.line_total, 0) * new.tax_rate / 100, 2);
  return new;
end;
$$;


ALTER FUNCTION "public"."sync_order_item_charge_amounts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_order_totals_from_items"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_subtotal numeric(12,2);
  v_service numeric(12,2);
  v_tax numeric(12,2);
begin
  select coalesce(sum(line_total),0), coalesce(sum(service_amount),0), coalesce(sum(tax_amount),0)
    into v_subtotal, v_service, v_tax
  from public.order_items
  where order_id = new.id;

  new.subtotal := v_subtotal;
  new.service_amount := v_service;
  new.tax_amount := v_tax;
  new.total := round(v_subtotal + coalesce(new.delivery_fee,0) + coalesce(new.wifi_amount,0) + v_service + v_tax - coalesce(new.discount,0), 2);
  new.service_enabled := v_service > 0;
  new.service_rate := 0;
  new.tax_enabled := v_tax > 0;
  new.tax_rate := 0;
  return new;
end;
$$;


ALTER FUNCTION "public"."sync_order_totals_from_items"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_delivery_order_customer"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  address_customer_id uuid;
  customer_restaurant_id uuid;
begin
  if new.order_type = 'delivery' then
    if new.customer_id is null or new.customer_address_id is null then
      raise exception 'Delivery orders require a saved customer and saved address';
    end if;

    select ca.customer_id, c.restaurant_id
      into address_customer_id, customer_restaurant_id
    from public.customer_addresses ca
    join public.customers c on c.id = ca.customer_id
    where ca.id = new.customer_address_id;

    if address_customer_id is null or address_customer_id <> new.customer_id then
      raise exception 'Selected delivery address does not belong to the selected customer';
    end if;

    if customer_restaurant_id is distinct from new.restaurant_id then
      raise exception 'Selected delivery customer does not belong to this restaurant';
    end if;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."validate_delivery_order_customer"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."app_user_permissions" (
    "user_id" "uuid" NOT NULL,
    "permission_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "app_user_permissions_key_format" CHECK ((("length"("permission_key") >= 3) AND ("length"("permission_key") <= 120)))
);


ALTER TABLE "public"."app_user_permissions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."app_users" (
    "id" "uuid" NOT NULL,
    "username" "text" NOT NULL,
    "display_name" "text" DEFAULT ''::"text" NOT NULL,
    "is_owner" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "app_users_username_format" CHECK ((("username" = "lower"("username")) AND (("length"("username") >= 3) AND ("length"("username") <= 32))))
);


ALTER TABLE "public"."app_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."branches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "address" "text",
    "phone" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."branches" OWNER TO "postgres";


ALTER TABLE "public"."business_days" ALTER COLUMN "business_day_number" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."business_days_business_day_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."customer_addresses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "customer_id" "uuid" NOT NULL,
    "label" "text" DEFAULT 'العنوان الأساسي'::"text" NOT NULL,
    "address_line" "text" NOT NULL,
    "governorate" "text",
    "city" "text",
    "street" "text",
    "building_number" "text",
    "apartment_number" "text",
    "floor" "text",
    "landmark" "text",
    "delivery_notes" "text",
    "is_default" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "customer_addresses_line_not_blank" CHECK (("length"(TRIM(BOTH FROM "address_line")) > 0))
);


ALTER TABLE "public"."customer_addresses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "phone" "text" NOT NULL,
    "landline" "text",
    "secondary_phone" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "customers_name_not_blank" CHECK (("length"(TRIM(BOTH FROM "name")) > 0)),
    CONSTRAINT "customers_phone_not_blank" CHECK (("length"(TRIM(BOTH FROM "phone")) > 0))
);


ALTER TABLE "public"."customers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."dining_areas" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "hall_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "dining_areas_name_check" CHECK (("length"("btrim"("name")) > 0))
);


ALTER TABLE "public"."dining_areas" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."dining_halls" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "branch_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "dining_halls_name_check" CHECK (("length"("btrim"("name")) > 0))
);


ALTER TABLE "public"."dining_halls" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."dining_tables" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "area_id" "uuid",
    "table_number" integer NOT NULL,
    "table_name" "text",
    "seats" integer DEFAULT 4 NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "hall_id" "uuid" NOT NULL,
    CONSTRAINT "dining_tables_parent_check" CHECK ((("area_id" IS NULL) OR ("hall_id" IS NOT NULL))),
    CONSTRAINT "dining_tables_seats_check" CHECK (("seats" > 0)),
    CONSTRAINT "dining_tables_table_number_check" CHECK (("table_number" > 0))
);


ALTER TABLE "public"."dining_tables" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_attendance" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid",
    "employee_id" "uuid" NOT NULL,
    "work_date" "date" NOT NULL,
    "scheduled_minutes" integer DEFAULT 0 NOT NULL,
    "break_minutes" integer DEFAULT 0 NOT NULL,
    "check_in_at" timestamp with time zone,
    "check_out_at" timestamp with time zone,
    "status" "text" DEFAULT 'present'::"text" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "actual_minutes" integer DEFAULT 0 NOT NULL,
    "late_minutes" integer DEFAULT 0 NOT NULL,
    "early_leave_minutes" integer DEFAULT 0 NOT NULL,
    "overtime_minutes" integer DEFAULT 0 NOT NULL,
    "shortage_minutes" integer DEFAULT 0 NOT NULL,
    "attendance_month_id" "uuid" NOT NULL,
    CONSTRAINT "employee_attendance_actual_minutes_check" CHECK (("actual_minutes" >= 0)),
    CONSTRAINT "employee_attendance_break_minutes_check" CHECK ((("break_minutes" >= 0) AND ("break_minutes" <= 600))),
    CONSTRAINT "employee_attendance_checkout_after_checkin" CHECK ((("check_out_at" IS NULL) OR (("check_out_at" IS NOT NULL) AND ((("check_in_at" IS NOT NULL) AND ("check_out_at" >= "check_in_at")) OR (("check_in_at" IS NULL) AND ("status" = 'missing_checkin'::"text")))))),
    CONSTRAINT "employee_attendance_early_leave_minutes_check" CHECK (("early_leave_minutes" >= 0)),
    CONSTRAINT "employee_attendance_late_minutes_check" CHECK (("late_minutes" >= 0)),
    CONSTRAINT "employee_attendance_overtime_minutes_check" CHECK (("overtime_minutes" >= 0)),
    CONSTRAINT "employee_attendance_scheduled_minutes_check" CHECK ((("scheduled_minutes" >= 0) AND ("scheduled_minutes" <= 1440))),
    CONSTRAINT "employee_attendance_shortage_minutes_check" CHECK (("shortage_minutes" >= 0)),
    CONSTRAINT "employee_attendance_status_check" CHECK (("status" = ANY (ARRAY['present'::"text", 'completed'::"text", 'absent'::"text", 'missing_checkin'::"text", 'missing_checkout'::"text", 'leave'::"text", 'holiday'::"text"])))
);


ALTER TABLE "public"."employee_attendance" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_attendance_audit" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "employee_id" "uuid" NOT NULL,
    "attendance_id" "uuid",
    "manager_user_id" "uuid" NOT NULL,
    "manager_email" "text",
    "old_values" "jsonb" NOT NULL,
    "new_values" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_attendance_audit" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employees" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid",
    "employee_code" "text",
    "name" "text" NOT NULL,
    "job_title" "text" NOT NULL,
    "department" "text",
    "phone" "text",
    "landline" "text",
    "address" "text",
    "base_salary" numeric(12,2) DEFAULT 0 NOT NULL,
    "overtime_hour_rate" numeric(10,2) DEFAULT 0 NOT NULL,
    "shortage_hour_rate" numeric(10,2) DEFAULT 0 NOT NULL,
    "shift_start" time without time zone,
    "shift_end" time without time zone,
    "break_minutes" integer DEFAULT 0 NOT NULL,
    "grace_minutes" integer DEFAULT 0 NOT NULL,
    "weekly_rest_days" smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    "hire_date" "date",
    "emergency_contact_name" "text",
    "emergency_contact_phone" "text",
    "notes" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "shift_hours" numeric(5,2) DEFAULT 8 NOT NULL,
    "employee_type" "text" DEFAULT 'employee'::"text" NOT NULL,
    "delivery_commission_per_order" numeric(12,2) DEFAULT 0 NOT NULL,
    "paid_leave_days" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "employees_base_salary_check" CHECK (("base_salary" >= (0)::numeric)),
    CONSTRAINT "employees_break_minutes_check" CHECK ((("break_minutes" >= 0) AND ("break_minutes" <= 600))),
    CONSTRAINT "employees_delivery_commission_nonnegative" CHECK (("delivery_commission_per_order" >= (0)::numeric)),
    CONSTRAINT "employees_employee_type_check" CHECK (("employee_type" = ANY (ARRAY['employee'::"text", 'driver'::"text", 'external_driver'::"text"]))),
    CONSTRAINT "employees_grace_minutes_check" CHECK ((("grace_minutes" >= 0) AND ("grace_minutes" <= 240))),
    CONSTRAINT "employees_job_title_not_blank" CHECK (("length"(TRIM(BOTH FROM "job_title")) > 0)),
    CONSTRAINT "employees_name_not_blank" CHECK (("length"(TRIM(BOTH FROM "name")) > 0)),
    CONSTRAINT "employees_overtime_hour_rate_check" CHECK (("overtime_hour_rate" >= (0)::numeric)),
    CONSTRAINT "employees_paid_leave_days_nonnegative" CHECK (("paid_leave_days" >= 0)),
    CONSTRAINT "employees_shortage_hour_rate_check" CHECK (("shortage_hour_rate" >= (0)::numeric))
);


ALTER TABLE "public"."employees" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_attendance_directory" WITH ("security_invoker"='true') AS
 SELECT "id",
    "restaurant_id",
    "employee_type",
    "name",
    "job_title",
    "is_active"
   FROM "public"."employees"
  WHERE (("employee_type" <> 'external_driver'::"text") AND "private"."has_any_app_permission"(ARRAY['attendance.view'::"text", 'attendance.manage'::"text", 'attendance.audit.view'::"text", 'attendance.cutoff.manage'::"text"]));


ALTER VIEW "public"."employee_attendance_directory" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_attendance_months" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid",
    "employee_id" "uuid" NOT NULL,
    "month_start" "date" NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "closed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "employee_attendance_months_month_start_check" CHECK ((EXTRACT("day" FROM "month_start") = (1)::numeric)),
    CONSTRAINT "employee_attendance_months_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'closed'::"text"])))
);


ALTER TABLE "public"."employee_attendance_months" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_driver_assignment_directory" WITH ("security_invoker"='false') AS
 SELECT "id",
    "name",
    "phone",
    "employee_type",
    "branch_id",
    "delivery_commission_per_order",
    "is_active",
    "restaurant_id"
   FROM "public"."employees"
  WHERE (("employee_type" = ANY (ARRAY['driver'::"text", 'external_driver'::"text"])) AND "private"."has_any_app_permission"(ARRAY['orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'revenue.driver_settlement'::"text"]));


ALTER VIEW "public"."employee_driver_assignment_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_driver_commission_directory" WITH ("security_invoker"='false') AS
 SELECT "id",
    "delivery_commission_per_order"
   FROM "public"."employees"
  WHERE (("employee_type" = ANY (ARRAY['driver'::"text", 'external_driver'::"text"])) AND "private"."has_any_app_permission"(ARRAY['employees.drivers.manage'::"text"]));


ALTER VIEW "public"."employee_driver_commission_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_driver_directory" WITH ("security_invoker"='true') AS
 SELECT "id",
    "name",
    "employee_type",
    "is_active",
    "branch_id"
   FROM "public"."employees"
  WHERE (("employee_type" = ANY (ARRAY['driver'::"text", 'external_driver'::"text"])) AND "private"."has_any_app_permission"(ARRAY['revenue.view'::"text", 'revenue.driver_settlement'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.close_day'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text"]));


ALTER VIEW "public"."employee_driver_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_driver_management_directory" WITH ("security_invoker"='true') AS
 SELECT "id",
    "restaurant_id",
    "branch_id",
    "employee_type",
    "name",
    "job_title",
    "is_active"
   FROM "public"."employees"
  WHERE (("employee_type" = ANY (ARRAY['driver'::"text", 'external_driver'::"text"])) AND "private"."has_any_app_permission"(ARRAY['employees.drivers.manage'::"text"]));


ALTER VIEW "public"."employee_driver_management_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_payroll_directory" WITH ("security_invoker"='true') AS
 SELECT "id",
    "restaurant_id",
    "employee_type",
    "name",
    "job_title",
    "is_active"
   FROM "public"."employees"
  WHERE "private"."has_any_app_permission"(ARRAY['employees.salary.view'::"text", 'employees.salary.edit'::"text", 'employees.payroll.view'::"text", 'employees.payroll.print'::"text"]);


ALTER VIEW "public"."employee_payroll_directory" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_pin_attempts" (
    "user_id" "uuid" NOT NULL,
    "failed_count" integer DEFAULT 0 NOT NULL,
    "locked_until" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_pin_attempts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_pin_credentials" (
    "employee_id" "uuid" NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "pin_hash" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_pin_credentials" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_public_directory" WITH ("security_invoker"='false') AS
 SELECT "id",
    "restaurant_id",
    "branch_id",
    "employee_type",
    "employee_code",
    "name",
    "job_title",
    "department",
    "phone",
    "landline",
    "address",
    "hire_date",
    "emergency_contact_name",
    "emergency_contact_phone",
    "notes",
    "is_active"
   FROM "public"."employees"
  WHERE "private"."has_any_app_permission"(ARRAY['employees.view'::"text", 'employees.edit'::"text", 'employees.delete'::"text"]);


ALTER VIEW "public"."employee_public_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."employee_salary_directory" WITH ("security_invoker"='false') AS
 SELECT "id",
    "base_salary",
    "overtime_hour_rate",
    "shortage_hour_rate",
    "paid_leave_days",
    "shift_start",
    "shift_end",
    "shift_hours",
    "break_minutes",
    "grace_minutes"
   FROM "public"."employees"
  WHERE "private"."has_any_app_permission"(ARRAY['employees.salary.view'::"text", 'employees.salary.edit'::"text", 'employees.payroll.view'::"text", 'employees.payroll.print'::"text"]);


ALTER VIEW "public"."employee_salary_directory" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "base_unit" "text" NOT NULL,
    "reorder_level" numeric(14,3) DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "inventory_items_base_unit_check" CHECK (("length"("btrim"("base_unit")) > 0)),
    CONSTRAINT "inventory_items_reorder_level_check" CHECK (("reorder_level" >= (0)::numeric))
);


ALTER TABLE "public"."inventory_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_stocktake_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "stocktake_id" "uuid" NOT NULL,
    "inventory_item_id" "uuid" NOT NULL,
    "expected_quantity" numeric NOT NULL,
    "actual_quantity" numeric,
    "difference_quantity" numeric GENERATED ALWAYS AS (("actual_quantity" - "expected_quantity")) STORED,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "inventory_stocktake_items_actual_check" CHECK ((("actual_quantity" IS NULL) OR ("actual_quantity" >= (0)::numeric))),
    CONSTRAINT "inventory_stocktake_items_expected_check" CHECK (("expected_quantity" >= (0)::numeric))
);


ALTER TABLE "public"."inventory_stocktake_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_stocktakes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "period_start" "date" NOT NULL,
    "period_end" "date" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "notes" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "posted_at" timestamp with time zone,
    CONSTRAINT "inventory_stocktakes_period_check" CHECK (("period_end" >= "period_start")),
    CONSTRAINT "inventory_stocktakes_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'posted'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."inventory_stocktakes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_units" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "inventory_units_name_check" CHECK (("length"("btrim"("name")) > 0))
);


ALTER TABLE "public"."inventory_units" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."kds_stations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "station_type" "text" NOT NULL,
    "partition_id" "uuid",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "grid_columns" integer DEFAULT 3 NOT NULL,
    "grid_rows" integer DEFAULT 2 NOT NULL,
    "alert_after_minutes" integer DEFAULT 10 NOT NULL,
    "order_types" "text"[] DEFAULT ARRAY['dine_in'::"text", 'takeaway'::"text", 'delivery'::"text"] NOT NULL,
    "announce_ready" boolean DEFAULT false NOT NULL,
    "announce_language" "text" DEFAULT 'auto'::"text" NOT NULL,
    CONSTRAINT "kds_station_partition_check" CHECK (((("station_type" = 'department'::"text") AND ("partition_id" IS NOT NULL)) OR (("station_type" = 'reception'::"text") AND ("partition_id" IS NULL)))),
    CONSTRAINT "kds_stations_announce_language_check" CHECK (("announce_language" = ANY (ARRAY['auto'::"text", 'ar'::"text", 'en'::"text"]))),
    CONSTRAINT "kds_stations_order_types_check" CHECK ((("order_types" IS NOT NULL) AND ("order_types" <@ ARRAY['dine_in'::"text", 'takeaway'::"text", 'delivery'::"text"]) AND (COALESCE(array_length("order_types", 1), 0) >= 1))),
    CONSTRAINT "kds_stations_alert_after_minutes_check" CHECK ((("alert_after_minutes" >= 1) AND ("alert_after_minutes" <= 240))),
    CONSTRAINT "kds_stations_grid_columns_check" CHECK ((("grid_columns" >= 1) AND ("grid_columns" <= 8))),
    CONSTRAINT "kds_stations_grid_rows_check" CHECK ((("grid_rows" >= 1) AND ("grid_rows" <= 6))),
    CONSTRAINT "kds_stations_station_type_check" CHECK (("station_type" = ANY (ARRAY['department'::"text", 'reception'::"text"])))
);


ALTER TABLE "public"."kds_stations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."menu_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "partition_id" "uuid" NOT NULL
);


ALTER TABLE "public"."menu_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."menu_ingredients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "base_unit" "text" DEFAULT 'جرام'::"text" NOT NULL,
    "inventory_item_id" "uuid",
    CONSTRAINT "menu_ingredients_name_check" CHECK (("length"("btrim"("name")) > 0))
);


ALTER TABLE "public"."menu_ingredients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."menu_partitions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."menu_partitions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_item_stock_processing" (
    "order_item_id" "uuid" NOT NULL,
    "processed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "exclusions" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL
);


ALTER TABLE "public"."order_item_stock_processing" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "product_id" "uuid",
    "variant_id" "uuid",
    "product_name" "text" NOT NULL,
    "variant_name" "text",
    "quantity" numeric(12,3) NOT NULL,
    "unit_price" numeric(12,2) NOT NULL,
    "line_total" numeric(12,2) NOT NULL,
    "printer_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "service_rate" numeric(7,3) DEFAULT 0 NOT NULL,
    "service_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "tax_rate" numeric(7,3) DEFAULT 0 NOT NULL,
    "tax_amount" numeric(12,2) DEFAULT 0 NOT NULL,
    "kds_partition_id" "uuid",
    "kds_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "kds_started_at" timestamp with time zone,
    "kds_ready_at" timestamp with time zone,
    "kds_delivered_at" timestamp with time zone,
    "cancel_burned" boolean,
    "cancel_reviewed_at" timestamp with time zone,
    "cancel_reviewed_by" "uuid",
    CONSTRAINT "order_items_kds_status_check" CHECK (("kds_status" = ANY (ARRAY['pending'::"text", 'preparing'::"text", 'ready'::"text", 'delivered'::"text"]))),
    CONSTRAINT "order_items_line_total_check" CHECK (("line_total" >= (0)::numeric)),
    CONSTRAINT "order_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "order_items_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."order_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."order_payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "order_id" "uuid" NOT NULL,
    "payment_method" "text" NOT NULL,
    "amount" numeric(12,2) NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "order_payments_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "order_payments_payment_method_check" CHECK (("payment_method" = ANY (ARRAY['cash'::"text", 'card'::"text", 'wallet'::"text", 'driver_commission'::"text"])))
);


ALTER TABLE "public"."order_payments" OWNER TO "postgres";


ALTER TABLE "public"."orders" ALTER COLUMN "invoice_number" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."orders_invoice_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



ALTER TABLE "public"."orders" ALTER COLUMN "order_number" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."orders_order_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."printers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "printer_type" "text" DEFAULT 'cashier'::"text" NOT NULL,
    "connection_type" "text" DEFAULT 'network'::"text" NOT NULL,
    "ip_address" "text" NOT NULL,
    "port" integer DEFAULT 9100 NOT NULL,
    "paper_width" integer DEFAULT 80 NOT NULL,
    "copies" integer DEFAULT 1 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "printers_connection_type_check" CHECK (("connection_type" = 'network'::"text")),
    CONSTRAINT "printers_copies_check" CHECK ((("copies" >= 1) AND ("copies" <= 5))),
    CONSTRAINT "printers_paper_width_check" CHECK (("paper_width" = ANY (ARRAY[58, 80]))),
    CONSTRAINT "printers_port_check" CHECK ((("port" >= 1) AND ("port" <= 65535))),
    CONSTRAINT "printers_printer_type_check" CHECK (("printer_type" = ANY (ARRAY['cashier'::"text", 'kitchen'::"text", 'bar'::"text", 'delivery'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."printers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."product_variants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "product_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "price_delta" numeric(12,2) DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "price_override" numeric(12,2),
    "printer_name" "text",
    "printer_id" "uuid",
    CONSTRAINT "product_variants_price_override_nonnegative" CHECK ((("price_override" IS NULL) OR ("price_override" >= (0)::numeric)))
);


ALTER TABLE "public"."product_variants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."products" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "category_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "sku" "text",
    "base_price" numeric(12,2) NOT NULL,
    "image_url" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "printer_name" "text",
    "printer_id" "uuid",
    CONSTRAINT "products_base_price_check" CHECK (("base_price" >= (0)::numeric))
);


ALTER TABLE "public"."products" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_order_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "purchase_order_id" "uuid" NOT NULL,
    "inventory_item_id" "uuid" NOT NULL,
    "quantity" numeric(14,3) NOT NULL,
    "unit_cost" numeric(14,2) DEFAULT 0 NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "purchase_order_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "purchase_order_items_unit_cost_check" CHECK (("unit_cost" >= (0)::numeric))
);


ALTER TABLE "public"."purchase_order_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "supplier_name" "text",
    "supplier_phone" "text",
    "order_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "notes" "text",
    "received_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "purchase_orders_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'received'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."purchase_orders" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."receipt_print_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "customer_settings" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "department_settings" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."receipt_print_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."recipe_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "recipe_id" "uuid" NOT NULL,
    "quantity" numeric(14,3) NOT NULL,
    "notes" "text",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "menu_ingredient_id" "uuid" NOT NULL,
    "unit" "text" DEFAULT 'جرام'::"text" NOT NULL,
    CONSTRAINT "recipe_items_quantity_check" CHECK (("quantity" > (0)::numeric))
);


ALTER TABLE "public"."recipe_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."recipes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "product_id" "uuid" NOT NULL,
    "variant_id" "uuid",
    "name" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."recipes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."restaurant_billing_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "service_enabled" boolean DEFAULT true NOT NULL,
    "service_rate" numeric(7,4) DEFAULT 12 NOT NULL,
    "tax_enabled" boolean DEFAULT true NOT NULL,
    "tax_rate" numeric(7,4) DEFAULT 14 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "restaurant_billing_settings_service_rate_check" CHECK ((("service_rate" >= (0)::numeric) AND ("service_rate" <= (100)::numeric))),
    CONSTRAINT "restaurant_billing_settings_tax_rate_check" CHECK ((("tax_rate" >= (0)::numeric) AND ("tax_rate" <= (100)::numeric)))
);


ALTER TABLE "public"."restaurant_billing_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."restaurant_charge_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "charge_type" "text" NOT NULL,
    "scope_type" "text" NOT NULL,
    "scope_id" "uuid",
    "order_type" "text",
    "is_enabled" boolean DEFAULT true NOT NULL,
    "rate" numeric(7,3) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "restaurant_charge_rules_charge_type_check" CHECK (("charge_type" = ANY (ARRAY['service'::"text", 'tax'::"text"]))),
    CONSTRAINT "restaurant_charge_rules_order_type_check" CHECK ((("order_type" IS NULL) OR ("order_type" = ANY (ARRAY['dine_in'::"text", 'takeaway'::"text", 'delivery'::"text"])))),
    CONSTRAINT "restaurant_charge_rules_rate_check" CHECK ((("rate" >= (0)::numeric) AND ("rate" <= (100)::numeric))),
    CONSTRAINT "restaurant_charge_rules_scope_check" CHECK (((("scope_type" = ANY (ARRAY['all'::"text", 'order_type'::"text"])) AND ("scope_id" IS NULL)) OR (("scope_type" = ANY (ARRAY['partition'::"text", 'category'::"text", 'product'::"text"])) AND ("scope_id" IS NOT NULL)))),
    CONSTRAINT "restaurant_charge_rules_scope_type_check" CHECK (("scope_type" = ANY (ARRAY['all'::"text", 'order_type'::"text", 'partition'::"text", 'category'::"text", 'product'::"text"])))
);


ALTER TABLE "public"."restaurant_charge_rules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."restaurants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "logo_url" "text",
    "phone" "text",
    "address" "text",
    "currency_code" "text" DEFAULT 'EGP'::"text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "attendance_cutoff_hour" smallint DEFAULT 6 NOT NULL,
    CONSTRAINT "restaurants_attendance_cutoff_hour_check" CHECK ((("attendance_cutoff_hour" >= 0) AND ("attendance_cutoff_hour" <= 23)))
);


ALTER TABLE "public"."restaurants" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_movements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "inventory_item_id" "uuid" NOT NULL,
    "movement_type" "text" NOT NULL,
    "quantity_delta" numeric(14,3) NOT NULL,
    "reference_type" "text",
    "reference_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "business_day_id" "uuid",
    CONSTRAINT "stock_movements_movement_type_check" CHECK (("movement_type" = ANY (ARRAY['purchase'::"text", 'sale'::"text", 'adjustment'::"text", 'return'::"text", 'waste'::"text"]))),
    CONSTRAINT "stock_movements_quantity_delta_check" CHECK (("quantity_delta" <> (0)::numeric))
);


ALTER TABLE "public"."stock_movements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wifi_price_tiers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "settings_id" "uuid" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "from_minute" integer NOT NULL,
    "to_minute" integer,
    "price" numeric DEFAULT 0 NOT NULL,
    "is_free" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "wifi_price_tiers_check" CHECK ((("to_minute" IS NULL) OR ("to_minute" > "from_minute"))),
    CONSTRAINT "wifi_price_tiers_from_minute_check" CHECK (("from_minute" >= 0)),
    CONSTRAINT "wifi_price_tiers_price_check" CHECK (("price" >= (0)::numeric))
);


ALTER TABLE "public"."wifi_price_tiers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wifi_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "branch_id" "uuid" NOT NULL,
    "table_id" "uuid" NOT NULL,
    "order_id" "uuid",
    "billing_scope" "text" NOT NULL,
    "device_count" integer DEFAULT 1 NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ended_at" timestamp with time zone,
    "status" "text" DEFAULT 'running'::"text" NOT NULL,
    "charged_amount" numeric DEFAULT 0 NOT NULL,
    -- أسعار الواي فاي وقت بدء الجلسة: الجلسة بتتحاسب على اللي كان متسجل لحظة بدايتها،
    -- مش على تغيير في الأسعار بعد كده. العمود ده كان ناقص من السكيما المحلية.
    "price_snapshot" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "printed_at" timestamp with time zone,
    -- إيقاف مؤقت: لحظة الإيقاف، ومجموع الوقت اللي كانت الجلسة واقفة فيه.
    -- الدقايق المحسوبة = من البداية لآخر لحظة شغالة، ناقص الوقت ده.
    "paused_at" timestamp with time zone,
    "paused_ms" bigint DEFAULT 0 NOT NULL,
    CONSTRAINT "wifi_sessions_billing_scope_check" CHECK (("billing_scope" = ANY (ARRAY['table'::"text", 'device'::"text"]))),
    CONSTRAINT "wifi_sessions_charged_amount_check" CHECK (("charged_amount" >= (0)::numeric)),
    CONSTRAINT "wifi_sessions_device_count_check" CHECK (("device_count" >= 1)),
    CONSTRAINT "wifi_sessions_status_check" CHECK (("status" = ANY (ARRAY['running'::"text", 'paused'::"text", 'stopped'::"text", 'billed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."wifi_sessions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wifi_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "restaurant_id" "uuid" NOT NULL,
    "is_enabled" boolean DEFAULT false NOT NULL,
    "charging_mode" "text" DEFAULT 'paid'::"text" NOT NULL,
    "billing_scope" "text" DEFAULT 'table'::"text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "wifi_settings_billing_scope_check" CHECK (("billing_scope" = ANY (ARRAY['table'::"text", 'device'::"text"]))),
    CONSTRAINT "wifi_settings_charging_mode_check" CHECK (("charging_mode" = ANY (ARRAY['free'::"text", 'paid'::"text"])))
);


ALTER TABLE "public"."wifi_settings" OWNER TO "postgres";


ALTER TABLE ONLY "public"."app_user_permissions"
    ADD CONSTRAINT "app_user_permissions_pkey" PRIMARY KEY ("user_id", "permission_key");



ALTER TABLE ONLY "public"."app_users"
    ADD CONSTRAINT "app_users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."app_users"
    ADD CONSTRAINT "app_users_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_restaurant_id_name_key" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."business_days"
    ADD CONSTRAINT "business_days_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customer_addresses"
    ADD CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_restaurant_phone_unique" UNIQUE ("restaurant_id", "phone");



ALTER TABLE ONLY "public"."dining_areas"
    ADD CONSTRAINT "dining_areas_hall_id_name_key" UNIQUE ("hall_id", "name");



ALTER TABLE ONLY "public"."dining_areas"
    ADD CONSTRAINT "dining_areas_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."dining_halls"
    ADD CONSTRAINT "dining_halls_branch_id_name_key" UNIQUE ("branch_id", "name");



ALTER TABLE ONLY "public"."dining_halls"
    ADD CONSTRAINT "dining_halls_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."dining_tables"
    ADD CONSTRAINT "dining_tables_area_id_table_number_key" UNIQUE ("area_id", "table_number");



ALTER TABLE ONLY "public"."dining_tables"
    ADD CONSTRAINT "dining_tables_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_attendance_audit"
    ADD CONSTRAINT "employee_attendance_audit_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_attendance_months"
    ADD CONSTRAINT "employee_attendance_months_employee_id_month_start_key" UNIQUE ("employee_id", "month_start");



ALTER TABLE ONLY "public"."employee_attendance_months"
    ADD CONSTRAINT "employee_attendance_months_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_one_per_day" UNIQUE ("employee_id", "work_date");



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_pin_attempts"
    ADD CONSTRAINT "employee_pin_attempts_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."employee_pin_credentials"
    ADD CONSTRAINT "employee_pin_credentials_pkey" PRIMARY KEY ("employee_id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_code_unique_per_restaurant" UNIQUE ("restaurant_id", "employee_code");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_restaurant_id_name_key" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."inventory_stocktake_items"
    ADD CONSTRAINT "inventory_stocktake_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_stocktake_items"
    ADD CONSTRAINT "inventory_stocktake_items_unique" UNIQUE ("stocktake_id", "inventory_item_id");



ALTER TABLE ONLY "public"."inventory_stocktakes"
    ADD CONSTRAINT "inventory_stocktakes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_units"
    ADD CONSTRAINT "inventory_units_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_units"
    ADD CONSTRAINT "inventory_units_restaurant_id_name_key" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."kds_stations"
    ADD CONSTRAINT "kds_stations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."menu_categories"
    ADD CONSTRAINT "menu_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."menu_categories"
    ADD CONSTRAINT "menu_categories_restaurant_id_name_key" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."menu_ingredients"
    ADD CONSTRAINT "menu_ingredients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."menu_partitions"
    ADD CONSTRAINT "menu_partitions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."menu_partitions"
    ADD CONSTRAINT "menu_partitions_restaurant_name_unique" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."order_item_stock_processing"
    ADD CONSTRAINT "order_item_stock_processing_pkey" PRIMARY KEY ("order_item_id");



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."order_payments"
    ADD CONSTRAINT "order_payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."printers"
    ADD CONSTRAINT "printers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."printers"
    ADD CONSTRAINT "printers_restaurant_endpoint_unique" UNIQUE ("restaurant_id", "ip_address", "port");



ALTER TABLE ONLY "public"."printers"
    ADD CONSTRAINT "printers_restaurant_name_unique" UNIQUE ("restaurant_id", "name");



ALTER TABLE ONLY "public"."product_variants"
    ADD CONSTRAINT "product_variants_id_product_id_unique" UNIQUE ("id", "product_id");



ALTER TABLE ONLY "public"."product_variants"
    ADD CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."product_variants"
    ADD CONSTRAINT "product_variants_product_id_name_key" UNIQUE ("product_id", "name");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_restaurant_id_sku_key" UNIQUE ("restaurant_id", "sku");



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_purchase_order_id_inventory_item_id_key" UNIQUE ("purchase_order_id", "inventory_item_id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."receipt_print_settings"
    ADD CONSTRAINT "receipt_print_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."receipt_print_settings"
    ADD CONSTRAINT "receipt_print_settings_restaurant_id_key" UNIQUE ("restaurant_id");



ALTER TABLE ONLY "public"."recipe_items"
    ADD CONSTRAINT "recipe_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."recipe_items"
    ADD CONSTRAINT "recipe_items_recipe_id_menu_ingredient_id_key" UNIQUE ("recipe_id", "menu_ingredient_id");



ALTER TABLE ONLY "public"."recipes"
    ADD CONSTRAINT "recipes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."restaurant_billing_settings"
    ADD CONSTRAINT "restaurant_billing_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."restaurant_billing_settings"
    ADD CONSTRAINT "restaurant_billing_settings_restaurant_id_key" UNIQUE ("restaurant_id");



ALTER TABLE ONLY "public"."restaurant_charge_rules"
    ADD CONSTRAINT "restaurant_charge_rules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."restaurants"
    ADD CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wifi_price_tiers"
    ADD CONSTRAINT "wifi_price_tiers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wifi_sessions"
    ADD CONSTRAINT "wifi_sessions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wifi_settings"
    ADD CONSTRAINT "wifi_settings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wifi_settings"
    ADD CONSTRAINT "wifi_settings_restaurant_id_key" UNIQUE ("restaurant_id");



CREATE INDEX "branches_restaurant_id_idx" ON "public"."branches" USING "btree" ("restaurant_id");



CREATE INDEX "business_days_branch_history" ON "public"."business_days" USING "btree" ("branch_id", "business_day_number" DESC);



CREATE UNIQUE INDEX "business_days_one_open_per_branch" ON "public"."business_days" USING "btree" ("branch_id") WHERE ("status" = 'open'::"text");



CREATE INDEX "customer_addresses_customer_idx" ON "public"."customer_addresses" USING "btree" ("customer_id", "is_default" DESC, "created_at");



CREATE UNIQUE INDEX "customers_restaurant_normalized_phone_uidx" ON "public"."customers" USING "btree" ("restaurant_id", "regexp_replace"("phone", '\D'::"text", ''::"text", 'g'::"text"));



CREATE INDEX "customers_restaurant_phone_search_idx" ON "public"."customers" USING "btree" ("restaurant_id", "phone" "text_pattern_ops");



CREATE INDEX "dining_areas_hall_sort_idx" ON "public"."dining_areas" USING "btree" ("hall_id", "sort_order");



CREATE INDEX "dining_halls_branch_sort_idx" ON "public"."dining_halls" USING "btree" ("branch_id", "sort_order");



CREATE INDEX "dining_tables_area_sort_idx" ON "public"."dining_tables" USING "btree" ("area_id", "sort_order");



CREATE UNIQUE INDEX "dining_tables_hall_number_unique" ON "public"."dining_tables" USING "btree" ("hall_id", "table_number");



CREATE INDEX "dining_tables_hall_sort_idx" ON "public"."dining_tables" USING "btree" ("hall_id", "sort_order", "table_number");



CREATE INDEX "employee_attendance_employee_date_idx" ON "public"."employee_attendance" USING "btree" ("employee_id", "work_date" DESC);



CREATE INDEX "employee_attendance_month_id_date_idx" ON "public"."employee_attendance" USING "btree" ("attendance_month_id", "work_date");



CREATE UNIQUE INDEX "employee_attendance_one_open_per_employee" ON "public"."employee_attendance" USING "btree" ("employee_id") WHERE (("status" = 'present'::"text") AND ("check_in_at" IS NOT NULL) AND ("check_out_at" IS NULL));



CREATE INDEX "employee_attendance_restaurant_date_idx" ON "public"."employee_attendance" USING "btree" ("restaurant_id", "work_date" DESC);



CREATE INDEX "employees_restaurant_active_idx" ON "public"."employees" USING "btree" ("restaurant_id", "is_active", "name");



CREATE INDEX "employees_restaurant_type_active_idx" ON "public"."employees" USING "btree" ("restaurant_id", "employee_type", "is_active");



CREATE INDEX "inventory_items_restaurant_idx" ON "public"."inventory_items" USING "btree" ("restaurant_id");



CREATE INDEX "inventory_stocktake_items_stocktake_idx" ON "public"."inventory_stocktake_items" USING "btree" ("stocktake_id");



CREATE INDEX "inventory_stocktakes_restaurant_period_idx" ON "public"."inventory_stocktakes" USING "btree" ("restaurant_id", "period_end" DESC);



CREATE INDEX "inventory_units_restaurant_active_idx" ON "public"."inventory_units" USING "btree" ("restaurant_id", "is_active", "name");



CREATE INDEX "kds_stations_branch_active_idx" ON "public"."kds_stations" USING "btree" ("branch_id", "is_active", "sort_order");



CREATE INDEX "menu_categories_partition_sort_idx" ON "public"."menu_categories" USING "btree" ("partition_id", "sort_order");



CREATE INDEX "menu_categories_restaurant_sort_idx" ON "public"."menu_categories" USING "btree" ("restaurant_id", "sort_order");



CREATE INDEX "menu_ingredients_inventory_item_idx" ON "public"."menu_ingredients" USING "btree" ("inventory_item_id");



CREATE UNIQUE INDEX "menu_ingredients_restaurant_name_unique" ON "public"."menu_ingredients" USING "btree" ("restaurant_id", "lower"("name"));



CREATE INDEX "menu_partitions_restaurant_sort_idx" ON "public"."menu_partitions" USING "btree" ("restaurant_id", "sort_order");



CREATE INDEX "order_items_kds_queue_idx" ON "public"."order_items" USING "btree" ("kds_partition_id", "kds_status", "created_at");



CREATE INDEX "order_items_order_id_idx" ON "public"."order_items" USING "btree" ("order_id");



CREATE INDEX "order_payments_order_id_idx" ON "public"."order_payments" USING "btree" ("order_id");



CREATE UNIQUE INDEX "orders_business_day_invoice_number_key" ON "public"."orders" USING "btree" ("business_day_id", "invoice_number");



CREATE UNIQUE INDEX "orders_business_day_order_number_key" ON "public"."orders" USING "btree" ("business_day_id", "order_number");



CREATE INDEX "orders_created_by_user_id_idx" ON "public"."orders" USING "btree" ("created_by_user_id");



CREATE INDEX "orders_delivery_driver_id_idx" ON "public"."orders" USING "btree" ("delivery_driver_id") WHERE ("delivery_driver_id" IS NOT NULL);



CREATE INDEX "orders_driver_received_day_idx" ON "public"."orders" USING "btree" ("business_day_id", "delivery_driver_id") WHERE ("delivery_driver_received" IS TRUE);



CREATE INDEX "orders_restaurant_branch_created_idx" ON "public"."orders" USING "btree" ("restaurant_id", "branch_id", "created_at" DESC);



CREATE INDEX "orders_type_status_idx" ON "public"."orders" USING "btree" ("order_type", "status");



CREATE INDEX "printers_restaurant_type_idx" ON "public"."printers" USING "btree" ("restaurant_id", "printer_type");



CREATE INDEX "product_variants_printer_id_idx" ON "public"."product_variants" USING "btree" ("printer_id");



CREATE INDEX "product_variants_product_sort_idx" ON "public"."product_variants" USING "btree" ("product_id", "sort_order");



CREATE INDEX "products_printer_id_idx" ON "public"."products" USING "btree" ("printer_id");



CREATE INDEX "products_restaurant_category_sort_idx" ON "public"."products" USING "btree" ("restaurant_id", "category_id", "sort_order");



CREATE INDEX "purchase_order_items_order_idx" ON "public"."purchase_order_items" USING "btree" ("purchase_order_id");



CREATE INDEX "purchase_orders_restaurant_date_idx" ON "public"."purchase_orders" USING "btree" ("restaurant_id", "order_date" DESC);



CREATE INDEX "recipe_items_recipe_idx" ON "public"."recipe_items" USING "btree" ("recipe_id");



CREATE UNIQUE INDEX "recipes_one_default_per_product" ON "public"."recipes" USING "btree" ("product_id") WHERE ("variant_id" IS NULL);



CREATE UNIQUE INDEX "recipes_one_per_variant" ON "public"."recipes" USING "btree" ("variant_id") WHERE ("variant_id" IS NOT NULL);



CREATE INDEX "recipes_product_idx" ON "public"."recipes" USING "btree" ("product_id");



CREATE INDEX "restaurant_charge_rules_lookup" ON "public"."restaurant_charge_rules" USING "btree" ("restaurant_id", "charge_type", "is_enabled");



CREATE UNIQUE INDEX "restaurant_charge_rules_unique_scope" ON "public"."restaurant_charge_rules" USING "btree" ("restaurant_id", "charge_type", "scope_type", COALESCE("scope_id", '00000000-0000-0000-0000-000000000000'::"uuid"), COALESCE("order_type", '*'::"text"));



CREATE INDEX "stock_movements_business_day_idx" ON "public"."stock_movements" USING "btree" ("business_day_id", "created_at" DESC);



CREATE INDEX "stock_movements_inventory_created_idx" ON "public"."stock_movements" USING "btree" ("inventory_item_id", "created_at" DESC);



CREATE INDEX "stock_movements_item_date_idx" ON "public"."stock_movements" USING "btree" ("inventory_item_id", "created_at" DESC);



CREATE UNIQUE INDEX "stock_movements_order_item_deduction_uidx" ON "public"."stock_movements" USING "btree" ("reference_id", "inventory_item_id") WHERE (("reference_type" = 'order_item_recipe'::"text") AND ("reference_id" IS NOT NULL));



CREATE INDEX "wifi_sessions_active_table_idx" ON "public"."wifi_sessions" USING "btree" ("table_id", "started_at" DESC) WHERE ("status" = 'running'::"text");



CREATE INDEX "wifi_sessions_order_idx" ON "public"."wifi_sessions" USING "btree" ("order_id");



CREATE OR REPLACE TRIGGER "branches_set_updated_at" BEFORE UPDATE ON "public"."branches" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "employee_attendance_month_link" BEFORE INSERT OR UPDATE OF "employee_id", "work_date" ON "public"."employee_attendance" FOR EACH ROW EXECUTE FUNCTION "public"."link_employee_attendance_month"();



CREATE OR REPLACE TRIGGER "employee_attendance_normalize_missing_checkout" BEFORE INSERT OR UPDATE ON "public"."employee_attendance" FOR EACH ROW EXECUTE FUNCTION "public"."normalize_missing_checkout_attendance"();



CREATE OR REPLACE TRIGGER "employee_create_current_attendance_month" AFTER INSERT ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "public"."create_employee_current_attendance_month"();



CREATE OR REPLACE TRIGGER "employees_permission_field_guard" BEFORE INSERT OR UPDATE ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "private"."guard_employee_field_permissions"();



CREATE OR REPLACE TRIGGER "inventory_items_set_updated_at" BEFORE UPDATE ON "public"."inventory_items" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "menu_categories_set_updated_at" BEFORE UPDATE ON "public"."menu_categories" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "order_items_sync_charge_amounts" BEFORE INSERT OR UPDATE OF "line_total", "quantity", "service_rate", "tax_rate" ON "public"."order_items" FOR EACH ROW EXECUTE FUNCTION "public"."sync_order_item_charge_amounts"();



CREATE OR REPLACE TRIGGER "orders_assign_business_day" BEFORE INSERT ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."assign_order_business_day"();



CREATE OR REPLACE TRIGGER "orders_sync_totals_from_items" BEFORE UPDATE ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."sync_order_totals_from_items"();



CREATE OR REPLACE TRIGGER "prevent_delivery_driver_reassignment_before_update" BEFORE UPDATE OF "delivery_driver_id", "delivery_driver_received" ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_delivery_driver_reassignment"();



CREATE OR REPLACE TRIGGER "prevent_external_driver_attendance" BEFORE INSERT OR UPDATE OF "employee_id" ON "public"."employee_attendance" FOR EACH ROW EXECUTE FUNCTION "public"."reject_external_driver_attendance"();



CREATE OR REPLACE TRIGGER "prevent_external_driver_pin" BEFORE INSERT OR UPDATE OF "employee_id" ON "public"."employee_pin_credentials" FOR EACH ROW EXECUTE FUNCTION "public"."reject_external_driver_pin"();



CREATE OR REPLACE TRIGGER "product_variants_set_updated_at" BEFORE UPDATE ON "public"."product_variants" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "products_set_updated_at" BEFORE UPDATE ON "public"."products" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "recipe_items_set_updated_at" BEFORE UPDATE ON "public"."recipe_items" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "recipes_set_updated_at" BEFORE UPDATE ON "public"."recipes" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "restaurants_set_updated_at" BEFORE UPDATE ON "public"."restaurants" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_dining_areas_updated_at" BEFORE UPDATE ON "public"."dining_areas" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_dining_halls_updated_at" BEFORE UPDATE ON "public"."dining_halls" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_dining_tables_updated_at" BEFORE UPDATE ON "public"."dining_tables" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_employee_attendance_updated_at" BEFORE UPDATE ON "public"."employee_attendance" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_employees_updated_at" BEFORE UPDATE ON "public"."employees" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "stock_movements_assign_business_day" BEFORE INSERT ON "public"."stock_movements" FOR EACH ROW EXECUTE FUNCTION "public"."assign_stock_movement_business_day"();



CREATE OR REPLACE TRIGGER "trg_cancel_order_when_last_item_removed" AFTER DELETE ON "public"."order_items" FOR EACH ROW EXECUTE FUNCTION "public"."cancel_order_when_last_item_removed"();



CREATE OR REPLACE TRIGGER "trg_customer_addresses_updated_at" BEFORE UPDATE ON "public"."customer_addresses" FOR EACH ROW EXECUTE FUNCTION "public"."set_customer_updated_at"();



CREATE OR REPLACE TRIGGER "trg_customers_updated_at" BEFORE UPDATE ON "public"."customers" FOR EACH ROW EXECUTE FUNCTION "public"."set_customer_updated_at"();



CREATE OR REPLACE TRIGGER "validate_delivery_order_customer_before_write" BEFORE INSERT OR UPDATE OF "order_type", "customer_id", "customer_address_id", "restaurant_id" ON "public"."orders" FOR EACH ROW EXECUTE FUNCTION "public"."validate_delivery_order_customer"();



ALTER TABLE ONLY "public"."app_user_permissions"
    ADD CONSTRAINT "app_user_permissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."app_users"
    ADD CONSTRAINT "app_users_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."branches"
    ADD CONSTRAINT "branches_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."business_days"
    ADD CONSTRAINT "business_days_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."customer_addresses"
    ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."dining_areas"
    ADD CONSTRAINT "dining_areas_hall_id_fkey" FOREIGN KEY ("hall_id") REFERENCES "public"."dining_halls"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."dining_halls"
    ADD CONSTRAINT "dining_halls_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."dining_tables"
    ADD CONSTRAINT "dining_tables_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "public"."dining_areas"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."dining_tables"
    ADD CONSTRAINT "dining_tables_hall_id_fkey" FOREIGN KEY ("hall_id") REFERENCES "public"."dining_halls"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance_audit"
    ADD CONSTRAINT "employee_attendance_audit_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "public"."employee_attendance"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_attendance_audit"
    ADD CONSTRAINT "employee_attendance_audit_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance_audit"
    ADD CONSTRAINT "employee_attendance_audit_manager_user_id_fkey" FOREIGN KEY ("manager_user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."employee_attendance_audit"
    ADD CONSTRAINT "employee_attendance_audit_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_month_id_fkey" FOREIGN KEY ("attendance_month_id") REFERENCES "public"."employee_attendance_months"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance_months"
    ADD CONSTRAINT "employee_attendance_months_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_attendance_months"
    ADD CONSTRAINT "employee_attendance_months_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance_months"
    ADD CONSTRAINT "employee_attendance_months_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_attendance"
    ADD CONSTRAINT "employee_attendance_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_pin_credentials"
    ADD CONSTRAINT "employee_pin_credentials_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_pin_credentials"
    ADD CONSTRAINT "employee_pin_credentials_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inventory_stocktake_items"
    ADD CONSTRAINT "inventory_stocktake_items_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."inventory_stocktake_items"
    ADD CONSTRAINT "inventory_stocktake_items_stocktake_id_fkey" FOREIGN KEY ("stocktake_id") REFERENCES "public"."inventory_stocktakes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inventory_stocktakes"
    ADD CONSTRAINT "inventory_stocktakes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."inventory_stocktakes"
    ADD CONSTRAINT "inventory_stocktakes_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inventory_units"
    ADD CONSTRAINT "inventory_units_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kds_stations"
    ADD CONSTRAINT "kds_stations_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."kds_stations"
    ADD CONSTRAINT "kds_stations_partition_id_fkey" FOREIGN KEY ("partition_id") REFERENCES "public"."menu_partitions"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."kds_stations"
    ADD CONSTRAINT "kds_stations_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."menu_categories"
    ADD CONSTRAINT "menu_categories_partition_id_fkey" FOREIGN KEY ("partition_id") REFERENCES "public"."menu_partitions"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."menu_categories"
    ADD CONSTRAINT "menu_categories_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."menu_ingredients"
    ADD CONSTRAINT "menu_ingredients_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."menu_ingredients"
    ADD CONSTRAINT "menu_ingredients_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."menu_partitions"
    ADD CONSTRAINT "menu_partitions_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_item_stock_processing"
    ADD CONSTRAINT "order_item_stock_processing_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_kds_partition_id_fkey" FOREIGN KEY ("kds_partition_id") REFERENCES "public"."menu_partitions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_printer_id_fkey" FOREIGN KEY ("printer_id") REFERENCES "public"."printers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_items"
    ADD CONSTRAINT "order_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."order_payments"
    ADD CONSTRAINT "order_payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_business_day_id_fkey" FOREIGN KEY ("business_day_id") REFERENCES "public"."business_days"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_customer_address_id_fkey" FOREIGN KEY ("customer_address_id") REFERENCES "public"."customer_addresses"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_delivery_driver_id_fkey" FOREIGN KEY ("delivery_driver_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id");



ALTER TABLE ONLY "public"."orders"
    ADD CONSTRAINT "orders_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id");



ALTER TABLE ONLY "public"."printers"
    ADD CONSTRAINT "printers_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."product_variants"
    ADD CONSTRAINT "product_variants_printer_id_fkey" FOREIGN KEY ("printer_id") REFERENCES "public"."printers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."product_variants"
    ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."menu_categories"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_printer_id_fkey" FOREIGN KEY ("printer_id") REFERENCES "public"."printers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."products"
    ADD CONSTRAINT "products_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."receipt_print_settings"
    ADD CONSTRAINT "receipt_print_settings_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."recipe_items"
    ADD CONSTRAINT "recipe_items_menu_ingredient_id_fkey" FOREIGN KEY ("menu_ingredient_id") REFERENCES "public"."menu_ingredients"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."recipe_items"
    ADD CONSTRAINT "recipe_items_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."recipes"
    ADD CONSTRAINT "recipes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."recipes"
    ADD CONSTRAINT "recipes_variant_belongs_to_product" FOREIGN KEY ("variant_id", "product_id") REFERENCES "public"."product_variants"("id", "product_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."restaurant_billing_settings"
    ADD CONSTRAINT "restaurant_billing_settings_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."restaurant_charge_rules"
    ADD CONSTRAINT "restaurant_charge_rules_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_business_day_id_fkey" FOREIGN KEY ("business_day_id") REFERENCES "public"."business_days"("id");



ALTER TABLE ONLY "public"."stock_movements"
    ADD CONSTRAINT "stock_movements_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."wifi_price_tiers"
    ADD CONSTRAINT "wifi_price_tiers_settings_id_fkey" FOREIGN KEY ("settings_id") REFERENCES "public"."wifi_settings"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wifi_sessions"
    ADD CONSTRAINT "wifi_sessions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wifi_sessions"
    ADD CONSTRAINT "wifi_sessions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."wifi_sessions"
    ADD CONSTRAINT "wifi_sessions_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wifi_sessions"
    ADD CONSTRAINT "wifi_sessions_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wifi_settings"
    ADD CONSTRAINT "wifi_settings_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE CASCADE;



CREATE POLICY "active app users only" ON "public"."app_user_permissions" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."app_users" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."branches" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."business_days" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."customer_addresses" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."customers" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."dining_areas" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."dining_halls" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."dining_tables" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employee_attendance" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employee_attendance_audit" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employee_attendance_months" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employee_pin_attempts" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employee_pin_credentials" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."employees" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."inventory_items" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."inventory_stocktake_items" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."inventory_stocktakes" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."inventory_units" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."kds_stations" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."menu_categories" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."menu_ingredients" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."menu_partitions" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."order_item_stock_processing" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."order_items" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."order_payments" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."orders" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."printers" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."product_variants" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."products" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."purchase_order_items" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."purchase_orders" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."receipt_print_settings" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."recipe_items" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."recipes" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."restaurant_billing_settings" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."restaurant_charge_rules" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."restaurants" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."stock_movements" AS RESTRICTIVE TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."wifi_price_tiers" TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."wifi_sessions" TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



CREATE POLICY "active app users only" ON "public"."wifi_settings" TO "authenticated" USING ("public"."is_active_app_user"()) WITH CHECK ("public"."is_active_app_user"());



ALTER TABLE "public"."app_user_permissions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."app_users" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "authenticated inventory access" ON "public"."inventory_items" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated inventory stocktake access" ON "public"."inventory_stocktakes" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated inventory stocktake item access" ON "public"."inventory_stocktake_items" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated inventory unit access" ON "public"."inventory_units" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated managers can read attendance audit" ON "public"."employee_attendance_audit" FOR SELECT TO "authenticated" USING (("auth"."uid"() IS NOT NULL));



CREATE POLICY "authenticated order item stock processing" ON "public"."order_item_stock_processing" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated purchase order access" ON "public"."purchase_orders" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated purchase order item access" ON "public"."purchase_order_items" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated stock movement access" ON "public"."stock_movements" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage branches" ON "public"."branches" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage business days" ON "public"."business_days" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage customer addresses" ON "public"."customer_addresses" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage customers" ON "public"."customers" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage dining areas" ON "public"."dining_areas" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage dining halls" ON "public"."dining_halls" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage dining tables" ON "public"."dining_tables" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage employees" ON "public"."employees" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage kds stations" ON "public"."kds_stations" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage menu categories" ON "public"."menu_categories" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage menu ingredients" ON "public"."menu_ingredients" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage menu partitions" ON "public"."menu_partitions" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage order items" ON "public"."order_items" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage order payments" ON "public"."order_payments" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage orders" ON "public"."orders" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage printers" ON "public"."printers" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage product variants" ON "public"."product_variants" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage products" ON "public"."products" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage receipt print settings" ON "public"."receipt_print_settings" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage recipe items" ON "public"."recipe_items" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage recipes" ON "public"."recipes" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage restaurant billing settings" ON "public"."restaurant_billing_settings" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage restaurant charge rules" ON "public"."restaurant_charge_rules" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can manage restaurants" ON "public"."restaurants" TO "authenticated" USING (true) WITH CHECK (true);



CREATE POLICY "authenticated users can read employee attendance" ON "public"."employee_attendance" FOR SELECT TO "authenticated" USING (("auth"."uid"() IS NOT NULL));



CREATE POLICY "authenticated users can read employee attendance months" ON "public"."employee_attendance_months" FOR SELECT TO "authenticated" USING (("auth"."uid"() IS NOT NULL));



ALTER TABLE "public"."branches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."business_days" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customer_addresses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."customers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."dining_areas" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."dining_halls" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."dining_tables" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "egsoft_permission_delete" ON "public"."app_user_permissions" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."app_users" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."branches" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."business_days" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{revenue.close_day}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."customer_addresses" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_delete" ON "public"."customers" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_delete" ON "public"."dining_areas" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{halls.manage,tables.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."dining_halls" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{halls.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."dining_tables" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{tables.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employee_attendance" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employee_attendance_audit" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employee_attendance_months" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employee_pin_attempts" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employee_pin_credentials" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{employees.delete}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."employees" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{employees.delete}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."inventory_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.items.delete,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."inventory_stocktake_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.stocktake.post,inventory.stocktake}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."inventory_stocktakes" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.stocktake.post,inventory.stocktake}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."inventory_units" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.units.manage,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."kds_stations" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{kds.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."menu_categories" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.categories.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."menu_ingredients" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.ingredients.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."menu_partitions" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.partitions.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."order_item_stock_processing" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{orders.cancel,inventory.waste.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."order_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text", 'orders.cancel'::"text"]) OR (EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "order_items"."order_id") AND ("o"."created_by_user_id" = "auth"."uid"()) AND ("o"."status" = 'open'::"text") AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]))))));



CREATE POLICY "egsoft_permission_delete" ON "public"."order_payments" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{orders.pay,revenue.driver_settlement}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."orders" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{orders.cancel}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."printers" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{printers.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."product_variants" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.products.delete}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."products" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.products.delete}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."purchase_order_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."purchase_orders" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."receipt_print_settings" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{receipts.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."recipe_items" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."recipes" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."restaurant_billing_settings" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."restaurant_charge_rules" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.charges.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."restaurants" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."stock_movements" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.waste.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."wifi_price_tiers" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."wifi_sessions" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.sessions.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_delete" ON "public"."wifi_settings" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."app_user_permissions" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."app_users" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."branches" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."business_days" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"(ARRAY['pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text"]));



CREATE POLICY "egsoft_permission_insert" ON "public"."customer_addresses" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (("private"."has_any_app_permission"(ARRAY['orders.create'::"text"]) AND "private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.delivery'::"text"])));



CREATE POLICY "egsoft_permission_insert" ON "public"."customers" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (("private"."has_any_app_permission"(ARRAY['orders.create'::"text"]) AND "private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.delivery'::"text"])));



CREATE POLICY "egsoft_permission_insert" ON "public"."dining_areas" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{halls.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."dining_halls" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{halls.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."dining_tables" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{tables.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employee_attendance" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employee_attendance_audit" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employee_attendance_months" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employee_pin_attempts" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employee_pin_credentials" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{employees.create}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."employees" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{employees.create}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."inventory_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.items.create,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."inventory_stocktake_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.stocktake.create,inventory.stocktake}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."inventory_stocktakes" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.stocktake.create,inventory.stocktake}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."inventory_units" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.units.manage,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."kds_stations" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{kds.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."menu_categories" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.categories.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."menu_ingredients" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.ingredients.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."menu_partitions" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.partitions.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."order_item_stock_processing" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{orders.cancel,inventory.waste.manage,inventory.stocktake.post}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."order_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"]) OR (EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "order_items"."order_id") AND ("o"."created_by_user_id" = "auth"."uid"()) AND ("o"."status" = 'open'::"text") AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]))))));



CREATE POLICY "egsoft_permission_insert" ON "public"."order_payments" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{orders.pay,revenue.driver_settlement}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."orders" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ((("created_by_user_id" = "auth"."uid"()) AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]) AND ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text"]) OR (("order_type" = 'dine_in'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.hall'::"text"])) OR (("order_type" = 'takeaway'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.takeaway'::"text"])) OR (("order_type" = 'delivery'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.delivery'::"text"])))));



CREATE POLICY "egsoft_permission_insert" ON "public"."printers" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{printers.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."product_variants" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.products.create}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."products" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.products.create}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."purchase_order_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.purchases.create,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."purchase_orders" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{inventory.purchases.create,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."receipt_print_settings" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{receipts.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."recipe_items" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."recipes" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."restaurant_billing_settings" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."restaurant_charge_rules" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{menu.charges.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."restaurants" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."stock_movements" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"(ARRAY['inventory.purchases.receive'::"text", 'inventory.waste.manage'::"text", 'inventory.stocktake.post'::"text", 'orders.cancel'::"text"]));



CREATE POLICY "egsoft_permission_insert" ON "public"."wifi_price_tiers" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."wifi_sessions" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{wifi.sessions.manage,orders.create}'::"text"[]));



CREATE POLICY "egsoft_permission_insert" ON "public"."wifi_settings" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."app_user_permissions" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (("private"."has_any_app_permission"('{users.view,users.manage}'::"text"[]) OR ("user_id" = "auth"."uid"())));



CREATE POLICY "egsoft_permission_select" ON "public"."app_users" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (("private"."has_any_app_permission"('{users.view,users.manage}'::"text"[]) OR ("id" = "auth"."uid"())));



CREATE POLICY "egsoft_permission_select" ON "public"."branches" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{pos.view,pos.hall,pos.takeaway,pos.delivery,pos.all,orders.view,orders.create,orders.edit,orders.cancel,orders.discount,orders.transfer,orders.pay,orders.print,orders.export,orders.assign_driver,orders.receive_driver,orders.comment,revenue.view,revenue.history.view,revenue.print,revenue.driver_settlement,revenue.close_day,employees.view,employees.create,employees.edit,employees.delete,employees.drivers.manage,employees.salary.view,employees.salary.edit,employees.payroll.view,employees.payroll.print,attendance.view,attendance.manage,attendance.cutoff.manage,attendance.audit.view,inventory.view,inventory.items.view,inventory.items.create,inventory.items.edit,inventory.items.delete,inventory.items.manage,inventory.purchases.view,inventory.purchases.create,inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage,inventory.stocktake.view,inventory.stocktake.create,inventory.stocktake.edit,inventory.stocktake.post,inventory.stocktake,inventory.waste.view,inventory.waste.manage,inventory.movements.view,inventory.print,inventory.units.manage,menu.view,menu.products.view,menu.products.create,menu.products.edit,menu.products.delete,menu.categories.view,menu.categories.manage,menu.partitions.view,menu.partitions.manage,menu.ingredients.view,menu.ingredients.manage,menu.recipes.view,menu.recipes.manage,menu.charges.view,menu.charges.manage,printers.view,printers.manage,printers.test,halls.view,halls.manage,tables.view,tables.manage,receipts.view,receipts.manage,wifi.view,wifi.manage,wifi.sessions.manage,kds.view,kds.manage,kds.orders.update,billing.view,billing.update,users.view,users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."business_days" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'orders.view'::"text", 'orders.create'::"text", 'orders.edit'::"text", 'orders.cancel'::"text", 'orders.discount'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.print'::"text", 'orders.export'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'orders.comment'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text", 'inventory.view'::"text", 'inventory.waste.view'::"text", 'inventory.waste.manage'::"text", 'inventory.stocktake.view'::"text", 'inventory.stocktake.create'::"text", 'inventory.stocktake.edit'::"text", 'inventory.stocktake.post'::"text", 'inventory.stocktake'::"text", 'inventory.movements.view'::"text", 'inventory.print'::"text", 'kds.view'::"text", 'kds.manage'::"text", 'kds.orders.update'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."customer_addresses" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.delivery'::"text", 'orders.view'::"text", 'orders.edit'::"text", 'orders.cancel'::"text", 'orders.discount'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.print'::"text", 'orders.export'::"text", 'orders.comment'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.close_day'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."customers" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.delivery'::"text", 'orders.view'::"text", 'orders.edit'::"text", 'orders.cancel'::"text", 'orders.discount'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.print'::"text", 'orders.export'::"text", 'orders.comment'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.close_day'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."dining_areas" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.hall'::"text", 'halls.view'::"text", 'halls.manage'::"text", 'tables.view'::"text", 'tables.manage'::"text", 'orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."dining_halls" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.hall'::"text", 'halls.view'::"text", 'halls.manage'::"text", 'tables.view'::"text", 'tables.manage'::"text", 'orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."dining_tables" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'pos.all'::"text", 'pos.hall'::"text", 'tables.view'::"text", 'tables.manage'::"text", 'halls.view'::"text", 'halls.manage'::"text", 'orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."employee_attendance" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.view,attendance.manage,attendance.cutoff.manage,attendance.audit.view,employees.view,employees.payroll.view,employees.payroll.print}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."employee_attendance_audit" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.audit.view,attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."employee_attendance_months" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.view,attendance.manage,attendance.cutoff.manage,attendance.audit.view,employees.view,employees.payroll.view,employees.payroll.print}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."employee_pin_attempts" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."employee_pin_credentials" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage,employees.create,employees.edit}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."employees" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['employees.view'::"text", 'employees.edit'::"text", 'employees.delete'::"text", 'employees.salary.view'::"text", 'employees.salary.edit'::"text", 'employees.payroll.view'::"text", 'employees.payroll.print'::"text"]) OR (("employee_type" <> 'external_driver'::"text") AND "private"."has_any_app_permission"(ARRAY['attendance.view'::"text", 'attendance.manage'::"text", 'attendance.audit.view'::"text", 'attendance.cutoff.manage'::"text"])) OR (("employee_type" = ANY (ARRAY['driver'::"text", 'external_driver'::"text"])) AND "private"."has_any_app_permission"(ARRAY['employees.drivers.manage'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text"]))));



CREATE POLICY "egsoft_permission_select" ON "public"."inventory_items" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.items.view,inventory.items.create,inventory.items.edit,inventory.items.delete,inventory.items.manage,inventory.purchases.view,inventory.purchases.create,inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage,inventory.stocktake.view,inventory.stocktake.create,inventory.stocktake.edit,inventory.stocktake.post,inventory.stocktake,inventory.waste.view,inventory.waste.manage,inventory.movements.view,inventory.print,inventory.units.manage,menu.ingredients.view,menu.recipes.view}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."inventory_stocktake_items" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.stocktake.view,inventory.stocktake.create,inventory.stocktake.edit,inventory.stocktake.post,inventory.stocktake,inventory.print}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."inventory_stocktakes" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.stocktake.view,inventory.stocktake.create,inventory.stocktake.edit,inventory.stocktake.post,inventory.stocktake,inventory.print}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."inventory_units" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.items.view,inventory.items.manage,inventory.units.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."kds_stations" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['kds.view'::"text", 'kds.manage'::"text", 'kds.orders.update'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."menu_categories" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.categories.view'::"text", 'menu.categories.manage'::"text", 'menu.products.view'::"text", 'menu.charges.view'::"text", 'menu.charges.manage'::"text", 'menu.recipes.view'::"text", 'orders.create'::"text", 'orders.edit'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."menu_ingredients" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{menu.view,menu.ingredients.view,menu.ingredients.manage,menu.recipes.view,menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."menu_partitions" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.partitions.view'::"text", 'menu.partitions.manage'::"text", 'menu.products.view'::"text", 'menu.categories.view'::"text", 'menu.categories.manage'::"text", 'menu.charges.view'::"text", 'menu.charges.manage'::"text", 'menu.recipes.view'::"text", 'receipts.view'::"text", 'receipts.manage'::"text", 'orders.create'::"text", 'orders.edit'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text", 'kds.view'::"text", 'kds.manage'::"text", 'kds.orders.update'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."order_item_stock_processing" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['inventory.view'::"text", 'inventory.movements.view'::"text", 'inventory.waste.view'::"text", 'inventory.waste.manage'::"text", 'inventory.stocktake.post'::"text", 'inventory.print'::"text", 'orders.cancel'::"text"]) OR (EXISTS ( SELECT 1
   FROM "public"."order_items" "oi"
  WHERE ("oi"."id" = "order_item_stock_processing"."order_item_id")))));



CREATE POLICY "egsoft_permission_select" ON "public"."order_items" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE ("o"."id" = "order_items"."order_id"))));



CREATE POLICY "egsoft_permission_select" ON "public"."order_payments" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE ("o"."id" = "order_payments"."order_id"))));



CREATE POLICY "egsoft_permission_select" ON "public"."orders" AS RESTRICTIVE FOR SELECT TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'orders.view'::"text", 'orders.edit'::"text", 'orders.cancel'::"text", 'orders.discount'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.print'::"text", 'orders.export'::"text", 'orders.comment'::"text", 'pos.all'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.close_day'::"text", 'kds.view'::"text", 'kds.manage'::"text", 'kds.orders.update'::"text"]) OR (("order_type" = 'dine_in'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.hall'::"text"])) OR (("order_type" = 'takeaway'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.takeaway'::"text"])) OR (("order_type" = 'delivery'::"text") AND "private"."has_any_app_permission"(ARRAY['pos.delivery'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'revenue.driver_settlement'::"text"])) OR (("created_by_user_id" = "auth"."uid"()) AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]))));



CREATE POLICY "egsoft_permission_select" ON "public"."printers" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['printers.view'::"text", 'printers.manage'::"text", 'printers.test'::"text", 'menu.products.create'::"text", 'menu.products.edit'::"text", 'receipts.view'::"text", 'receipts.manage'::"text", 'orders.print'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."product_variants" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.products.view'::"text", 'menu.products.create'::"text", 'menu.products.edit'::"text", 'menu.products.delete'::"text", 'menu.charges.view'::"text", 'menu.recipes.view'::"text", 'orders.create'::"text", 'orders.edit'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."products" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.products.view'::"text", 'menu.products.create'::"text", 'menu.products.edit'::"text", 'menu.products.delete'::"text", 'menu.charges.view'::"text", 'menu.recipes.view'::"text", 'orders.create'::"text", 'orders.edit'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'revenue.view'::"text", 'revenue.history.view'::"text", 'revenue.print'::"text", 'revenue.driver_settlement'::"text", 'revenue.close_day'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."purchase_order_items" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.print,inventory.purchases.view,inventory.purchases.create,inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."purchase_orders" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.print,inventory.purchases.view,inventory.purchases.create,inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."receipt_print_settings" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['receipts.view'::"text", 'receipts.manage'::"text", 'printers.view'::"text", 'printers.manage'::"text", 'printers.test'::"text", 'orders.print'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."recipe_items" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.recipes.view'::"text", 'menu.recipes.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'orders.create'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."recipes" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.recipes.view'::"text", 'menu.recipes.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'orders.create'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."restaurant_billing_settings" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{billing.view,billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."restaurant_charge_rules" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['pos.view'::"text", 'menu.view'::"text", 'menu.charges.view'::"text", 'menu.charges.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'orders.create'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."restaurants" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{pos.view,pos.hall,pos.takeaway,pos.delivery,pos.all,orders.view,orders.create,orders.edit,orders.cancel,orders.discount,orders.transfer,orders.pay,orders.print,orders.export,orders.assign_driver,orders.receive_driver,orders.comment,revenue.view,revenue.history.view,revenue.print,revenue.driver_settlement,revenue.close_day,employees.view,employees.create,employees.edit,employees.delete,employees.drivers.manage,employees.salary.view,employees.salary.edit,employees.payroll.view,employees.payroll.print,attendance.view,attendance.manage,attendance.cutoff.manage,attendance.audit.view,inventory.view,inventory.items.view,inventory.items.create,inventory.items.edit,inventory.items.delete,inventory.items.manage,inventory.purchases.view,inventory.purchases.create,inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage,inventory.stocktake.view,inventory.stocktake.create,inventory.stocktake.edit,inventory.stocktake.post,inventory.stocktake,inventory.waste.view,inventory.waste.manage,inventory.movements.view,inventory.print,inventory.units.manage,menu.view,menu.products.view,menu.products.create,menu.products.edit,menu.products.delete,menu.categories.view,menu.categories.manage,menu.partitions.view,menu.partitions.manage,menu.ingredients.view,menu.ingredients.manage,menu.recipes.view,menu.recipes.manage,menu.charges.view,menu.charges.manage,printers.view,printers.manage,printers.test,halls.view,halls.manage,tables.view,tables.manage,receipts.view,receipts.manage,wifi.view,wifi.manage,wifi.sessions.manage,kds.view,kds.manage,kds.orders.update,billing.view,billing.update,users.view,users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."stock_movements" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.view,inventory.movements.view,inventory.waste.view,inventory.waste.manage,inventory.stocktake.post,inventory.print,orders.cancel}'::"text"[]));



CREATE POLICY "egsoft_permission_select" ON "public"."wifi_price_tiers" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['wifi.view'::"text", 'wifi.manage'::"text", 'wifi.sessions.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."wifi_sessions" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['wifi.view'::"text", 'wifi.manage'::"text", 'wifi.sessions.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text", 'orders.create'::"text", 'orders.pay'::"text"]));



CREATE POLICY "egsoft_permission_select" ON "public"."wifi_settings" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['wifi.view'::"text", 'wifi.manage'::"text", 'wifi.sessions.manage'::"text", 'pos.hall'::"text", 'pos.takeaway'::"text", 'pos.delivery'::"text", 'pos.all'::"text"]));



CREATE POLICY "egsoft_permission_update" ON "public"."app_user_permissions" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."app_users" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."branches" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{users.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{users.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."business_days" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{revenue.close_day}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{revenue.close_day}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."customer_addresses" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"])) WITH CHECK ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_update" ON "public"."customers" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"])) WITH CHECK ("private"."has_any_app_permission"(ARRAY['orders.edit'::"text"]));



CREATE POLICY "egsoft_permission_update" ON "public"."dining_areas" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{halls.manage,tables.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{halls.manage,tables.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."dining_halls" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{halls.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{halls.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."dining_tables" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{tables.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{tables.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employee_attendance" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employee_attendance_audit" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employee_attendance_months" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employee_pin_attempts" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{attendance.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{attendance.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employee_pin_credentials" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{employees.edit}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{employees.edit}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."employees" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{employees.edit,employees.salary.edit,employees.drivers.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{employees.edit,employees.salary.edit,employees.drivers.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."inventory_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.items.edit,inventory.items.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{inventory.items.edit,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."inventory_stocktake_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['inventory.stocktake.create'::"text", 'inventory.stocktake.edit'::"text", 'inventory.stocktake.post'::"text", 'inventory.stocktake'::"text"])) WITH CHECK ("private"."has_any_app_permission"(ARRAY['inventory.stocktake.create'::"text", 'inventory.stocktake.edit'::"text", 'inventory.stocktake.post'::"text", 'inventory.stocktake'::"text"]));



CREATE POLICY "egsoft_permission_update" ON "public"."inventory_stocktakes" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"(ARRAY['inventory.stocktake.create'::"text", 'inventory.stocktake.edit'::"text", 'inventory.stocktake.post'::"text", 'inventory.stocktake'::"text"])) WITH CHECK ("private"."has_any_app_permission"(ARRAY['inventory.stocktake.create'::"text", 'inventory.stocktake.edit'::"text", 'inventory.stocktake.post'::"text", 'inventory.stocktake'::"text"]));



CREATE POLICY "egsoft_permission_update" ON "public"."inventory_units" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.units.manage,inventory.items.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{inventory.units.manage,inventory.items.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."kds_stations" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{kds.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{kds.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."menu_categories" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.categories.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.categories.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."menu_ingredients" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.ingredients.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.ingredients.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."menu_partitions" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.partitions.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.partitions.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."order_item_stock_processing" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{orders.cancel,inventory.waste.manage,inventory.stocktake.post}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{orders.cancel,inventory.waste.manage,inventory.stocktake.post}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."order_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text", 'orders.cancel'::"text", 'orders.comment'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.discount'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'kds.orders.update'::"text"]) OR (EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "order_items"."order_id") AND ("o"."created_by_user_id" = "auth"."uid"()) AND ("o"."status" = 'open'::"text") AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"])))))) WITH CHECK (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text", 'orders.cancel'::"text", 'orders.comment'::"text", 'orders.transfer'::"text", 'orders.pay'::"text", 'orders.discount'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'kds.orders.update'::"text"]) OR (EXISTS ( SELECT 1
   FROM "public"."orders" "o"
  WHERE (("o"."id" = "order_items"."order_id") AND ("o"."created_by_user_id" = "auth"."uid"()) AND ("o"."status" = ANY (ARRAY['open'::"text", 'confirmed'::"text"])) AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]))))));



CREATE POLICY "egsoft_permission_update" ON "public"."order_payments" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{orders.pay,revenue.driver_settlement}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{orders.pay,revenue.driver_settlement}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."orders" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text", 'orders.pay'::"text", 'orders.discount'::"text", 'orders.cancel'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'kds.orders.update'::"text"]) OR (("created_by_user_id" = "auth"."uid"()) AND ("status" = 'open'::"text") AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"])))) WITH CHECK (("private"."has_any_app_permission"(ARRAY['orders.edit'::"text", 'orders.pay'::"text", 'orders.discount'::"text", 'orders.cancel'::"text", 'orders.assign_driver'::"text", 'orders.receive_driver'::"text", 'kds.orders.update'::"text"]) OR (("created_by_user_id" = "auth"."uid"()) AND ("status" = ANY (ARRAY['open'::"text", 'confirmed'::"text"])) AND "private"."has_any_app_permission"(ARRAY['orders.create'::"text"]))));



CREATE POLICY "egsoft_permission_update" ON "public"."printers" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{printers.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{printers.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."product_variants" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.products.edit}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.products.edit}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."products" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.products.edit}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.products.edit}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."purchase_order_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."purchase_orders" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{inventory.purchases.receive,inventory.purchases.cancel,inventory.purchases.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."receipt_print_settings" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{receipts.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{receipts.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."recipe_items" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."recipes" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.recipes.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."restaurant_billing_settings" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{billing.update}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."restaurant_charge_rules" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{menu.charges.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{menu.charges.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."restaurants" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{billing.update}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{billing.update}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."stock_movements" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{inventory.waste.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{inventory.waste.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."wifi_price_tiers" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."wifi_sessions" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.sessions.manage,orders.pay}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{wifi.sessions.manage,orders.pay}'::"text"[]));



CREATE POLICY "egsoft_permission_update" ON "public"."wifi_settings" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ("private"."has_any_app_permission"('{wifi.manage}'::"text"[])) WITH CHECK ("private"."has_any_app_permission"('{wifi.manage}'::"text"[]));



ALTER TABLE "public"."employee_attendance" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_attendance_audit" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_attendance_months" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_pin_attempts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_pin_credentials" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employees" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."inventory_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."inventory_stocktake_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."inventory_stocktakes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."inventory_units" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."kds_stations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."menu_categories" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."menu_ingredients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."menu_partitions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."order_item_stock_processing" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."order_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."order_payments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."orders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."printers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."product_variants" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."products" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."purchase_order_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."purchase_orders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."receipt_print_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."recipe_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."recipes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."restaurant_billing_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."restaurant_charge_rules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."restaurants" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."stock_movements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "users can read own app permissions" ON "public"."app_user_permissions" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "users can read own app profile" ON "public"."app_users" FOR SELECT TO "authenticated" USING (("id" = ( SELECT "auth"."uid"() AS "uid")));



ALTER TABLE "public"."wifi_price_tiers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wifi_sessions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wifi_settings" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";






ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."order_items";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."orders";






GRANT USAGE ON SCHEMA "private" TO "authenticated";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";











































































































































































REVOKE ALL ON FUNCTION "private"."guard_employee_field_permissions"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."has_any_app_permission"("p_keys" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."has_any_app_permission"("p_keys" "text"[]) TO "authenticated";



GRANT ALL ON TABLE "public"."orders" TO "anon";
GRANT ALL ON TABLE "public"."orders" TO "authenticated";
GRANT ALL ON TABLE "public"."orders" TO "service_role";



REVOKE ALL ON FUNCTION "public"."add_order_payment"("p_order_id" "uuid", "p_amount" numeric, "p_method" "text", "p_notes" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."add_order_payment"("p_order_id" "uuid", "p_amount" numeric, "p_method" "text", "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."add_order_payment"("p_order_id" "uuid", "p_amount" numeric, "p_method" "text", "p_notes" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."apply_order_recipe_stock"("p_order_id" "uuid", "p_order_item_ids" "uuid"[], "p_exclusions" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."assign_order_business_day"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assign_order_business_day"() TO "service_role";



GRANT ALL ON FUNCTION "public"."assign_stock_movement_business_day"() TO "anon";
GRANT ALL ON FUNCTION "public"."assign_stock_movement_business_day"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."assign_stock_movement_business_day"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."calculate_employee_attendance_metrics"("p_work_date" "date", "p_check_in_at" timestamp with time zone, "p_check_out_at" timestamp with time zone, "p_scheduled_minutes" integer, "p_break_minutes" integer, "p_shift_start" time without time zone, "p_shift_end" time without time zone, "p_grace_minutes" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_hall_order_with_stock"("p_order_id" "uuid", "p_item_decisions" "jsonb", "p_cancel_reason" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."cancel_order_when_last_item_removed"() TO "anon";
GRANT ALL ON FUNCTION "public"."cancel_order_when_last_item_removed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_order_when_last_item_removed"() TO "service_role";



GRANT ALL ON TABLE "public"."business_days" TO "anon";
GRANT ALL ON TABLE "public"."business_days" TO "authenticated";
GRANT ALL ON TABLE "public"."business_days" TO "service_role";



REVOKE ALL ON FUNCTION "public"."close_business_day"("p_business_day_id" "uuid", "p_closing_report" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."close_business_day"("p_business_day_id" "uuid", "p_closing_report" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."close_business_day"("p_business_day_id" "uuid", "p_closing_report" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."close_business_day_unchecked"("p_business_day_id" "uuid", "p_closing_report" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."close_business_day_unchecked"("p_business_day_id" "uuid", "p_closing_report" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_employee_current_attendance_month"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_employee_current_attendance_month"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."employee_attendance_preview"("p_pin" "text", "p_missing_checkin" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."ensure_employee_attendance_month"("p_employee_id" "uuid", "p_work_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_employee_attendance_month"("p_employee_id" "uuid", "p_work_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."ensure_employee_attendance_months"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_employee_attendance_months"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ensure_employee_attendance_months"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ensure_employee_attendance_months_unchecked"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_employee_attendance_months_unchecked"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."finalize_inventory_stocktake"("p_stocktake_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finalize_inventory_stocktake"("p_stocktake_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."finalize_inventory_stocktake"("p_stocktake_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_app_permission"("p_permission_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_app_permission"("p_permission_key" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_app_permission"("p_permission_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_active_app_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_active_app_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_active_app_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."link_employee_attendance_month"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."link_employee_attendance_month"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."manager_update_employee_attendance"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."manager_update_employee_attendance"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."manager_update_employee_attendance"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."manager_update_employee_attendance_unchecked"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."manager_update_employee_attendance_unchecked"("p_attendance_id" "uuid", "p_check_in_time" time without time zone, "p_check_out_time" time without time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."mark_hall_order_cancellation_pending_review"("p_order_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_hall_order_cancellation_pending_review"("p_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_hall_order_cancellation_pending_review"("p_order_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."normalize_missing_checkout_attendance"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."normalize_missing_checkout_attendance"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_delivery_driver_reassignment"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_delivery_driver_reassignment"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_delivery_driver_reassignment"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."preview_order_recipe_stock"("p_items" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."process_employee_attendance_absences"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."process_employee_attendance_absences"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."process_employee_attendance_absences"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."process_employee_attendance_absences_unchecked"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."process_employee_attendance_absences_unchecked"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."process_expired_hall_order_cancellations"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."process_expired_hall_order_cancellations"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."receive_purchase_order"("p_order_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."receive_purchase_order"("p_order_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."receive_purchase_order"("p_order_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."recipe_quantity_in_stock_unit"("p_quantity" numeric, "p_recipe_unit" "text", "p_stock_unit" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."recipe_quantity_in_stock_unit"("p_quantity" numeric, "p_recipe_unit" "text", "p_stock_unit" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."recipe_quantity_in_stock_unit"("p_quantity" numeric, "p_recipe_unit" "text", "p_stock_unit" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_employee_attendance"("p_pin" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_employee_attendance"("p_pin" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_employee_attendance_action"("p_pin" "text", "p_action" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_employee_attendance_action"("p_pin" "text", "p_action" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_employee_attendance_confirmed"("p_pin" "text", "p_missing_checkin" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_employee_attendance_confirmed"("p_pin" "text", "p_missing_checkin" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_employee_attendance_confirmed"("p_pin" "text", "p_missing_checkin" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."record_inventory_waste"("p_inventory_item_id" "uuid", "p_quantity" numeric, "p_reason" "text", "p_notes" "text", "p_waste_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_inventory_waste"("p_inventory_item_id" "uuid", "p_quantity" numeric, "p_reason" "text", "p_notes" "text", "p_waste_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."record_inventory_waste"("p_inventory_item_id" "uuid", "p_quantity" numeric, "p_reason" "text", "p_notes" "text", "p_waste_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reject_external_driver_attendance"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reject_external_driver_attendance"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."reject_external_driver_pin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reject_external_driver_pin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."request_hall_order_cancellation"("p_order_id" "uuid", "p_cancel_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."request_hall_order_cancellation"("p_order_id" "uuid", "p_cancel_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."request_hall_order_cancellation"("p_order_id" "uuid", "p_cancel_reason" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."review_hall_order_cancel_item"("p_order_item_id" "uuid", "p_burned" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."review_hall_order_cancel_item"("p_order_item_id" "uuid", "p_burned" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."review_hall_order_cancel_item"("p_order_item_id" "uuid", "p_burned" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."rls_auto_enable"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_customer_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_customer_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_customer_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_employee_attendance_cutoff"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_employee_attendance_cutoff"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_employee_attendance_cutoff"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_employee_attendance_cutoff_unchecked"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_employee_attendance_cutoff_unchecked"("p_restaurant_id" "uuid", "p_cutoff_hour" smallint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_employee_pin"("p_employee_id" "uuid", "p_pin" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_employee_pin"("p_employee_id" "uuid", "p_pin" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_employee_pin"("p_employee_id" "uuid", "p_pin" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_employee_pin_unchecked"("p_employee_id" "uuid", "p_pin" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_employee_pin_unchecked"("p_employee_id" "uuid", "p_pin" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric, "p_cash_amount" numeric, "p_card_amount" numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric, "p_cash_amount" numeric, "p_card_amount" numeric) TO "authenticated";
GRANT ALL ON FUNCTION "public"."settle_delivery_driver"("p_business_day_id" "uuid", "p_driver_id" "uuid", "p_wallet_amount" numeric, "p_cash_amount" numeric, "p_card_amount" numeric) TO "service_role";



GRANT ALL ON FUNCTION "public"."settle_wifi_only_session"("p_wifi_session_id" "uuid", "p_amount" numeric, "p_discount" numeric, "p_method" "text", "p_notes" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."settle_wifi_only_session"("p_wifi_session_id" "uuid", "p_amount" numeric, "p_discount" numeric, "p_method" "text", "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."settle_wifi_only_session"("p_wifi_session_id" "uuid", "p_amount" numeric, "p_discount" numeric, "p_method" "text", "p_notes" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_order_item_charge_amounts"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_order_item_charge_amounts"() TO "service_role";



GRANT ALL ON FUNCTION "public"."sync_order_totals_from_items"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_order_totals_from_items"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_order_totals_from_items"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_delivery_order_customer"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_delivery_order_customer"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_delivery_order_customer"() TO "service_role";
























GRANT ALL ON TABLE "public"."app_user_permissions" TO "anon";
GRANT ALL ON TABLE "public"."app_user_permissions" TO "authenticated";
GRANT ALL ON TABLE "public"."app_user_permissions" TO "service_role";



GRANT ALL ON TABLE "public"."app_users" TO "anon";
GRANT ALL ON TABLE "public"."app_users" TO "authenticated";
GRANT ALL ON TABLE "public"."app_users" TO "service_role";



GRANT ALL ON TABLE "public"."branches" TO "anon";
GRANT ALL ON TABLE "public"."branches" TO "authenticated";
GRANT ALL ON TABLE "public"."branches" TO "service_role";



GRANT ALL ON SEQUENCE "public"."business_days_business_day_number_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."business_days_business_day_number_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."business_days_business_day_number_seq" TO "service_role";



GRANT ALL ON TABLE "public"."customer_addresses" TO "anon";
GRANT ALL ON TABLE "public"."customer_addresses" TO "authenticated";
GRANT ALL ON TABLE "public"."customer_addresses" TO "service_role";



GRANT ALL ON TABLE "public"."customers" TO "anon";
GRANT ALL ON TABLE "public"."customers" TO "authenticated";
GRANT ALL ON TABLE "public"."customers" TO "service_role";



GRANT ALL ON TABLE "public"."dining_areas" TO "anon";
GRANT ALL ON TABLE "public"."dining_areas" TO "authenticated";
GRANT ALL ON TABLE "public"."dining_areas" TO "service_role";



GRANT ALL ON TABLE "public"."dining_halls" TO "anon";
GRANT ALL ON TABLE "public"."dining_halls" TO "authenticated";
GRANT ALL ON TABLE "public"."dining_halls" TO "service_role";



GRANT ALL ON TABLE "public"."dining_tables" TO "anon";
GRANT ALL ON TABLE "public"."dining_tables" TO "authenticated";
GRANT ALL ON TABLE "public"."dining_tables" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."employee_attendance" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."employee_attendance" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_attendance" TO "service_role";



GRANT ALL ON TABLE "public"."employee_attendance_audit" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_attendance_audit" TO "service_role";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."employees" TO "anon";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."employees" TO "authenticated";
GRANT ALL ON TABLE "public"."employees" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("restaurant_id") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("branch_id") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("name") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("job_title") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("is_active") ON TABLE "public"."employees" TO "authenticated";



GRANT SELECT("employee_type") ON TABLE "public"."employees" TO "authenticated";



GRANT ALL ON TABLE "public"."employee_attendance_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_attendance_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_attendance_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_attendance_months" TO "anon";
GRANT ALL ON TABLE "public"."employee_attendance_months" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_attendance_months" TO "service_role";



GRANT ALL ON TABLE "public"."employee_driver_assignment_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_driver_assignment_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_driver_assignment_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_driver_commission_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_driver_commission_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_driver_commission_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_driver_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_driver_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_driver_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_driver_management_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_driver_management_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_driver_management_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_payroll_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_payroll_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_payroll_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_pin_attempts" TO "service_role";



GRANT ALL ON TABLE "public"."employee_pin_credentials" TO "service_role";



GRANT ALL ON TABLE "public"."employee_public_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_public_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_public_directory" TO "service_role";



GRANT ALL ON TABLE "public"."employee_salary_directory" TO "anon";
GRANT ALL ON TABLE "public"."employee_salary_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_salary_directory" TO "service_role";



GRANT ALL ON TABLE "public"."inventory_items" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_items" TO "service_role";



GRANT ALL ON TABLE "public"."inventory_stocktake_items" TO "anon";
GRANT ALL ON TABLE "public"."inventory_stocktake_items" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_stocktake_items" TO "service_role";



GRANT ALL ON TABLE "public"."inventory_stocktakes" TO "anon";
GRANT ALL ON TABLE "public"."inventory_stocktakes" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_stocktakes" TO "service_role";



GRANT ALL ON TABLE "public"."inventory_units" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_units" TO "service_role";



GRANT ALL ON TABLE "public"."kds_stations" TO "anon";
GRANT ALL ON TABLE "public"."kds_stations" TO "authenticated";
GRANT ALL ON TABLE "public"."kds_stations" TO "service_role";



GRANT ALL ON TABLE "public"."menu_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."menu_categories" TO "service_role";



GRANT ALL ON TABLE "public"."menu_ingredients" TO "anon";
GRANT ALL ON TABLE "public"."menu_ingredients" TO "authenticated";
GRANT ALL ON TABLE "public"."menu_ingredients" TO "service_role";



GRANT ALL ON TABLE "public"."menu_partitions" TO "anon";
GRANT ALL ON TABLE "public"."menu_partitions" TO "authenticated";
GRANT ALL ON TABLE "public"."menu_partitions" TO "service_role";



GRANT ALL ON TABLE "public"."order_item_stock_processing" TO "anon";
GRANT ALL ON TABLE "public"."order_item_stock_processing" TO "authenticated";
GRANT ALL ON TABLE "public"."order_item_stock_processing" TO "service_role";



GRANT ALL ON TABLE "public"."order_items" TO "anon";
GRANT ALL ON TABLE "public"."order_items" TO "authenticated";
GRANT ALL ON TABLE "public"."order_items" TO "service_role";



GRANT ALL ON TABLE "public"."order_payments" TO "anon";
GRANT ALL ON TABLE "public"."order_payments" TO "authenticated";
GRANT ALL ON TABLE "public"."order_payments" TO "service_role";



GRANT ALL ON SEQUENCE "public"."orders_invoice_number_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."orders_invoice_number_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."orders_invoice_number_seq" TO "service_role";



GRANT ALL ON SEQUENCE "public"."orders_order_number_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."orders_order_number_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."orders_order_number_seq" TO "service_role";



GRANT ALL ON TABLE "public"."printers" TO "authenticated";
GRANT ALL ON TABLE "public"."printers" TO "service_role";



GRANT ALL ON TABLE "public"."product_variants" TO "anon";
GRANT ALL ON TABLE "public"."product_variants" TO "authenticated";
GRANT ALL ON TABLE "public"."product_variants" TO "service_role";



GRANT ALL ON TABLE "public"."products" TO "authenticated";
GRANT ALL ON TABLE "public"."products" TO "service_role";



GRANT ALL ON TABLE "public"."purchase_order_items" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_order_items" TO "service_role";



GRANT ALL ON TABLE "public"."purchase_orders" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_orders" TO "service_role";



GRANT ALL ON TABLE "public"."receipt_print_settings" TO "anon";
GRANT ALL ON TABLE "public"."receipt_print_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."receipt_print_settings" TO "service_role";



GRANT ALL ON TABLE "public"."recipe_items" TO "anon";
GRANT ALL ON TABLE "public"."recipe_items" TO "authenticated";
GRANT ALL ON TABLE "public"."recipe_items" TO "service_role";



GRANT ALL ON TABLE "public"."recipes" TO "anon";
GRANT ALL ON TABLE "public"."recipes" TO "authenticated";
GRANT ALL ON TABLE "public"."recipes" TO "service_role";



GRANT ALL ON TABLE "public"."restaurant_billing_settings" TO "anon";
GRANT ALL ON TABLE "public"."restaurant_billing_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."restaurant_billing_settings" TO "service_role";



GRANT ALL ON TABLE "public"."restaurant_charge_rules" TO "anon";
GRANT ALL ON TABLE "public"."restaurant_charge_rules" TO "authenticated";
GRANT ALL ON TABLE "public"."restaurant_charge_rules" TO "service_role";



GRANT ALL ON TABLE "public"."restaurants" TO "anon";
GRANT ALL ON TABLE "public"."restaurants" TO "authenticated";
GRANT ALL ON TABLE "public"."restaurants" TO "service_role";



GRANT ALL ON TABLE "public"."stock_movements" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_movements" TO "service_role";



GRANT ALL ON TABLE "public"."wifi_price_tiers" TO "anon";
GRANT ALL ON TABLE "public"."wifi_price_tiers" TO "authenticated";
GRANT ALL ON TABLE "public"."wifi_price_tiers" TO "service_role";



GRANT ALL ON TABLE "public"."wifi_sessions" TO "anon";
GRANT ALL ON TABLE "public"."wifi_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."wifi_sessions" TO "service_role";



GRANT ALL ON TABLE "public"."wifi_settings" TO "anon";
GRANT ALL ON TABLE "public"."wifi_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."wifi_settings" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";



































