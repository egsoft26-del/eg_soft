drop policy if exists egsoft_permission_select on public.employee_attendance_audit;
create policy egsoft_permission_select on public.employee_attendance_audit as restrictive
for select to authenticated
using (private.has_any_app_permission(array['attendance.audit.view','attendance.manage']::text[]));