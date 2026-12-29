// تسجيل أول مطعم على موقع المالك، من داخل البرنامج مش من المثبّت.
//
// المثبّت بيسأل عن اسم المطعم والفرع وكود الفرع وقت التسطيب، لكنه مالوش مفتاح ولا إنترنت،
// فالتسجيل بيحصل أول تشغيل من البرنامج. الموقع بيرجع shop_code، وهو الكود اللي صاحب المطعم
// بيدخل بيه على الموقع ويشوف كل فروعه تحته، فبيتعرض على الشاشة مع زرار نسخ.
//
// المرجع (p_device_ref) ثابت للجهاز: أول تشغيل من غير نت بيعيد بنفس المرجع، والموقع بيرجّع
// نفس المطعم (existing = true) بدل ما يعمل مطعم تاني. عشان كده المرجع هو رقم الجهاز نفسه.

export const NEW_RESTAURANT_RPC = 'register_new_restaurant'

export type NewRestaurantInput = {
  restaurantName: string
  branchName: string
  branchCode: string
  currency: string
  timezone: string
  deviceRef: string
}

export type NewRestaurantResult = {
  ok: boolean
  existing: boolean
  message: string
  shopId: string
  shopName: string
  shopCode: string
  branchId: string
  branchName: string
  branchCode: string
  currency: string
  ingestKey: string
  menuSlug: string
  menuUrl: string
}

// أسماء البارامترات زي ما الموقع مستنيها بالظبط. لو العقد اتغيّر، التغيير هنا وبس.
export const newRestaurantRequest = (input: NewRestaurantInput) => ({
  p_restaurant_name: String(input.restaurantName || '').trim(),
  p_branch_name: String(input.branchName || '').trim(),
  p_branch_code: String(input.branchCode || '').trim().toUpperCase(),
  p_currency: String(input.currency || 'EGP').trim().toUpperCase() || 'EGP',
  p_timezone: String(input.timezone || 'Africa/Cairo').trim() || 'Africa/Cairo',
  p_device_ref: String(input.deviceRef || '').trim(),
})

const text = (value: unknown) => String(value ?? '').trim()

const emptyResult = (): Omit<NewRestaurantResult, 'ok' | 'message'> => ({
  existing: false,
  shopId: '',
  shopName: '',
  shopCode: '',
  branchId: '',
  branchName: '',
  branchCode: '',
  currency: '',
  ingestKey: '',
  menuSlug: '',
  menuUrl: ''
})

// رد الموقع: {ok, existing, shop_id, shop_name, shop_code, branch_id, branch_name, branch_code,
// currency, ingest_key, menu_slug, menu_url}. الرفض بيرجع ok:false مع نص بالعربي.
export const readNewRestaurantResponse = (data: unknown): NewRestaurantResult => {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  if (!row || typeof row !== 'object') {
    return { ok: false, message: 'رد الموقع مش مفهوم: ' + JSON.stringify(data).slice(0, 160), ...emptyResult() }
  }
  if (row.ok === false) {
    const message = text(row.error) || text(row.message) || 'الموقع رفض تسجيل المطعم.'
    return { ok: false, message, ...emptyResult() }
  }
  const shopCode = text(row.shop_code)
  const branchId = text(row.branch_id)
  const ingestKey = text(row.ingest_key)
  if (!shopCode || !branchId || !ingestKey) {
    return { ok: false, message: 'رد التسجيل ناقص: ' + JSON.stringify(data).slice(0, 160), ...emptyResult() }
  }
  return {
    ok: true,
    existing: row.existing === true,
    message: '',
    shopId: text(row.shop_id),
    shopName: text(row.shop_name),
    shopCode,
    branchId,
    branchName: text(row.branch_name),
    branchCode: text(row.branch_code),
    currency: text(row.currency),
    ingestKey,
    menuSlug: text(row.menu_slug),
    menuUrl: text(row.menu_url)
  }
}
