-- ============================================================================
-- تعديلات الموظف: خصم أو حافز، وكل واحد منهم يا مبلغ يا وقت
--
-- صاحب المحل قال: التعديل مش خصم وبس. ممكن يكون خصم وممكن يكون حافز،
-- والاتنين ممكن يكونوا مبلغ أو وقت (نص يوم، يوم، يومين...).
--   • حافز مبلغ  → بيتضاف على الراتب.
--   • حافز وقت   → بيتضاف بقيمة اليوم زي ما خصم الوقت بيتخصم بقيمة اليوم.
--   • خصم مبلغ/وقت → بيتخصم زي الأول بالظبط.
-- الاتنين بيتسجلوا في نفس الجدول وبيظهروا في نفس اللستة تحت الحضور،
-- وكل سطر مكتوب عليه نوعه (خصم / حافز).
--
-- الحساب كله لسه في مكان واحد: public.employee_month_summary.
-- ============================================================================

ALTER TABLE public.employee_deductions
  ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'deduction';

ALTER TABLE public.employee_deductions DROP CONSTRAINT IF EXISTS employee_deductions_direction_check;
ALTER TABLE public.employee_deductions
  ADD CONSTRAINT employee_deductions_direction_check CHECK (direction IN ('deduction', 'incentive'));

-- نفس شكل السطر القديم بالظبط، النوع (مبلغ/وقت) هو اللي بيحدد الأعمدة.
ALTER TABLE public.employee_deductions DROP CONSTRAINT IF EXISTS employee_deductions_shape_check;
ALTER TABLE public.employee_deductions
  ADD CONSTRAINT employee_deductions_shape_check CHECK (
    (kind = 'money' AND amount > 0) OR (kind = 'time' AND days > 0)
  );

CREATE INDEX IF NOT EXISTS employee_deductions_direction_idx
  ON public.employee_deductions (employee_id, attendance_month_id, direction);

-- ----------------------------------------------------------------------------
-- ملخص الشهر من جديد: بيجمع الخصومات والحوافز كل واحد لوحده،
-- وبيطلع صافي الراتب بعد الاتنين.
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
  v_money_inc     numeric := 0;
  v_inc_days      numeric := 0;
  v_time_inc      numeric := 0;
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

  v_required := greatest(day_value_divisor::integer - v_allowance, 0);
  v_worked := v_present_days + v_leave_days;
  v_extra_days := greatest(v_worked - v_required, 0);
  v_short_days := greatest(v_required - v_worked, 0);
  v_extra_pay := round(v_extra_days * v_day_value, 2);
  v_short_charge := round(v_short_days * v_day_value, 2);
  v_overtime_pay := round((v_overtime_min / 60.0) * coalesce(v_employee.overtime_hour_rate, 0), 2);
  v_shortage_pay := round((v_shortage_min / 60.0) * coalesce(v_employee.shortage_hour_rate, 0), 2);

  -- الخصومات والحوافز بيتجمعوا كل واحد لوحده.
  SELECT
    coalesce(sum(amount) FILTER (WHERE kind = 'money' AND direction = 'deduction'), 0),
    coalesce(sum(days)   FILTER (WHERE kind = 'time'  AND direction = 'deduction'), 0),
    coalesce(sum(amount) FILTER (WHERE kind = 'money' AND direction = 'incentive'), 0),
    coalesce(sum(days)   FILTER (WHERE kind = 'time'  AND direction = 'incentive'), 0)
  INTO v_money_ded, v_time_days, v_money_inc, v_inc_days
  FROM public.employee_deductions
  WHERE employee_id = p_employee_id
    AND (attendance_month_id = v_month.id OR (attendance_month_id IS NULL AND created_at::date >= p_month_start AND created_at::date < (p_month_start + interval '1 month')::date));

  v_time_ded := round(v_time_days * v_day_value, 2);
  v_time_inc := round(v_inc_days * v_day_value, 2);

  -- الراتب قبل أي تعديل = الأساسي + الزيادة − النقص + الإضافي − العجز.
  v_net_before := round(coalesce(v_employee.base_salary, 0) + v_extra_pay - v_short_charge + v_overtime_pay - v_shortage_pay, 2);
  -- الحوافز بتتضاف، والخصومات بتتخصم.
  v_net := round(v_net_before + v_money_inc + v_time_inc - v_money_ded - v_time_ded, 2);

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
    'money_incentives', v_money_inc,
    'time_incentive_days', v_inc_days,
    'time_incentive_value', v_time_inc,
    'total_incentives', round(v_money_inc + v_time_inc, 2),
    'net_before_deductions', v_net_before,
    'net_salary', v_net
  );
END;
$$;

REVOKE ALL ON FUNCTION public.employee_month_summary(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.employee_month_summary(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.employee_month_summary(uuid, date) TO "service_role";
