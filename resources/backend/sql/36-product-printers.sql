-- ============================================================================
-- 36) الصنف على أكتر من طابعة تحضير
--
-- قبل كده الصنف كان له طابعة واحدة (products.printer_id)، والتذاكر بتطبع على
-- الطابعة دي بس. بقى الصنف يتوزّع على كام طابعة (مثال: صنف يتعمله في تلات
-- محطات)، والعمود القديم بيفضل موجود للتوافق: أول طابعة مختارة بتتحفظ فيه.
-- ============================================================================
set search_path to public, extensions;

begin;

create table if not exists public.product_printers (
  product_id uuid not null references public.products (id) on delete cascade,
  printer_id uuid not null references public.printers (id) on delete cascade,
  created_at timestamp with time zone not null default now(),
  primary key (product_id, printer_id)
);

comment on table public.product_printers is
  'طابعات التحضير اللي بيطلع عليها الصنف. الصنف ممكن يطلع على أكتر من طابعة، وproducts.printer_id بيفضل أول واحدة للتوافق.';

create index if not exists product_printers_printer_idx on public.product_printers (printer_id);

alter table public.product_printers enable row level security;

drop policy if exists "active app users only" on public.product_printers;
create policy "active app users only" on public.product_printers as restrictive to authenticated
  using (public.is_active_app_user()) with check (public.is_active_app_user());

drop policy if exists "authenticated product printer access" on public.product_printers;
create policy "authenticated product printer access" on public.product_printers to authenticated
  using (true) with check (true);

grant select, insert, update, delete on table public.product_printers to egsoft_api;
grant all on table public.product_printers to authenticated;

commit;
