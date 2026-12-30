import { currentMachineId, readMachineBinding, readSyncConfig, syncConfigured, syncEndpoint, syncKey, syncRegistered, syncRpc } from './branchSync'
import { isMainDevice } from './deviceRole'
import { configureLiveSignals, liveHealthy, onLiveSignal, sendLiveSignal } from './liveSignals'

// طلبات الطاولات من QR: البرنامج بيسأل اللوحة عن الطلب اللي مستني، بيعرضه للكاشير واحد واحد
// بترتيب الوصول، وبعد قراره بيقول للوحة النتيجة. طلب واحد بس في أي لحظة، ومفيش تأكيد
// لأوردر مش موجود في الكاشير: الأول بنعمل الأوردر محليًا، وبعدها بنأكد.

// note: تعليق العميل على الصنف نفسه (مش على الطلب كله). بيتبعت مع الطلب من الموقع
// وبيبان جنب السطر في نافذة الكاشير، وبيتحفظ في notes على سطر الأوردر المحلي.
export type TableOrderLine = { item_id: string; name: string; qty: number; price: number; line_total: number; variant_id: string | null; variant_name: string | null; note: string }
export type TableOrder = {
  id: string
  table_label: string
  items: TableOrderLine[]
  total: number
  // الخدمة والضريبة زي ما العميل شافهم على صفحة الطاولة (الموقع بيحسبهم من نسب المنيو المرفوعة).
  service_amount: number
  tax_amount: number
  currency: string
  created_at: string
  expires_at: string
  note: string
  lines_count: number
  units_count: number
}
export type ClaimResult = { ok: boolean; order: TableOrder | null; pending: number; blocked: string; message: string }

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// أسماء الحقول زي ما الدالة الحقيقية بترجعها بالظبط: id، table_label، items[].qty/price/line_total،
// pending_count. أي حقل ناقص بياخد قيمة آمنة بدل ما الشاشة تقع.
export const parseTableOrder = (raw: unknown): TableOrder | null => {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (!row.id) return null
  const items = Array.isArray(row.items) ? row.items as Record<string, unknown>[] : []
  return {
    id: text(row.id),
    table_label: text(row.table_label),
    items: items.map(item => ({
      item_id: text(item.item_id), name: text(item.name), qty: num(item.qty), price: num(item.price),
      line_total: num(item.line_total), variant_id: item.variant_id ? text(item.variant_id) : null, variant_name: item.variant_name ? text(item.variant_name) : null,
      note: text(item.note ?? item.notes),
    })),
    total: num(row.total), service_amount: num(row.service_amount), tax_amount: num(row.tax_amount), currency: text(row.currency), created_at: text(row.created_at), expires_at: text(row.expires_at),
    note: text(row.note), lines_count: num(row.lines_count), units_count: num(row.units_count),
  }
}

const params = async () => {
  const config = readSyncConfig()
  return { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_machine_id: await currentMachineId() }
}

// بصّة على طلبات الطاولات من غير ما ناخد الطلب: التنبيه الصوتي بيرن لطلب
// الصالة كمان، والطلب بيفضل على اللوحة لحد ما الكاشير ياخده من شاشة الطاولات.
export const peekTableOrders = async (): Promise<{ ok: boolean; pending: number; latestId: string; mode: 'peek' | 'claim' | 'none' }> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return { ok: false, pending: 0, latestId: '', mode: 'none' }
  try {
    const result = await syncRpc('table_order_peek', await params())
    if (result.ok) {
      const body = (result.data || {}) as Record<string, unknown>
      return { ok: true, pending: num(body.pending_count), latestId: text(body.latest_id), mode: 'peek' }
    }
    // الدالة مش منزّلة على المشروع: بناخد الطلب ونرجّعه في نفس اللحظة، زي طلبات المنيو.
    const claim = await claimNextTableOrder()
    if (claim.ok && claim.order?.id) {
      await releaseTableOrder(claim.order.id)
      return { ok: true, pending: 1, latestId: String(claim.order.id), mode: 'claim' }
    }
    return { ok: false, pending: 0, latestId: '', mode: 'claim' }
  } catch { return { ok: false, pending: 0, latestId: '', mode: 'none' } }
}

export const claimNextTableOrder = async (): Promise<ClaimResult> => {
  const config = readSyncConfig()
  // الفرع اللي لسه مش مربوط بحساب صاحب المطعم: دي حالة إعداد مش انقطاع، ومفيش طلب بيتعمل أصلاً.
  // السؤال بيقف هنا من غير ما يلمس الموقع، ويرجع لوحده أول ما الفرع يتربط.
  if (!syncRegistered(config)) return { ok: false, order: null, pending: 0, blocked: 'unlinked', message: 'الفرع لسه مش مربوط بحساب صاحب المطعم.' }
  if (readMachineBinding().foreign) return { ok: false, order: null, pending: 0, blocked: 'foreign', message: 'النسخة دي على جهاز غير المعتمد.' }
  try {
    // الدوال دي على لوحة المشروع، مش على القاعدة المحلية: الطلب جاي من الموقع أصلاً.
    const result = await syncRpc('claim_next_table_order', { ...(await params()), p_device_id: config.branchCode || 'till' })
    // DVC01 بيرجع استثناء مش كائن: بنقرا الكود من الخطأ نفسه.
    if (!result.ok) {
      const code = String((result.data as { code?: string } | null)?.code || '')
      const text = result.message || ''
      const blocked = code === 'DVC01' || /DVC01/.test(text) ? 'device'
        // الدالة نفسها مش موجودة على القاعدة (زي القاعدة المحلية اللي لسه فيها دوال الطاولات):
        // السؤال بيقف بدل ما يفضل يضرب 404 كل 3 ثواني.
        : code === 'PGRST202' || /Could not find the function|does not exist|404/.test(text) ? 'missing'
        : ''
      return { ok: false, order: null, pending: 0, blocked, message: text }
    }
    const body = (result.data || {}) as Record<string, unknown>
    return { ok: true, order: parseTableOrder(body.order), pending: num(body.pending_count), blocked: '', message: '' }
  } catch (error) { return { ok: false, order: null, pending: 0, blocked: '', message: error instanceof Error ? error.message : String(error) } }
}

// أكواد الرفض ثابتة، والجملة العربية اللي بتوصل للعميل معروفة عندنا وعند الموقع.
export const REFUSE_CODES = [
  { code: 'sold_out', label: 'صنف خلص', customer: 'الطلب ما اتقبلش: فيه صنف خلص دلوقتي. كلّم الكاشير لو تحب تطلب حاجة تانية.' },
  { code: 'table_busy', label: 'الطاولة مشغولة', customer: 'الطلب ما اتقبلش: الطاولة عليها طلب مفتوح. كلّم الكاشير.' },
  { code: 'closed', label: 'المحل مقفول', customer: 'الطلب ما اتقبلش: المطعم مش بيستقبل طلبات دلوقتي.' },
  { code: 'duplicate', label: 'طلب مكرر', customer: 'الطلب ما اتقبلش: فيه طلب زي ده اتبعت بالفعل.' },
  { code: 'other', label: 'سبب تاني', customer: 'الطلب ما اتقبلش. كلّم الكاشير.' },
] as const

// tableOpen: الطاولة كان عليها أوردر مفتوح قبل الطلب ده. بيتسجل مع الرفض عشان
// العميل يتقاله إن الإضافة مرفوضة وطلبه الأصلي زي ما هو، مش إن الأوردر كله اتلغى.
export const decideTableOrder = async (input: { orderId: string; accept: boolean; appOrderNo?: string; refuseCode?: string; refuseReason?: string; tableOpen?: boolean }): Promise<{ ok: boolean; message: string }> => {
  try {
    const result = await syncRpc('decide_table_order', {
      ...(await params()),
      p_order_id: input.orderId,
      p_accept: input.accept,
      p_table_open: typeof input.tableOpen === 'boolean' ? input.tableOpen : null,
      // رقم الفاتورة المحلية بيتبعت مع القبول بس، وبعد ما الأوردر يبقى موجود فعلًا.
      p_app_order_no: input.accept ? String(input.appOrderNo || '') : null,
      // العميل بيشوف جملة الكود بس، والكلام الحر للكاشير بيتخزن ومش بيوصله.
      p_refuse_code: input.accept ? null : String(input.refuseCode || 'other'),
      p_refuse_reason: input.accept ? null : String(input.refuseReason || ''),
    })
    if (!result.ok) return { ok: false, message: result.message || 'تعذر إرسال القرار.' }
    // الموقع ممكن يرد بكائن ok:false (مش استثناء) — ما بنعتبرهوش نجاح.
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض القرار.') }
    // إشارة للعميل إن الرد جه، عشان صفحة الطاولة تقرا الحالة على طول.
    sendLiveSignal('decided', { orderId: input.orderId, kind: 'table' })
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// إرجاع الطلب للطابور بدل ما يعلق على جهاز مش شايفه.
export const releaseTableOrder = async (orderId: string): Promise<{ ok: boolean; message: string }> => {
  try {
    const result = await syncRpc('release_table_order', { ...(await params()), p_order_id: orderId })
    if (!result.ok) return { ok: false, message: result.message || 'تعذر إرجاع الطلب.' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض الإرجاع.') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// السؤال الدوري: 3 ثواني طول ما شاشة الكاشير ظاهرة والوصلة سليمة، وتهدئة عند الفشل.
// بيقف تمامًا لو المشروع قال إن الجهاز مش معتمد (DVC01)، عشان ما نضربش الطلبات كل شوية.
// والجهاز الفرعي مالوش دعوة بالسؤال خالص: بياخد كل حاجة من قاعدة الجهاز الرئيسي.
const LINK_RECHECK = 15000
// السؤال الاحتياطي: 10 ثواني والسوكيت شغال (الإشارة هي اللي بتحرّك السؤال
// في الحالة العادية)، و3 ثواني لو السوكيت وقع. الرقمين أرخص من الأول في الحالة
// العادية، والطلب اللي إشارته ضاعت بيتلقط في حدود 10 ثواني.
const POLL_LIVE_MS = 10000
const POLL_DOWN_MS = 3000
// إشارة ورا التانية (طلب اتسجل وعميل تاني بيسأل) ما تعملش سؤالين ورا بعض.
const SIGNAL_FLOOR_MS = 1000

export type TableOrderLink = 'linked' | 'unlinked'

export const startTableOrderPoll = (onOrder: (order: TableOrder, pending: number) => void, onBlocked: (reason: string) => void, onReachable?: (reachable: boolean) => void, onLink?: (link: TableOrderLink) => void) => {
  // الفرعي: مفيش سؤال ومفيش أي طلب للموقع، والشاشة عندها مفيش رسالة انقطاع توصّلها.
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
    // لو الدور اتغيّر والنسخة بقت فرعي في نص التشغيل، بنقف من غير ما نكمل سؤال.
    if (!isMainDevice()) return
    // مفيش شرط على ظهور النافذة بقصد: الكاشير بيسيب البرنامج مفتوح ويفتح المتصفح،
    // وطلبات العملاء لازم تتاخد وهو مش شايف البرنامج. الوقوف على visibility كان
    // بيخلي الطلب يقعد على اللوحة من غير ما حد ياخده.
    if (busy) { wakeQueued = true; return }
    // الفرع لسه مش مربوط بحساب صاحب المطعم: بنقرا الإعدادات المحلية بس، من غير أي طلب للموقع،
    // والسؤال بيرجع لوحده أول ما الربط يتم. دي حالة إعداد، فمش بنحسبها فشل اتصال.
    if (!syncRegistered(readSyncConfig())) { failures = 0; onLink?.('unlinked'); schedule(LINK_RECHECK); return }
    onLink?.('linked')
    busy = true
    try {
      const result = await claimNextTableOrder()
      // الفرع اتفك ربطه في نص الطلب: نفس حالة الإعداد، مش فشل اتصال.
      if (result.blocked === 'unlinked') { failures = 0; onLink?.('unlinked'); schedule(LINK_RECHECK); return }
      // جهاز مرفوض: بنقف تمامًا. أي فشل تاني بيعيد المحاولة بتهدئة.
      if (result.blocked === 'device' || result.blocked === 'foreign') { onBlocked(result.blocked); return }
      if (!result.ok) {
        failures += 1
        // بعد تلات محاولات فاشلة بنقول للكاشير بصراحة إن طلبات الطاولات مش واصلة،
        // بدل ما يقعد يستنى طلب مش هييجي ومفيش أي حاجة على الشاشة.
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
      // إشارة وصلت والسؤال كان شغال: بنسأل تاني على طول بدل ما نستنى الدورة.
      if (wakeQueued && !stopped) { wakeQueued = false; schedule(0) }
    }
  }

  // إشارة من الموقع إن فيه طلب جديد: سؤال فوري. الإشارة نفسها مش بيانات،
  // والسؤال هو اللي بياخد الطلب (ومحدش ياخد نفس الطلب مرتين: الدالة بتقفل الطلب).
  const config = readSyncConfig()
  if (syncConfigured(config)) configureLiveSignals(syncEndpoint(config), syncKey(config))
  const stopSignal = onLiveSignal('order', (_event, payload) => {
    if (stopped) return
    const kind = String(payload.kind ?? '')
    if (kind && kind !== 'table') return
    if (Date.now() - lastSignalAt < SIGNAL_FLOOR_MS) return
    lastSignalAt = Date.now()
    if (busy) { wakeQueued = true; return }
    schedule(0)
  })

  schedule(2000)
  return () => { stopped = true; window.clearTimeout(timer); stopSignal() }
}
