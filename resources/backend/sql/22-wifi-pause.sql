-- إيقاف جلسة الواي فاي مؤقتًا وتشغيلها تاني.
--
-- الجلسة بقت تقف عند اللحظة اللي اتوقفت فيها: paused_at بتسجل لحظة الإيقاف، وpaused_ms
-- بتجمع الوقت اللي الجلسة كانت واقفة فيه. الدقايق المحسوبة على العميل = من بداية الجلسة
-- لآخر لحظة كانت شغالة، ناقص الوقت الواقف. من غير كده العميل بيتحسب عليه وقت ما كانش قاعد.
--
-- العمودين آمنين التكرار: بيشتغلوا كل تشغيل، والقاعدة اللي فيها الأعمدة مابتتغيرش.
ALTER TABLE public.wifi_sessions ADD COLUMN IF NOT EXISTS paused_at timestamp with time zone;
ALTER TABLE public.wifi_sessions ADD COLUMN IF NOT EXISTS paused_ms bigint DEFAULT 0 NOT NULL;

-- الحالة الجديدة «متوقفة مؤقتًا» (paused). القيد القديم كان عارف شغالة/واقفة/محصّلة/ملغية بس،
-- فبنبدّله مرة واحدة بس لو لسه مش عارف الحالة الجديدة.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.wifi_sessions'::regclass
      AND conname = 'wifi_sessions_status_check'
      AND position('paused' in pg_get_constraintdef(oid)) = 0
  ) THEN
    ALTER TABLE public.wifi_sessions DROP CONSTRAINT wifi_sessions_status_check;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.wifi_sessions'::regclass
      AND conname = 'wifi_sessions_status_check'
  ) THEN
    ALTER TABLE public.wifi_sessions ADD CONSTRAINT wifi_sessions_status_check
      CHECK (status = ANY (ARRAY['running'::text, 'paused'::text, 'stopped'::text, 'billed'::text, 'cancelled'::text]));
  END IF;
END $$;

-- الجلسات المتوقفة بتتقرا مع الشغالة في شاشة الصالة، والفهرس بيسرّع القراءة دي.
CREATE INDEX IF NOT EXISTS wifi_sessions_active_table_idx
  ON public.wifi_sessions (table_id)
  WHERE status IN ('running', 'paused');

NOTIFY pgrst, 'reload schema';
