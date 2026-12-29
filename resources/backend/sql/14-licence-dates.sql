-- ============================================================
-- 14-licence-dates.sql
-- ترخيص البرنامج: أول يوم وآخر يوم بحددهم المورّد من licence.bat على الجهاز نفسه.
-- القواعد هنا:
--   • الأيام الباقية والانتهاء بيتحسبوا من تاريخ النهارده الحقيقي على الجهاز (بتوقيت
--     القاهرة)، مش من يوم التشغيل ولا من الفترة المالية. يوم التشغيل ممكن يتأخر يومين عن
--     التاريخ الحقيقي، والترخيص مالوش علاقة بيه.
--   • الترخيص مابيوقفش المحل في نص يوم التشغيل: طول ما فيه يوم تشغيل مفتوح اتفتح والترخيص
--     لسه ساري، الأوردرات بتمشي حتى لو تاريخ الانتهاء عدّى. الرفض بيحصل مع أول يوم تشغيل
--     جديد بعد تاريخ الانتهاء، يعني المحل بيكمّل يومه (وممكن يومين وتلاتة) لحد ما يقفل.
-- التعريفات هنا نفس اللي في 06-licence.sql و 02-schema.sql، والملف ده بينفّذها على
-- الأجهزة اللي عدّت النسخة القديمة. آمن التكرار: بيتنفذ مع كل تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

-- ---------- 1) تاريخ النهارده الحقيقي في القاهرة ----------
create or replace function public.current_local_date() returns date
    language sql stable
    set search_path to 'public'
    as $$ select (now() at time zone 'Africa/Cairo')::date $$;

comment on function public.current_local_date() is
  'تاريخ النهارده الحقيقي في القاهرة: بيتستخدم في حساب أيام الترخيص، مش تاريخ يوم التشغيل.';

grant execute on function public.current_local_date() to egsoft_api;

-- ---------- 2) حالة الترخيص: الأيام من التاريخ الحقيقي ----------
create or replace function public.licence_state(p_device text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device text := btrim(coalesce(p_device, ''));
  v_row    public.app_licence;
  v_today  date := public.current_local_date();
  v_blocks boolean;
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
    values (v_device, v_today, v_today + 14)
    on conflict (device_id) do nothing;

    select * into v_row from public.app_licence where device_id = v_device;
    if not found then
      return jsonb_build_object('known', false, 'reason', 'no_row');
    end if;
  end if;

  -- الأوردرات بتترفض بس لو الترخيص خلص ومفيش يوم تشغيل مفتوح اتفتح والترخيص لسه ساري.
  -- طول ما فيه يوم مفتوح من قبل الانتهاء، المحل بيكمّل فيه عادي.
  v_blocks := (v_today > v_row.ends_on) and not exists (
    select 1
    from public.business_days bd
    where bd.status = 'open'
      and (bd.opened_at at time zone 'Africa/Cairo')::date <= v_row.ends_on
  );

  return jsonb_build_object(
    'known',         true,
    'device_id',     v_row.device_id,
    'installed_on',  v_row.installed_on,
    'ends_on',       v_row.ends_on,
    'days_left',     (v_row.ends_on - v_today),
    'expired',       (v_today > v_row.ends_on),
    'today',         v_today,
    'blocks_orders', v_blocks
  );
end;
$$;

comment on function public.licence_state(text) is
  'حالة ترخيص جهاز واحد: للقراءة بس، والأيام بتتحسب من التاريخ الحقيقي في القاهرة. التعديل من licence.bat على الجهاز.';

-- ---------- 3) الفحص عند فتح يوم التشغيل، مش عند كل أوردر ----------
-- اليوم اللي اتفتح والترخيص لسه ساري بيكمّل لآخره. أول يوم تشغيل جديد بعد تاريخ
-- الانتهاء هو اللي بيترفض. نفس القاعدة موجودة في الواجهة في lib/licenceDates.ts.
create or replace function public.assign_order_business_day() returns trigger
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  v_day public.business_days;
  v_device text := nullif(btrim(coalesce(new.device_id, '')), '');
  v_ends_on date;
  v_opened_on date;
begin
  if new.business_day_id is null then
    select * into v_day
    from public.business_days
    where branch_id = new.branch_id and status = 'open'
    order by opened_at desc
    limit 1
    for update;

    if not found then
      insert into public.business_days(branch_id)
      values (new.branch_id)
      returning * into v_day;
    end if;
  else
    select * into v_day
    from public.business_days
    where id = new.business_day_id and branch_id = new.branch_id
    for update;

    if not found then
      raise exception 'Business day does not belong to this branch';
    end if;
    if v_day.status <> 'open' then
      raise exception 'Cannot create an order in a closed business day';
    end if;
  end if;

  -- الترخيص بيتحاسب على يوم التشغيل اللي الأوردر بيتسجل فيه، مش على تاريخ النهارده:
  -- اليوم المفتوح بيكمّل لحد ما يتقفل، وأول يوم جديد بعد الانتهاء هو اللي بيترفض.
  if v_device is not null then
    select l.ends_on into v_ends_on from public.app_licence l where l.device_id = v_device;

    if v_ends_on is null then
      raise exception 'مفيش ترخيص مسجل للجهاز ده. شغّل ملف licence.bat اللي جنب البرنامج على الجهاز ده واكتب فترة الترخيص.'
        using errcode = 'LIC01';
    end if;

    v_opened_on := (v_day.opened_at at time zone 'Africa/Cairo')::date;

    if v_opened_on > v_ends_on then
      raise exception 'انتهت صلاحية ترخيص البرنامج على الجهاز ده في %. أول يوم تشغيل جديد بعد التاريخ ده مابيفتحش غير بعد التجديد، والمحل لازم يكلم المورّد.',
        to_char(v_ends_on, 'YYYY-MM-DD')
        using errcode = 'LIC01';
    end if;
  end if;

  new.business_day_id := v_day.id;
  new.order_number := v_day.next_order_number;
  new.invoice_number := v_day.next_invoice_number;

  update public.business_days
  set next_order_number = next_order_number + 1,
      next_invoice_number = next_invoice_number + 1
  where id = v_day.id;

  return new;
end;
$$;

comment on function public.assign_order_business_day() is
  'بتحط الأوردر في يوم التشغيل المفتوح، وبتفتح يوم جديد لو مفيش. الترخيص بيتفحص هنا: اليوم المفتوح بيكمّل، وأول يوم جديد بعد الانتهاء بيترفض.';

-- ---------- 4) شيل الفحص القديم اللي كان بيرفض كل أوردر بعد الانتهاء ----------
-- الفحص ده كان بيوقف المحل في نص يوم التشغيل (وأي إقفال بالسداد بعد الانتهاء كان بيترفض).
drop trigger if exists orders_enforce_licence on public.orders;
drop function if exists private.enforce_licence_on_orders();

commit;

-- خدمة الاتصال (PostgREST) بتحتفظ بشكل الدوال في الذاكرة، فبنقولها تقرا الشكل الجديد.
notify pgrst, 'reload schema';
