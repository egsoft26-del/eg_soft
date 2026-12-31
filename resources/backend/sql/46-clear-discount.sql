-- ============================================================================
-- 46) إلغاء الخصم المسجل على أوردر
--
-- الخصم بيتشال من الأوردر والإجمالي بيرجع لقيمته الأصلية: الأصناف + التوصيل +
-- الخدمة + الضريبة. الحساب في القاعدة مش في الشاشة، عشان مايبقاش فيه فرق بين
-- جهاز وجهاز. مينفعش يلغي الخصم لو المدفوع أكبر من الإجمالي الأصلي.
-- ============================================================================
set search_path to public, extensions;

begin;

create or replace function public.clear_order_discount(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_gross numeric;
  v_day text;
begin
  if not private.has_any_app_permission(array['orders.discount','orders.edit','pos.all']::text[]) then
    raise exception 'مش مسموح بإلغاء الخصم';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الأوردر غير موجود'; end if;
  if v_order.status <> 'open' then raise exception 'مينفعش تلغي خصم أوردر مقفول أو ملغي'; end if;
  select status into v_day from public.business_days where id = v_order.business_day_id;
  if v_day is distinct from 'open' then raise exception 'اليوم مقفول'; end if;

  v_gross := round(
    coalesce(v_order.subtotal,0) + coalesce(v_order.delivery_fee,0)
    + coalesce(v_order.service_amount,0) + coalesce(v_order.tax_amount,0), 2);
  if v_gross + 0.01 < coalesce(v_order.paid_amount,0) then
    raise exception 'المدفوع على الأوردر أكبر من إجماليه الأصلي، فمينفعش يتلغى الخصم';
  end if;

  update public.orders
     set discount = 0, total = v_gross, updated_at = now()
   where id = p_order_id
   returning * into v_order;
  return v_order;
end;
$$;

comment on function public.clear_order_discount(uuid) is
  'إلغاء الخصم المسجل على أوردر مفتوح وإرجاع الإجمالي لقيمة الأصناف + التوصيل + الخدمة + الضريبة.';

revoke all on function public.clear_order_discount(uuid) from public;
grant execute on function public.clear_order_discount(uuid) to authenticated;

commit;
