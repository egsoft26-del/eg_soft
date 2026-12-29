-- ============================================================
-- 18-device-halls.sql
-- الصالات على الأجهزة، وتوصيل طلب الطاولة للجهاز المسؤول عن الصالة.
--
-- القاعدة اللي الملف ده موجود عشانها (طلب صاحب المطعم):
--   • في إعدادات الطاولات، كل جهاز (رئيسي أو فرعي) بيتعلّم عليه الصالات اللي
--     هو مسؤول عنها.
--   • العميل لما يطلب من كود QR على طاولة، الطلب بيظهر على الجهاز المسؤول عن
--     صالة الطاولة بس، مش على كل الأجهزة.
--   • الدليفري والتيك أواي مالهومش علاقة بالملف ده: هما على الجهاز الرئيسي
--     بس (startMenuOrderPoll مش بيشتغل على الفرعي أصلاً).
--
-- ليه الجداول محلية مش على اللوحة:
--   • الجهاز الفرعي مالوش مفتاح رفع على اللوحة (كود الاتصال مابيشيلهوش)،
--     وكل نداءات اللوحة بترفض أي جهاز غير المعتمد. فالتوزيع بيتم على قاعدة
--     الجهاز الرئيسي اللي كل الأجهزة بتقرا منها.
--   • الرئيسي هو اللي بيسأل اللوحة، ولما الطلب يبقى لصالة على جهاز تاني
--     بيسجّله في device_table_orders للجهاز ده، والجهاز ده بيعرضه ويقرر
--     (يقبل أو يرفض)، والرئيسي هو اللي بيوصّل القرار للوحة.
--   • صالة واحدة على جهاز واحد: أول جهاز خد الصالة هو المسؤول، ولو صاحب
--     المطعم عايز ينقلها بيدوس على الجهاز التاني والاختيار بيتنقل.
--   • صالة مش متحددة على أي جهاز: الرئيسي بيعرض طلبها زي الأول، عشان مايضيعش
--     طلب عميل بسبب إعداد لسه ما اتعملش.
--
-- الملف آمن لو اشتغل أكتر من مرة، ومضاف في REPAIR_MIGRATIONS عشان الأجهزة اللي
-- عدّت النسخة القديمة تاخد الجداول مع أول تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) الصالات اللي كل جهاز مسؤول عنها ----------
create table if not exists public.device_halls (
  hall_id uuid primary key references public.dining_halls(id) on delete cascade,
  device_id text not null,
  device_name text not null default '',
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint device_halls_device_id_check check (length(btrim(device_id)) > 0)
);

comment on table public.device_halls is
  'الصالات اللي كل جهاز مسؤول عنها. hall_id مفتاح أساسي: الصالة على جهاز واحد بس.';
comment on column public.device_halls.device_id is
  'بصمة الجهاز (نفس اللي بتروح مع الرفع للوحة)، والجهاز بيعرف نفسه بيها.';
comment on column public.device_halls.device_name is
  'اسم الجهاز اللي بيتعرض في الإعدادات (رئيسي / فرعي).';

create index if not exists device_halls_device_idx on public.device_halls (device_id);

-- ---------- 2) طلبات الطاولات اللي اتبعتت لجهاز مش الرئيسي ----------
create table if not exists public.device_table_orders (
  board_order_id uuid primary key,
  device_id text not null,
  payload jsonb not null,
  state text not null default 'pending'
    check (state in ('pending', 'accepted', 'refused', 'done')),
  invoice_number integer,
  table_open boolean,
  refuse_code text,
  refuse_reason text,
  relay_error text,
  created_at timestamp with time zone not null default now(),
  decided_at timestamp with time zone,
  relayed_at timestamp with time zone,
  constraint device_table_orders_device_id_check check (length(btrim(device_id)) > 0)
);

comment on table public.device_table_orders is
  'طلب طاولة من اللوحة اتبعت لجهاز غير الرئيسي: الطلب زي ما اللوحة رجّعته، والقرار اللي الجهاز خده، والرد اللي الرئيسي وصّله للوحة.';
comment on column public.device_table_orders.state is
  'pending = مستني قرار الجهاز، accepted/refused = الجهاز قرر، done = القرار وصل للوحة.';
comment on column public.device_table_orders.relay_error is
  'آخر خطأ في توصيل القرار للوحة. الرئيسي بيعيد المحاولة لحد ما القرار يوصل.';

create index if not exists device_table_orders_device_idx on public.device_table_orders (device_id, state);
create index if not exists device_table_orders_relay_idx on public.device_table_orders (state, relayed_at);

-- ---------- 3) وقت التعديل ----------
drop trigger if exists device_halls_set_updated_at on public.device_halls;
create trigger device_halls_set_updated_at before update on public.device_halls
  for each row execute function public.set_updated_at();

-- ---------- 4) الأمان: زي جداول الصالات والطاولات ----------
alter table public.device_halls enable row level security;
alter table public.device_table_orders enable row level security;

drop policy if exists "active app users only" on public.device_halls;
create policy "active app users only" on public.device_halls as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());
drop policy if exists "active app users only" on public.device_table_orders;
create policy "active app users only" on public.device_table_orders as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "authenticated device hall access" on public.device_halls;
create policy "authenticated device hall access" on public.device_halls to authenticated
  using (true) with check (true);
drop policy if exists "authenticated device table order access" on public.device_table_orders;
create policy "authenticated device table order access" on public.device_table_orders to authenticated
  using (true) with check (true);

-- ---------- 5) الصلاحيات ----------
-- 04-credentials.sql بيدّي egsoft_api صلاحيات على الجداول اللي موجودة وقت تشغيله،
-- والجداول دي بتتعمل بعده، فلازم نديها الصلاحيات هنا.
grant select, insert, update, delete on table public.device_halls to egsoft_api;
grant select, insert, update, delete on table public.device_table_orders to egsoft_api;
grant all on table public.device_halls to authenticated;
grant all on table public.device_table_orders to authenticated;
grant all on table public.device_halls to service_role;
grant all on table public.device_table_orders to service_role;

commit;
