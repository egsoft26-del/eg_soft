-- ============================================================================
-- 35) روابط مشتركة بين الأجهزة (كود الشكوى اللي بيتحول QR على الفاتورة)
--
-- ليه: الجهاز الفرعي مالوش مفتاح رفع، فكان بياخد رابط الشكوى من بوابة الرئيسي
-- على الشبكة. لو البوابة مش متاحة (أو الرئيسي مقفول) الفاتورة بتطلع من غيره
-- بدون كود الشكوى، وده اللي كان بيحصل. الرابط بقى بيتحفظ في قاعدة البرنامج
-- المشتركة (الفرعي بيقرا منها أصلاً)، فكل الأجهزة بتطبع نفس الفاتورة.
-- ============================================================================
set search_path to public, extensions;

begin;

create table if not exists public.shared_links (
  key        text primary key,
  value      text not null default '',
  updated_at timestamp with time zone not null default now()
);

comment on table public.shared_links is
  'روابط وقيم مشتركة بين أجهزة الفرع (رابط صفحة الشكاوى اللي بيتحول QR على الفاتورة).';

drop trigger if exists shared_links_touch on public.shared_links;
create trigger shared_links_touch
  before update on public.shared_links
  for each row execute function public.set_updated_at();

alter table public.shared_links enable row level security;

drop policy if exists "active app users only" on public.shared_links;
create policy "active app users only" on public.shared_links as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "authenticated shared link access" on public.shared_links;
create policy "authenticated shared link access" on public.shared_links to authenticated
  using (true) with check (true);

grant select, insert, update, delete on table public.shared_links to egsoft_api;
grant all on table public.shared_links to authenticated;

commit;
