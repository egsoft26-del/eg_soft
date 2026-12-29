-- ============================================================
-- 05-owner-password.sql
-- شغلتين بس: البرنامج يعرف هل المالك لسه ما غيّرش باسورده الأول، ويقدر يغيّره بنفسه.
-- الباسوردات نفسها في private.app_credentials ومش مكشوفة على الـAPI.
-- ============================================================

-- هل المستخدم الحالي مطلوب منه يغيّر باسورده؟ (true بعد أول تنصيب لحد ما يغيّره)
create or replace function public.my_password_state()
returns jsonb
language plpgsql
security definer
set search_path = public, private, auth, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_must boolean := false;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'مش مسجل دخول.');
  end if;
  select coalesce(must_change_password, false) into v_must
  from private.app_credentials where user_id = v_user;
  return jsonb_build_object('ok', true, 'must_change_password', coalesce(v_must, false));
end
$$;

-- تغيير باسورد المستخدم نفسه: لازم الباسورد الحالي، والباسورد الجديد بيتحقق منه هنا كمان.
create or replace function public.change_own_password(p_current text, p_new text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, auth, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
  v_new text := coalesce(p_new, '');
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'مش مسجل دخول.');
  end if;
  select password_hash into v_hash from private.app_credentials where user_id = v_user;
  if v_hash is null then
    return jsonb_build_object('ok', false, 'error', 'مفيش باسورد مسجل للمستخدم ده.');
  end if;
  if extensions.crypt(coalesce(p_current, ''), v_hash) <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'الباسورد الحالي مش صح.');
  end if;
  if length(v_new) < 8 then
    return jsonb_build_object('ok', false, 'error', 'الباسورد الجديد قصير. خليه 8 حروف أو أرقام على الأقل.');
  end if;
  if v_new ~ '^[0-9]+$' or v_new ~ '^[A-Za-z]+$' then
    return jsonb_build_object('ok', false, 'error', 'خليط حروف وأرقام أصعب في التخمين من حروف بس أو أرقام بس.');
  end if;
  if extensions.crypt(v_new, v_hash) = v_hash then
    return jsonb_build_object('ok', false, 'error', 'الباسورد الجديد زي القديم. اختار واحد تاني.');
  end if;
  update private.app_credentials
     set password_hash = extensions.crypt(v_new, extensions.gen_salt('bf', 10)),
         must_change_password = false,
         updated_at = now()
   where user_id = v_user;
  return jsonb_build_object('ok', true);
end
$$;

grant execute on function public.my_password_state() to anon, authenticated, service_role;
grant execute on function public.change_own_password(text, text) to anon, authenticated, service_role;

-- التحقق من باسورد المستخدم الحالي من غير تغييره (بيستخدم قبل الخطوات الخطيرة، زي نقل الجهاز لمحل تاني).
create or replace function public.verify_own_password(p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, auth, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'مش مسجل دخول.');
  end if;
  select password_hash into v_hash from private.app_credentials where user_id = v_user;
  if v_hash is null then
    return jsonb_build_object('ok', false, 'error', 'مفيش باسورد مسجل للمستخدم ده.');
  end if;
  return jsonb_build_object('ok', true, 'valid', extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash);
end
$$;

grant execute on function public.verify_own_password(text) to anon, authenticated, service_role;
