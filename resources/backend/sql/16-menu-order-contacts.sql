-- ============================================================
-- 16-menu-order-contacts.sql
-- أرقام المطعم اللي بتظهر للعميل في صفحة طلب المنيو (دليفري/تيك أواي).
--
-- القاعدة اللي الملف ده موجود عشانها:
--   • العميل اللي بيطلب من كود QR مش قاعد في المطعم، فلو الكاشير ما ردش على
--     طلبه في 5 دقايق مفيش «كابتن صالة» يروح له: بيتقاله يتصل بالمطعم.
--   • الرقمين (موبايل وأرضي) بيتكتبوا في إدارة المنيو في البرنامج، وبيترفعوا
--     للوحة مع الطلب (push_branch_contacts)، وصفحة العميل بتعرضهم من هناك.
--   • دول أرقام المحل نفسه، مش بيانات عملاء: مفيش أي حاجة عن العميل بتتخزن
--     على اللوحة غير الطلب اللي بيتمسح أول ما الكاشير يقرر.
--
-- الملف آمن لو اشتغل أكتر من مرة (IF NOT EXISTS)، ومضاف في REPAIR_MIGRATIONS
-- عشان أي جهاز عدّى النسخة القديمة ياخد الأعمدة مع أول تشغيل.
-- ============================================================

set client_encoding = 'UTF8';
set standard_conforming_strings = on;

begin;

alter table public.restaurants add column if not exists contact_mobile text;
alter table public.restaurants add column if not exists contact_landline text;

comment on column public.restaurants.contact_mobile is
  'رقم موبايل المطعم اللي بيتعرض للعميل في صفحة طلب المنيو لو الكاشير ما ردش.';
comment on column public.restaurants.contact_landline is
  'رقم أرضي المطعم اللي بيتعرض للعميل في صفحة طلب المنيو (اختياري).';

commit;
