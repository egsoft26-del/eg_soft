-- ============================================================
-- 10-security.sql
-- الأدوار: البرنامج بيدخل على القاعدة بدور authenticated بعد تسجيل الدخول،
-- وanon مش مستخدم في أي قراءة أو كتابة على القاعدة المحلية.
-- المخطط القديم كان بيدي anon صلاحية كاملة على الجداول، وده معناه إن أي جدول
-- جديد يتنسى فيه تفعيل RLS يبقى مفتوح بالكامل. الملف ده بيشيل صلاحيات anon
-- من كل حاجة، وبيخلّي الجداول اللي بتتعمل بعد كده تطلع من غير صلاحيات له برضه.
-- الصلاحيات الفعلية للبرنامج (authenticated) ما بتتغيّرش، وسياسات RLS زي ما هي.
-- ============================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon';
  END IF;
END $$;
