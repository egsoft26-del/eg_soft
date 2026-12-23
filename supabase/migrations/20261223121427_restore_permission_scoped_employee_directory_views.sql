-- These directory views intentionally enforce granular access in their
-- WHERE clauses. Keep them owner-executed because callers do not have
-- direct SELECT privileges on protected employee columns.
alter view public.employee_driver_assignment_directory set (security_invoker = false);
alter view public.employee_driver_commission_directory set (security_invoker = false);
alter view public.employee_public_directory set (security_invoker = false);
alter view public.employee_salary_directory set (security_invoker = false);