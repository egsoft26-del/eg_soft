-- ============================================================================
-- 61) كارت الولاء (النسخة المعتمدة): الإعدادات، أكواد الفواتير، كروت الأعضاء،
-- الهدايا، العروض، وطابور الرفع للسحابة.
-- الختمة بتيجي بس من كود فاتورة الزبون بيكتبه في صفحته، والكاشير بيسلم الهدية.
-- ============================================================================
set search_path to public, extensions;

begin;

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
  updated_at              timestamp with time zone not null default now(),
  constraint loyalty_settings_single_row check (id = 1)
);
insert into public.loyalty_settings (id) values (1) on conflict (id) do nothing;
alter table public.loyalty_settings add column if not exists receipt_code_enabled boolean not null default true;
alter table public.loyalty_settings add column if not exists claim_code_valid_hours integer not null default 72;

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

do $$
declare t text;
begin
  foreach t in array array['loyalty_settings','loyalty_claim_codes','loyalty_members','loyalty_messages','loyalty_redemptions','loyalty_offers','loyalty_sync_queue'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "active app users only" on public.%I', t);
    execute format('create policy "active app users only" on public.%I as restrictive to authenticated using (public.is_active_app_user()) with check (public.is_active_app_user())', t);
    execute format('drop policy if exists "authenticated loyalty access" on public.%I', t);
    execute format('create policy "authenticated loyalty access" on public.%I to authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on table public.%I to egsoft_api', t);
    execute format('grant all on table public.%I to authenticated', t);
  end loop;
end $$;

commit;
