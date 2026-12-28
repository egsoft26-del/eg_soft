import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { resolveChargeRate, type ChargeRule } from './chargeRates'
import { currentMachineId, readSyncConfig, readSyncState, syncRpc } from './branchSync'

// رفع المنيو للوحة: المنيو كله بيتستبدل مرة واحدة مع كل حفظ، عشان الموقع ما يبقاش فيه
// صنف قديم ناسيه. الحفظ المحلي بيخلص الأول دايمًا، والرفع بيتبعه؛ ولو الرفع فشل
// الحفظ ما بيتأثرش والرفع بيتكرر لوحده.
// المفاتيح هنا هي نفس عقد اللوحة: p_branch_id، p_ingest_key، p_menu.

export type MenuVariant = { id: string; name: string; price: number; sort: number }
// service_rate / tax_rate: النسبة اللي بتتطبق على الصنف ده في الصالة، محسوبة هنا من قواعد
// الخدمة والضريبة، عشان صفحة طاولة QR تعرض نفس اللي الكاشير بيحسبه.
// service_rate/tax_rate = الصالة (صفحة الطاولة). والتلاتة التانية لنوع الطلب بتاعها،
// لأن الدليفري والتيك أواي ليهم نسبهم في قواعد المطعم. صفر = مفيش نسبة، ومفيش سطر في الصفحة.
export type MenuItem = { id: string; name: string; description: string; price: number; available: boolean; sort: number; service_rate: number; tax_rate: number; delivery_service_rate: number; delivery_tax_rate: number; takeaway_service_rate: number; takeaway_tax_rate: number; variants: MenuVariant[] }
export type MenuCategory = { id: string; name: string; description: string; sort: number; items: MenuItem[] }
export type MenuPayload = { currency: string; updated_at: string; categories: MenuCategory[] }

const DIRTY_KEY = 'egsoft.menu.dirty'
// بصمة المنيو اللي اترفعت آخر مرة: عشان لو المنيو نفسه اتغير من غير حفظ — زي ما النسب
// بقت جزء من الرفع — يترفع لوحده أول ما البرنامج يفتح، بدل ما يستنى تعديل منيو.
const SIG_KEY = 'egsoft.menu.sig'
const DEBOUNCE_MS = 3000
const MAX_WAIT_MS = 15000
const FLUSH_EVERY_MS = 10000

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// المنيو زي ما الكاشير شايفه: نفس الترتيب (قسم بالترتيب بعدين الاسم، وصنف بالترتيب بعدين الاسم).
// بنبعت السعر النهائي محسوب هنا (price_override وإلا السعر الأساسي + الفرق) عشان الموقع ما يحسبش غلط.
// ومفيش أي حاجة داخلية: لا تكلفة ولا مخزون ولا ملاحظات ولا طابعات.
export const buildMenuPayload = async (): Promise<MenuPayload | null> => {
  if (!supabase) return null
  const [categories, products, variants, restaurant] = await Promise.all([
    supabase.from('menu_categories').select('id,name,description,sort_order,is_active,partition_id').order('sort_order').order('name'),
    supabase.from('products').select('id,category_id,name,description,base_price,is_active,sort_order').order('sort_order').order('name'),
    supabase.from('product_variants').select('id,product_id,name,price_delta,price_override,is_active,sort_order').order('sort_order'),
    supabase.from('restaurants').select('id,currency_code').order('is_active', { ascending: false }).limit(1).maybeSingle(),
  ])
  // نسب الخدمة والضريبة: نفس القواعد اللي شاشة الطلب الجديد بتحسب بيها، بس بنحسبها هنا مرة
  // واحدة ونبعت النسبة مع كل صنف، فالموقع ما يحتاجش يعرف حاجة عن قواعد المطعم.
  const rulesResult = restaurant.data?.id
    ? await supabase.from('restaurant_charge_rules').select('charge_type,scope_type,scope_id,order_type,is_enabled,rate').eq('restaurant_id', restaurant.data.id)
    : { data: [], error: null }
  const chargeRules = (rulesResult.error ? [] : (rulesResult.data || [])) as ChargeRule[]
  const partitionByCategory: Record<string, string> = {}
  for (const row of (categories.data || []) as Record<string, unknown>[]) partitionByCategory[String(row.id || '')] = String(row.partition_id || '')
  const failed = categories.error || products.error || variants.error
  if (failed) throw new Error(describeDbError(failed, 'تعذر قراءة المنيو للرفع'))

  // صفوف الأنواع مرة واحدة: السعر النهائي = price_override لو موجود، وإلا سعر الصنف + الفرق.
  const variantRows = ((variants.data || []) as Record<string, unknown>[]).filter(row => row.is_active !== false)
  const variantsByProduct = new Map<string, Record<string, unknown>[]>()
  for (const row of variantRows) {
    const productId = String(row.product_id || '')
    variantsByProduct.set(productId, [...(variantsByProduct.get(productId) || []), row])
  }

  const itemsByCategory = new Map<string, MenuItem[]>()
  for (const row of (products.data || []) as Record<string, unknown>[]) {
    const id = String(row.id || '')
    const basePrice = num(row.base_price)
    const item: MenuItem = {
      id,
      name: String(row.name || ''),
      description: String(row.description || ''),
      price: basePrice,
      available: row.is_active !== false,
      sort: num(row.sort_order),
      service_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'dine_in' }, 'service'),
      tax_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'dine_in' }, 'tax'),
      // نفس القواعد، بس لنوع الطلب: صفحة طلب المنيو بتحسب الخدمة والضريبة بنسب
      // الدليفري أو التيك أواي زي ما هي متظبطة في البرنامج، مش بنسبة الصالة.
      delivery_service_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'delivery' }, 'service'),
      delivery_tax_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'delivery' }, 'tax'),
      takeaway_service_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'takeaway' }, 'service'),
      takeaway_tax_rate: resolveChargeRate(chargeRules, { productId: id, categoryId: String(row.category_id || ''), partitionId: partitionByCategory[String(row.category_id || '')] || '', orderType: 'takeaway' }, 'tax'),
      variants: (variantsByProduct.get(id) || []).map(variant => ({
        id: String(variant.id),
        name: String(variant.name || ''),
        price: variant.price_override === null || variant.price_override === undefined ? basePrice + num(variant.price_delta) : num(variant.price_override),
        sort: num(variant.sort_order),
      })),
    }
    const categoryId = String(row.category_id || '')
    itemsByCategory.set(categoryId, [...(itemsByCategory.get(categoryId) || []), item])
  }

  const menuCategories: MenuCategory[] = ((categories.data || []) as Record<string, unknown>[])
    .filter(row => row.is_active !== false)
    .map(row => ({
      id: String(row.id || ''),
      name: String(row.name || ''),
      description: String(row.description || ''),
      sort: num(row.sort_order),
      items: itemsByCategory.get(String(row.id || '')) || [],
    }))

  return { currency: String(restaurant.data?.currency_code || readSyncConfig().currency || 'EGP'), updated_at: new Date().toISOString(), categories: menuCategories }
}

// البصمة من غير updated_at: الحقل ده بيتغير كل مرة، والمنيو نفسه هو اللي يهمنا.
const payloadSignature = (payload: MenuPayload) => JSON.stringify({ currency: payload.currency, categories: payload.categories })
const readSignature = () => { try { return window.localStorage.getItem(SIG_KEY) || '' } catch { return '' } }
const writeSignature = (value: string) => { try { window.localStorage.setItem(SIG_KEY, value) } catch { /* مساحة ممتلئة */ } }

export const pushMenu = async (): Promise<{ ok: boolean; message: string }> => {
  const config = readSyncConfig()
  if (!config.branchId || !config.ingestKey) return { ok: false, message: 'الفرع لسه مش متسجل على اللوحة.' }
  if (!supabase) return { ok: false, message: 'قاعدة البيانات غير متصلة.' }
  let payload: MenuPayload | null = null
  try { payload = await buildMenuPayload() } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
  if (!payload) return { ok: false, message: 'مش قادر أجهّز المنيو.' }
  try {
    // الدالة دي على لوحة الموقع (نفس عقد رفع الساعات)، مش على قاعدة الجهاز:
    // المنيو اللي بيظهر للناس على الموقع لازم يتخزن عند اللوحة.
    const result = await syncRpc('push_menu', { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_menu: payload, p_machine_id: await currentMachineId() }, config)
    if (!result.ok) return { ok: false, message: result.message || 'تعذر رفع المنيو' }
    // اللوحة ممكن ترد بكائن ok:false (مش خطأ HTTP) — ما بنعتبرهوش نجاح.
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض المنيو.') }
    writeSignature(payloadSignature(payload))
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// ---------------- الجدولة: تعديل واحد بيوصل الموقع في ثواني، وموجة تعديلات بتتبعت مرة
let timer = 0
let firstDirtyAt = 0
let running = false
let again = false

const isDirty = () => { try { return window.localStorage.getItem(DIRTY_KEY) === '1' } catch { return false } }
const setDirty = (value: boolean) => { try { if (value) window.localStorage.setItem(DIRTY_KEY, '1'); else window.localStorage.removeItem(DIRTY_KEY) } catch { /* مساحة ممتلئة */ } }

const flush = async () => {
  if (running) { again = true; return }
  if (!isDirty()) return
  running = true
  firstDirtyAt = 0
  try {
    const result = await pushMenu()
    if (result.ok) setDirty(false)
    else setDirty(true)
  } catch { setDirty(true) } finally {
    running = false
    if (again) { again = false; window.setTimeout(() => void flush(), 500) }
  }
}

// أي حفظ للمنيو بينادي هنا. أول حفظ بيفتح مهلة 3 ثواني، وأي حفظ تاني بيمدها،
// لكن في سقف 15 ثانية عشان موجة تعديلات طويلة ما تمنعش الرفع.
export const markMenuDirty = () => {
  setDirty(true)
  if (!firstDirtyAt) firstDirtyAt = Date.now()
  const waited = Date.now() - firstDirtyAt
  const delay = waited + DEBOUNCE_MS > MAX_WAIT_MS ? Math.max(0, MAX_WAIT_MS - waited) : DEBOUNCE_MS
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void flush(), delay)
}

// شبكة أمان: لو الرفع فشل (نت قطع مثلًا)، بيتكرر لوحده كل 10 ثواني لحد ما ينجح.
export const startMenuPush = () => {
  const interval = window.setInterval(() => { if (isDirty() && !running) void flush() }, FLUSH_EVERY_MS)
  // أول ما البرنامج يفتح: لو المنيو اللي عندنا مختلف عن آخر منيو اترفع (نسب الخدمة والضريبة
  // بقت جزء منه)، بيترفع لوحده. من غير كده الموقع يفضل بنسب صفر لحد ما حد يعدل المنيو.
  void (async () => {
    try {
      const payload = await buildMenuPayload()
      if (!payload) return
      if (payloadSignature(payload) === readSignature()) return
      setDirty(true)
      void flush()
    } catch { /* الرفع العادي هيلقطها لو المنيو اتعدل */ }
  })()
  return () => { window.clearInterval(interval); window.clearTimeout(timer) }
}

export const menuPushState = () => ({ dirty: isDirty(), running, lastSync: readSyncState().lastSuccessAt })
