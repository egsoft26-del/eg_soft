-- ============================================================================
-- 38) تاب «الكل» في نقطة البيع: أوردرات يوم التشغيل لكل الأجهزة
--
-- المشكلة: قراءة جدول orders محكومة بصلاحيات المستخدم الداخل. الكاشير اللي معاه
-- صلاحية صالة بس كان بيشوف أوردرات الصالة فقط، فتاب «الكل» كان بيبان كأنه
-- أوردرات طاولات وبس. الدالة دي بترجّع يوم التشغيل كله لأي مستخدم داخل معاه
-- صلاحية نقطة بيع، من غير ما نوسّع صلاحية القراءة المباشرة على الجدول.
--
-- وكمان: مين قفل الفاتورة. created_by_user_id هو اللي أنشأها، وsettled_by_user_id
-- هو اللي حصّلها — ممكن يكونوا شخصين مختلفين. التريجر بيختم اللي حصّل لحظة ما
-- الحالة تبقى paid، أي طريق سداد بيمشي عليه (الدالة، الخصم، أو تحديث مباشر).
-- ============================================================================
set search_path to public, extensions;

begin;

alter table public.orders add column if not exists settled_by_user_id uuid;

comment on column public.orders.settled_by_user_id is
  'حساب البرنامج اللي حصّل الفاتورة وقفلها. ممكن يكون غير اللي أنشأها (created_by_user_id).';

create index if not exists orders_settled_by_user_idx on public.orders (settled_by_user_id);

create or replace function public.stamp_order_settled_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'paid' and new.settled_by_user_id is null then
    new.settled_by_user_id := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists orders_stamp_settled_by on public.orders;
create trigger orders_stamp_settled_by
  before update on public.orders
  for each row execute function public.stamp_order_settled_by();

-- يوم التشغيل كله لأي مستخدم داخل معاه صلاحية نقطة بيع.
create or replace function public.pos_all_orders(p_business_day_id uuid)
returns setof public.orders
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_business_day_id is null then
    return;
  end if;
  if not public.is_active_app_user() then
    raise exception 'مش مسموح';
  end if;
  if not private.has_any_app_permission(array[
    'pos.view','pos.all','pos.hall','pos.takeaway','pos.delivery',
    'orders.view','orders.edit','orders.pay','orders.discount','orders.cancel',
    'orders.print','orders.export','orders.create','kds.view','revenue.view'
  ]::text[]) then
    raise exception 'مش مسموح';
  end if;
  return query
    select o.* from public.orders o
     where o.business_day_id = p_business_day_id
     order by o.created_at desc, o.invoice_number desc;
end;
$$;

comment on function public.pos_all_orders(uuid) is
  'أوردرات يوم التشغيل كله (كل الأجهزة وكل الصالات) لتاب «الكل» في نقطة البيع.';

revoke all on function public.pos_all_orders(uuid) from public;
grant execute on function public.pos_all_orders(uuid) to authenticated;

commit;
