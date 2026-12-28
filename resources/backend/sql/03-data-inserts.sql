-- ============================================================
-- 03-data-inserts.sql
-- اللي بيتحط في قاعدة بيانات جديدة: صف المطعم والفرع، إعدادات الحساب والرسوم،
-- ومدير النظام (المستخدم الوحيد اللي بيتعمل مع التنصيب، وباسوره بيتحدد في
-- 04-credentials.sql). مفيش منيو ولا أصناف ولا أوردرات ولا مبيعات ولا عملاء
-- ولا مخزون ولا طابعات ولا واي فاي ولا موظفين — التنصيب الجديد يبقى فاضي
-- إلا من مدير النظام.
-- ============================================================

SET session_replication_role = replica;
SET statement_timeout = 0;
SET lock_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

INSERT INTO "public"."app_users" ("id", "username", "display_name", "is_owner", "is_active", "created_at", "updated_at") VALUES
('666d3c50-3784-4493-adeb-cad2f6641e84', 'owner', 'مدير النظام', 't', 't', '2026-12-21 20:19:52.845895+00', '2026-12-21 20:19:52.845895+00');
INSERT INTO "public"."restaurants" ("id", "name", "logo_url", "phone", "address", "currency_code", "is_active", "created_at", "updated_at", "attendance_cutoff_hour") VALUES
('11925e75-7099-45dc-a2a0-a8fca6bce86c', 'مطعمي', NULL, NULL, 'كفر الشيخ، مصر', 'EGP', 't', '2026-12-17 11:59:24.027317+00', '2026-12-20 09:30:52.357255+00', '6');



--
-- Data for Name: branches; Type: TABLE DATA; Schema: public; Owner: postgres
--

-- "public"."branches": 1 صف

INSERT INTO "public"."branches" ("id", "restaurant_id", "name", "address", "phone", "is_active", "created_at", "updated_at") VALUES
('c1736008-1447-451c-af0c-b324c2a3dc65', '11925e75-7099-45dc-a2a0-a8fca6bce86c', 'فرع كفر الشيخ', 'كفر الشيخ، مصر', NULL, 't', '2026-12-17 11:59:24.027317+00', '2026-12-17 11:59:24.027317+00');



--
-- Data for Name: business_days; Type: TABLE DATA; Schema: public; Owner: postgres
--

-- "public"."business_days": 3 صف

-- الخدمة والضريبة بتتقفل ونسبتها صفر لحد ما صاحب المحل يظبطها بنفسه من البرنامج:
-- التنصيب الجديد ما بيبدأش بخدمة 12% ولا ضريبة 14% هو ما طلبهاش، عشان صفحة العميل
-- ما تعرضش سطر خدمة المحل ما بياخدهوش.
INSERT INTO "public"."restaurant_billing_settings" ("id", "restaurant_id", "service_enabled", "service_rate", "tax_enabled", "tax_rate", "created_at", "updated_at") VALUES
('f5884a17-4c1e-44bc-9f03-50df88e1c6c5', '11925e75-7099-45dc-a2a0-a8fca6bce86c', 'f', '0.0000', 'f', '0.0000', '2026-12-19 19:18:31.626202+00', '2026-12-19 19:18:31.626202+00');



--
-- Data for Name: restaurant_charge_rules; Type: TABLE DATA; Schema: public; Owner: postgres
--

-- "public"."restaurant_charge_rules": صفر صف
--
-- مفيش قواعد خدمة ولا ضريبة في التنصيب الجديد: المحل بيبدأ من غير خدمة ومن غير ضريبة،
-- والقواعد بتتضاف من شاشة «إعدادات الخدمة والضريبة» في البرنامج. القاعدة اللي كانت
-- بتتزرع هنا (خدمة 12% على كل الطلبات) كانت بتوصل للموقع مع المنيو، فصفحة العميل
-- كانت بتعرض خدمة المحل ما طلبهاش.



--
-- Data for Name: stock_movements; Type: TABLE DATA; Schema: public; Owner: postgres
--

-- "public"."stock_movements": 148 صف


RESET ALL;
