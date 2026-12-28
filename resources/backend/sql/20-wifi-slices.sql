-- خدمة الواي فاي بقت أصناف عادية في الأوردر: كل شريحة وقت ليها سطر في order_items،
-- والسطر ده هو اللي بيظهر في شاشة الطلب وشاشة الصالة وتاب الكل وبيتطبع في الفاتورة.
-- العمودين دول بيربطوا السطر بالجلسة وبترتيب الشريحة، والفهرس الفريد بيمنع تكرار
-- نفس الشريحة مرتين لو أكتر من جهاز حسبوا في نفس اللحظة.
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS wifi_session_id uuid;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS wifi_slice_index integer;

CREATE UNIQUE INDEX IF NOT EXISTS order_items_wifi_slice_key
  ON public.order_items (wifi_session_id, wifi_slice_index)
  WHERE wifi_session_id IS NOT NULL;

-- قراءة سطور الواي فاي لأوردر معيّن بتحصل مع كل عرض للفاتورة.
CREATE INDEX IF NOT EXISTS order_items_wifi_session_idx
  ON public.order_items (wifi_session_id)
  WHERE wifi_session_id IS NOT NULL;
