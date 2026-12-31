-- ============================================================================
-- 54) مينفعش يتلغى أوردر عليه أي مبلغ مدفوع
--
-- القاعدة نفسها هي اللي بتمنع، مش الشاشة: أي محاولة تغيير حالة أوردر لـ«ملغي»
-- وهو عليه أي مبلغ مدفوع بترفض. لازم المبلغ يرجع الأول (أو يتلغي السداد) وبعدين
-- يتلغى الأوردر. ده بيمنع إن فلوس تتحصل وتختفي من الدرج ورا إلغاء.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.guard_cancel_paid_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and coalesce(old.status, '') <> 'cancelled'
     and coalesce(old.paid_amount, 0) > 0 then
    raise exception 'الأوردر عليه % جنيه مدفوعة، مينفعش يتلغى قبل ما المبلغ يرجع', round(coalesce(old.paid_amount, 0), 2);
  end if;
  return new;
end;
$$;

drop trigger if exists orders_guard_cancel_paid on public.orders;
create trigger orders_guard_cancel_paid
  before update of status on public.orders
  for each row execute function public.guard_cancel_paid_order();

commit;
