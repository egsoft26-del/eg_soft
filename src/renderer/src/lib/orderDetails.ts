import { supabase } from './supabase'
import { currentMachineId, readMachineBinding, readSyncConfig, syncRegistered, syncRpc } from './branchSync'
import { isMainDevice } from './deviceRole'

// تفاصيل الأوردر الملغي: لوحة المالك بتبعت طلب بأوردر واحد، والجهاز ده بيرد
// باللي مسجل في قاعدته — أصناف وأسعار وإجماليات وعميل وكاشير وسبب الإلغاء
// ومين ألغى وامتى.
//
// نفس عقد طلبات المنيو: رقم الفرع ومفتاحه والجهاز المعتمد، والجهاز بيسأل
// واللوحة بترد. الفرق إن الرد هنا مالوش أي قرار: عرض للقراءة بس، والأوردر
// ملغي خلاص. والموقع بيمسح الرد أول ما يقراه، فمفيش بيانات عميل بتقعد
// على المشروع.
//
// لو الأوردر مش في القاعدة (فترة اتقفلت وداتاها اتمسحت) الجهاز بيقول
// «مش موجود» صريح، والموقع بيعرض الرسالة دي بدل شاشة فاضية.

export type OrderDetailRequest = {
  id: string
  invoice_ref: string
  business_date: string
  requested_at: string
  expires_at: string
}

export type OrderDetailAnswer = { ok: boolean; message: string; answered: boolean; status: string }

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

export const parseOrderDetailRequest = (raw: unknown): OrderDetailRequest | null => {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (!row.id) return null
  return {
    id: text(row.id),
    invoice_ref: text(row.invoice_ref),
    business_date: text(row.business_date).slice(0, 10),
    requested_at: text(row.requested_at),
    expires_at: text(row.expires_at),
  }
}

const params = async () => {
  const config = readSyncConfig()
  return { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_machine_id: await currentMachineId() }
}

export type ClaimResult = { ok: boolean; request: OrderDetailRequest | null; pending: number; blocked: string; message: string }

export const claimOrderDetailRequest = async (): Promise<ClaimResult> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return { ok: false, request: null, pending: 0, blocked: 'unlinked', message: 'الفرع لسه مش مربوط بحساب صاحب المطعم.' }
  if (readMachineBinding().foreign) return { ok: false, request: null, pending: 0, blocked: 'foreign', message: 'النسخة دي على جهاز غير المعتمد.' }
  try {
    // الدوال دي على لوحة المشروع، مش على القاعدة المحلية.
    const result = await syncRpc('claim_order_detail_request', await params())
    if (!result.ok) {
      const code = String((result.data as { code?: string } | null)?.code || '')
      const message = result.message || ''
      const blocked = code === 'DVC01' || /DVC01/.test(message) ? 'device'
        : code === 'PGRST202' || /Could not find the function|does not exist|404/.test(message) ? 'missing'
        : ''
      return { ok: false, request: null, pending: 0, blocked, message }
    }
    const body = (result.data || {}) as Record<string, unknown>
    return { ok: true, request: parseOrderDetailRequest(body.request), pending: num(body.pending_count), blocked: '', message: '' }
  } catch (error) { return { ok: false, request: null, pending: 0, blocked: '', message: error instanceof Error ? error.message : String(error) } }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// الأوردر بيتقرا من قاعدة الجهاز بنفس المفتاح اللي الملخص اترفع بيه:
// يوم التشغيل + رقم الفاتورة. الملخص بيرفع معرف الأوردر بدل الفاتورة لو
// الفاتورة مااتطبعتشش، فبنقبل الاتنين.
const readLocalOrder = async (businessDate: string, invoiceRef: string): Promise<Record<string, unknown> | null> => {
  if (!supabase) return null
  const ref = invoiceRef.trim()
  if (!businessDate || !ref) return null

  const day = await supabase.from('business_days').select('id').eq('business_date', businessDate).order('opened_at', { ascending: false }).limit(1).maybeSingle()
  const dayId = text(day.data?.id)

  let order: Record<string, unknown> | null = null
  if (dayId && /^\d+$/.test(ref)) {
    const found = await supabase.from('orders').select('*').eq('business_day_id', dayId).eq('invoice_number', Number(ref)).maybeSingle()
    order = (found.data as Record<string, unknown> | null) ?? null
  }
  if (!order && uuidPattern.test(ref)) {
    const found = await supabase.from('orders').select('*').eq('id', ref).maybeSingle()
    order = (found.data as Record<string, unknown> | null) ?? null
  }
  // رقم الأوردر مش رقم الفاتورة: محاولة أخيرة بنفس اليوم قبل ما نقول مش موجود.
  if (!order && dayId && /^\d+$/.test(ref)) {
    const found = await supabase.from('orders').select('*').eq('business_day_id', dayId).eq('order_number', Number(ref)).maybeSingle()
    order = (found.data as Record<string, unknown> | null) ?? null
  }
  return order
}

const userNames = async (ids: string[]): Promise<Map<string, string>> => {
  const names = new Map<string, string>()
  const unique = [...new Set(ids.filter((id) => uuidPattern.test(id)))]
  if (!supabase || !unique.length) return names
  const result = await supabase.from('app_users').select('id,display_name,username').in('id', unique)
  for (const row of (result.data || []) as Record<string, unknown>[]) {
    const name = text(row.display_name) || text(row.username)
    if (name) names.set(text(row.id), name)
  }
  return names
}

/** تفاصيل الأوردر بشكل اللي الموقع بيعرضه. null معناها إن الأوردر مش في القاعدة. */
export const buildOrderDetail = async (businessDate: string, invoiceRef: string): Promise<Record<string, unknown> | null> => {
  if (!supabase) return null
  const order = await readLocalOrder(businessDate, invoiceRef)
  if (!order) return null
  const orderId = text(order.id)

  const [items, payments, restaurant] = await Promise.all([
    supabase.from('order_items').select('product_name,variant_name,quantity,unit_price,line_total,notes').eq('order_id', orderId).order('created_at'),
    supabase.from('order_payments').select('payment_method,amount').eq('order_id', orderId).order('created_at'),
    supabase.from('restaurants').select('currency_code').order('is_active', { ascending: false }).limit(1).maybeSingle(),
  ])
  const table = order.table_id
    ? await supabase.from('dining_tables').select('table_number,table_name').eq('id', text(order.table_id)).maybeSingle()
    : { data: null }

  const names = await userNames([
    text(order.created_by_user_id),
    text(order.cancelled_by_user_id),
    text(order.cancel_reviewed_by),
  ])

  const tableRow = (table.data || {}) as Record<string, unknown>
  const tableLabel = tableRow.table_name
    ? text(tableRow.table_name)
    : tableRow.table_number ? 'طاولة ' + text(tableRow.table_number) : ''

  // وقت الإلغاء: العمود الجديد، وبعده وقت المراجعة، وبعده آخر تعديل على أوردر ملغي
  // (كل مسارات الإلغاء بتكتبه، ومفيش حاجة تانية بتتكتب على أوردر ملغي).
  const cancelledAt = text(order.cancelled_at) || text(order.cancel_reviewed_at)
    || (text(order.status) === 'cancelled' ? text(order.updated_at) : '')

  return {
    found: true,
    order: {
      id: orderId,
      invoice_number: order.invoice_number ?? null,
      order_number: order.order_number ?? null,
      order_type: text(order.order_type),
      status: text(order.status),
      table_label: tableLabel,
      customer: {
        name: text(order.customer_name),
        phone: text(order.customer_phone) || text(order.customer_secondary_phone),
        address: text(order.customer_address),
      },
      cashier: names.get(text(order.created_by_user_id)) || '',
      created_at: text(order.created_at),
      cancelled_at: cancelledAt,
      cancelled_by: names.get(text(order.cancelled_by_user_id)) || names.get(text(order.cancel_reviewed_by)) || '',
      cancel_reason: text(order.cancel_reason),
      items: ((items.data || []) as Record<string, unknown>[]).map((item) => ({
        name: text(item.product_name),
        variant: text(item.variant_name),
        qty: num(item.quantity),
        unit_price: num(item.unit_price),
        line_total: num(item.line_total),
        note: text(item.notes),
      })),
      totals: {
        subtotal: num(order.subtotal),
        discount: num(order.discount),
        service: num(order.service_amount),
        tax: num(order.tax_amount),
        delivery: num(order.delivery_fee),
        wifi: num(order.wifi_amount),
        total: num(order.total),
        paid: num(order.paid_amount),
      },
      payments: ((payments.data || []) as Record<string, unknown>[]).map((payment) => ({
        method: text(payment.payment_method),
        amount: num(payment.amount),
      })),
      currency: text((restaurant.data as Record<string, unknown> | null)?.currency_code),
    },
  }
}

const sendAnswer = async (requestId: string, found: boolean, detail: Record<string, unknown> | null, note: string): Promise<OrderDetailAnswer> => {
  try {
    const result = await syncRpc('answer_order_detail', {
      ...(await params()),
      p_request_id: requestId,
      p_found: found,
      p_detail: found ? detail : null,
      p_note: note || null,
    })
    if (!result.ok) return { ok: false, message: result.message || 'الرد مابعتش.', answered: false, status: '' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض الرد.'), answered: false, status: '' }
    return { ok: true, message: '', answered: true, status: String(body.status || '') }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error), answered: false, status: '' } }
}

/** طلب واحد: بياخد الطلب المستني، بيقرا الأوردر من القاعدة، وبيرد. */
export const answerNextOrderDetail = async (): Promise<OrderDetailAnswer> => {
  const claim = await claimOrderDetailRequest()
  if (!claim.ok) return { ok: false, message: claim.message, answered: false, status: claim.blocked }
  const request = claim.request
  if (!request) return { ok: true, message: '', answered: false, status: '' }
  try {
    const detail = await buildOrderDetail(request.business_date, request.invoice_ref)
    if (!detail) return await sendAnswer(request.id, false, null, 'الأوردر مش في قاعدة الجهاز')
    return await sendAnswer(request.id, true, detail, '')
  } catch (error) {
    return await sendAnswer(request.id, false, null, error instanceof Error ? error.message : String(error))
  }
}

// السؤال الدوري: نفس إيقاع طلبات الطاولات والمنيو. الجهاز الفرعي مالوش دعوة
// بالسؤال خالص، والجهاز الرئيسي بس هو اللي بيرد.
const POLL_MS = 5000
const LINK_RECHECK = 15000

export type OrderDetailLink = 'linked' | 'unlinked'

export const startOrderDetailPoll = (onLink?: (link: OrderDetailLink) => void) => {
  if (!isMainDevice()) return () => {}
  let stopped = false
  let busy = false
  let failures = 0
  let timer = 0

  const schedule = (delay: number) => { window.clearTimeout(timer); timer = window.setTimeout(tick, delay) }

  const tick = async () => {
    if (stopped) return
    if (!isMainDevice()) return
    // مفيش شرط على visibility هنا بقصد: صاحب المطعم بيسيب البرنامج مفتوح ويفتح
    // المتصفح، والموقع بيطلب تفاصيل الأوردر الملغي في اللحظة دي. لو وقفنا السؤال
    // لما النافذة تختفي، الطلب يقعد من غير رد لحد ما يرجع للبرنامج.
    if (busy) { schedule(POLL_MS); return }
    if (!syncRegistered(readSyncConfig())) { failures = 0; onLink?.('unlinked'); schedule(LINK_RECHECK); return }
    onLink?.('linked')
    busy = true
    try {
      const result = await answerNextOrderDetail()
      // الدالة مش موجودة على اللوحة (المشروع لسه ما اتنفّذش عليه الملف): بنقف
      // بدل ما نضرب 404 كل خمس ثواني.
      if (!result.ok && (result.status === 'missing' || result.status === 'device' || result.status === 'foreign')) return
      if (!result.ok) {
        failures += 1
        schedule(Math.min(30000, POLL_MS * Math.pow(2, failures)))
        return
      }
      failures = 0
      schedule(POLL_MS)
    } finally { busy = false }
  }

  schedule(4000)
  return () => { stopped = true; window.clearTimeout(timer) }
}
