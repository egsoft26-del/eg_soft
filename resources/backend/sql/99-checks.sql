-- ============================================================
-- 05-checks.sql
-- ملف للتأكد إن كل حاجة اترستّرت صح. بيقرأ بس، مش بيغيّر حاجة.
-- شغّله بعد 04، وقارن الأرقام باللي مكتوب جانبها.
-- بيشتغل في pgAdmin وفي psql.
-- ============================================================

select 'الجداول (المفروض 42)' as "الفحص", count(*)::text as "القيمة"
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'
union all
select 'البوليسي / RLS (المفروض 247)', count(*)::text from pg_policies where schemaname = 'public'
union all
select 'الدوال (المفروض 49)', count(*)::text
  from information_schema.routines where routine_schema = 'public' and routine_type = 'FUNCTION'
union all
select 'الـViews (المفروض 8)', count(*)::text from information_schema.views where table_schema = 'public'
union all
select 'مستخدمين النظام (المفروض 2)', count(*)::text from public.app_users
union all
select 'auth.users (المفروض 3)', count(*)::text from auth.users
union all
select 'باسوردات محفوظة (المفروض 2)', count(*)::text from private.app_credentials
union all
select 'موظفين (المفروض 6)', count(*)::text from public.employees
union all
select 'أوردرات (المفروض 82)', count(*)::text from public.orders
union all
select 'بنود الأوردر (المفروض 93)', count(*)::text from public.order_items
union all
select 'أصناف المنيو (المفروض 4)', count(*)::text from public.products
order by 1;

-- المستخدمين اللي بيدخلوا النظام
select username, display_name, is_owner, is_active
  from public.app_users order by is_owner desc, username;

-- جداول الريالتايم (المفروض orders و order_items)
select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by tablename;
