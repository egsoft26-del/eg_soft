-- ============================================================
-- 09-owner-recovery.sql
-- باسورد المالك: البرنامج يتأكد بنفسه إن باسورد ملف الأسرار هو اللي في قاعدة البيانات،
-- وملف reset-password.bat اللي جنب البرنامج يقدر يعمل باسورد جديد من غير ما يعرف القديم.
--
-- المشكلة اللي الملف ده بيقفلها: ملف secrets.json وقاعدة البيانات كانوا ممكن يختلفوا
-- (تنصيب جديد فوق مجلد بيانات قديم، أو نسخة احتياطية اترجعت)، فالكاشير يبقى برّه البرنامج
-- من غير ما شاف أي باسورد. دلوقتي قاعدة البيانات هي الحقيقة، والبرنامج بيصلّح الفرق بنفسه
-- وقت التشغيل — ولو الباسورد اتغيّر بجد، ما بيلمسوش وبيقوله إن فيه ملف إعادة ضبط.
--
-- كل الدوال هنا في سكيما private: مش ظاهرة على الـAPI، ومش بيناديها غير البرنامج نفسه
-- (بدور egsoft_api) و psql على الجهاز. مفيش أي دالة هنا بتضعّف تسجيل الدخول العادي.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 0) علامة «الباسورد ده صاحب المحل اللي كتبه» ----------
-- مش باسورد ولا هاش: بوليان بس. لما صاحب المحل يكتب باسورد بنفسه في reset-password.bat
-- (مش باسورد مولّد)، البرنامج ما بيعملش أي مطابقة تلقائية مع ملف الأسرار، عشان اختياره يفضل زي ما هو.
-- مفيش أي باسورد نص صريح بيتخزن في القاعدة ولا في أي عمود جديد.
alter table private.app_credentials add column if not exists password_set_by_owner boolean not null default false;

comment on column private.app_credentials.password_set_by_owner is
  'true يعني آخر باسورد اتحط كان صاحب المحل هو اللي كتبه، فالبرنامج ما بيستبدلوش بباسورد ملف الأسرار.';

-- ---------- 1) صاحب المحل ----------
-- صف واحد بس: أول مستخدم متسجل كمالك. البرنامج ما بيفترضش رقم ثابت.
create or replace function private.owner_user_id()
returns uuid
language sql
stable
security definer
set search_path = public, private
as $$
  select u.id from public.app_users u where u.is_owner order by u.created_at, u.id limit 1
$$;

comment on function private.owner_user_id() is
  'معرّف صاحب المحل (أول مستخدم is_owner). باسورد المالك بيتحفظ ويترجع له هو بس.';

-- الهاش اللي بيتخزن في private.app_credentials هو bcrypt من pgcrypto.
-- أي قيمة تانية (فاضية أو نص قديم) بتعتبر «مفيش باسورد صالح»، ودي الحالة اللي بتقفل المحل.
create or replace function private.password_hash_usable(p_hash text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_hash, '') like '$2%'
$$;

comment on function private.password_hash_usable(text) is
  'هل القيمة اللي في password_hash هاش bcrypt صالح؟ أي حاجة تانية معناها إن الحساب مالوش باسورد بيشتغل.';

-- ---------- 2) مطابقة باسورد ملف الأسرار مع قاعدة البيانات ----------
-- البرنامج بينادي الدالة دي في كل تشغيل، وبيبعتها الباسورد اللي في secrets.json.
-- بترجع حالة واحدة مفهومة، وبس في الحالات اللي صاحب المحل ما اختارش باسورد بنفسه
-- بتكتب الباسورد في القاعدة (لأن اللي في الملف هو الباسورد اللي البرنامج عرضه عليه).
--
-- الحالات:
--   no-owner         مفيش مستخدم مالك في القاعدة (قاعدة مش بتاعت المحل ده؟)
--   no-password      الحساب مالوش باسورد صالح، فاتحط باسورد الملف وبقى لازم يتغيّر
--   pending          لازم يتغيّر، واللي في القاعدة هو نفسه باسورد الملف → يتعرض على الشاشة
--   pending-adopted  لازم يتغيّر، واللي في القاعدة باسورد تاني المالك ما شافهوش → باسورد الملف
--                    هو اللي بيتكتب (مفيش حاجة لصاحب المحل بتتضيع: هو أصلاً ما اختارش باسورد)
--   pending-chosen   لازم يتغيّر، وباسورده هو اللي كتبه بنفسه في ملف إعادة الضبط → مفيش كتابة
--                    ومفيش عرض: هو عارفه، والبرنامج هيطلبه يغيّره أول ما يدخل
--   match            الباسورد اللي اختاره صاحب المحل هو نفسه اللي في الملف
--   changed          صاحب المحل غيّر باسورده بنفسه: مفيش أي كتابة هنا خالص
--
-- show_password معناها: اعرض باسورد الملف على شاشة التشغيل، لأنه هو اللي بيدخل بيه دلوقتي.
create or replace function private.owner_password_reconcile(p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_user uuid := private.owner_user_id();
  v_hash   text;
  v_must   boolean;
  v_chosen boolean;
  v_pw     text := coalesce(p_password, '');
begin
  if v_user is null then
    return jsonb_build_object('state', 'no-owner', 'show_password', false, 'owner_has_own_password', false);
  end if;

  select c.password_hash, c.must_change_password, c.password_set_by_owner into v_hash, v_must, v_chosen
  from private.app_credentials c where c.user_id = v_user;

  -- حساب من غير باسورد بيشتغل: أي باسورد في الملف أحسن من قفل الباب.
  if not private.password_hash_usable(v_hash) then
    if length(v_pw) < 8 then
      return jsonb_build_object('state', 'no-password', 'show_password', false, 'owner_has_own_password', false);
    end if;
    insert into private.app_credentials (user_id, password_hash, must_change_password, password_set_by_owner, updated_at)
    values (v_user, extensions.crypt(v_pw, extensions.gen_salt('bf', 10)), true, false, now())
    on conflict (user_id) do update
      set password_hash        = excluded.password_hash,
          must_change_password = true,
          password_set_by_owner = false,
          updated_at           = now();
    return jsonb_build_object('state', 'no-password', 'show_password', true, 'owner_has_own_password', false);
  end if;

  -- لسه ما غيّرش باسورد أول مرة: اللي في الملف هو باسورده، فبيتكتب ويتعرض.
  if coalesce(v_must, false) then
    if extensions.crypt(v_pw, v_hash) = v_hash then
      return jsonb_build_object('state', 'pending', 'show_password', true, 'owner_has_own_password', false);
    end if;
    -- باسورد كتبه صاحب المحل بنفسه: البرنامج ما بيمسحوش وما بيعرضش غيره.
    if coalesce(v_chosen, false) then
      return jsonb_build_object('state', 'pending-chosen', 'show_password', false, 'owner_has_own_password', true);
    end if;
    if length(v_pw) < 8 then
      return jsonb_build_object('state', 'pending-adopted', 'show_password', false, 'owner_has_own_password', false);
    end if;
    update private.app_credentials
       set password_hash        = extensions.crypt(v_pw, extensions.gen_salt('bf', 10)),
           must_change_password = true,
           password_set_by_owner = false,
           updated_at           = now()
     where user_id = v_user;
    return jsonb_build_object('state', 'pending-adopted', 'show_password', true, 'owner_has_own_password', false);
  end if;

  -- باسورد صاحب المحل نفسه: مفيش أي كتابة، ولا حتى لو مختلف عن ملف الأسرار.
  return jsonb_build_object(
    'state', case when extensions.crypt(v_pw, v_hash) = v_hash then 'match' else 'changed' end,
    'show_password', false,
    'owner_has_own_password', true
  );
end;
$$;

comment on function private.owner_password_reconcile(text) is
  'بتطابق باسورد ملف الأسرار مع اللي في القاعدة. بتكتب بس لما صاحب المحل ما يكونش اختار باسورد بنفسه.';

-- ---------- 3) إعادة الضبط من أداة egsoft-tools.bat ----------
-- من غير ما تعرف الباسورد القديم، وباسورد الترخيص بيتأكد في البرنامج قبل ما الدالة دي تتندى أصلاً.
-- بتعمل باسورد جديد وبس، وبتحط عليه علامة «لازم يتغيّر» عشان البرنامج يطلبه من صاحب المحل
-- أول ما يدخل. مفيش أي صف تاني بيتلمس.
-- p_set_by_owner: true لما صاحب المحل هو اللي كتب الباسورد بنفسه في الملف (مش مولّد)،
-- عشان البرنامج ما يستبدلوش بعدها بباسورد ملف الأسرار.
create or replace function private.reset_owner_password(p_password text, p_set_by_owner boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_user uuid := private.owner_user_id();
  v_pw   text := coalesce(p_password, '');
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'there is no owner account in this database');
  end if;
  if length(v_pw) < 8 then
    return jsonb_build_object('ok', false, 'error', 'the new password is shorter than 8 characters');
  end if;

  insert into private.app_credentials (user_id, password_hash, must_change_password, password_set_by_owner, updated_at)
  values (v_user, extensions.crypt(v_pw, extensions.gen_salt('bf', 10)), true, coalesce(p_set_by_owner, false), now())
  on conflict (user_id) do update
    set password_hash        = excluded.password_hash,
        must_change_password = true,
        password_set_by_owner = excluded.password_set_by_owner,
        updated_at           = now();

  return jsonb_build_object(
    'ok', true,
    'username', (select u.username from public.app_users u where u.id = v_user),
    'must_change_password', true,
    'set_by_owner', coalesce(p_set_by_owner, false)
  );
end;
$$;

comment on function private.reset_owner_password(text, boolean) is
  'بتحط باسورد جديد لصاحب المحل وتعلّمه إنه لازم يتغيّر. بتتنادى من أداة egsoft-tools.bat بعد باسورد الترخيص.';

-- ---------- 4) تأكيد باسورد صاحب المحل ----------
-- بعد أي كتابة، البرنامج بيتأكد إن الباسورد الجديد بيدخل فعلاً قبل ما يقول للمحل إنه خلص.
create or replace function private.verify_owner_password(p_password text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, private, extensions
as $$
declare
  v_hash text;
begin
  select c.password_hash into v_hash
  from private.app_credentials c where c.user_id = private.owner_user_id();
  if not private.password_hash_usable(v_hash) then
    return false;
  end if;
  return extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash;
end;
$$;

comment on function private.verify_owner_password(text) is
  'هل الباسورد ده هو باسورد صاحب المحل الحالي؟ للبرنامج بس، ومش بيغيّر أي حاجة.';

-- ---------- 5) الصلاحيات ----------
-- postgres (psql على الجهاز) بيعدّي من غير صلاحيات. البرنامج بيدخل بدور egsoft_api.
-- anon و authenticated ما بيشوفوهاش خالص، وهي أصلاً في سكيما مش معروضة على الـAPI.
revoke all on function private.owner_user_id() from public;
revoke all on function private.password_hash_usable(text) from public;
revoke all on function private.owner_password_reconcile(text) from public;
revoke all on function private.reset_owner_password(text, boolean) from public;
revoke all on function private.verify_owner_password(text) from public;

grant execute on function private.owner_user_id() to egsoft_api;
grant execute on function private.password_hash_usable(text) to egsoft_api;
grant execute on function private.owner_password_reconcile(text) to egsoft_api;
grant execute on function private.reset_owner_password(text, boolean) to egsoft_api;
grant execute on function private.verify_owner_password(text) to egsoft_api;

commit;
