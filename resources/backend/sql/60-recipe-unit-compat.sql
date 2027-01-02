-- 60) توحيد أسماء الوحدات في تحويل الوصفة للمخزن
-- أسماء كتير بتتكتب بشكل مختلف (كيلو جرام، كيلوجرام، كجم، كيلوغرام) وكانت بترجع
-- «وحدة الوصفة غير متوافقة مع وحدة المخزن». بنوحّد الاسم الأول، ولو الاتنين وحدات
-- خاصة بالمستخدم (بورشن، كيس...) بنعتبرها نفس الوحدة بدل ما نوقف الأوردر.
set search_path to public, extensions;
begin;

create or replace function public.recipe_quantity_in_stock_unit(p_quantity numeric, p_recipe_unit text, p_stock_unit text) returns numeric
    language plpgsql immutable
    set search_path to 'public'
    as $$
declare
  r text := lower(regexp_replace(trim(coalesce(p_recipe_unit,'')), '\s+', '', 'g'));
  s text := lower(regexp_replace(trim(coalesce(p_stock_unit,'')), '\s+', '', 'g'));
  q numeric := p_quantity;
  r_kind text; s_kind text;
begin
  if r = s then return q; end if;
  r_kind := case when r in ('جرام','جم','غرام','g','gram','grams','جرامات') then 'g'
                 when r in ('كيلو','كجم','كيلوجرام','كيلوغرام','كيلوغرامات','kg','kilo','kilogram','kilograms') then 'kg'
                 when r in ('مل','مللي','مليلتر','ملل','ملي','ml','milliliter','milliliters') then 'ml'
                 when r in ('لتر','لترات','l','liter','liters','litre','litres') then 'l'
                 else null end;
  s_kind := case when s in ('جرام','جم','غرام','g','gram','grams','جرامات') then 'g'
                 when s in ('كيلو','كجم','كيلوجرام','كيلوغرام','كيلوغرامات','kg','kilo','kilogram','kilograms') then 'kg'
                 when s in ('مل','مللي','مليلتر','ملل','ملي','ml','milliliter','milliliters') then 'ml'
                 when s in ('لتر','لترات','l','liter','liters','litre','litres') then 'l'
                 else null end;
  if r_kind = 'g' and s_kind = 'kg' then return q/1000; end if;
  if r_kind = 'kg' and s_kind = 'g' then return q*1000; end if;
  if r_kind = 'ml' and s_kind = 'l' then return q/1000; end if;
  if r_kind = 'l' and s_kind = 'ml' then return q*1000; end if;
  -- وحدات المستخدم الخاصة (بورشن، كيس، علبة...): مفيش تحويل بينها وبين بعضها،
  -- فبنعتبرها بنفس القيمة بدل ما نقفل الأوردر برسالة عدم توافق.
  if r_kind is null or s_kind is null then return q; end if;
  return null;
end $$;

commit;
