-- ============================================================
-- 17-order-cancel-actor.sql
-- مين ألغى الأوردر وامتى.
--
-- القاعدة اللي الملف ده موجود عشانها:
--   • لوحة المالك بتعرض قايمة الأوردرات الملغية، والمالك لما يدوس على أوردر
--     بيشوف تفاصيله من جهاز المطعم — ومن ضمنها «اللي ألغاه».
--   • قبل كده الأوردر كان بيتسجل فيه السبب بس (cancel_reason) ووقت آخر تعديل،
--     ومفيش أي عمود بيقول مين ألغى. الاسم مش بيتخمّن من اللي أنشأ الأوردر:
--     ممكن يكون كاشير تاني ألغاه.
--   • الأوردرات اللي اتلغت قبل التحديث بتفضل من غير اسم، والشاشة بتقول
--     «غير مسجل» بدل ما تخمّن.
--
-- الملف آمن لو اشتغل أكتر من مرة (IF NOT EXISTS)، ومضاف في REPAIR_MIGRATIONS
-- عشان أي جهاز عدّى النسخة القديمة ياخد الأعمدة مع أول تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

alter table public.orders add column if not exists cancelled_by_user_id uuid;
alter table public.orders add column if not exists cancelled_at timestamp with time zone;

comment on column public.orders.cancelled_by_user_id is
  'المستخدم اللي ألغى الأوردر (app_users.id). فاضي على الأوردرات اللي اتلغت قبل ما العمود ده يتضاف.';
comment on column public.orders.cancelled_at is
  'وقت الإلغاء نفسه. مش وقت آخر تعديل على الأوردر.';

commit;
