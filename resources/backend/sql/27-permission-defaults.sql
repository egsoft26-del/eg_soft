-- الصلاحيات الجديدة بتتفتح للمستخدمين الموجودين.
--
-- كل صلاحية جديدة بتحمي زرار أو تاب كان شغال قبل كده من غير فحص. لو سبناها مقفولة،
-- أي مستخدم كان بيعمل الشغل ده هيتقفل عليه من غير سبب. فالصلاحيات الجديدة بتتضاف
-- لكل المستخدمين الموجودين مرة واحدة، وبعد كده صاحب المحل يقفلها لمين ما يحب.
--
-- الاسترجاع (backups.restore) مستثنى بقصد: ده بيمسح بيانات التشغيل ويرجّع نسخة قديمة،
-- فما بيتفتحش لحد لوحده — صاحب المحل هو اللي يدّيه.
DO $$
DECLARE
  v_keys text[] := ARRAY[
    'employees.salary.view',
    'employees.salary.edit',
    'complaints.view',
    'complaints.manage',
    'devices.view',
    'devices.manage',
    'wifi.view',
    'wifi.manage',
    'backups.view',
    'backups.folder'
  ];
  v_key text;
BEGIN
  IF to_regclass('public.app_user_permissions') IS NULL THEN
    RETURN;
  END IF;

  FOREACH v_key IN ARRAY v_keys LOOP
    INSERT INTO public.app_user_permissions (user_id, permission_key)
    SELECT u.id, v_key
    FROM public.app_users u
    WHERE u.is_active
      AND NOT u.is_owner
      AND NOT EXISTS (
        SELECT 1 FROM public.app_user_permissions p
        WHERE p.user_id = u.id AND p.permission_key = v_key
      );
  END LOOP;
END $$;
