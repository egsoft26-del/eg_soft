-- ============================================================================
-- 53) المشتريات مربوطة بيوم التشغيل مش بتاريخ الميلادي
--
-- المشترى بيتسجل على يوم التشغيل اللي النظام شغال فيه (زي الأوردرات والحضور)،
-- والدرج بتاع اليوم ده هو اللي بياخده. لو الشاشة ما بعتتش يوم التشغيل، التريجر
-- بيجيب اليوم المفتوح للفرع. والقديم اللي مالوش يوم تشغيل بيتوصل باليوم اللي
-- تاريخه زي تاريخ المشترى لو موجود.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.assign_purchase_business_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day uuid;
begin
  if new.business_day_id is null then
    select id into v_day
    from public.business_days
    where branch_id = new.branch_id and status = 'open'
    order by opened_at desc
    limit 1;
    if v_day is null then
      select id into v_day
      from public.business_days
      where branch_id = new.branch_id and business_date = new.purchase_date
      order by opened_at desc
      limit 1;
    end if;
    new.business_day_id := v_day;
  end if;
  return new;
end;
$$;

drop trigger if exists purchases_assign_business_day on public.purchases;
create trigger purchases_assign_business_day
  before insert or update on public.purchases
  for each row execute function public.assign_purchase_business_day();

-- وصل القديم: المشتريات اللي مالهاش يوم تشغيل وليها يوم بنفس التاريخ
update public.purchases p
   set business_day_id = d.id
  from public.business_days d
 where p.business_day_id is null
   and d.branch_id = p.branch_id
   and d.business_date = p.purchase_date;

commit;
