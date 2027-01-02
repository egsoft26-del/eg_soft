-- كارت الولاء — نصف السحابة (مشروع Supabase اللي صفحة الزبون بتقرا منه).
-- بيتنفذ مرة واحدة من SQL editor في مشروع Supabase، ومش جزء من المثبّت.
-- مفيش سياسة كتابة للمفتاح المنشور: الكتابة بتيجي من دالة claim_loyalty_code أو من رفع التطبيق.

create table if not exists public.loyalty_members (
  code           text primary key,
  name           text,
  stamps         integer       not null default 0,
  total_spend    numeric(12,2) not null default 0,
  visits         integer       not null default 0,
  reward_pending boolean       not null default false,
  redemptions    integer       not null default 0,
  created_at     timestamptz,
  last_visit_at  timestamptz,
  last_message   text,
  updated_at     timestamptz   not null default now()
);

create table if not exists public.loyalty_claim_codes (
  code       text primary key,
  order_id   text          not null unique,
  amount     numeric(12,2) not null,
  created_at timestamptz   not null,
  expires_at timestamptz   not null,
  claimed_at timestamptz,
  claimed_by text
);

create table if not exists public.loyalty_offers (
  id             uuid primary key,
  text           text          not null,
  audience       text,
  audience_value numeric(12,2),
  sent_at        timestamptz,
  delivered      integer
);

-- إعدادات المحل متطابقة من التطبيق، ومعاها شكل الكارت وكلامه اللي الزبون بيشوفه
create table if not exists public.loyalty_settings_cloud (
  id                     integer primary key default 1,
  min_order_egp          numeric(12,2) not null default 50,
  stamps_per_card        integer       not null default 10,
  reward_type            text          not null default 'freeItem',
  reward_cap_egp         numeric(12,2) not null default 40,
  reward_label           text,
  max_messages_per_day   integer       not null default 3,
  card_title             text not null default 'كارت الولاء',
  card_subtitle          text not null default 'ختمة على كل أوردر، والهدية لما الكارت يكمل',
  card_bg_color          text not null default '#ffffff',
  card_fg_color          text not null default '#263244',
  card_accent_color      text not null default '#1478d4',
  card_logo_url          text not null default '',
  card_bg_image          text not null default '',
  reward_banner_text     text not null default 'عندك هدية',
  join_message           text not null default 'اعمل كارت الولاء وخد ختمة على كل أوردر',
  qr_poster_title        text not null default 'كارت الولاء',
  qr_poster_text         text not null default 'امسح الكود واعمل كارتك',
  updated_at             timestamptz   not null default now(),
  constraint loyalty_settings_cloud_single_row check (id = 1)
);
insert into public.loyalty_settings_cloud (id) values (1) on conflict (id) do nothing;

alter table public.loyalty_members        enable row level security;
alter table public.loyalty_claim_codes    enable row level security;
alter table public.loyalty_offers         enable row level security;
alter table public.loyalty_settings_cloud enable row level security;

drop policy if exists "card readable" on public.loyalty_members;
create policy "card readable" on public.loyalty_members for select using (true);
drop policy if exists "rules readable" on public.loyalty_settings_cloud;
create policy "rules readable" on public.loyalty_settings_cloud for select using (true);

create or replace function public.loyalty_random_code(p_len integer default 8)
returns text language plpgsql as $$
declare
  alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  result   text := '';
  i        integer;
begin
  for i in 1..p_len loop
    result := result || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return result;
end $$;

-- المطالبة بالكود: خطوة واحدة ذرية. الضغطتين على نفس الكود مش ممكن يكسبوا الاتنين،
-- والكارت بيتعمل جوه نفس الخطوة لو الزبون مالوش كارت.
create or replace function public.claim_loyalty_code(p_code text, p_member text default null, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c        public.loyalty_claim_codes;
  m        public.loyalty_members;
  v_min    numeric(12,2);
  v_size   integer;
  v_earned boolean := false;
  v_new    integer;
  v_code   text;
  attempt  integer := 0;
begin
  select * into c from public.loyalty_claim_codes where code = upper(trim(p_code)) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if c.claimed_at is not null then return jsonb_build_object('ok', false, 'error', 'already_used'); end if;
  if c.expires_at <= now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;

  select min_order_egp, stamps_per_card into v_min, v_size from public.loyalty_settings_cloud where id = 1;
  v_min  := coalesce(v_min, 50);
  v_size := coalesce(v_size, 10);

  if p_member is not null and length(trim(p_member)) > 0 then
    select * into m from public.loyalty_members where code = upper(trim(p_member)) for update;
  end if;

  if m.code is null then
    loop
      attempt := attempt + 1;
      v_code := public.loyalty_random_code(8);
      begin
        insert into public.loyalty_members (code, name, created_at)
        values (v_code, nullif(trim(coalesce(p_name, '')), ''), now())
        returning * into m;
        exit;
      exception when unique_violation then
        if attempt >= 5 then raise; end if;
      end;
    end loop;
  end if;

  if c.amount >= v_min and not m.reward_pending and m.stamps < v_size then v_earned := true; end if;
  v_new := m.stamps + (case when v_earned then 1 else 0 end);

  update public.loyalty_members set
    stamps = v_new, total_spend = total_spend + c.amount, visits = visits + 1,
    last_visit_at = now(), reward_pending = m.reward_pending or v_new >= v_size, updated_at = now()
  where code = m.code returning * into m;

  update public.loyalty_claim_codes set claimed_at = now(), claimed_by = m.code where code = c.code;

  return jsonb_build_object('ok', true, 'earned', v_earned,
    'reason', case when v_earned then null when c.amount < v_min then 'below_minimum' when m.reward_pending then 'card_full' else null end,
    'member', to_jsonb(m));
end $$;

revoke all on function public.claim_loyalty_code(text, text, text) from public;
grant execute on function public.claim_loyalty_code(text, text, text) to anon;

-- كارت جديد من QR الكاونتر: من غير أي ختمة. مفيش رقم موبايل ولا إيميل.
create or replace function public.join_loyalty_card(p_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.loyalty_members; v_code text; attempt integer := 0;
begin
  loop
    attempt := attempt + 1; v_code := public.loyalty_random_code(8);
    begin
      insert into public.loyalty_members (code, name, created_at) values (v_code, nullif(trim(coalesce(p_name, '')), ''), now()) returning * into m;
      exit;
    exception when unique_violation then if attempt >= 5 then raise; end if; end;
  end loop;
  return jsonb_build_object('ok', true, 'member', to_jsonb(m));
end $$;
revoke all on function public.join_loyalty_card(text) from public;
grant execute on function public.join_loyalty_card(text) to anon;

-- تسليم الهدية من الكاشير، بحرس: كارت مش مفتوح ما يتسلمش مرتين
create or replace function public.redeem_loyalty_reward(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare m public.loyalty_members; v_label text;
begin
  select * into m from public.loyalty_members where code = upper(trim(p_code)) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not m.reward_pending then return jsonb_build_object('ok', false, 'error', 'no_reward'); end if;
  select coalesce(nullif(reward_label, ''), 'هدية') into v_label from public.loyalty_settings_cloud where id = 1;
  update public.loyalty_members set stamps = 0, reward_pending = false, redemptions = redemptions + 1, updated_at = now()
  where code = m.code returning * into m;
  return jsonb_build_object('ok', true, 'member', to_jsonb(m), 'label', v_label);
end $$;

revoke all on function public.redeem_loyalty_reward(text) from public;
grant execute on function public.redeem_loyalty_reward(text) to anon;
