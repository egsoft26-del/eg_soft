-- ============================================================
-- 12-ready-announcement.sql
-- مفتاح صوت لكل شاشة ريسيبشن: لما أوردر يخلص في كل أقسامه، الشاشة تقوله بصوت
-- عالي («أوردر رقم ١٠٥ جاهز») عشان اللي واقف على الاستلام مايبقاش مربوط بالشاشة.
--   • المفتاح على شاشة التشغيل نفسها (kds_stations.announce_ready)، فشاشة تعلّن
--     وشاشة تسكت، والمحل اللي مش عايزه مابيتغيرش عنده حاجة (الافتراضي مقفول).
--   • اللغة لكل شاشة: «تلقائي» (لغة واجهة ويندوز على الجهاز)، أو عربي، أو إنجليزي.
--     التلقائي بيقرا لغة الجهاز نفسه، مش عملة المحل ولا توقيته.
--   • الصوت نفسه بيتكلم من الجهاز اللي فاتح الشاشة: مفيش أي خدمة خارجية.
-- الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

alter table public.kds_stations
  add column if not exists announce_ready boolean not null default false;

alter table public.kds_stations
  add column if not exists announce_language text not null default 'auto';

comment on column public.kds_stations.announce_ready is 'شاشة الريسيبشن دي بتعلن بصوت لما أوردر يخلص في كل أقسامه. الافتراضي مقفول.';
comment on column public.kds_stations.announce_language is 'لغة الإعلان: auto (لغة واجهة الجهاز) أو ar أو en.';

-- اللغة محصورة في التلاتة، وأي قيمة غريبة تترفض بدل ما الشاشة تسكت من غير سبب واضح.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'kds_stations_announce_language_check'
      and conrelid = 'public.kds_stations'::regclass
  ) then
    alter table public.kds_stations add constraint kds_stations_announce_language_check
      check (announce_language = any (array['auto', 'ar', 'en']::text[]));
  end if;
end $$;

commit;
