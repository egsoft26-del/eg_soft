-- ============================================================================
-- 61) كارت الولاء: الإعدادات، أكواد الفواتير، كروت الأعضاء، الرسايل، الهدايا،
-- العروض، وطابور الرفع للسحابة.
-- كل جملة مستقلة (مفيش معاملة واحدة): لو جملة فشلت الباقي بيفضل شغال، والملف
-- ما بيعتمدش على أي دالة أو دور أو سياسة عشان يعمل الجداول.
-- ============================================================================
set search_path to public, extensions;

create table if not exists public.loyalty_settings (
  id                      integer primary key default 1,
  min_order_egp           numeric(12,2) not null default 50,
  stamps_per_card         integer not null default 10,
  reward_type             text not null default 'freeItem',
  reward_cap_egp          numeric(12,2) not null default 40,
  reward_label            text,
  max_messages_per_day    integer not null default 3,
  claim_code_valid_hours  integer not null default 72,
  receipt_code_enabled    boolean not null default true,
  card_title              text not null default 'كارت الولاء',
  card_subtitle           text not null default 'ختمة على كل أوردر، والهدية لما الكارت يكمل',
  card_bg_color           text not null default '#ffffff',
  card_fg_color           text not null default '#263244',
  card_accent_color       text not null default '#1478d4',
  card_logo_url           text not null default '',
  card_bg_image           text not null default '',
  reward_banner_text      text not null default 'عندك هدية',
  join_message            text not null default 'اعمل كارت الولاء وخد ختمة على كل أوردر',
  qr_poster_title         text not null default 'كارت الولاء',
  qr_poster_text          text not null default 'امسح الكود واعمل كارتك',
  updated_at              timestamp with time zone not null default now()
);

create table if not exists public.loyalty_claim_codes (
  code                 varchar(8) primary key,
  order_id             varchar(64) not null unique,
  amount               numeric(12,2) not null,
  created_at           timestamp with time zone not null,
  expires_at           timestamp with time zone not null,
  claimed_at           timestamp with time zone,
  claimed_by_member_id uuid
);
create index if not exists loyalty_claim_codes_expiry on public.loyalty_claim_codes (expires_at);

create table if not exists public.loyalty_members (
  id             uuid primary key default gen_random_uuid(),
  code           varchar(16) not null unique,
  name           text,
  stamps         integer not null default 0,
  total_spend    numeric(12,2) not null default 0,
  visits         integer not null default 0,
  reward_pending boolean not null default false,
  redemptions    integer not null default 0,
  created_at     timestamp with time zone not null default now(),
  last_visit_at  timestamp with time zone,
  last_message   text,
  synced_at      timestamp with time zone
);

create table if not exists public.loyalty_messages (
  id        uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.loyalty_members(id) on delete cascade,
  text      varchar(220) not null,
  sent_at   timestamp with time zone not null default now()
);
create index if not exists loyalty_messages_member_sent on public.loyalty_messages (member_id, sent_at);

create table if not exists public.loyalty_redemptions (
  id        uuid primary key default gen_random_uuid(),
  member_id uuid not null,
  label     text,
  at        timestamp with time zone not null default now()
);

create table if not exists public.loyalty_offers (
  id             uuid primary key default gen_random_uuid(),
  text           varchar(220) not null,
  audience       text not null,
  audience_value numeric(12,2) not null default 0,
  sent_at        timestamp with time zone not null default now(),
  delivered      integer not null default 0,
  skipped        integer not null default 0
);

create table if not exists public.loyalty_sync_queue (
  id         uuid primary key default gen_random_uuid(),
  kind       varchar(16) not null,
  key        varchar(64) not null,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default now(),
  sent_at    timestamp with time zone,
  attempts   integer not null default 0,
  last_error text
);
create index if not exists loyalty_sync_queue_pending on public.loyalty_sync_queue (sent_at, created_at);

-- الأعمدة اللي اتضافت بعد أول نسخة: كل واحدة لوحدها
alter table public.loyalty_settings add column if not exists claim_code_valid_hours integer not null default 72;
alter table public.loyalty_settings add column if not exists receipt_code_enabled boolean not null default true;
alter table public.loyalty_settings add column if not exists card_title text not null default 'كارت الولاء';
alter table public.loyalty_settings add column if not exists card_subtitle text not null default 'ختمة على كل أوردر، والهدية لما الكارت يكمل';
alter table public.loyalty_settings add column if not exists card_bg_color text not null default '#ffffff';
alter table public.loyalty_settings add column if not exists card_fg_color text not null default '#263244';
alter table public.loyalty_settings add column if not exists card_accent_color text not null default '#1478d4';
alter table public.loyalty_settings add column if not exists card_logo_url text not null default '';
alter table public.loyalty_settings add column if not exists card_bg_image text not null default '';
alter table public.loyalty_settings add column if not exists reward_banner_text text not null default 'عندك هدية';
alter table public.loyalty_settings add column if not exists join_message text not null default 'اعمل كارت الولاء وخد ختمة على كل أوردر';
alter table public.loyalty_settings add column if not exists qr_poster_title text not null default 'كارت الولاء';
alter table public.loyalty_settings add column if not exists qr_poster_text text not null default 'امسح الكود واعمل كارتك';
alter table public.loyalty_settings add column if not exists updated_at timestamp with time zone not null default now();

-- صف إعدادات واحد بس، مظبوط، والقيم الفاضية بترجع للافتراضي
delete from public.loyalty_settings where id <> 1;
insert into public.loyalty_settings (id) values (1) on conflict (id) do nothing;
update public.loyalty_settings set
  min_order_egp = coalesce(min_order_egp, 50),
  stamps_per_card = least(20, greatest(2, coalesce(stamps_per_card, 10))),
  reward_type = coalesce(nullif(reward_type, ''), 'freeItem'),
  reward_cap_egp = coalesce(reward_cap_egp, 40),
  max_messages_per_day = least(3, greatest(1, coalesce(max_messages_per_day, 3))),
  claim_code_valid_hours = least(720, greatest(1, coalesce(claim_code_valid_hours, 72))),
  receipt_code_enabled = coalesce(receipt_code_enabled, true),
  card_title = coalesce(nullif(card_title, ''), 'كارت الولاء'),
  card_subtitle = coalesce(nullif(card_subtitle, ''), 'ختمة على كل أوردر، والهدية لما الكارت يكمل'),
  card_bg_color = coalesce(nullif(card_bg_color, ''), '#ffffff'),
  card_fg_color = coalesce(nullif(card_fg_color, ''), '#263244'),
  card_accent_color = coalesce(nullif(card_accent_color, ''), '#1478d4'),
  card_logo_url = coalesce(card_logo_url, ''),
  card_bg_image = coalesce(card_bg_image, ''),
  reward_banner_text = coalesce(nullif(reward_banner_text, ''), 'عندك هدية'),
  join_message = coalesce(nullif(join_message, ''), 'اعمل كارت الولاء وخد ختمة على كل أوردر'),
  qr_poster_title = coalesce(nullif(qr_poster_title, ''), 'كارت الولاء'),
  qr_poster_text = coalesce(nullif(qr_poster_text, ''), 'امسح الكود واعمل كارتك')
where id = 1;

-- الصلاحيات: منح للأدوار الموجودة بس، وأي خطأ بيتجاهل فما بيوقفش حاجة
do $$
declare t text;
begin
  foreach t in array array['loyalty_settings','loyalty_claim_codes','loyalty_members','loyalty_messages','loyalty_redemptions','loyalty_offers','loyalty_sync_queue'] loop
    begin
      execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    exception when others then null;
    end;
    begin
      execute format('grant select, insert, update, delete on table public.%I to egsoft_api', t);
    exception when others then null;
    end;
  end loop;
end $$;
