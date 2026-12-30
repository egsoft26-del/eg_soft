-- ============================================================================
-- الحضور بيتسجل بتاريخه الحقيقي (work_date)، وبيتعلق كمان بيوم التشغيل اللي البرنامج
-- واقف عليه، عشان الموقع بيجمع على تاريخ التشغيل مش على التاريخ الحقيقي.
ALTER TABLE public.employee_attendance ADD COLUMN IF NOT EXISTS business_day_id uuid;

UPDATE public.employee_attendance a
SET business_day_id = d.id
FROM public.business_days d
WHERE a.business_day_id IS NULL
  AND d.branch_id = a.branch_id
  AND d.business_date = a.work_date;

CREATE OR REPLACE FUNCTION public.set_attendance_business_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.business_day_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- يوم التشغيل المفتوح للفرع، ولو مفيش يبقى اليوم اللي تاريخه نفس تاريخ الحضور.
  SELECT d.id INTO NEW.business_day_id
  FROM public.business_days d
  WHERE d.branch_id IS NOT DISTINCT FROM NEW.branch_id
  ORDER BY (d.status = 'open') DESC, d.business_date DESC
  LIMIT 1;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS employee_attendance_set_business_day ON public.employee_attendance;
CREATE TRIGGER employee_attendance_set_business_day
BEFORE INSERT ON public.employee_attendance
FOR EACH ROW EXECUTE FUNCTION public.set_attendance_business_day();

-- مواعيد فتح وإغلاق المكان، وتسوية الحضور عليها
--
-- صاحب المحل عايز مواعيد للمكان (فتح 8:00، إغلاق 1:00 بعد منتصف الليل)، والحضور
-- بيتسوّى عليها لوحده:
--   • اللي سجّل حضور وما سجّلش انصراف، وبعد ما المكان يقفل → انصراف تلقائي بدون وقت.
--   • اللي سجّل انصراف جوه المواعيد وما سجّلش حضور → حضور تلقائي بدون وقت.
--   • اليوم اللي مافيهوش أي تسجيل خالص جوه المواعيد → إجازة.
-- الحالات التلاتة بيتكتبوا في الحالة والملاحظات، عشان الشاشة تقول للحقيقة من غير
-- ما تخترع وقت مش موجود.
-- ============================================================================

ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS place_open_time time;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS place_close_time time;
UPDATE public.restaurants SET place_open_time = coalesce(place_open_time, '08:00'::time), place_close_time = coalesce(place_close_time, '01:00'::time);
ALTER TABLE public.restaurants ALTER COLUMN place_open_time SET DEFAULT '08:00'::time;
ALTER TABLE public.restaurants ALTER COLUMN place_close_time SET DEFAULT '01:00'::time;

-- عدد ساعات الشفت إعداد واحد للمكان كله، مش لكل موظف على حدة.
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS shift_hours numeric(5,2);
UPDATE public.restaurants SET shift_hours = coalesce(shift_hours, 8);
ALTER TABLE public.restaurants ALTER COLUMN shift_hours SET DEFAULT 8;
ALTER TABLE public.restaurants ALTER COLUMN shift_hours SET NOT NULL;

-- الحفظ بيمشي على كل الموظفين، عشان الحساب يفضل من مكان واحد.
CREATE OR REPLACE FUNCTION public.apply_restaurant_shift_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.shift_hours IS DISTINCT FROM OLD.shift_hours THEN
    UPDATE public.employees SET shift_hours = NEW.shift_hours, updated_at = now()
    WHERE restaurant_id = NEW.id AND shift_hours IS DISTINCT FROM NEW.shift_hours;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS restaurants_apply_shift_hours ON public.restaurants;
CREATE TRIGGER restaurants_apply_shift_hours
AFTER UPDATE OF shift_hours ON public.restaurants
FOR EACH ROW EXECUTE FUNCTION public.apply_restaurant_shift_hours();

-- آخر لحظة في يوم العمل: تاريخ اليوم + وقت الإغلاق، ولو الإغلاق قبل الفتح يبقى بعد منتصف الليل.
CREATE OR REPLACE FUNCTION public.attendance_window_end(p_restaurant_id uuid, p_work_date date)
RETURNS timestamp with time zone
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT ((p_work_date::timestamp
           + coalesce((SELECT place_close_time FROM public.restaurants WHERE id = p_restaurant_id), '01:00'::time)
           + CASE WHEN coalesce((SELECT place_close_time FROM public.restaurants WHERE id = p_restaurant_id), '01:00'::time)
                       <= coalesce((SELECT place_open_time FROM public.restaurants WHERE id = p_restaurant_id), '08:00'::time)
                  THEN interval '1 day' ELSE interval '0' END
          ) AT TIME ZONE 'Africa/Cairo')
$$;

-- تسوية شهر الموظف: بترجع عدد اللي اتقفل، وعدد اللي اتفتح تلقائيًا، وعدد أيام الإجازة.
CREATE OR REPLACE FUNCTION public.settle_attendance_window(p_employee_id uuid, p_month_start date)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_closed  integer := 0;
  v_opened  integer := 0;
  v_leave   integer := 0;
  r         record;
  v_end     timestamp with time zone;
  v_employee public.employees%rowtype;
  v_today   date := (now() at time zone 'Africa/Cairo')::date;
  v_day     date;
BEGIN
  SELECT * INTO v_employee FROM public.employees WHERE id = p_employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الموظف غير موجود';
  END IF;

  FOR r IN
    SELECT a.id, a.work_date, a.check_in_at, a.check_out_at, a.status, a.restaurant_id
    FROM public.employee_attendance a
    WHERE a.employee_id = p_employee_id
      AND a.work_date >= p_month_start
      AND a.work_date < (p_month_start + interval '1 month')::date
      AND a.status NOT IN ('leave', 'holiday')
  LOOP
    v_end := public.attendance_window_end(r.restaurant_id, r.work_date);
    CONTINUE WHEN v_end > now();

    IF r.check_in_at IS NOT NULL AND r.check_out_at IS NULL THEN
      UPDATE public.employee_attendance
      SET status = 'missing_checkout',
          notes = trim(both ' ' FROM coalesce(notes, '') || ' | انصراف تلقائي بدون وقت بعد إغلاق المكان'),
          updated_at = now()
      WHERE id = r.id;
      v_closed := v_closed + 1;
    ELSIF r.check_in_at IS NULL AND r.check_out_at IS NULL AND r.status = 'present' THEN
      -- سطر موجود بس مفيهوش أي تسجيل: يبقى إجازة.
      UPDATE public.employee_attendance
      SET status = 'leave',
          notes = trim(both ' ' FROM coalesce(notes, '') || ' | إجازة تلقائية بدون أي تسجيل'),
          updated_at = now()
      WHERE id = r.id;
      v_leave := v_leave + 1;
    ELSIF r.check_out_at IS NOT NULL AND r.check_in_at IS NULL THEN
      UPDATE public.employee_attendance
      SET status = 'missing_checkin',
          notes = trim(both ' ' FROM coalesce(notes, '') || ' | حضور تلقائي بدون وقت'),
          updated_at = now()
      WHERE id = r.id;
      v_opened := v_opened + 1;
    END IF;
  END LOOP;

  -- الأيام اللي مافيهاش أي سطر خالص: إجازة، من أول يوم توظيف (أو أول الشهر) لآخر
  -- يوم خلصت مواعيده.
  FOR v_day IN
    SELECT d::date
    FROM generate_series(
      greatest(p_month_start, coalesce(v_employee.hire_date, p_month_start)),
      least(v_today, (p_month_start + interval '1 month')::date - 1),
      interval '1 day'
    ) AS d
  LOOP
    CONTINUE WHEN public.attendance_window_end(v_employee.restaurant_id, v_day) > now();
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.employee_attendance a
      WHERE a.employee_id = p_employee_id AND a.work_date = v_day
    );
    INSERT INTO public.employee_attendance (restaurant_id, branch_id, employee_id, work_date, status, notes)
    VALUES (v_employee.restaurant_id, v_employee.branch_id, v_employee.id, v_day, 'leave',
            'إجازة تلقائية بدون أي تسجيل');
    v_leave := v_leave + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'auto_checkout', v_closed, 'auto_checkin', v_opened, 'auto_leave', v_leave);
END;
$$;

-- تسوية كل موظفين المحل مرة واحدة (بترجع إجمالي القرارات التلقائية).
CREATE OR REPLACE FUNCTION public.settle_attendance_windows(p_restaurant_id uuid, p_month_start date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_month date := coalesce(p_month_start, date_trunc('month', (now() at time zone 'Africa/Cairo')::date)::date);
  v_employee uuid;
  v_result jsonb;
  v_closed integer := 0;
  v_opened integer := 0;
  v_leave  integer := 0;
BEGIN
  FOR v_employee IN
    SELECT e.id FROM public.employees e
    WHERE e.is_active
      AND (p_restaurant_id IS NULL OR e.restaurant_id = p_restaurant_id)
  LOOP
    v_result := public.settle_attendance_window(v_employee, v_month);
    v_closed := v_closed + coalesce((v_result->>'auto_checkout')::integer, 0);
    v_opened := v_opened + coalesce((v_result->>'auto_checkin')::integer, 0);
    v_leave  := v_leave  + coalesce((v_result->>'auto_leave')::integer, 0);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'auto_checkout', v_closed, 'auto_checkin', v_opened, 'auto_leave', v_leave);
END;
$$;

-- القاعدة القديمة اللي كانت بتعدّ بالساعات (16 و36 و24 ساعة) بتتشال. مفيش أي قرار
-- حضور تلقائي بالوقت بعد كده: مواعيد فتح وإغلاق المكان هي اللي بتحكم، والحضور
-- اللي مالوش انصراف بيتقفل، واللي مالوش حضور بيتفتح، واليوم الفاضي إجازة.
CREATE OR REPLACE FUNCTION public.process_employee_attendance_absences_unchecked()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.settle_attendance_windows(null, null);
  RETURN coalesce((v_result->>'auto_checkout')::integer, 0)
       + coalesce((v_result->>'auto_checkin')::integer, 0)
       + coalesce((v_result->>'auto_leave')::integer, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_attendance_window(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.settle_attendance_window(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.settle_attendance_window(uuid, date) TO "service_role";
REVOKE ALL ON FUNCTION public.set_attendance_business_day() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_restaurant_shift_hours() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_attendance_windows(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.settle_attendance_windows(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.settle_attendance_windows(uuid, date) TO "service_role";
REVOKE ALL ON FUNCTION public.attendance_window_end(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.attendance_window_end(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.attendance_window_end(uuid, date) TO "service_role";
