import { currentMachineId, readMachineBinding, readSyncConfig, syncConfigured, syncEndpoint, syncKey, syncRegistered, syncRpc } from './branchSync'
import { isMainDevice } from './deviceRole'
import { configureLiveSignals, liveHealthy, onLiveSignal, sendLiveSignal } from './liveSignals'

// طلبات المنيو (دليفري/تيك أواي) من كود QR: البرنامج بيسأل اللوحة عن الطلب اللي
// مستني، بيعرضه للكاشير، وبعد القرار بيقول للوحة النتيجة.
// الفرق عن طلبات الطاولات: الطلب هنا مالوش طاولة، وفيه اسم ورقم وعنوان العميل،
// والكاشير بيحدد وقت الجاهزية مع القبول.
// واللوحة بتمسح الطلب أول ما القرار يتاخد: اللي بيفضل عندها ورقة حالة صغيرة
// (من غير اسم ولا رقم) عشان صفحة العميل تعرف إن الطلب اتأكد وجاهز امتى.

export type MenuOrderKind = 'delivery' | 'takeaway'

// note: تعليق العميل على الصنف نفسه، بيتبعت مع الطلب وبيبان جنب السطر.
export type MenuOrderLine = { item_id: string; name: string; qty: number; price: number; line_total: number; variant_id: string | null; variant_name: string | null; note: string }
export type MenuOrder = {
  id: string
  kind: MenuOrderKind
  customer_name: string
  customer_phone: string
  customer_address: string
  items: MenuOrderLine[]
  lines_count: number
  units_count: number
  subtotal: number
  total: number
  service_amount: number
  tax_amount: number
  currency: string
  created_at: string
  expires_at: string
  note: string
}
export type MenuClaimResult = { ok: boolean; order: MenuOrder | null; pending: number; blocked: string; message: string }

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// نفس أسماء الحقول اللي الدالة الحقيقية بترجعها. أي حقل ناقص بياخد قيمة آمنة
// بدل ما الشاشة تقع.
export const parseMenuOrder = (raw: unknown): MenuOrder | null => {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (!row.id) return null
  const items = Array.isArray(row.items) ? row.items as Record<string, unknown>[] : []
  return {
    id: text(row.id),
    kind: text(row.kind) === 'takeaway' ? 'takeaway' : 'delivery',
    customer_name: text(row.customer_name),
    customer_phone: text(row.customer_phone),
    customer_address: text(row.customer_address),
    items: items.map(item => ({
      item_id: text(item.item_id), name: text(item.name), qty: num(item.qty), price: num(item.price),
      line_total: num(item.line_total), variant_id: item.variant_id ? text(item.variant_id) : null,
      variant_name: item.variant_name ? text(item.variant_name) : null, note: text(item.note ?? item.notes),
    })),
    lines_count: num(row.lines_count), units_count: num(row.units_count),
    subtotal: num(row.subtotal), total: num(row.total),
    service_amount: num(row.service_amount), tax_amount: num(row.tax_amount),
    currency: text(row.currency), created_at: text(row.created_at), expires_at: text(row.expires_at), note: text(row.note),
  }
}

const params = async () => {
  const config = readSyncConfig()
  return { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_machine_id: await currentMachineId() }
}

// بصّة من غير ما ناخد الطلب: التنبيه الصوتي بيرن من أي شاشة، والطلب بيفضل على
// اللوحة لحد ما الكاشير ياخده من شاشة الطاولات.
export type MenuPeekResult = { ok: boolean; pending: number; latestId: string; latestAt: string; mode: 'peek' | 'claim' | 'none' }

export const peekMenuOrders = async (): Promise<MenuPeekResult> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return { ok: false, pending: 0, latestId: '', latestAt: '', mode: 'none' }
  try {
    const result = await syncRpc('menu_order_peek', await params())
    if (result.ok) {
      const body = (result.data || {}) as Record<string, unknown>
      return { ok: true, pending: num(body.pending_count), latestId: text(body.latest_id), latestAt: text(body.latest_at), mode: 'peek' }
    }
    // الدالة مش منزّلة على المشروع (حد رفع نسخة قديمة من SQL): بناخد أقدم طلب
    // ونرجّعه على طول. الطلب بيرجع للوحة في نفس اللحظة، والتنبيه بيرن برضه،
    // فالصوت مابيبقاش معلّق على إن الدالة الجديدة موجودة.
    const claim = await syncRpc('claim_next_menu_order', { ...(await params()), p_device_id: config.branchCode || 'till' })
    const claimed = claim.ok ? parseMenuOrder(((claim.data || {}) as Record<string, unknown>).order) : null
    if (claimed?.id) {
      await syncRpc('release_menu_order', { ...(await params()), p_order_id: claimed.id })
      return { ok: true, pending: 1, latestId: claimed.id, latestAt: '', mode: 'claim' }
    }
    return { ok: false, pending: 0, latestId: '', latestAt: '', mode: 'claim' }
  } catch { return { ok: false, pending: 0, latestId: '', latestAt: '', mode: 'none' } }
}

export const claimNextMenuOrder = async (): Promise<MenuClaimResult> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return { ok: false, order: null, pending: 0, blocked: 'unlinked', message: 'الفرع لسه مش مربوط بحساب صاحب المطعم.' }
  if (readMachineBinding().foreign) return { ok: false, order: null, pending: 0, blocked: 'foreign', message: 'النسخة دي على جهاز غير المعتمد.' }
  try {
    // الدوال دي على لوحة المشروع، مش على القاعدة المحلية: الطلب جاي من الموقع أصلاً.
    const result = await syncRpc('claim_next_menu_order', { ...(await params()), p_device_id: config.branchCode || 'till' })
    if (!result.ok) {
      const code = String((result.data as { code?: string } | null)?.code || '')
      const message = result.message || ''
      const blocked = code === 'DVC01' || /DVC01/.test(message) ? 'device'
        : code === 'PGRST202' || /Could not find the function|does not exist|404/.test(message) ? 'missing'
        : ''
      return { ok: false, order: null, pending: 0, blocked, message }
    }
    const body = (result.data || {}) as Record<string, unknown>
    return { ok: true, order: parseMenuOrder(body.order), pending: num(body.pending_count), blocked: '', message: '' }
  } catch (error) { return { ok: false, order: null, pending: 0, blocked: '', message: error instanceof Error ? error.message : String(error) } }
}

// أكواد الرفض ثابتة، والجملة اللي العميل بيشوفها مكتوبة في صفحة الطلب على الموقع.
// «الطاولة مشغولة» مالهاش معنى هنا، ومكانها «بره منطقة التوصيل».
export const MENU_REFUSE_CODES = [
  { code: 'sold_out', label: 'صنف خلص', customer: 'الطلب ما اتقبلش: فيه صنف خلص دلوقتي. كلّم المطعم لو تحب تطلب حاجة تانية.' },
  { code: 'outside_area', label: 'بره منطقة التوصيل', customer: 'الطلب ما اتقبلش: العنوان بره منطقة التوصيل. كلّم المطعم.' },
  { code: 'closed', label: 'المحل مقفول', customer: 'الطلب ما اتقبلش: المطعم مش بيستقبل طلبات دلوقتي.' },
  { code: 'duplicate', label: 'طلب مكرر', customer: 'الطلب ما اتقبلش: فيه طلب زي ده اتبعت بالفعل.' },
  { code: 'other', label: 'سبب تاني', customer: 'الطلب ما اتقبلش. كلّم المطعم.' },
] as const

// readyMinutes: وقت الجاهزية اللي الكاشير حدده مع القبول، وبيوصل للعميل على طول.
export const decideMenuOrder = async (input: { orderId: string; accept: boolean; appOrderNo?: string; readyMinutes?: number; refuseCode?: string; refuseReason?: string }): Promise<{ ok: boolean; message: string }> => {
  try {
    const result = await syncRpc('decide_menu_order', {
      ...(await params()),
      p_order_id: input.orderId,
      p_accept: input.accept,
      p_app_order_no: input.accept ? String(input.appOrderNo || '') : null,
      p_ready_minutes: input.accept ? Math.max(0, Math.round(Number(input.readyMinutes ?? 30))) : null,
      p_refuse_code: input.accept ? null : String(input.refuseCode || 'other'),
      p_refuse_reason: input.accept ? null : String(input.refuseReason || ''),
    })
    if (!result.ok) return { ok: false, message: result.message || 'تعذر إرسال القرار.' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض القرار.') }
    // إشارة للعميل إن الرد جه، عشان صفحة الطلب تقرا الحالة على طول.
    sendLiveSignal('decided', { orderId: input.orderId, kind: 'menu' })
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

export const releaseMenuOrder = async (orderId: string): Promise<{ ok: boolean; message: string }> => {
  try {
    const result = await syncRpc('release_menu_order', { ...(await params()), p_order_id: orderId })
    if (!result.ok) return { ok: false, message: result.message || 'تعذر إرجاع الطلب.' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض الإرجاع.') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// السؤال الدوري: نفس إيقاع طلبات الطاولات (3 ثواني)، والجهاز الفرعي مالوش دعوة
// بالسؤال خالص لأنه بياخد كل حاجة من قاعدة الجهاز الرئيسي.
const LINK_RECHECK = 15000
// نفس إيقاع طلبات الطاولات: الإشارة بتحرّك السؤال، والسؤال الاحتياطي 10 ثواني
// والسوكيت شغال و3 ثواني لو وقع.
const POLL_LIVE_MS = 10000
const POLL_DOWN_MS = 3000
const SIGNAL_FLOOR_MS = 1000

export type MenuOrderLink = 'linked' | 'unlinked'

export const startMenuOrderPoll = (onOrder: (order: MenuOrder, pending: number) => void, onBlocked: (reason: string) => void, onReachable?: (reachable: boolean) => void, onLink?: (link: MenuOrderLink) => void) => {
  if (!isMainDevice()) return () => {}
  let stopped = false
  let busy = false
  let failures = 0
  let timer = 0
  let lastSignalAt = 0
  let wakeQueued = false

  const fallback = () => (liveHealthy() ? POLL_LIVE_MS : POLL_DOWN_MS)
  const schedule = (delay: number) => { window.clearTimeout(timer); timer = window.setTimeout(tick, delay) }

  const tick = async () => {
    if (stopped) return
    if (!isMainDevice()) return
    // مفيش شرط على ظهور النافذة بقصد: الكاشير بيسيب البرنامج مفتوح ويفتح المتصفح،
    // وطلبات العملاء لازم تتاخد وهو مش شايف البرنامج. الوقوف على visibility كان
    // بيخلي الطلب يقعد على اللوحة من غير ما حد ياخده.
    if (busy) { wakeQueued = true; return }
    if (!syncRegistered(readSyncConfig())) { failures = 0; onLink?.('unlinked'); schedule(LINK_RECHECK); return }
    onLink?.('linked')
    busy = true
    try {
      const result = await claimNextMenuOrder()
      if (result.blocked === 'unlinked') { failures = 0; onLink?.('unlinked'); schedule(LINK_RECHECK); return }
      // الدالة مش موجودة على اللوحة: بنقف بدل ما نضرب 404 كل 3 ثواني.
      if (result.blocked === 'device' || result.blocked === 'foreign' || result.blocked === 'missing') { onBlocked(result.blocked); return }
      if (!result.ok) {
        failures += 1
        if (failures >= 2) onReachable?.(false)
        schedule(Math.min(30000, POLL_DOWN_MS * Math.pow(2, failures)))
        return
      }
      if (failures >= 2) onReachable?.(true)
      failures = 0
      if (result.order) onOrder(result.order, result.pending)
      schedule(result.order ? POLL_DOWN_MS : fallback())
    } finally {
      busy = false
      if (wakeQueued && !stopped) { wakeQueued = false; schedule(0) }
    }
  }

  // إشارة من الموقع إن فيه طلب منيو جديد: سؤال فوري بدل ما نستنى الدورة.
  const config = readSyncConfig()
  if (syncConfigured(config)) configureLiveSignals(syncEndpoint(config), syncKey(config))
  const stopSignal = onLiveSignal('order', (_event, payload) => {
    if (stopped) return
    const kind = String(payload.kind ?? '')
    if (kind && kind !== 'menu') return
    if (Date.now() - lastSignalAt < SIGNAL_FLOOR_MS) return
    lastSignalAt = Date.now()
    if (busy) { wakeQueued = true; return }
    schedule(0)
  })

  schedule(2000)
  return () => { stopped = true; window.clearTimeout(timer); stopSignal() }
}
