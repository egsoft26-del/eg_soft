-- ============================================================================
-- الخصومات وحساب راتب الشهر
--
-- الخصم نوعين: مبلغ (كاش) أو وقت (ربع يوم، نص يوم، يوم، يومين...).
-- الخصم بيتسجل على شهر حضور الموظف (employee_attendance_months)، فما بيختلطش
-- مع شهر تاني، وبيظهر تحت سطور الحضور لما تفتح الموظف.
--
-- الحساب كله في مكان واحد: public.employee_month_summary. الشاشة والطباعة
-- بيقروا منه، فأي تعديل في القاعدة (زي قيمة اليوم) بيتغير في سطر واحد.
--
-- قواعد الشهر (زي ما صاحب المحل شرحها):
--   • الشهر 30 يوم، والأيام المطلوبة = 30 − أيام الإجازة المدفوعة للموظف (4 إجازة = 26 مطلوبة).
--   • اللي اشتغله = أيام الحضور + أيام الإجازة اللي اتاخدت (الإجازة محسوبة شغل).
--   • زيادة عن المطلوب = بتتحسب فوق الراتب بقيمة اليوم.
--   • نقص عن المطلوب = بيتخصم بقيمة اليوم.
--   • الإجازة اللي ما اتاخدتش مش بتضيف فلوس، لأن أيامها أصلًا جوّه المطلوب.
-- قيمة اليوم = الراتب الأساسي ÷ 30، والرقم محصور في day_value_divisor جوّه الدالة.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) جدول الخصومات
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_deductions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id         uuid NOT NULL,
  employee_id           uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  attendance_month_id   uuid REFERENCES public.employee_attendance_months(id) ON DELETE CASCADE,
  kind                  text NOT NULL,
  amount                numeric(12,2) NOT NULL DEFAULT 0,
  days                  numeric(5,2) NOT NULL DEFAULT 0,
  reason                text,
  created_by            text,
  created_at            timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT employee_deductions_kind_check CHECK (kind IN ('money', 'time')),
  CONSTRAINT employee_deductions_shape_check CHECK (
    (kind = 'money' AND amount > 0) OR (kind = 'time' AND days > 0)
  )
);

-- ----------------------------------------------------------------------------
-- أيام الإجازة المدفوعة بقت لكل شهر، مش للموظف بس: أول شهر للموظف الجديد 3 أيام،
-- وبعد كده 4. القيمة بتتحدد لكل موظف في كل شهر، وصاحب المحل يقدر يعدّلها في أي وقت.
-- ----------------------------------------------------------------------------
ALTER TABLE public.employee_attendance_months ADD COLUMN IF NOT EXISTS paid_leave_days integer;
ALTER TABLE public.employee_attendance_months DROP CONSTRAINT IF EXISTS employee_attendance_months_paid_leave_days_check;
ALTER TABLE public.employee_attendance_months
  ADD CONSTRAINT employee_attendance_months_paid_leave_days_check CHECK (paid_leave_days IS NULL OR paid_leave_days >= 0);

-- أول شهر = 3 أيام لو تاريخ التعيين واقع في الشهر ده، وأي شهر تاني = 4.
-- لو الموظف ليه قيمة على مستواه ومش صفر، بنستخدمها كأساس بدل 4.
CREATE OR REPLACE FUNCTION public.employee_month_leave_default(p_employee_id uuid, p_month_start date)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  v_hire    date;
  v_default integer;
BEGIN
  SELECT hire_date, coalesce(paid_leave_days, 0) INTO v_hire, v_default
  FROM public.employees WHERE id = p_employee_id;

  IF v_hire IS NOT NULL
     AND v_hire >= p_month_start
     AND v_hire < (p_month_start + interval '1 month')::date THEN
    RETURN 3;
  END IF;

  RETURN CASE WHEN coalesce(v_default, 0) > 0 THEN v_default ELSE 4 END;
END;
$$;

-- الشهور الجديدة بتاخد القيمة الافتراضية لوحدها، وصاحب المحل يقدر يغيّرها بعد كده.
CREATE OR REPLACE FUNCTION public.employee_month_leave_seed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.paid_leave_days IS NULL THEN
    NEW.paid_leave_days := public.employee_month_leave_default(NEW.employee_id, NEW.month_start);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS employee_attendance_months_leave_seed ON public.employee_attendance_months;
CREATE TRIGGER employee_attendance_months_leave_seed
  BEFORE INSERT ON public.employee_attendance_months
  FOR EACH ROW EXECUTE FUNCTION public.employee_month_leave_seed();

-- الشهور اللي موجودة بالفعل بتاخد قيمتها هي كمان مرة واحدة.
UPDATE public.employee_attendance_months m
SET paid_leave_days = public.employee_month_leave_default(m.employee_id, m.month_start)
WHERE m.paid_leave_days IS NULL;

CREATE INDEX IF NOT EXISTS employee_deductions_employee_month_idx
  ON public.employee_deductions (employee_id, attendance_month_id);

ALTER TABLE public.employee_deductions ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2) ملخص الشهر: أيام الحضور والغياب، الإجازة المدفوعة، الإضافي والعجز،
--    والخصومات، وصافي الراتب.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.employee_month_summary(p_employee_id uuid, p_month_start date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  -- قيمة اليوم = الراتب الأساسي ÷ الرقم ده. لو صاحب المحل قال غير كده، التغيير هنا وبس.
  day_value_divisor CONSTANT numeric := 30;
  v_employee      public.employees%rowtype;
  v_month         public.employee_attendance_months%rowtype;
  v_present_days  integer := 0;
  v_absent_days   integer := 0;
  v_leave_days    integer := 0;
  v_overtime_min  integer := 0;
  v_shortage_min  integer := 0;
  v_allowance     integer := 0;
  v_day_value     numeric := 0;
  v_overtime_pay  numeric := 0;
  v_shortage_pay  numeric := 0;
  v_required      integer := 0;
  v_worked        integer := 0;
  v_extra_days    integer := 0;
  v_short_days    integer := 0;
  v_extra_pay     numeric := 0;
  v_short_charge  numeric := 0;
  v_money_ded     numeric := 0;
  v_time_days     numeric := 0;
  v_time_ded      numeric := 0;
  v_net_before    numeric := 0;
  v_net           numeric := 0;
BEGIN
  SELECT * INTO v_employee FROM public.employees WHERE id = p_employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الموظف غير موجود';
  END IF;

  SELECT * INTO v_month
  FROM public.employee_attendance_months
  WHERE employee_id = p_employee_id AND month_start = p_month_start;

  IF FOUND THEN
    SELECT
      count(*) FILTER (WHERE status IN ('present', 'late')),
      count(*) FILTER (WHERE status = 'absent'),
      count(*) FILTER (WHERE status = 'leave'),
      coalesce(sum(overtime_minutes), 0),
      coalesce(sum(shortage_minutes), 0)
    INTO v_present_days, v_absent_days, v_leave_days, v_overtime_min, v_shortage_min
    FROM public.employee_attendance
    WHERE employee_id = p_employee_id
      AND attendance_month_id = v_month.id;
  END IF;

  -- الأولوية: قيمة الشهر (اللي صاحب المحل بيعدّلها) → قيمة الموظف → 4.
  v_allowance := coalesce(v_month.paid_leave_days, nullif(v_employee.paid_leave_days, 0), 4);
  v_day_value := CASE WHEN day_value_divisor > 0 THEN round(coalesce(v_employee.base_salary, 0) / day_value_divisor, 2) ELSE 0 END;

  -- الأيام المطلوبة = 30 − أيام الإجازة المدفوعة (إجازة 4 = 26 يوم شغل مطلوبة).
  -- الأيام اللي اشتغلها = حضور + إجازة مدفوعة (الإجازة محسوبة شغل، مش غياب).
  -- الزيادة فوق المطلوب بتتحسب فوق الراتب، والنقص بيتخصم بقيمة اليوم.
  -- الإجازة اللي ما اتاخدتش مش بتضيف فلوس زيادة، لأن أيامها أصلًا محسوبة في المطلوب.
  v_required := greatest(day_value_divisor::integer - v_allowance, 0);
  v_worked := v_present_days + v_leave_days;
  v_extra_days := greatest(v_worked - v_required, 0);
  v_short_days := greatest(v_required - v_worked, 0);
  v_extra_pay := round(v_extra_days * v_day_value, 2);
  v_short_charge := round(v_short_days * v_day_value, 2);
  v_overtime_pay := round((v_overtime_min / 60.0) * coalesce(v_employee.overtime_hour_rate, 0), 2);
  v_shortage_pay := round((v_shortage_min / 60.0) * coalesce(v_employee.shortage_hour_rate, 0), 2);

  SELECT
    coalesce(sum(amount) FILTER (WHERE kind = 'money'), 0),
    coalesce(sum(days) FILTER (WHERE kind = 'time'), 0)
  INTO v_money_ded, v_time_days
  FROM public.employee_deductions
  WHERE employee_id = p_employee_id
    AND (attendance_month_id = v_month.id OR (attendance_month_id IS NULL AND created_at::date >= p_month_start AND created_at::date < (p_month_start + interval '1 month')::date));

  v_time_ded := round(v_time_days * v_day_value, 2);
  v_net_before := round(coalesce(v_employee.base_salary, 0) + v_extra_pay - v_short_charge + v_overtime_pay - v_shortage_pay, 2);
  v_net := round(v_net_before - v_money_ded - v_time_ded, 2);

  RETURN jsonb_build_object(
    'employee_id', p_employee_id,
    'employee_name', v_employee.name,
    'month_start', p_month_start,
    'month_id', v_month.id,
    'month_status', v_month.status,
    'present_days', v_present_days,
    'absent_days', v_absent_days,
    'leave_days_taken', v_leave_days,
    'paid_leave_allowance', v_allowance,
    'paid_leave_allowance_source', CASE WHEN v_month.paid_leave_days IS NOT NULL THEN 'month' WHEN coalesce(v_employee.paid_leave_days, 0) > 0 THEN 'employee' ELSE 'default' END,
    'required_days', v_required,
    'worked_days', v_worked,
    'extra_days', v_extra_days,
    'short_days', v_short_days,
    'extra_days_pay', v_extra_pay,
    'short_days_deduction', v_short_charge,
    'overtime_minutes', v_overtime_min,
    'shortage_minutes', v_shortage_min,
    'base_salary', coalesce(v_employee.base_salary, 0),
    'day_value', v_day_value,
    'day_value_basis', 'base_salary / ' || day_value_divisor::text,
    'overtime_pay', v_overtime_pay,
    'shortage_pay', v_shortage_pay,

    'money_deductions', v_money_ded,
    'time_deduction_days', v_time_days,
    'time_deduction_value', v_time_ded,
    'net_before_deductions', v_net_before,
    'net_salary', v_net
  );
END;
$$;

REVOKE ALL ON FUNCTION public.employee_month_summary(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.employee_month_summary(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.employee_month_summary(uuid, date) TO "service_role";
