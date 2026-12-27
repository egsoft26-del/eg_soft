import { describeDbError } from './dbErrors'
import { supabase } from './supabase'

// رفع ملخص الفرع للوحة المالك على قاعدة البيانات المستضافة.
// كل حاجة عن العقد (المسار والشكل) متجمعة هنا في مكانين بس: postBranchSummary و toContractPayload،
// عشان لما العقد النهائي يوصل يتظبط من غير ما نلمس باقي البرنامج.
// قاعدة مهمة: فشل الرفع ما يوقفش الكاشير أبدًا، والشغل كله في الخلفية.

export type SyncConfig = { url: string; key: string; branchCode: string; pendingUrl: string }
export type SyncState = { lastSuccessAt: string; lastAttemptAt: string; lastError: string; lastReason: string; lastStatus: 'ok' | 'failed' | 'offline' | 'idle' }
export type SyncReason = 'hourly' | 'close' | 'manual' | 'online' | 'request' | 'start'

const CONFIG_KEY = 'egsoft.sync.config'
const STATE_KEY = 'egsoft.sync.state'
const HOUR = 60 * 60 * 1000
const REQUEST_POLL = 60 * 1000

const readJson = <T,>(key: string): T | null => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}
const writeJson = (key: string, value: unknown) => {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* مساحة ممتلئة: مفيش داعي نوقف حاجة */ }
}

export const readSyncConfig = (): SyncConfig => {
  const saved = readJson<Partial<SyncConfig>>(CONFIG_KEY) || {}
  return { url: String(saved.url || '').trim(), key: String(saved.key || '').trim(), branchCode: String(saved.branchCode || '').trim(), pendingUrl: String(saved.pendingUrl || '').trim() }
}

export const saveSyncConfig = (config: SyncConfig) => {
  writeJson(CONFIG_KEY, { url: config.url.trim(), key: config.key.trim(), branchCode: config.branchCode.trim(), pendingUrl: config.pendingUrl.trim() })
}

export const syncConfigured = (config = readSyncConfig()) => Boolean(config.url && config.key && config.branchCode)

export const readSyncState = (): SyncState => {
  const saved = readJson<Partial<SyncState>>(STATE_KEY) || {}
  return {
    lastSuccessAt: String(saved.lastSuccessAt || ''),
    lastAttemptAt: String(saved.lastAttemptAt || ''),
    lastError: String(saved.lastError || ''),
    lastReason: String(saved.lastReason || ''),
    lastStatus: (saved.lastStatus as SyncState['lastStatus']) || 'idle',
  }
}

const writeSyncState = (patch: Partial<SyncState>) => writeJson(STATE_KEY, { ...readSyncState(), ...patch })

// ---- الملخص اللي بيترفع

export type BranchSummary = {
  branchCode: string
  branchName: string
  restaurantName: string
  currency: string
  businessDay: { number: number | null; status: string; openedAt: string; closedAt: string }
  totals: { orders: number; cancelled: number; gross: number; discounts: number; service: number; tax: number; deliveryFees: number; net: number; paid: number }
  payments: { method: string; count: number; amount: number }[]
  orderTypes: { type: string; count: number; total: number }[]
  topItems: { name: string; quantity: number; total: number }[]
  hourly: { hour: number; orders: number; total: number }[]
  drivers: { name: string; orders: number; commission: number }[]
  wifi: { sessions: number; revenue: number }
  generatedAt: string
}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

const chunks = <T,>(items: T[], size = 100): T[][] => {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

export const buildBranchSummary = async (branchCode: string): Promise<BranchSummary | null> => {
  if (!supabase) return null
  const branch = await supabase.from('branches').select('id,name,restaurant_id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
  if (branch.error || !branch.data) return null
  const restaurant = await supabase.from('restaurants').select('id,name,currency_code').eq('id', branch.data.restaurant_id).maybeSingle()
  const day = await supabase.from('business_days').select('id,business_day_number,status,opened_at,closed_at').eq('branch_id', branch.data.id).order('business_day_number', { ascending: false }).limit(1).maybeSingle()
  const dayId = day.data?.id || ''
  const ordersResult = dayId
    ? await supabase.from('orders').select('id,order_type,status,total,subtotal,discount,service_amount,tax_amount,delivery_fee,paid_amount,created_at,delivery_driver_id,delivery_driver_commission_amount').eq('business_day_id', dayId).order('created_at')
    : { data: [], error: null }
  if ((ordersResult as { error?: { message?: string } }).error) throw new Error(describeDbError((ordersResult as { error?: { message?: string } }).error, 'تعذر قراءة ملخص اليوم'))
  const orders = ((ordersResult.data || []) as Record<string, unknown>[]).filter(order => order.status !== 'cancelled')
  const cancelled = ((ordersResult.data || []) as Record<string, unknown>[]).filter(order => order.status === 'cancelled')
  const orderIds = orders.map(order => String(order.id))

  let items: Record<string, unknown>[] = []
  for (const part of chunks(orderIds)) {
    const result = await supabase.from('order_items').select('order_id,product_name,quantity,line_total').in('order_id', part)
    if (result.error) throw new Error(describeDbError(result.error, 'تعذر قراءة أصناف اليوم'))
    items = items.concat((result.data || []) as Record<string, unknown>[])
  }
  const paymentsResult = orderIds.length
    ? await supabase.from('order_payments').select('order_id,payment_method,amount').in('order_id', orderIds)
    : { data: [], error: null }
  const payments = ((paymentsResult.data || []) as Record<string, unknown>[])
  const wifiResult = orderIds.length
    ? await supabase.from('wifi_sessions').select('id,charged_amount,order_id').in('order_id', orderIds)
    : { data: [], error: null }
  const wifi = ((wifiResult.data || []) as Record<string, unknown>[])
  const driversResult = await supabase.from('employees').select('id,name').eq('employee_type', 'driver')
  const drivers = ((driversResult.data || []) as Record<string, unknown>[])

  const zeroTotals = { gross: 0, discounts: 0, service: 0, tax: 0, deliveryFees: 0, net: 0, paid: 0 }
  const totals = orders.reduce<typeof zeroTotals>((sum, order) => ({
    gross: sum.gross + num(order.subtotal),
    discounts: sum.discounts + num(order.discount),
    service: sum.service + num(order.service_amount),
    tax: sum.tax + num(order.tax_amount),
    deliveryFees: sum.deliveryFees + num(order.delivery_fee),
    net: sum.net + num(order.total),
    paid: sum.paid + num(order.paid_amount),
  }), zeroTotals)

  const byPayment = new Map<string, { count: number; amount: number }>()
  for (const payment of payments) {
    const method = String(payment.payment_method || 'other')
    const current = byPayment.get(method) || { count: 0, amount: 0 }
    byPayment.set(method, { count: current.count + 1, amount: current.amount + num(payment.amount) })
  }
  const byType = new Map<string, { count: number; total: number }>()
  for (const order of orders) {
    const type = String(order.order_type || 'other')
    const current = byType.get(type) || { count: 0, total: 0 }
    byType.set(type, { count: current.count + 1, total: current.total + num(order.total) })
  }
  const byItem = new Map<string, { quantity: number; total: number }>()
  for (const item of items) {
    const name = String(item.product_name || '—')
    const current = byItem.get(name) || { quantity: 0, total: 0 }
    byItem.set(name, { quantity: current.quantity + num(item.quantity), total: current.total + num(item.line_total) })
  }
  const byHour = new Map<number, { orders: number; total: number }>()
  for (const order of orders) {
    const date = new Date(String(order.created_at))
    const hour = Number.isNaN(date.getTime()) ? 0 : date.getHours()
    const current = byHour.get(hour) || { orders: 0, total: 0 }
    byHour.set(hour, { orders: current.orders + 1, total: current.total + num(order.total) })
  }
  const byDriver = new Map<string, { orders: number; commission: number }>()
  for (const order of orders) {
    const driverId = String(order.delivery_driver_id || '')
    if (!driverId) continue
    const current = byDriver.get(driverId) || { orders: 0, commission: 0 }
    byDriver.set(driverId, { orders: current.orders + 1, commission: current.commission + num(order.delivery_driver_commission_amount) })
  }

  return {
    branchCode,
    branchName: String(branch.data.name || ''),
    restaurantName: String(restaurant.data?.name || ''),
    currency: String(restaurant.data?.currency_code || 'EGP'),
    businessDay: { number: day.data?.business_day_number ?? null, status: String(day.data?.status || 'open'), openedAt: String(day.data?.opened_at || ''), closedAt: String(day.data?.closed_at || '') },
    totals: { orders: orders.length, cancelled: cancelled.length, ...totals },
    payments: [...byPayment].map(([method, value]) => ({ method, ...value })),
    orderTypes: [...byType].map(([type, value]) => ({ type, ...value })),
    topItems: [...byItem].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.total - a.total).slice(0, 10),
    hourly: [...byHour].map(([hour, value]) => ({ hour, ...value })).sort((a, b) => a.hour - b.hour),
    drivers: [...byDriver].map(([id, value]) => ({ name: String(drivers.find(driver => String(driver.id) === id)?.name || id), ...value })),
    wifi: { sessions: wifi.length, revenue: wifi.reduce((sum, session) => sum + num(session.charged_amount), 0) },
    generatedAt: new Date().toISOString(),
  }
}

// شكل الحمولة اللي بيتبعت. لما عقد اللوحة يوصل، بيتغيّر هنا وبس.
export const toContractPayload = (summary: BranchSummary) => ({
  branch_code: summary.branchCode,
  branch_name: summary.branchName,
  restaurant_name: summary.restaurantName,
  currency: summary.currency,
  business_day: summary.businessDay,
  totals: summary.totals,
  payments: summary.payments,
  order_types: summary.orderTypes,
  top_items: summary.topItems,
  hourly: summary.hourly,
  drivers: summary.drivers,
  wifi: summary.wifi,
  generated_at: summary.generatedAt,
  source: 'egsoft-pos',
})

export type SyncResult = { ok: boolean; status: 'ok' | 'failed' | 'offline' | 'skipped'; message: string }

let running = false
let queued = false
let failureCount = 0
let nextAttemptAt = 0
let finishedAt = 0

const post = async (config: SyncConfig, payload: unknown): Promise<SyncResult> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: config.key, authorization: 'Bearer ' + config.key, prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      return { ok: false, status: 'failed', message: 'HTTP ' + response.status + ' ' + text.slice(0, 160) }
    }
    return { ok: true, status: 'ok', message: 'تم رفع ملخص الفرع.' }
  } catch (error) {
    const aborted = controller.signal.aborted
    return { ok: false, status: 'failed', message: aborted ? 'الرفع خد وقت أطول من المتوقع.' : (error instanceof Error ? error.message : String(error)) }
  } finally { window.clearTimeout(timer) }
}

// رفع واحد بس في أي لحظة. أي طلب بييجي وهو شغال بيتحول لرفعة واحدة بعد ما يخلص (بأحدث بيانات،
// مش طابور من بيانات قديمة)، فالجهاز اللي كان أوفلاين ساعات مش بيرفع إلا حالة واحدة حالية.
export const syncNow = async (reason: SyncReason = 'manual'): Promise<SyncResult> => {
  const config = readSyncConfig()
  if (!syncConfigured(config)) return { ok: false, status: 'skipped', message: 'مفيش إعدادات رفع للوحة المالك.' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    writeSyncState({ lastAttemptAt: new Date().toISOString(), lastStatus: 'offline', lastReason: reason })
    return { ok: false, status: 'offline', message: 'مفيش إنترنت دلوقتي، هنجرب لما يرجع.' }
  }
  if (running) { queued = true; return { ok: false, status: 'skipped', message: 'فيه رفع شغال، هيتكرر بعد ما يخلص.' } }
  // أكتر من سبب بيوصلوا في نفس اللحظة (رجوع النت + إقفال اليوم): رفعة واحدة كفاية بالحالة الحالية.
  if (reason !== 'manual' && finishedAt && Date.now() - finishedAt < 3000) {
    return { ok: true, status: 'skipped', message: 'اترفع حالًا، مفيش داعي لتكرار.' }
  }
  running = true
  writeSyncState({ lastAttemptAt: new Date().toISOString(), lastReason: reason })
  try {
    const summary = await buildBranchSummary(config.branchCode)
    if (!summary) return { ok: false, status: 'failed', message: 'مش قادر أجهّز ملخص الفرع.' }
    const result = await post(config, toContractPayload(summary))
    if (result.ok) {
      failureCount = 0
      nextAttemptAt = 0
      writeSyncState({ lastSuccessAt: new Date().toISOString(), lastError: '', lastStatus: 'ok', lastReason: reason })
    } else {
      failureCount += 1
      const delay = Math.min(HOUR, 5000 * Math.pow(6, Math.min(failureCount - 1, 4)))
      nextAttemptAt = Date.now() + delay
      writeSyncState({ lastError: result.message, lastStatus: 'failed', lastReason: reason })
    }
    return result
  } catch (error) {
    failureCount += 1
    const delay = Math.min(HOUR, 5000 * Math.pow(6, Math.min(failureCount - 1, 4)))
    nextAttemptAt = Date.now() + delay
    const message = error instanceof Error ? error.message : String(error)
    writeSyncState({ lastError: message, lastStatus: 'failed', lastReason: reason })
    return { ok: false, status: 'failed', message }
  } finally {
    running = false
    finishedAt = Date.now()
    if (queued) {
      queued = false
      window.setTimeout(() => { void syncNow('request') }, 0)
    }
  }
}

// سؤال اللوحة: فيه طلب تحديث مستني؟ الطلب رخيص جدًا: GET صغير، ولو مفيش عنوان للطلبات
// (قبل ما العقد يوصل) مفيش أي شبكة خالص.
export const checkPendingRequest = async (config = readSyncConfig()): Promise<boolean> => {
  if (!config.pendingUrl) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  try {
    const response = await fetch(config.pendingUrl, { headers: { apikey: config.key, authorization: 'Bearer ' + config.key } })
    if (!response.ok) return false
    const body = await response.json().catch(() => null)
    if (Array.isArray(body)) return body.some(row => row && (row.status === 'pending' || row.requested === true))
    return Boolean(body && (body.pending === true || body.status === 'pending'))
  } catch { return false }
}

export const startBranchSync = () => {
  const timers: number[] = []
  let stopped = false
  const safe = (task: () => Promise<unknown>) => { void task().catch(() => { /* الفشل بيتسجل في الحالة، ومش بيوصل للكاشير */ }) }

  // أول رفعة بعد دقيقة من الفتح، وبعدها كل ساعة.
  timers.push(window.setTimeout(() => { if (!stopped) safe(() => syncNow('start')) }, 60 * 1000))
  timers.push(window.setInterval(() => {
    if (stopped) return
    if (nextAttemptAt && Date.now() < nextAttemptAt) return
    safe(() => syncNow('hourly'))
  }, HOUR))

  // طلب فوري من اللوحة: فحص رخيص كل دقيقة.
  timers.push(window.setInterval(() => {
    if (stopped) return
    safe(async () => { if (await checkPendingRequest()) await syncNow('request') })
  }, REQUEST_POLL))

  // رجوع النت: رفعة واحدة بالحالة الحالية.
  const onOnline = () => { if (!stopped) safe(() => syncNow('online')) }
  window.addEventListener('online', onOnline)
  // إقفال يوم أو وردية: رفعة فورية عشان اليوم المقفول ما يستناش ساعة.
  const onSyncNow = () => { if (!stopped) safe(() => syncNow('close')) }
  window.addEventListener('egsoft:sync-now', onSyncNow)

  return () => {
    stopped = true
    for (const timer of timers) { window.clearTimeout(timer); window.clearInterval(timer) }
    window.removeEventListener('online', onOnline)
    window.removeEventListener('egsoft:sync-now', onSyncNow)
  }
}
