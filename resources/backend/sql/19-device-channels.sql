-- ============================================================
-- 19-device-channels.sql
-- الدليفري والتيك أواي على الأجهزة، زي الصالات.
--
-- القاعدة اللي الملف ده موجود عشانها (طلب صاحب المطعم):
--   • في نفس كارت الصالات في إعدادات الطاولات، كل جهاز بيتعلّم عليه «دليفري»
--     و«تيك أواي»: الجهاز اللي عليه العلامة هو اللي شاشته بتعرض الطلبات الجاية
--     من نوع الطلب ده.
--   • أكتر من جهاز يقدروا ياخدوا نفس العلامة، والطلب بيظهر عليهم كلهم. أول جهاز
--     يقرر هو اللي بياخد الطلب، والتاني بيشوف إن الطلب اتاخد على جهاز تاني
--     وبيتقفل عنده — القرار بيروح للموقع مرة واحدة بس.
--   • مفيش أي علامة على أي جهاز: الرئيسي بيعرض كل الطلبات زي ما كان بيحصل قبل
--     الملف ده، فمفيش محل بيتغيّر عليه لوحده.
--
-- ليه الجداول محلية زي ملف الصالات:
--   • الفرعي مالوش مفتاح رفع على اللوحة، فالرئيسي هو اللي بيسأل اللوحة، وبيسجّل
--     الطلب هنا للجهاز/الأجهزة المسؤولة، وهم بيعرضوه ويقرروا، والرئيسي بيوصّل
--     القرار للوحة (decide_menu_order) وبيعيد المحاولة لحد ما يوصل.
--   • اللوحة نفسها بترفض أي قرار تاني على نفس الطلب، فالقرار بيوصل مرة واحدة.
--
-- الملف آمن لو اشتغل أكتر من مرة، ومضاف في REPAIR_MIGRATIONS عشان الأجهزة اللي
-- عدّت النسخة القديمة تاخد الجداول مع أول تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) أنواع الطلبات اللي كل جهاز مسؤول عنها ----------
create table if not exists public.device_channels (
  device_id text not null,
  channel text not null check (channel in ('delivery', 'takeaway')),
  device_name text not null default '',
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  primary key (device_id, channel)
);

comment on table public.device_channels is
  'الدليفري والتيك أواي على الأجهزة: كل صف = جهاز مسؤول عن نوع طلب. أكتر من جهاز ممكن ياخدوا نفس النوع.';
comment on column public.device_channels.channel is
  'delivery أو takeaway. مفيش علامة على أي جهاز = الرئيسي بيعرض الطلبات زي الأول.';

create index if not exists device_channels_channel_idx on public.device_channels (channel);

-- ---------- 2) طلبات المنيو اللي اتبعتت لأجهزة غير الرئيسي ----------
create table if not exists public.device_menu_orders (
  board_order_id uuid primary key,
  device_ids text[] not null,
  payload jsonb not null,
  state text not null default 'pending'
    check (state in ('pending', 'deciding', 'accepted', 'refused', 'done')),
  decided_by text,
  invoice_number integer,
  ready_minutes integer,
  refuse_code text,
  refuse_reason text,
  relay_error text,
  created_at timestamp with time zone not null default now(),
  decided_at timestamp with time zone,
  relayed_at timestamp with time zone,
  constraint device_menu_orders_device_ids_check check (coalesce(array_length(device_ids, 1), 0) >= 1)
);

comment on table public.device_menu_orders is
  'طلب دليفري/تيك أواي من اللوحة اتبعت لأجهزة: الطلب زي ما اللوحة رجّعته، مين بيشوفه، القرار، والرد اللي الرئيسي وصّله.';
comment on column public.device_menu_orders.device_ids is
  'الأجهزة اللي الطلب بيظهر عليها. كلهم بيشوفوه، وأول واحد يقرر بيكسب.';
comment on column public.device_menu_orders.state is
  'pending = مستني قرار، deciding = جهاز مسكه دلوقتي (عشان جهاز تاني مايحفظش أوردر تاني)، accepted/refused = اتقرر، done = القرار وصل للوحة.';

create index if not exists device_menu_orders_relay_idx on public.device_menu_orders (state, relayed_at);
create index if not exists device_menu_orders_devices_idx on public.device_menu_orders using gin (device_ids);

-- ---------- 3) وقت التعديل ----------
drop trigger if exists device_channels_set_updated_at on public.device_channels;
create trigger device_channels_set_updated_at before update on public.device_channels
  for each row execute function public.set_updated_at();

-- ---------- 4) الأمان: زي جداول الصالات ----------
alter table public.device_channels enable row level security;
alter table public.device_menu_orders enable row level security;

drop policy if exists "active app users only" on public.device_channels;
create policy "active app users only" on public.device_channels as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());
drop policy if exists "active app users only" on public.device_menu_orders;
create policy "active app users only" on public.device_menu_orders as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "authenticated device channel access" on public.device_channels;
create policy "authenticated device channel access" on public.device_channels to authenticated
  using (true) with check (true);
drop policy if exists "authenticated device menu order access" on public.device_menu_orders;
create policy "authenticated device menu order access" on public.device_menu_orders to authenticated
  using (true) with check (true);

-- ---------- 5) الصلاحيات ----------
grant select, insert, update, delete on table public.device_channels to egsoft_api;
grant select, insert, update, delete on table public.device_menu_orders to egsoft_api;
grant all on table public.device_channels to authenticated;
grant all on table public.device_menu_orders to authenticated;
grant all on table public.device_channels to service_role;
grant all on table public.device_menu_orders to service_role;

commit;
