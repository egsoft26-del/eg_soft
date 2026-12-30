-- ============================================================================
-- 37) أسماء الكاشيرين على الفواتير
--
-- كل أوردر بيتحفظ فيه created_by_user_id = auth.uid() (حساب البرنامج اللي كان
-- داخل وقت إنشاء الأوردر)، وده اللي بيتعرض في عمود "الكاشير". قراءة جدول
-- app_users محتاجة صلاحية users.view، فالكاشير اللي مش معاه الصلاحية دي كان
-- هيشوف "—" بدل اسم زميله. الدالة دي بترجع الأسماء لكل مستخدم داخل من غير ما
-- تفتح باقي بيانات المستخدمين (صلاحيات، حالة، تواريخ).
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.order_cashier_names()
returns table (user_id uuid, cashier_name text)
language sql
security definer
set search_path = public
as $$
  select u.id,
         coalesce(nullif(btrim(u.display_name), ''), u.username, '')::text
  from public.app_users u
$$;

comment on function public.order_cashier_names() is
  'أسماء حسابات البرنامج عشان عمود الكاشير في الفواتير. بترجع الاسم الظاهر (أو اسم الدخول لو الاسم فاضي) للمستخدمين اللي داخلين.';

revoke all on function public.order_cashier_names() from public;
grant execute on function public.order_cashier_names() to authenticated;

commit;
