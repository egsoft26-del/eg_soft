-- ============================================================
-- 11-reception-sections.sql
-- شاشة الريسيبشن بقت تخدم أقسام محددة بدل ما تعرض كل الأوردرات:
--   • العمود على شاشة التشغيل نفسها (kds_stations.order_types)، فكل شاشة
--     ريسيبشن ليها اختيارها: صالة، تيك أواي، دليفري، أو أي تركيبة منهم.
--   • الشاشة ما بتعرضش غير أوردرات الأقسام اللي اتختارت، والكاشير وشاشات
--     الأقسام (المطبخ) مش متأثرين بالاختيار ده.
--   • الافتراضي التلاتة أقسام، فالشاشات الموجودة قبل التحديث بتفضل شغالة
--     زي ما هي من غير ما حد يلمسها.
--   • عمود فاضي أو ناقص = التلاتة كمان، فالبرنامج مايقفش لو الاختيار اتمسح.
-- الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

alter table public.kds_stations
  add column if not exists order_types text[] not null
  default array['dine_in', 'takeaway', 'delivery']::text[];

comment on column public.kds_stations.order_types is 'أقسام الطلبات اللي شاشة الريسيبشن بتخدمها: dine_in / takeaway / delivery. أي تركيبة، وقسم واحد على الأقل، وفاضي = التلاتة.';

-- الاختيار محصور في التلاتة أقسام المعروفة، وما ينفعش يبقى فاضي.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'kds_stations_order_types_check'
      and conrelid = 'public.kds_stations'::regclass
  ) then
    alter table public.kds_stations add constraint kds_stations_order_types_check
      check (
        order_types is not null
        and order_types <@ array['dine_in', 'takeaway', 'delivery']::text[]
        and coalesce(array_length(order_types, 1), 0) >= 1
      );
  end if;
end $$;

commit;
