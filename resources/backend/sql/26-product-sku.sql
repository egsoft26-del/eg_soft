-- كود الصنف بيتولّد في القاعدة، مش بيتكتب في الفورم.
--
-- كل صنف بياخد كود ثابت وفريد (P-XXXXXXXX)، وما بيتغيرش بعد كده. لو صنف قديم
-- أو مستورد جاي بكود، الكود بتاعه بيفضل زي ما هو (ما بنلمسوش).
CREATE OR REPLACE FUNCTION public.product_sku_seed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.sku IS NULL OR btrim(NEW.sku) = '' THEN
    NEW.sku := 'P-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_sku_seed ON public.products;
CREATE TRIGGER products_sku_seed
  BEFORE INSERT ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.product_sku_seed();

-- الأصناف القديمة اللي من غير كود بتاخد كود مرة واحدة.
UPDATE public.products SET sku = 'P-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE sku IS NULL OR btrim(sku) = '';

-- الكود فريد داخل المحل: مفيش صنفين بنفس الكود.
CREATE UNIQUE INDEX IF NOT EXISTS products_restaurant_sku_key ON public.products (restaurant_id, sku);
