-- ============================================================
-- 04-credentials.sql
-- بعد ما الـschema والبيانات يخلصوا، الملف ده بيعمل أربع حاجات:
--   1) بيكمّل جدول auth.users بالـ3 معرفات اللي المفاتيح الأجنبية بتشاور عليهم
--   2) بيعمل جدول الباسوردات في سكيما private (مش ظاهرة على الـAPI)
--   3) بيحدد باسورد جديد للمالك و لنادر
--   4) بيدي دور البوابة صلاحياته
-- الباسوردات القديمة مش هتشتغل، لأن الهاش بتاعها كان في سوبابيز وانت مش مستورده.
-- الملف ده بيشتغل في pgAdmin وفي psql زي بعضه.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) المستخدمين في auth.users ----------
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('666d3c50-3784-4493-adeb-cad2f6641e84', 'u-4c1029697ee358715d3a14a2add817c4b0165144@users.egsoft.local', now(), '{"username":"owner"}'::jsonb),
  ('4bbbdde1-fe0c-4ff5-b055-679ff06419b8', 'u-d23f84377dd34b6007ec1184151ee8a6f3dd1f63@users.egsoft.local', now(), '{"username":"nader"}'::jsonb),
  ('b31d4347-8add-4d07-a184-d33458f62b1b', 'u-b31d4347@users.egsoft.local',                        now(), '{}'::jsonb)
on conflict (id) do nothing;

-- ---------- 2) جدول الباسوردات ----------
create table if not exists private.app_credentials (
  user_id              uuid primary key references auth.users(id) on delete cascade,
  password_hash        text not null,
  must_change_password boolean not null default false,
  updated_at           timestamptz not null default now()
);

revoke all on private.app_credentials from public;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.app_credentials to service_role;

-- ---------- 3) باسورد المالك ----------
-- مفيش أي باسورد ثابت في المستودع. البرنامج بيولّد باسورد عشوائي لكل تنصيب، وبيحطه مكان
-- العلامة اللي تحت وقت تنفيذ الملف، وبيعرضه مرة واحدة على شاشة التشغيل الأولى.
-- صاحب المحل مطالب يغيّره من أول دخول، ومفيش باسورد قديم بيفضل شغال.
-- المستخدم التاني مش بيتعمل تلقائيًا: المالك بيعمله من شاشة المستخدمين والصلاحيات.
do $$
declare
  v_owner_password text := '__OWNER_PASSWORD__';
begin
  if v_owner_password is null or length(v_owner_password) < 8 then
    raise exception 'owner password was not generated for this install';
  end if;
  insert into private.app_credentials (user_id, password_hash, must_change_password)
  values ('666d3c50-3784-4493-adeb-cad2f6641e84', extensions.crypt(v_owner_password, extensions.gen_salt('bf', 10)), true)
  on conflict (user_id) do nothing;
end
$$;

-- ---------- 4) صلاحيات دور البوابة ----------
-- الدور ده هو اللي خدمة Node بتتصل بيه. مش بيتعرض على الشبكة،
-- وبيتخطى الـRLS لأنه هو اللي بيعمل شغل الإدارة (نفس دور service_role في سوبابيز).
grant usage on schema public, private, auth, extensions to egsoft_api;
grant select, insert, update, delete on all tables in schema public to egsoft_api;
grant usage, select on all sequences in schema public to egsoft_api;
grant execute on all functions in schema public to egsoft_api;
grant select, insert, update, delete on auth.users to egsoft_api;
grant select, insert, update, delete on private.app_credentials to egsoft_api;

commit;

-- ---------- نتيجة سريعة ----------
select u.username, u.display_name, u.is_owner, u.is_active,
       (c.password_hash is not null) as has_password
from public.app_users u
left join private.app_credentials c on c.user_id = u.id
order by u.is_owner desc, u.username;
