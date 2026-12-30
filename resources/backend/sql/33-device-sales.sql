-- ============================================================================
-- مبيعات كل جهاز: الجهاز اللي بيقفل الفاتورة هو اللي بيمسك فلوسها.
--
-- صاحب المحل عايز تاب «مبيعات الجهاز ده» في الإيراد اليومي: كام فاتورة اتقفلت من
-- الجهاز ده وكام إجماليها، وكذلك طاولات الصالة المسؤولة عنه الجهاز ده بس.
-- كله محلي: مفيش أي عمود هنا بيترفع للموقع، واللوحة مابتشوفهوش.
-- ============================================================================

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS closed_by_device_id text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS closed_at timestamp with time zone;

CREATE INDEX IF NOT EXISTS orders_device_close_idx
  ON public.orders (business_day_id, closed_by_device_id)
  WHERE closed_by_device_id IS NOT NULL;

-- بيتنادى من الواجهة بعد ما الفاتورة تتقفل فعلاً (سداد كامل أو قفل طاولة)،
-- فالتاريخ والجهاز بيتسجلوا مرة واحدة وما بيتغيروش لو حد عدّل بعدها.
CREATE OR REPLACE FUNCTION public.mark_order_closed_by_device(p_order_id uuid, p_device_id text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF coalesce(trim(p_device_id), '') = '' THEN
    RETURN false;
  END IF;
  UPDATE public.orders
  SET closed_by_device_id = coalesce(closed_by_device_id, trim(p_device_id)),
      closed_at = coalesce(closed_at, now())
  WHERE id = p_order_id
    AND status = 'paid';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_closed_by_device(uuid, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_order_closed_by_device(uuid, text) TO "authenticated";
GRANT ALL ON FUNCTION public.mark_order_closed_by_device(uuid, text) TO "service_role";
