-- ============================================================
-- 13-close-day-blockers.sql
-- اللي بيمنع إقفال يوم التشغيل بقى أوردرين بس:
--   • أوردر صالة (dine_in) لسه مفتوح.
--   • أوردر دليفري استلمه الطيار (delivery_driver_received) ولسه مفتوح.
-- التيك أواي مابيمنعش الإقفال أبدًا، وأوردر الدليفري اللي لسه ما اداّش لطيار كمان.
-- كمان: جلسات الواي فاي الشغالة وطلبات الإلغاء المستنية مابقوش يمنعوا الإقفال
-- (طلبات الإلغاء لسه بتتعرض في لوحة الإقفال للمراجعة، بس مش بتمنع).
-- الدالة دي بتتنفذ على القاعدة، فلازم القاعدة توافق على نفس القاعدة، وإلا الواجهة
-- هتسمح بالإقفال والدالة هترفضه. الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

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

  -- اللي بيمنع الإقفال بس: أوردر صالة لسه مفتوح، أو أوردر دليفري استلمه الطيار ولسه مفتوح.
  -- التيك أواي وأوردر دليفري لسه ما اداّش لطيار مابيمنعوش الإقفال، وكذلك جلسات الواي فاي
  -- وطلبات الإلغاء المستنية. نفس القاعدة موجودة في الواجهة في lib/dayClose.ts.
  select count(*) into v_open_orders_count
  from public.orders
  where business_day_id = p_business_day_id
    and status not in ('paid', 'cancelled')
    and (order_type = 'dine_in' or (order_type = 'delivery' and delivery_driver_received is true));

  if v_open_orders_count > 0 then
    raise exception 'مينفعش تقفل اليوم؛ فيه % أوردر صالة أو دليفري مستلم من الطيار لسه مفتوح. اقفلهم الأول.', v_open_orders_count;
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

commit;
