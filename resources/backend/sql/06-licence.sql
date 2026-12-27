-- ============================================================
-- 06-licence.sql
-- ترخيص البرنامج: تاريخ نهاية بيتخزن في قاعدة البيانات نفسها، مش في واجهة البرنامج.
-- صاحب المحل هو اللي بيحدد التاريخ، من ملف licence.bat اللي جنب البرنامج (بيدخل التاريخ
-- وهو بيكتبه في القاعدة). البرنامج بيقرا التاريخ ده وبس، وما بيعرضش أي خانة لتعديله،
-- فمفيش مستخدم من مستخدمي الكاشير يقدر يغيّره.
--
-- الحسم نفسه في القاعدة مش في الواجهة: أي أوردر جديد، وأي أوردر بيتقفل بالسداد،
-- بيترفض لو التاريخ خلص. يعني حتى لو حد نادى الـAPI على طول من غير البرنامج، مش هيعرف يعمل أوردر.
--
-- أول تنصيب بياخد 14 يوم تجربة. الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) صف واحد فيه الترخيص ----------
create table if not exists public.app_licence (
  id           boolean primary key default true,
  installed_on date not null default current_date,
  ends_on      date not null,
  updated_at   timestamptz not null default now(),
  constraint app_licence_single_row check (id)
);

comment on table public.app_licence is
  'ترخيص البرنامج: يوم التنصيب ويوم نهاية الصلاحية. بيتعدل من licence.bat جنب البرنامج، مش من داخل البرنامج.';

-- التنصيب الجديد ما يبقاش واقف من أول يوم: 14 يوم تجربة من يوم التنصيب.
insert into public.app_licence (id, installed_on, ends_on)
values (true, current_date, current_date + 14)
on conflict (id) do nothing;

alter table public.app_licence enable row level security;
-- مفيش أي سياسة على الجدول: مش مقروء ولا مكتوب من الـAPI خالص.
-- البرنامج بيقرا الحالة من الدالة اللي تحت، والتعديل بيتعمل بـpsql من ملف licence.bat.
revoke all on table public.app_licence from public;
revoke all on table public.app_licence from anon;
revoke all on table public.app_licence from authenticated;
grant select, insert, update on table public.app_licence to egsoft_api;

-- ---------- 2) الحالة اللي البرنامج بيقراها ----------
-- بترجع يوم التنصيب، يوم النهاية، والباقي بالأيام، وهل خلص ولا لأ.
-- security definer عشان تقرا الصف من غير ما نفتح الجدول للـAPI.
create or replace function public.licence_state()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'installed_on', l.installed_on,
    'ends_on',     l.ends_on,
    'days_left',   (l.ends_on - current_date),
    'expired',     (current_date > l.ends_on),
    'today',       current_date
  )
  from public.app_licence l
  where l.id = true;
$$;

comment on function public.licence_state() is
  'حالة الترخيص للبرنامج: للقراءة بس. التعديل من licence.bat.';

revoke all on function public.licence_state() from public;
grant execute on function public.licence_state() to anon;
grant execute on function public.licence_state() to authenticated;
grant execute on function public.licence_state() to egsoft_api;

-- ---------- 3) الحسم: القاعدة بترفض البيع بعد نهاية الترخيص ----------
-- كود الخطأ LIC01 هو اللي البرنامج بيتعرف بيه على الرسالة دي، عشان يعرضها للكاشير زي ما هي.
create or replace function private.enforce_licence_on_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ends_on date;
begin
  -- الأوردر الجديد كله بيتحاسب. والتعديل بيتحاسب بس لما يكون إقفال بالسداد
  -- (paid أو confirmed)؛ تعديل أصناف أوردر مفتوح أو إلغاؤه مش بيع، فمايتوقفش.
  if tg_op = 'UPDATE'
     and not (new.status in ('paid', 'confirmed') and new.status is distinct from old.status) then
    return new;
  end if;

  select l.ends_on into v_ends_on from public.app_licence l where l.id = true;

  if v_ends_on is null then
    raise exception 'مفيش ترخيص مسجل على الجهاز. شغّل ملف licence.bat اللي جنب البرنامج واكتب تاريخ نهاية الترخيص.'
      using errcode = 'LIC01';
  end if;

  if current_date > v_ends_on then
    raise exception 'انتهت صلاحية ترخيص البرنامج في %. الأوردرات موقوفة لحد التجديد، والمحل لازم يكلم المورّد.',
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

-- ---------- 4) ضبط التاريخ: بيتنادى من licence.bat وبس ----------
create or replace function private.set_licence_end(p_ends_on date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state jsonb;
begin
  if p_ends_on is null then
    raise exception 'اكتب تاريخ نهاية الترخيص (سنة-شهر-يوم).';
  end if;

  insert into public.app_licence (id, installed_on, ends_on)
  values (true, current_date, p_ends_on)
  on conflict (id) do update
    set ends_on = excluded.ends_on,
        updated_at = now();

  select public.licence_state() into v_state;
  return v_state;
end;
$$;

comment on function private.set_licence_end(date) is
  'بتحدد تاريخ نهاية الترخيص. مش مفتوحة للـAPI: بتتنادى من licence.bat بـpsql.';

revoke all on function private.set_licence_end(date) from public;

commit;

-- خدمة الاتصال (PostgREST) بتحتفظ بشكل الدوال والجداول في الذاكرة،
-- فبنقولها تقرا الشكل الجديد بدل ما تفضل لحد ما تتقفل.
notify pgrst, 'reload schema';
