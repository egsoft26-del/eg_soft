-- ============================================================
-- 07-business-day-date.sql
-- يوم التشغيل بقى تاريخ ميلادي كامل بدل رقم متسلسل:
--   • أول يوم تشغيل في أي تنصيب = تاريخ النهارده الحقيقي بتوقيت القاهرة.
--   • كل «إقفال اليوم» بياخد تاريخ اليوم اللي قبله + يوم واحد بالظبط،
--     وتقليب الشهر والسنة بيحصل لوحده (31/12 ← 01/01).
--   • بعد أول يوم، اليوم مابيقراش ساعة الجهاز خالص: لو المحل قعد يومين
--     من غير إقفال، يوم التشغيل يتأخر يومين وخلاص.
--   • الأيام القديمة اللي اتخزنت غلط بتترتب ورا بعضها بالترتيب وتنتهي عند
--     النهارده، من غير أي مسح ولا تعديل في المبيعات أو الأوردرات.
-- ============================================================

begin;

alter table public.business_days add column if not exists business_date date;

-- تاريخ النهارده الحقيقي في القاهرة. بيتستخدم في أول يوم تشغيل بس،
-- وبعده السلسلة بتمشي + يوم واحد مع كل إقفال.
create or replace function public.current_business_date() returns date
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$ select (now() at time zone 'Africa/Cairo')::date $$;

comment on function public.current_business_date() is 'تاريخ اليوم الحقيقي في القاهرة، وبيبدأ بيه أول يوم تشغيل في التنصيب.';

-- اليوم الجديد بياخد تاريخ آخر يوم + يوم واحد، وأول يوم في التنصيب بياخد تاريخ النهارده.
create or replace function public.set_business_day_date() returns trigger
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_last date;
begin
  if new.business_date is not null then
    return new;
  end if;
  select max(business_date) into v_last
  from public.business_days
  where branch_id = new.branch_id;
  new.business_date := coalesce(v_last + 1, public.current_business_date());
  return new;
end;
$$;

-- تصحيح الأيام القديمة مرة واحدة: بترتيب إنشائها، آخر يوم (المفتوح) بياخد تاريخ
-- النهارده، واللي قبله يوم قبليه، وهكذا. مفيش صف بيتشال ولا أوردر بيتغير.
with ranked as (
  select id,
         row_number() over (partition by branch_id order by business_day_number) as position,
         count(*) over (partition by branch_id) as total,
         first_value(status) over (partition by branch_id order by business_day_number desc) as last_status
  from public.business_days
  where business_date is null
)
update public.business_days bd
set business_date = public.current_business_date()
      - (case when r.last_status = 'open' then 0 else 1 end)
      - (r.total - r.position)::int
from ranked r
where bd.id = r.id;

-- أي صف لسه من غير تاريخ (لو فيه صف اتضاف في نص التحديث) بياخد تاريخ النهارده.
update public.business_days set business_date = public.current_business_date() where business_date is null;

alter table public.business_days alter column business_date set not null;

-- مفيش يومين بنفس التاريخ في نفس الفرع.
create unique index if not exists business_days_branch_date_key on public.business_days (branch_id, business_date);

drop trigger if exists business_days_set_date on public.business_days;
create trigger business_days_set_date before insert on public.business_days
  for each row execute function public.set_business_day_date();

revoke all on function public.set_business_day_date() from public;

commit;
