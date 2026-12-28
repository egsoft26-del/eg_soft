// خدمة الواي فاي كصنف عادي في الأوردر.
//
// الشرائح بتتقرا من إعدادات الخدمة اللي في إدارة المنيو (wifi_price_tiers): كل شريحة ليها
// من دقيقة / إلى دقيقة / سعر. سعر الدقيقة في الشريحة = سعر الشريحة ÷ عدد دقايقها،
// والفلوس اللي بتتحسب هي الدقايق المستخدمة فعلًا جوه الشريحة × سعر الدقيقة.
// مفيش أي سعر أو مدة ثابتة في الكود: لو المحل عدّل الشرائح، الحساب بيتغير معاه.
//
// كل شريحة اتستخدمت ليها سطر في order_items مربوط بالجلسة (wifi_session_id + wifi_slice_index)،
// فبيظهر في شاشة الطلب وشاشة الصالة وتاب الكل وبيتطبع في الفاتورة زي أي صنف تاني.
// السطور بتتحسب من جديد وقت أي عرض أو طباعة، والتايمر على الجهاز الرئيسي بيمشيها في الخلفية.
import { supabase } from './supabase'

export type WifiChargingMode = 'free' | 'paid'
export type WifiBillingScope = 'table' | 'device'

export type WifiTier = {
  id?: string
  from_minute: number
  to_minute: number | null
  price: number
  is_free: boolean
  sort_order?: number
}

export type WifiSession = {
  id: string
  order_id: string | null
  table_id: string
  started_at: string
  ended_at: string | null
  status: string
  billing_scope: WifiBillingScope
  device_count: number
  price_snapshot?: WifiTier[] | null
}

export type WifiSlice = {
  index: number
  fromMinute: number
  toMinute: number | null
  price: number
  isFree: boolean
  perMinute: number
}

export type WifiLine = {
  index: number
  name: string
  minutes: number
  quantity: number
  unitPrice: number
  amount: number
  notes: string
}

type Db = NonNullable<typeof supabase>

// مدة الشريحة المفتوحة (اللي مالهاش «إلى دقيقة») بتتقاس على مدة الشريحة اللي قبلها،
// ولو هي الشريحة الوحيدة بنستخدم ساعة، عشان سعر الدقيقة يفضل معروف.
const FALLBACK_SLICE_MINUTES = 60

export const WIFI_LINE_PREFIX = 'واي فاي'

export function wifiSlices(tiers: WifiTier[] | null | undefined, chargingMode: WifiChargingMode): WifiSlice[] {
  const rows = (tiers || [])
    .map(tier => ({
      from: Math.max(0, Math.round(Number(tier.from_minute) || 0)),
      to: tier.to_minute === null || tier.to_minute === undefined ? null : Math.max(0, Math.round(Number(tier.to_minute))),
      price: Math.max(0, Number(tier.price) || 0),
      free: Boolean(tier.is_free) || Number(tier.price) <= 0
    }))
    .filter(tier => tier.to === null || tier.to > tier.from)
    .sort((a, b) => a.from - b.from)

  // خدمة مجانية بالكامل: شريحة واحدة مفتوحة بسعر صفر، عشان الجلسة تفضل ظاهرة على الفاتورة.
  if (chargingMode === 'free' || !rows.length) {
    return [{ index: 1, fromMinute: 0, toMinute: null, price: 0, isFree: true, perMinute: 0 }]
  }

  let previousDuration = FALLBACK_SLICE_MINUTES
  return rows.map((tier, position) => {
    const duration = tier.to === null ? previousDuration : Math.max(0, tier.to - tier.from)
    if (tier.to !== null && duration > 0) previousDuration = duration
    const perMinute = tier.free || duration <= 0 ? 0 : tier.price / duration
    return {
      index: position + 1,
      fromMinute: tier.from,
      toMinute: tier.to,
      price: tier.free ? 0 : tier.price,
      isFree: tier.free,
      perMinute
    }
  })
}

export function wifiElapsedMinutes(startedAt: string, endedAt: string | null | undefined, now: number = Date.now()): number {
  const start = new Date(startedAt).getTime()
  if (!Number.isFinite(start)) return 0
  const end = endedAt ? new Date(endedAt).getTime() : now
  if (!Number.isFinite(end)) return 0
  return Math.max(0, Math.floor((end - start) / 60000))
}

export function wifiSliceName(slice: WifiSlice): string {
  const window = slice.toMinute === null
    ? `من ${slice.fromMinute} دقيقة`
    : `${slice.fromMinute}–${slice.toMinute} دقيقة`
  return `${WIFI_LINE_PREFIX} — الشريحة ${slice.index} (${window})`
}

export function wifiDevices(session: Pick<WifiSession, 'billing_scope' | 'device_count'>): number {
  if (session.billing_scope !== 'device') return 1
  return Math.max(1, Math.round(Number(session.device_count) || 1))
}

// سطور الشريحة اللي اتستخدمت لحد دلوقتي. الشريحة اللي وقتها لسه مابدأش مالهاش سطر خالص،
// والشريحة اللي بدأت ولو بدقيقة واحدة ليها سطر حتى لو سعرها صفر.
export function wifiLines(session: WifiSession, slices: WifiSlice[], now: number = Date.now(), startedLabel?: string): WifiLine[] {
  const elapsed = wifiElapsedMinutes(session.started_at, session.ended_at, now)
  const devices = wifiDevices(session)
  const started = startedLabel || formatWifiClock(session.started_at)
  const lines: WifiLine[] = []
  for (const slice of slices) {
    if (elapsed < slice.fromMinute) continue
    const until = slice.toMinute === null ? elapsed : Math.min(elapsed, slice.toMinute)
    const minutes = Math.max(0, until - slice.fromMinute)
    const amount = slice.isFree || minutes <= 0 ? 0 : Number((minutes * slice.perMinute * devices).toFixed(2))
    const unitPrice = slice.isFree || minutes <= 0 ? 0 : Number((slice.perMinute * devices).toFixed(4))
    lines.push({
      index: slice.index,
      name: wifiSliceName(slice),
      minutes,
      quantity: minutes > 0 ? minutes : 1,
      unitPrice,
      amount,
      notes: wifiLineNotes(slice, minutes, devices, started)
    })
  }
  return lines
}

export function wifiLineNotes(slice: WifiSlice, minutes: number, devices: number, startedLabel: string): string {
  const parts = [`بدأت ${startedLabel}`]
  if (slice.isFree) parts.push('مجانية')
  else parts.push(`${Number(slice.perMinute.toFixed(4))} ج.م/دقيقة`)
  if (devices > 1) parts.push(`${devices} أجهزة`)
  if (minutes <= 0) parts.push('لسه مابدأتش')
  return parts.join(' · ')
}

export function formatWifiClock(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return date.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
}

export function formatWifiElapsed(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes))
  return String(Math.floor(safe / 60)).padStart(2, '0') + ':' + String(safe % 60).padStart(2, '0')
}

// السطور اللي المفروض تكون موجودة في القاعدة للجلسة دلوقتي.
function sliceRowsFor(session: WifiSession, slices: WifiSlice[], now: number) {
  return wifiLines(session, slices, now).map(line => ({
    index: line.index,
    name: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.amount,
    amount: line.amount,
    notes: line.notes
  }))
}

export function sessionSlices(session: WifiSession, fallbackTiers: WifiTier[] | null | undefined, chargingMode: WifiChargingMode): WifiSlice[] {
  const snapshot = Array.isArray(session.price_snapshot) && session.price_snapshot.length ? session.price_snapshot : null
  return wifiSlices(snapshot || fallbackTiers || [], chargingMode)
}

export type WifiRecalcResult = { error?: string; sessions: number; changed: number; total: number }

// إعادة حساب سطور الواي فاي لأوردر: بتتندب وقت العرض والطباعة وقبل السداد، والتايمر بيمشيها في الخلفية.
// مش بتلمس أوردر مقفول أو ملغي، عشان مايتغيرش إجمالي فاتورة اتحصّلت خلاص.
export async function recalcWifiLinesForOrder(
  db: Db,
  orderId: string,
  options: { tiers?: WifiTier[] | null; chargingMode?: WifiChargingMode; now?: number; allowClosed?: boolean } = {}
): Promise<WifiRecalcResult> {
  const now = options.now ?? Date.now()
  const chargingMode = options.chargingMode ?? 'paid'
  const order = await db.from('orders').select('status,wifi_amount').eq('id', orderId).maybeSingle()
  if (order.error) return { error: 'تعذر قراءة الأوردر لحساب الواي فاي: ' + order.error.message, sessions: 0, changed: 0, total: 0 }
  if (!order.data) return { sessions: 0, changed: 0, total: 0 }
  const closed = order.data.status !== 'open'
  if (closed && !options.allowClosed) return { sessions: 0, changed: 0, total: 0 }

  const sessions = await db
    .from('wifi_sessions')
    .select('id,order_id,table_id,started_at,ended_at,status,billing_scope,device_count,price_snapshot')
    .eq('order_id', orderId)
  if (sessions.error) return { error: 'تعذر قراءة جلسات الواي فاي: ' + sessions.error.message, sessions: 0, changed: 0, total: 0 }
  const sessionRows = (sessions.data || []) as WifiSession[]
  if (!sessionRows.length) return { sessions: 0, changed: 0, total: 0 }

  const stored = await db
    .from('order_items')
    .select('id,wifi_session_id,wifi_slice_index,quantity,unit_price,line_total,notes,product_name')
    .eq('order_id', orderId)
    .not('wifi_session_id', 'is', null)
  if (stored.error) return { error: 'تعذر قراءة سطور الواي فاي: ' + stored.error.message, sessions: sessionRows.length, changed: 0, total: 0 }
  const storedRows = (stored.data || []) as { id: string; wifi_session_id: string; wifi_slice_index: number; quantity: number; unit_price: number; line_total: number; notes: string | null; product_name: string }[]

  let changed = 0
  let total = 0
  let failure = ''
  for (const session of sessionRows) {
    const slices = sessionSlices(session, options.tiers, chargingMode)
    const wanted = sliceRowsFor(session, slices, now)
    total += wanted.reduce((sum, row) => sum + row.amount, 0)
    const existing = storedRows.filter(row => row.wifi_session_id === session.id)
    for (const row of wanted) {
      const current = existing.find(item => Number(item.wifi_slice_index) === row.index)
      if (!current) {
        const inserted = await db.from('order_items').insert({
          order_id: orderId,
          product_id: null,
          variant_id: null,
          product_name: row.name,
          variant_name: null,
          quantity: row.quantity,
          unit_price: row.unitPrice,
          line_total: row.lineTotal,
          service_rate: 0,
          service_amount: 0,
          tax_rate: 0,
          tax_amount: 0,
          kds_partition_id: null,
          printer_id: null,
          kds_status: 'delivered',
          notes: row.notes,
          wifi_session_id: session.id,
          wifi_slice_index: row.index
        })
        if (inserted.error) {
          // نفس الشريحة اتكتبت من جهاز تاني في نفس اللحظة: الفهرس الفريد منع التكرار، وده مش خطأ.
          if (!/duplicate key|23505/i.test(inserted.error.message || '')) { failure = inserted.error.message; break }
        } else changed += 1
        continue
      }
      const same = Number(current.quantity) === row.quantity &&
        Math.abs(Number(current.unit_price) - row.unitPrice) < 0.0001 &&
        Math.abs(Number(current.line_total) - row.lineTotal) < 0.005 &&
        (current.notes || '') === row.notes &&
        (current.product_name || '') === row.name
      if (same) continue
      const updated = await db.from('order_items').update({
        product_name: row.name,
        quantity: row.quantity,
        unit_price: row.unitPrice,
        line_total: row.lineTotal,
        notes: row.notes
      }).eq('id', current.id)
      if (updated.error) { failure = updated.error.message; break }
      changed += 1
    }
    if (failure) break
    // شريحة اتشالت من الحساب (الجلسة بقت أقصر مثلًا): السطر بتاعها ميفضلش في الأوردر.
    for (const row of existing) {
      if (wanted.some(item => item.index === Number(row.wifi_slice_index))) continue
      const removed = await db.from('order_items').delete().eq('id', row.id)
      if (removed.error) { failure = removed.error.message; break }
      changed += 1
    }
    if (failure) break
  }

  // المبلغ القديم بتاع الواي فاي (قبل ما الخدمة تبقى أصناف) بيتشال عشان مايتحسبش مرتين.
  if (!failure && Number(order.data.wifi_amount || 0) > 0) {
    const zeroed = await db.from('orders').update({ wifi_amount: 0, updated_at: new Date(now).toISOString() }).eq('id', orderId)
    if (zeroed.error) failure = zeroed.error.message
    else changed += 1
  }
  // إجمالي الأوردر بيتجمع في القاعدة لما صف الأوردر نفسه يتحدّث، مش لما سطر صنف يتغيّر.
  // من غير اللمسة دي الفاتورة تفضل على إجمالي قديم والدقايق الجديدة ماتتحسبش في السداد.
  if (!failure && changed > 0) {
    const touched = await db.from('orders').update({ updated_at: new Date(now).toISOString() }).eq('id', orderId)
    if (touched.error) failure = touched.error.message
  }

  return failure ? { error: failure, sessions: sessionRows.length, changed, total } : { sessions: sessionRows.length, changed, total }
}

export type StartWifiResult = { error?: string; session?: WifiSession }

export async function startWifiSession(
  db: Db,
  params: {
    restaurantId: string
    branchId: string
    tableId: string
    orderId: string
    tiers: WifiTier[]
    chargingMode: WifiChargingMode
    billingScope: WifiBillingScope
    devices: number
    now?: number
  }
): Promise<StartWifiResult> {
  const running = await db.from('wifi_sessions').select('id').eq('table_id', params.tableId).eq('status', 'running').limit(1)
  if (!running.error && (running.data || []).length) {
    return { error: 'فيه جلسة واي فاي شغالة على الطاولة دي بالفعل. اقفلها الأول أو استخدم الجلسة الموجودة.' }
  }
  const startedAt = new Date(params.now ?? Date.now()).toISOString()
  const snapshot = params.chargingMode === 'paid' ? params.tiers.map(tier => ({ ...tier })) : []
  const payload = {
    restaurant_id: params.restaurantId,
    branch_id: params.branchId,
    table_id: params.tableId,
    order_id: params.orderId,
    billing_scope: params.billingScope,
    device_count: params.billingScope === 'device' ? Math.max(1, Math.round(params.devices) || 1) : 1,
    started_at: startedAt,
    status: 'running'
  }
  const columns = 'id,order_id,table_id,started_at,ended_at,status,billing_scope,device_count,price_snapshot'
  let inserted = await db.from('wifi_sessions').insert({ ...payload, price_snapshot: snapshot }).select(columns).single()
  if (inserted.error && /price_snapshot/i.test(inserted.error.message || '')) {
    inserted = await db.from('wifi_sessions').insert(payload).select(columns.replace(',price_snapshot', '')).single()
  }
  if (inserted.error || !inserted.data) {
    return { error: 'تعذر بدء جلسة الواي فاي: ' + (inserted.error?.message || 'خطأ غير معروف') }
  }
  const session = { ...(inserted.data as WifiSession), price_snapshot: snapshot }
  // أول شريحة بتتسجل كسطر في الأوردر من أول لحظة، حتى لو لسه صفر دقيقة أو سعرها صفر.
  const recalc = await recalcWifiLinesForOrder(db, params.orderId, { tiers: params.tiers, chargingMode: params.chargingMode, now: params.now })
  if (recalc.error) return { error: 'الجلسة بدأت لكن تعذر تسجيل سطر الشريحة في الأوردر: ' + recalc.error, session }
  return { session }
}

export type StopWifiResult = { error?: string; total: number; stopped: number }

export async function stopWifiSession(
  db: Db,
  session: Pick<WifiSession, 'id' | 'order_id'>,
  options: { tiers?: WifiTier[] | null; chargingMode?: WifiChargingMode; now?: number } = {}
): Promise<StopWifiResult> {
  const endedAt = new Date(options.now ?? Date.now()).toISOString()
  const stopped = await db.from('wifi_sessions')
    .update({ status: 'stopped', ended_at: endedAt })
    .eq('id', session.id)
    .eq('status', 'running')
  if (stopped.error) return { error: 'تعذر إيقاف جلسة الواي فاي: ' + stopped.error.message, total: 0, stopped: 0 }
  if (!session.order_id) return { total: 0, stopped: 1 }
  const recalc = await recalcWifiLinesForOrder(db, session.order_id, { tiers: options.tiers, chargingMode: options.chargingMode, now: options.now })
  if (recalc.error) return { error: 'الجلسة اتقفلت لكن تعذر تحديث سطور الواي فاي: ' + recalc.error, total: 0, stopped: 1 }
  await db.from('wifi_sessions').update({ charged_amount: Number(recalc.total.toFixed(2)) }).eq('id', session.id)
  return { total: recalc.total, stopped: 1 }
}

// قفل الواي فاي قبل سداد الطاولة أو إغلاقها. بيرجع الخطأ من غير ما يوقف الإغلاق:
// الطاولة لازم تتقفل مهما حصل في الواي فاي.
export async function closeWifiForOrder(
  db: Db,
  orderId: string,
  options: { tiers?: WifiTier[] | null; chargingMode?: WifiChargingMode; now?: number } = {}
): Promise<StopWifiResult> {
  const sessions = await db.from('wifi_sessions')
    .select('id,order_id,table_id,started_at,ended_at,status,billing_scope,device_count,price_snapshot')
    .eq('order_id', orderId)
    .eq('status', 'running')
  if (sessions.error) return { error: 'تعذر قراءة جلسة الواي فاي: ' + sessions.error.message, total: 0, stopped: 0 }
  const rows = (sessions.data || []) as WifiSession[]
  if (!rows.length) {
    // جلسة قديمة على نفس الطاولة مش مربوطة بأوردر: بتتقفل هي كمان.
    const order = await db.from('orders').select('table_id').eq('id', orderId).maybeSingle()
    if (!order.error && order.data?.table_id) {
      const loose = await db.from('wifi_sessions').select('id,order_id,table_id,started_at,ended_at,status,billing_scope,device_count,price_snapshot')
        .eq('table_id', order.data.table_id).is('order_id', null).eq('status', 'running')
      if (!loose.error) {
        for (const row of (loose.data || []) as WifiSession[]) {
          await db.from('wifi_sessions').update({ status: 'stopped', ended_at: new Date(options.now ?? Date.now()).toISOString() }).eq('id', row.id).eq('status', 'running')
        }
      }
    }
    const recalc = await recalcWifiLinesForOrder(db, orderId, options)
    return recalc.error ? { error: recalc.error, total: 0, stopped: 0 } : { total: recalc.total, stopped: 0 }
  }
  let total = 0
  let failure = ''
  for (const session of rows) {
    const stopped = await stopWifiSession(db, session, options)
    total += stopped.total
    if (stopped.error) failure = stopped.error
  }
  return failure ? { error: failure, total, stopped: rows.length } : { total, stopped: rows.length }
}

export function wifiLineTotal(lines: { amount: number }[]): number {
  return Number(lines.reduce((sum, line) => sum + Number(line.amount || 0), 0).toFixed(2))
}
