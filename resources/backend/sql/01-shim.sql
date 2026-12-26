-- ============================================================
-- 01-shim.sql
-- يُشغَّل مرة واحدة على قاعدة بيانات فاضية، قبل ملف الـschema.
-- بيجهّز الحاجات اللي سوبابيز كانت بتوفرها جاهزة:
--   schema اسمه auth فيه auth.uid() و auth.jwt()
--   جدول auth.users فاضي (عشان المفاتيح الأجنبية الأربعة)
--   الأدوار anon و authenticated و service_role و authenticator
--   publication اسمه supabase_realtime (عشان أمرين موجودين في الـschema)
-- الملف آمن لو شغلته أكتر من مرة.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) السكيما -------------
create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists vault;

-- ---------- 2) الأدوار ------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit password 'T7Gsz-RgPQa9cqlfWjCae0O9';
  end if;
  -- الدور اللي البوابة بتتصل بيه (مش بيتعرض على الشبكة)
  if not exists (select 1 from pg_roles where rolname = 'egsoft_api') then
    create role egsoft_api login bypassrls password 'HQpeklt1BivuyPNnx2OTOzhF';
  end if;
end
$$;

-- تثبيت الباسورد في كل مرة (لو الدور موجود من قبل)
alter role authenticator with login noinherit password 'T7Gsz-RgPQa9cqlfWjCae0O9';
alter role egsoft_api with login bypassrls password 'HQpeklt1BivuyPNnx2OTOzhF';

grant anon, authenticated, service_role to authenticator;

-- ---------- 3) جدول المستخدمين الفاضي ------------
create table if not exists auth.users (
  id                  uuid primary key,
  email               text unique,
  encrypted_password  text,
  email_confirmed_at  timestamptz default now(),
  raw_app_meta_data   jsonb default '{}'::jsonb,
  raw_user_meta_data  jsonb default '{}'::jsonb,
  aud                 text default 'authenticated',
  role                text default 'authenticated',
  banned_until        timestamptz,
  created_at          timestamptz default now(),
  updated_at          timestamptz default now()
);

-- ---------- 4) دوال سوبابيز اللي البوليسي بتستخدمها ------------
create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  );
$$;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid;
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
$$;

create or replace function auth.email()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email'
  );
$$;

-- ---------- 5) publication الوهمي بتاع الريالتايم ------------
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end
$$;

-- ---------- 6) الصلاحيات على السكيما الجديدة ------------
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema vault to anon, authenticated, service_role;
grant select on auth.users to service_role;

commit;
