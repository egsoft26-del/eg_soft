-- ============================================================
-- 06-licence.sql
-- ترخيص البرنامج: صف لكل جهاز، مربوط ببصمة الجهاز (MachineGuid في ويندوز).
-- كل جهاز (رئيسي أو فرعي) ليه فترته هو، وفترة جهاز ما بتأثرش على جهاز تاني.
--
-- الفترة بتتخزن في قاعدة البيانات نفسها، مش في واجهة البرنامج. اللي بيحددها صاحب المحل
-- من ملف licence.bat اللي جنب البرنامج على الجهاز نفسه، بعد ما يكتب باسورد المالك.
-- البرنامج بيقرا فترة الجهاز اللي شغال عليه وبس، وما بيعرضش أي خانة لتعديلها.
--
-- الحسم: أي أوردر جديد، وأي أوردر بيتقفل بالسداد، بيترفض لو ترخيص الجهاز اللي عمله خلص.
-- الجهاز التاني بيفضل شغال عادي.
--
-- أول مرة الجهاز يسأل عن ترخيصه بياخد 14 يوم تجربة. الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) صف لكل جهاز ----------
-- النسخة القديمة كان فيها صف واحد لكل المحل. بنحتفظ بيه في جدول جانب، وأول جهاز يسأل
-- عن ترخيصه بعد التحديث بياخده بدل ما يبدأ من الصفر (عشان المحل ما يخسرش الفترة المدفوعة).
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'app_licence' and column_name = 'id')
     and not exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'app_licence' and column_name = 'device_id') then
    alter table public.app_licence rename to app_licence_legacy;
  end if;
end
$$;

create table if not exists public.app_licence (
  device_id    text primary key,
  installed_on date not null default current_date,
  ends_on      date not null,
  updated_at   timestamptz not null default now()
);

comment on table public.app_licence is
  'ترخيص لكل جهاز: أول يوم وآخر يوم في الفترة المالية، مربوط ببصمة الجهاز. بيتعدل من licence.bat على الجهاز نفسه، مش من داخل البرنامج.';
comment on column public.app_licence.device_id is
  'بصمة الجهاز (MachineGuid في ويندوز). كل جهاز ليه صف واحد.';
comment on column public.app_licence.installed_on is
  'أول يوم في الفترة المالية للجهاز. في التنصيب الجديد بيبقى يوم التنصيب.';
comment on column public.app_licence.ends_on is
  'آخر يوم في الفترة المالية للجهاز. أوردرات الجهاز ده بتترفض بعد اليوم ده.';

alter table public.app_licence enable row level security;
-- مفيش أي سياسة على الجدول: مش مقروء ولا مكتوب من الـAPI خالص.
-- البرنامج بيقرا حالته من الدالة اللي تحت، والتعديل بيتعمل بـpsql من ملف licence.bat.
revoke all on table public.app_licence from public;
revoke all on table public.app_licence from anon;
revoke all on table public.app_licence from authenticated;
grant select, insert, update on table public.app_licence to egsoft_api;

-- ---------- 2) حالة الترخيص لجهاز ----------
-- بترجع أول يوم، آخر يوم، الباقي بالأيام، وهل خلص ولا لأ، للجهاز اللي بصمته بتيجي هنا.
-- أول مرة الجهاز يسأل: بياخد صف الترخيص القديم لو موجود (نسخة قبل الترخيص-لكل-جهاز)،
-- وإلا بياخد 14 يوم تجربة من النهارده.
create or replace function public.licence_state(p_device text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device text := btrim(coalesce(p_device, ''));
  v_row    public.app_licence;
begin
  if v_device = '' then
    return jsonb_build_object('known', false, 'reason', 'no_device');
  end if;

  select * into v_row from public.app_licence where device_id = v_device;

  if not found then
    -- الترخيص القديم (صف واحد للمحل) بيتحوّل لأول جهاز يسأل، وبيتشال بعدها.
    if to_regclass('public.app_licence_legacy') is not null then
      insert into public.app_licence (device_id, installed_on, ends_on)
      select v_device, l.installed_on, l.ends_on from public.app_licence_legacy l limit 1
      on conflict (device_id) do nothing;
      delete from public.app_licence_legacy;
    end if;

    insert into public.app_licence (device_id, installed_on, ends_on)
    values (v_device, current_date, current_date + 14)
    on conflict (device_id) do nothing;

    select * into v_row from public.app_licence where device_id = v_device;
    if not found then
      return jsonb_build_object('known', false, 'reason', 'no_row');
    end if;
  end if;

  return jsonb_build_object(
    'known',        true,
    'device_id',    v_row.device_id,
    'installed_on', v_row.installed_on,
    'ends_on',      v_row.ends_on,
    'days_left',    (v_row.ends_on - current_date),
    'expired',      (current_date > v_row.ends_on),
    'today',        current_date
  );
end;
$$;

comment on function public.licence_state(text) is
  'حالة ترخيص جهاز واحد: للقراءة بس. التعديل من licence.bat على الجهاز.';

revoke all on function public.licence_state(text) from public;
grant execute on function public.licence_state(text) to anon;
grant execute on function public.licence_state(text) to authenticated;
grant execute on function public.licence_state(text) to egsoft_api;

-- ---------- 3) الحسم: القاعدة بترفض البيع بعد نهاية ترخيص الجهاز ----------
-- كل أوردر بيسجّل بصمة الجهاز اللي عمله، والقاعدة بترفض الأوردر لو ترخيص الجهاز ده خلص.
-- أوردر من غير بصمة جهاز (بيانات قديمة أو شغل إداري من psql) ما بيتوقفش.
-- كود الخطأ LIC01 هو اللي البرنامج بيتعرف بيه على الرسالة دي.
alter table public.orders add column if not exists device_id text;
comment on column public.orders.device_id is
  'بصمة الجهاز اللي عمل الأوردر. القاعدة بتستخدمها في فحص ترخيص الجهاز.';

create or replace function private.enforce_licence_on_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device text := nullif(btrim(coalesce(new.device_id, '')), '');
  v_ends_on date;
begin
  -- الأوردر الجديد كله بيتحاسب. والتعديل بيتحاسب بس لما يكون إقفال بالسداد
  -- (paid أو confirmed)؛ تعديل أصناف أوردر مفتوح أو إلغاؤه مش بيع، فمايتوقفش.
  if tg_op = 'UPDATE'
     and not (new.status in ('paid', 'confirmed') and new.status is distinct from old.status) then
    return new;
  end if;

  if v_device is null then
    return new;
  end if;

  select l.ends_on into v_ends_on from public.app_licence l where l.device_id = v_device;

  if v_ends_on is null then
    raise exception 'مفيش ترخيص مسجل للجهاز ده. شغّل ملف licence.bat اللي جنب البرنامج على الجهاز ده واكتب فترة الترخيص.'
      using errcode = 'LIC01';
  end if;

  if current_date > v_ends_on then
    raise exception 'انتهت صلاحية ترخيص البرنامج على الجهاز ده في %. الأوردرات على الجهاز ده موقوفة لحد التجديد، والمحل لازم يكلم المورّد.',
      to_char(v_ends_on, 'YYYY-MM-DD')
      using errcode = 'LIC01';
  end if;

  return new;
end;
$$;

drop trigger if exists orders_enforce_licence on public.orders;
create trigger orders_enforce_licence
  before insert or update on public.orders
  for each row execute function private.enforce_licence_on_orders();

-- ---------- 4) ضبط فترة جهاز: بيتنادى من licence.bat وبس ----------
-- الأداة بتسأل باسورد المالك الأول (التحقق منه في البرنامج نفسه، مش هنا)، ولو صح بتسأل
-- على تاريخ البداية والنهاية وبتنادي الدوال اللي تحت. أي باسورد غلط بيوقف الأداة قبل ما توصل هنا.
--
-- الرسائل هنا بالإنجليزي لأنها هي اللي بتطلع في نافذة الأوامر بتاعة الأداة، والعربي مش
-- بيتعرض صح في النافذة دي.
create or replace function private.parse_licence_date(p_text text, p_label text)
returns date
language plpgsql
set search_path = public
as $$
declare
  v_text text := btrim(coalesce(p_text, ''));
  v_date date;
begin
  -- الصيغة اللي المالك بيكتبها: يوم/شهر/سنة. وبنقبل سنة-شهر-يوم كمان.
  if v_text ~ '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}$' then
    begin
      v_date := to_date(v_text, 'DD/MM/YYYY');
    exception when others then
      raise exception '% is not a real date: %', p_label, v_text using errcode = 'LIC02';
    end;
    -- to_date بتملّي التاريخ الغلط (31/02 بتبقى 28/02)، فبنقارن اللي رجع باللي اتكتب.
    if to_char(v_date, 'DD/MM/YYYY') =
       lpad(split_part(v_text, '/', 1), 2, '0') || '/' ||
       lpad(split_part(v_text, '/', 2), 2, '0') || '/' ||
       split_part(v_text, '/', 3) then
      return v_date;
    end if;
  elsif v_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      v_date := to_date(v_text, 'YYYY-MM-DD');
    exception when others then
      raise exception '% is not a real date: %', p_label, v_text using errcode = 'LIC02';
    end;
    if to_char(v_date, 'YYYY-MM-DD') = v_text then
      return v_date;
    end if;
  else
    raise exception '% must be a date as DD/MM/YYYY, for example 01/01/2027.', p_label
      using errcode = 'LIC02';
  end if;

  raise exception '% is not a real date: %', p_label, v_text using errcode = 'LIC02';
end;
$$;

comment on function private.parse_licence_date(text, text) is
  'بتقرا تاريخ مكتوب بصيغة يوم/شهر/سنة أو سنة-شهر-يوم، وبترفض التاريخ اللي مش حقيقي.';

-- بترجع الفترة اللي هتتسجل من غير ما تكتب حاجة: الأداة بتعرضها وتستأذن قبل التطبيق.
-- p_end ممكن يكون تاريخ، أو عدد أيام من تاريخ البداية (شامل يوم البداية).
create or replace function private.parse_licence_period(p_start text, p_end text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_start      date := private.parse_licence_date(p_start, 'Start date');
  v_end        date;
  v_end_text   text := btrim(coalesce(p_end, ''));
  v_days       integer;
begin
  if v_end_text = '' then
    raise exception 'End date is required: a date as DD/MM/YYYY, or a number of days.'
      using errcode = 'LIC02';
  end if;

  if v_end_text ~ '^[0-9]{1,5}$' then
    v_days := v_end_text::integer;
    if v_days < 1 then
      raise exception 'Number of days must be 1 or more.' using errcode = 'LIC02';
    end if;
    if v_days > 18250 then
      raise exception 'Number of days is too large. The maximum is 18250.' using errcode = 'LIC02';
    end if;
    -- 365 يوم من 01/01 معناها آخر يوم 31/12، فبنحسب يوم البداية جوّه المدة.
    v_end := v_start + (v_days - 1);
  else
    v_end := private.parse_licence_date(v_end_text, 'End date');
  end if;

  if v_end < v_start then
    raise exception 'End date % is before the start date %.',
      to_char(v_end, 'DD/MM/YYYY'), to_char(v_start, 'DD/MM/YYYY')
      using errcode = 'LIC02';
  end if;

  -- حماية من غلطة كتابة في السنة: 1027 بدل 2027 مثلاً.
  if v_start < date '2000-01-01' or v_end > date '2100-12-31' then
    raise exception 'The period % to % is out of range. Use a year between 2000 and 2100.',
      to_char(v_start, 'DD/MM/YYYY'), to_char(v_end, 'DD/MM/YYYY')
      using errcode = 'LIC02';
  end if;

  return jsonb_build_object(
    'starts_on',    to_char(v_start, 'YYYY-MM-DD'),
    'ends_on',      to_char(v_end, 'YYYY-MM-DD'),
    'starts_label', to_char(v_start, 'DD/MM/YYYY'),
    'ends_label',   to_char(v_end, 'DD/MM/YYYY'),
    'days',         (v_end - v_start) + 1
  );
end;
$$;

comment on function private.parse_licence_period(text, text) is
  'بتقرا الفترة الجديدة من غير ما تكتبها. بترجع أول يوم وآخر يوم وعدد الأيام.';

-- بتكتب فترة جهاز واحد وبترجع حالته الجديدة. مفيش أي باسورد هنا: التحقق منه بيحصل
-- في البرنامج قبل ما الأداة تنادي الدالة دي أصلاً.
create or replace function private.set_licence_period(p_device text, p_start text, p_end text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device text := btrim(coalesce(p_device, ''));
  v_period jsonb;
begin
  if v_device = '' then
    raise exception 'The device id is missing. Run this file on the device itself.' using errcode = 'LIC02';
  end if;

  v_period := private.parse_licence_period(p_start, p_end);

  insert into public.app_licence (device_id, installed_on, ends_on)
  values (v_device, (v_period->>'starts_on')::date, (v_period->>'ends_on')::date)
  on conflict (device_id) do update
    set installed_on = excluded.installed_on,
        ends_on      = excluded.ends_on,
        updated_at   = now();

  return public.licence_state(v_device);
end;
$$;

comment on function private.set_licence_period(text, text, text) is
  'بتحدد أول وآخر يوم في ترخيص جهاز واحد. مش مفتوحة للـAPI: بتتنادى من licence.bat بـpsql.';

revoke all on function private.parse_licence_date(text, text) from public;
revoke all on function private.parse_licence_period(text, text) from public;
revoke all on function private.set_licence_period(text, text, text) from public;

-- الدوال القديمة كانت بتشتغل على صف واحد للمحل كله.
drop function if exists private.set_licence_end(date);
drop function if exists private.set_licence_period(text, text);
drop function if exists public.licence_state();

commit;

-- خدمة الاتصال (PostgREST) بتحتفظ بشكل الدوال والجداول في الذاكرة،
-- فبنقولها تقرا الشكل الجديد بدل ما تفضل لحد ما تتقفل.
notify pgrst, 'reload schema';
