-- ============================================================================
-- سجل الشهر بيتعمل لوحده، والتعديل (خصم/حافز) مش محتاج حركات حضور
--
-- اللي ظهر على شاشة صاحب المحل: موظف موجود، والشهر مالوش حركات حضور، فبلوك
-- الخصومات والحوافز ما كانش بيظهر أصلًا، وما كانش يقدر يسجل حافز ولا خصم.
--
-- اللي بقى:
--   1) employee_month_ensure: بتتأكد إن سجل الشهر موجود وبتعمله لو مش موجود،
--      فبيرث أيام الإجازة الافتراضية (3 أول شهر، وبعد كده 4) من الـtrigger.
--   2) ملخص الشهر: لو الشهر مالوش أي حركة حضور، أجزاء الأيام بتطلع أصفار
--      (مفيش خصم أيام على شهر لسه ما اتسجلش)، والراتب والتعديلات بتتحسب عادي.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.employee_month_ensure(p_employee_id uuid, p_month_start date)
RETURNS public.employee_attendance_months
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_row public.employee_attendance_months%rowtype;
BEGIN
  SELECT * INTO v_row
  FROM public.employee_attendance_months
  WHERE employee_id = p_employee_id AND month_start = p_month_start;

  IF FOUND THEN
    RETURN v_row;
  END IF;

  INSERT INTO public.employee_attendance_months (employee_id, month_start)
  VALUES (p_employee_id, p_month_start)
  ON CONFLICT DO NOTHING;

  SELECT * INTO v_row
  FROM public.employee_attendance_months
  WHERE employee_id = p_employee_id AND month_start = p_month_start;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.employee_month_ensure(uuid, date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.employee_month_ensure(uuid, date) TO "authenticated";
GRANT ALL ON FUNCTION public.employee_month_ensure(uuid, date) TO "service_role";

CREATE OR REPLACE FUNCTION public.employee_month_summary(p_employee_id uuid, p_month_start date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  day_value_divisor CONSTANT numeric := 30;
  v_employee      public.employees%rowtype;
  v_month         public.employee_attendance_months%rowtype;
  v_has_rows      boolean := false;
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
      coalesce(sum(shortage_minutes), 0),
      count(*) > 0
    INTO v_present_days, v_absent_days, v_leave_days, v_overtime_min, v_shortage_min, v_has_rows
    FROM public.employee_attendance
    WHERE employee_id = p_employee_id
      AND attendance_month_id = v_month.id;
  END IF;

  v_allowance := coalesce(v_month.paid_leave_days, nullif(v_employee.paid_leave_days, 0), 4);
  v_day_value := CASE WHEN day_value_divisor > 0 THEN round(coalesce(v_employee.base_salary, 0) / day_value_divisor, 2) ELSE 0 END;

  -- مفيش حركات حضور = مفيش حساب أيام: الأساسي والتعديلات بس.
  v_required := CASE WHEN v_has_rows THEN greatest(day_value_divisor::integer - v_allowance, 0) ELSE 0 END;
  v_worked := v_present_days + v_leave_days;
  v_extra_days := CASE WHEN v_has_rows THEN greatest(v_worked - v_required, 0) ELSE 0 END;
  v_short_days := CASE WHEN v_has_rows THEN greatest(v_required - v_worked, 0) ELSE 0 END;
  v_extra_pay := round(v_extra_days * v_day_value, 2);
  v_short_charge := round(v_short_days * v_day_value, 2);
  v_overtime_pay := round((v_overtime_min / 60.0) * coalesce(v_employee.overtime_hour_rate, 0), 2);
  v_shortage_pay := round((v_shortage_min / 60.0) * coalesce(v_employee.shortage_hour_rate, 0), 2);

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

  v_net_before := round(coalesce(v_employee.base_salary, 0) + v_extra_pay - v_short_charge + v_overtime_pay - v_shortage_pay, 2);
  v_net := round(v_net_before + v_money_inc + v_time_inc - v_money_ded - v_time_ded, 2);

  RETURN jsonb_build_object(
    'employee_id', p_employee_id,
    'employee_name', v_employee.name,
    'month_start', p_month_start,
    'month_id', v_month.id,
    'month_status', v_month.status,
    'attendance_recorded', v_has_rows,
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
