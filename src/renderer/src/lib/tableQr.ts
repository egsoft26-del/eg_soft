import { currentMachineId, readMainShopCode, readSyncConfig, syncRegistered, syncRpc } from './branchSync'
import { isMainDevice } from './deviceRole'
import { supabase } from './supabase'
import { qrSvg } from './qr'
import { normalizeServerUrl } from './serverUrl'

// جدول أكواد QR للطاولات: كل طاولة ليها كود بيودي على صفحة الطاولة على الموقع،
// والورقة A4 بتتشال عليها الأكواد وتتلزق على الطاولات.
// الرابط بييجي جاهز من اللوحة (sync_dining_tables) — إحنا ما بنكوّنش رابط من رقم،
// لأن كل طاولة ليها توكن عشوائي مش رقم.

export const QR_SHEET_PER_PAGE = 12
export const QR_SHEET_COLUMNS = 3
export const QR_MIN_MM = 22

export type TableQrRow = { label: string; url: string; active: boolean }

// نتيجة طلب الأكواد: الأكواد اللي هتتطبع، وأي طاولة الموقع ما رجّعش لها كود،
// وأي طاولة اتغيّر كودها عن آخر مرة اطبعنا فيها على الجهاز ده، وأي طاولة على الموقع
// مش موجودة في الفرع (مش بتتطبع).
export type TableQrFetch = {
  ok: boolean
  rows: TableQrRow[]
  created: number
  message: string
  missing: string[]
  changed: string[]
  unknown: string[]
  // بيتنادى بعد الطباعة الناجحة بس: بيسجل الأكواد اللي اطبعت فعلاً عشان نلاحظ أي تغيير بعدها.
  remember: () => void
}

const emptyFetch = (message: string): TableQrFetch => ({ ok: false, rows: [], created: 0, message, missing: [], changed: [], unknown: [], remember: () => {} })

// آخر كود اتطبع لكل طاولة على الجهاز ده: لو الموقع رجّع كود مختلف بعد كده، يبقى الكود
// اللي ملزوق على الطاولة مش هيفتحها، ولازم نقولها بصراحة قبل ما حد يلزق الجديد.
const URL_CACHE_KEY = 'egsoft.tableqr.printed'

type UrlCache = Record<string, Record<string, string>>

const readUrlCache = (): UrlCache => {
  try {
    const raw = window.localStorage.getItem(URL_CACHE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : null
    return parsed && typeof parsed === 'object' ? parsed as UrlCache : {}
  } catch { return {} }
}

const writeUrlCache = (cache: UrlCache) => {
  try { window.localStorage.setItem(URL_CACHE_KEY, JSON.stringify(cache)) } catch { /* مساحة ممتلئة: التحذير بس هو اللي بيضيع */ }
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// الخطأ بيتقال بسبب مفهوم لصاحب المحل، مش «تعذر جلب الأكواد» وخلاص.
const failureText = (message: string, status: number, data: unknown) => {
  const body = (data || {}) as Record<string, unknown>
  const code = String(body.code || '')
  const said = String(message || '').trim()
  // الدالة على لوحة الموقع؛ لو مش منشورة هناك يبقى الموقع نفسه محتاج تحديث.
  if (code === 'PGRST202' || /Could not find the function|schema cache/i.test(said)) {
    return 'دالة أكواد الطاولات مش موجودة على لوحة الموقع. حدّث الموقع الأول وبعدها اضغط الزرار تاني.'
  }
  if (!status) return said || 'مش قادر أوصل للموقع. اتأكد من الإنترنت وجرّب تاني.'
  return said || 'الموقع رفض طلب الأكواد (' + status + '). جرّب تاني بعد شوية.'
}

// بنبعت للوحة أرقام الطاولات اللي عندنا في الفرع، وهي بترجّع كل طاولات الفرع
// بأرقامها وتوكنها ورابطها الجاهز. اللي اتقفل من اللوحة بيرجع active=false.
// الدالة دي على لوحة الموقع (زي دوال طلبات الطاولات)، مش على قاعدة الجهاز:
// القاعدة المحلية مالهاش توكنات ولا روابط صفحات.
// أكواد الطاولات اللي الرئيسي جابها من الموقع وبيشاركها مع باقي الأجهزة: الاسم والرابط والحالة،
// ومعه اللي اتغيّر واللي لسه مالوش كود. الفرع بيرسم الورقة من الكاش ده، فمافيش مفتاح رفع ولا رقم
// فرع بيعدّي على الشبكة، والفرع ما بيكلّمش الموقع أبدًا.
const MAIN_QR_KEY = 'egsoft.tableqr.main'
const QR_REFRESH_EVERY = 15 * 60 * 1000

export type MainQrCache = { rows: TableQrRow[]; changed: string[]; missing: string[]; at: string }

const cleanCache = (value: unknown): MainQrCache | null => {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const rows = (Array.isArray(raw.rows) ? raw.rows : []).map(row => row as Record<string, unknown>).map(row => ({
    label: String(row?.label || '').trim(),
    url: String(row?.url || '').trim(),
    active: row?.active !== false,
  })).filter(row => row.label && row.url)
  const list = (value: unknown) => (Array.isArray(value) ? value.map(item => String(item)) : [])
  return { rows, changed: list(raw.changed), missing: list(raw.missing), at: String(raw.at || '') }
}

export const readMainQrCache = (): MainQrCache | null => {
  if (typeof window === 'undefined') return null
  try { return cleanCache(JSON.parse(window.localStorage.getItem(MAIN_QR_KEY) || 'null')) } catch { return null }
}

// آخر طلب للرئيسي: لو الكاش مش موجود (أول مرة على الفرع) بنسأله عليه مرة واحدة.
const pullMainQrCache = async (): Promise<MainQrCache | null> => {
  const installed = window.egsoft?.installerDevice
  const base = normalizeServerUrl(window.localStorage.getItem('egsoft.server.url') || installed?.url || '')
  if (!base) return readMainQrCache()
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(base + '/gateway/table-qr', { signal: controller.signal })
    if (!response.ok) return readMainQrCache()
    const next = cleanCache(await response.json())
    if (!next) return readMainQrCache()
    if (next.rows.length) {
      try { window.localStorage.setItem(MAIN_QR_KEY, JSON.stringify(next)) } catch { /* مساحة ممتلئة */ }
      return next
    }
    return readMainQrCache() || next
  } catch { return readMainQrCache() } finally { window.clearTimeout(timer) }
}

// ورقة من كاش الرئيسي: نفس الفلترة والتحذيرات اللي بتتعمل على الرئيسي، بس من غير أي طلب للموقع.
const rowsFromMainCache = (cleaned: string[], cache: MainQrCache | null): TableQrFetch => {
  if (!cache || !cache.rows.length) {
    return emptyFetch('أكواد الطاولات بتتجهّز على الجهاز الرئيسي. افتح البرنامج عليه مرة واضغط «اطبع QR للطاولات» هناك، وبعدها الورقة هتتطبع من هنا زي ما بتتطبع منه.')
  }
  const mine = new Set(cleaned)
  const rows = cache.rows.filter(row => mine.has(row.label))
  const returned = new Set(rows.map(row => row.label))
  const missing = cleaned.filter(label => !returned.has(label))
  const unknown = cache.rows.filter(row => !mine.has(row.label)).map(row => row.label)
  const cacheKey = readSyncConfig().branchId || readMainShopCode() || 'main'
  const printed = readUrlCache()[cacheKey] || {}
  const changed = rows.filter(row => printed[row.label] && printed[row.label] !== row.url).map(row => row.label)
  const remember = () => {
    const stored = readUrlCache()
    const next: Record<string, string> = { ...(stored[cacheKey] || {}) }
    for (const row of rows) next[row.label] = row.url
    stored[cacheKey] = next
    writeUrlCache(stored)
  }
  return { ok: true, rows, created: 0, message: '', missing, changed, unknown, remember }
}

export const fetchTableQrRows = async (labels: string[]): Promise<TableQrFetch> => {
  const config = readSyncConfig()
  const cleaned = labels.map(label => String(label).trim()).filter(Boolean)
  if (!cleaned.length) return emptyFetch('مفيش طاولات مسجلة في الفرع، فمفيش أكواد تتطبع. ضيف الطاولات الأول.')
  // الفرع: الورقة من كاش الرئيسي، من غير أي مفتاح ولا طلب للموقع.
  if (!isMainDevice()) return rowsFromMainCache(cleaned, readMainQrCache() || await pullMainQrCache())
  if (!syncRegistered(config)) return emptyFetch('الفرع لسه مش مربوط بحساب صاحب المطعم على الموقع، فمفيش أكواد تتطبع. اربط الفرع من شاشة الأجهزة وبعدها اضغط الزرار تاني.')
  try {
    const result = await syncRpc('sync_dining_tables', {
      p_branch_id: config.branchId,
      p_ingest_key: config.ingestKey,
      p_machine_id: await currentMachineId(),
      p_labels: cleaned,
    })
    if (!result.ok) return emptyFetch(failureText(result.message, result.status, result.data))
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return emptyFetch(String(body.error || 'الموقع رفض طلب الأكواد.'))
    const list = Array.isArray(body.tables) ? body.tables as Record<string, unknown>[] : []
    // الترتيب زي ما اللوحة رجّعته (أرقام: 2 قبل 10)، مش بترتيب أبجدي.
    const siteRows = list.map(row => ({
      label: String(row.label ?? row.table_number ?? row.table ?? ''),
      url: String(row.url ?? row.qr_url ?? ''),
      active: row.active !== false,
    })).filter(row => row.label && row.url)
    // إحنا بنطبع طاولات الفرع بس: طاولة على الموقع مش عندنا في الفرع مالهاش مكان يتلزق عليه.
    const mine = new Set(cleaned)
    const rows = siteRows.filter(row => mine.has(row.label))
    const returned = new Set(rows.map(row => row.label))
    const missing = cleaned.filter(label => !returned.has(label))
    const unknown = siteRows.filter(row => !mine.has(row.label)).map(row => row.label)
    // مقارنة بأكواد آخر طبعة على الجهاز ده: أي كود اتغير بيبقى ملزوق على طاولة ومش شغال.
    const cache = readUrlCache()
    const printed = cache[config.branchId] || {}
    const changed = rows.filter(row => printed[row.label] && printed[row.label] !== row.url).map(row => row.label)
    const remember = () => {
      const cache = readUrlCache()
      const next: Record<string, string> = { ...(cache[config.branchId] || {}) }
      for (const row of rows) next[row.label] = row.url
      cache[config.branchId] = next
      writeUrlCache(cache)
    }
    // الرئيسي بينشر اللي جابه من الموقع، فأي جهاز تاني في المحل يرسم نفس الورقة منه.
    void window.egsoft?.publishTableQr?.({ rows, changed, missing })
    return { ok: true, rows, created: Number(body.created || 0) || 0, message: '', missing, changed, unknown, remember }
  } catch (error) { return emptyFetch(error instanceof Error ? error.message : String(error)) }
}

// أرقام كل طاولات الفرع الشغالة، من قاعدة البرنامج.
const branchTableLabels = async (): Promise<string[]> => {
  if (!supabase) return []
  const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
  const branchId = String((branch.data as { id?: string } | null)?.id || '')
  if (!branchId) return []
  const halls = await supabase.from('dining_halls').select('id').eq('branch_id', branchId)
  const hallIds = ((halls.data || []) as { id: string }[]).map(row => String(row.id))
  if (!hallIds.length) return []
  const tables = await supabase.from('dining_tables').select('table_number').in('hall_id', hallIds).eq('is_active', true)
  return ((tables.data || []) as { table_number: number }[]).map(row => String(row.table_number)).filter(Boolean)
}

// الرئيسي بيحدّث الكاش اللي الأجهزة التانية بتطبع منه: مع الفتح، وكل ربع ساعة. الطاولة اللي
// بتتضاف على الفرع بتوصل الموقع مع أول تحديث للرئيسي، وبعدها بتظهر في الورقة على أي جهاز.
export const startTableQrCache = () => {
  if (typeof window === 'undefined' || !isMainDevice()) return () => {}
  let stopped = false
  const run = async () => {
    if (stopped) return
    try {
      const config = readSyncConfig()
      if (!syncRegistered(config)) return
      const labels = await branchTableLabels()
      if (!labels.length) return
      await fetchTableQrRows(labels)
    } catch { /* الشبكة أو الموقع مش سامعين: التحديث اللي بعده */ }
  }
  void run()
  const timer = window.setInterval(() => { void run() }, QR_REFRESH_EVERY)
  return () => { stopped = true; window.clearInterval(timer) }
}

// الأكواد المتقفلة من اللوحة ما بتتطبعش، عشان ما حدش يلزق كود مش شغال.
export const buildTableQrSheetHtml = (input: { shopName: string; rows: TableQrRow[] }): string => {
  const rows = input.rows.filter(row => row.active && row.url)
  const pages: TableQrRow[][] = []
  for (let index = 0; index < rows.length; index += QR_SHEET_PER_PAGE) pages.push(rows.slice(index, index + QR_SHEET_PER_PAGE))
  const cells = (items: TableQrRow[]) => items.map(row =>
    '<div class="cell"><div class="num">' + escape(row.label) + '</div>' + qrSvg(row.url, 132) + '</div>'
  ).join('')
  // اسم المطعم على أول ورقة بس: الورقة بتتعلق في المطعم، واسمه هو اللي يفرّقها عن أكواد غيره.
  const body = pages.map((items, index) => '<section class="sheet">' +
    (index === 0 ? '<h1 class="sheet-title">' + escape(input.shopName) + ' — أكواد QR للطاولات</h1>' : '') +
    '<div class="grid">' + cells(items) + '</div></section>').join('')
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>أكواد QR للطاولات</title><style>' +
    '@page{size:A4 portrait;margin:10mm}' +
    'body{font-family:Arial,Tahoma,sans-serif;margin:0;color:#111}' +
    '.sheet{display:flex;flex-direction:column;gap:4mm;break-after:page}' +
    '.sheet:last-child{break-after:auto}' +
    '.sheet-title{font-size:14pt;font-weight:700;margin:0 0 2mm;text-align:center}' +
    '.grid{display:grid;grid-template-columns:repeat(' + QR_SHEET_COLUMNS + ',1fr);gap:6mm}' +
    // خطوط القص: حدود متقطعة حوالين كل كود، والمقص بيمشي عليها.
    '.cell{border:1px dashed #9ca3af;border-radius:3mm;padding:3mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;break-inside:avoid;min-height:58mm}' +
    '.cell .num{font-size:16pt;font-weight:700;line-height:1}' +
    '.cell svg{width:' + QR_MIN_MM + 'mm;height:' + QR_MIN_MM + 'mm}' +
    '</style></head><body>' + body + '</body></html>'
}
