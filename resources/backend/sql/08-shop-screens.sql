-- ============================================================
-- 08-shop-screens.sql
-- شاشات المحل بقت تتقفل وتتفتح من الإعدادات بمفتاح واحد:
--   • مفتاح واحد للمحل كله: مقفول = شاشة المطبخ (KDS) والريسيبشن والمخزن بيتقفلوا مع بعض،
--     ومفتوح = بيرجعوا كلهم. الكاشير مش منهم، شغال دايمًا.
--   • التخزين على 3 أعمدة في صف المطعم (المفتاح الواحد بيكتبهم كلهم بنفس القيمة)،
--     فكل أجهزة المحل (الرئيسي والفرعي) بتقرا نفس القيمة، وأي جهاز لسه بيقرا الأعمدة
--     لوحده بيلاقيها متفقة.
--   • الافتراضي «مفتوحة»، فالمحل اللي مش بيلمس الإعداد مابيتغيّرش عنده أي حاجة.
--   • الشاشات مقفولة معناها إن مفيش حاجة تستنى تأكيد المطبخ: تسليم الأوردر للطيار
--     بقى مش بيتشرط عليه تسليم الأقسام.
-- الملف آمن لو اشتغل أكتر من مرة.
-- ============================================================

begin;

alter table public.restaurants add column if not exists kitchen_screen_enabled boolean not null default true;
alter table public.restaurants add column if not exists reception_screen_enabled boolean not null default true;
alter table public.restaurants add column if not exists inventory_enabled boolean not null default true;

comment on column public.restaurants.kitchen_screen_enabled is 'شاشة المطبخ (أقسام التحضير) مفتوحة في المحل ده. مقفولة = مفيش انتظار لتأكيد المطبخ.';
comment on column public.restaurants.reception_screen_enabled is 'شاشة الريسيبشن (استلام الأوردرات الجاهزة) مفتوحة في المحل ده.';
comment on column public.restaurants.inventory_enabled is 'المخزن مفتوح في المحل ده. مقفول = مفيش خصم خامات ولا تحذير أرصدة وقت الأوردر.';

-- دالة prevent_delivery_driver_reassignment بتتعرّف في 02-schema.sql و39-delivery-reassign.sql
-- وبيتم استبدالها في 44-handover-anytime.sql و57-handover-no-kds-lock.sql (من غير شرط أقسام
-- التجهيز). متتكررش هنا: الملف ده بيتنفذ مع كل تشغيل، وكان بيرجّع الشرط القديم تاني.

commit;
