import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { normalizeAmountInput } from './numbers'
import { screenEnabled } from './shopScreens'
import { WIFI_ACTIVE_STATUSES, wifiSessionCutoff } from './wifiSlices'

// كل الأصناف والأوردرات بتتحرك من هنا: نفس قواعد الحذف والنقل والإلغاء في الصالة والتيك أواي والدليفري.

export type ActionLine = {
  id: string; product_name: string; variant_name?: string | null; quantity: number; unit_price: number
  service_rate?: number | null; tax_rate?: number | null; kds_status?: string | null; kds_partition_id?: string | null
  product_id?: string | null; variant_id?: string | null; printer_id?: string | null; notes?: string | null
  wifi_session_id?: string | null; wifi_slice_index?: number | null
}
export type QueuedLine = { line: ActionLine; quantity: number; prepared: boolean }
export type Destination = { id: string; label: string }
export type ActionResult = { error?: string; notice?: string }

const money = (value: number) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// حالة الصنف في المطبخ: متحضر يعني خاماته اتخصمت خلاص.
export const preparedStatuses = ['preparing', 'ready', 'delivered']
// الأكل بيتحسب اتعمل بمجرد ما يدخل التحضير: preparing أو ready أو delivered.
export const madeStatuses = ['preparing', 'ready', 'delivered']
export const kdsStatusLabel = (status?: string | null) => status === 'preparing' ? 'بيتحضر' : status === 'ready' ? 'جاهز' : status === 'delivered' ? 'اتسلم' : 'لسه متعملش'

// سطور اتخصمت خاماتها خلاص في المحاولة اللي فاتت — بنحتفظ بيها عشان إعادة المحاولة ما تكررش الإرجاع للمخزن.
const releasedLines = new Set<string>()
const releaseKey = (orderId: string, lineId: string, quantity: number) => orderId + ':' + lineId + ':' + quantity
// بعد نجاح العملية بنمسح مفاتيح الأوردر، فلو حصل حذف تاني بنفس الكمية بعدين الخامات ترجع عادي.
const clearReleased = (orderId: string) => { for (const key of Array.from(releasedLines)) if (key.startsWith(orderId + ':')) releasedLines.delete(key) }

// المستخدم اللي بيعمل العملية دلوقتي: بيتسجل مع الإلغاء عشان المالك يشوف مين ألغى.
// لو قراءة الحساب فشلت، العملية بتكمل والاسم بيفضل فاضي بدل ما نوقف الكاشير.
export async function currentUserId(): Promise<string | null> {
  if (!supabase) return null
  try {
    const { data } = await supabase.auth.getUser()
    return data?.user?.id || null
  } catch { return null }
}

export async function recalcOrderTotals(orderId: string): Promise<ActionResult> {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const items = await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id', orderId)
  if (items.error) return { error: describeDbError(items.error, 'تعذر قراءة أصناف الأوردر.') }
  const order = await supabase.from('orders').select('delivery_fee,wifi_amount,discount').eq('id', orderId).single()
  if (order.error) return { error: describeDbError(order.error, 'تعذر قراءة الأوردر.') }
  const subtotal = Number((items.data || []).reduce((sum, row) => sum + Number(row.line_total), 0).toFixed(2))
  const service = Number((items.data || []).reduce((sum, row) => sum + Number(row.service_amount || 0), 0).toFixed(2))
  const tax = Number((items.data || []).reduce((sum, row) => sum + Number(row.tax_amount || 0), 0).toFixed(2))
  const gross = Number((subtotal + Number(order.data.delivery_fee || 0) + Number(order.data.wifi_amount || 0) + service + tax).toFixed(2))
  // الخصم المتفق عليه بيفضل زي ما هو، ولو بقى أكبر من الإجمالي بنسجل المطبّق بس عشان الرقم ما يبقاش مبالغ فيه.
  const recordedDiscount = Number(order.data.discount || 0)
  const discount = Number(Math.min(recordedDiscount, gross).toFixed(2))
  const total = Number(Math.max(0, gross - discount).toFixed(2))
  let status: string | undefined
  let notice: string | undefined
  if (subtotal === 0) {
    // أوردر بقى فاضي: بنقفله بس لو مفيش جلسة واي فاي شغالة ولا مبلغ واي فاي محسوب عليه.
    // الجلسة المتوقفة مؤقتًا لسه مفتوحة على الطاولة، فالأوردر مش فاضي وهي موجودة.
    const running = await supabase.from('wifi_sessions').select('id').eq('order_id', orderId).in('status', WIFI_ACTIVE_STATUSES).limit(1)
    const hasWifi = Number(order.data.wifi_amount || 0) > 0 || (running.data || []).length > 0
    if (!hasWifi) { status = 'cancelled'; notice = 'الأوردر اتقفل تلقائيًا لأنه بقى فاضي مفيش فيه أصناف.' }
  }
  const update = await supabase.from('orders').update({ subtotal, service_amount: service, tax_amount: tax, discount, total, ...(status ? { status } : {}), updated_at: new Date().toISOString() }).eq('id', orderId)
  if (update.error) return { error: describeDbError(update.error, 'تعذر تحديث إجمالي الأوردر.') }
  return notice ? { notice } : {}
}

const staleOrderMessage = 'الأوردر بقى مقفول أو ملغي، اقفل النافذة واختار أوردر مفتوح.'
const wifiLineLockMessage = 'سطور الواي فاي بتتحرك مع الجلسة نفسها: أوقف الخدمة من شاشة الطلب أو اقفل الطاولة، والسطر بيتقفل معاها.'
const readOpenOrder = async (orderId: string): Promise<{ status?: string; error?: string }> => {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const order = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle()
  if (order.error) return { error: describeDbError(order.error, 'تعذر قراءة حالة الأوردر.') }
  if (!order.data) return { error: staleOrderMessage }
  if (order.data.status !== 'open') return { status: order.data.status, error: staleOrderMessage }
  return { status: order.data.status }
}

export async function deleteOrderLines(orderId: string, rows: QueuedLine[]): Promise<ActionResult> {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const orderState = await readOpenOrder(orderId)
  if (orderState.error) return { error: orderState.error }
  // الأصناف اللي بتتشال من أوردر لسه فيه أصناف تانية بتتقسم على أوردر مستقل ملغي،
  // عشان يبان إن فيه حاجة اتلغت. لو الأوردر كله بيتلغي، مش محتاجين أوردر جديد.
  const sourceRow = await supabase.from('orders').select('*').eq('id', orderId).maybeSingle()
  const removedLines: Array<{ line: QueuedLine['line']; quantity: number }> = []
  for (const row of rows) {
    // سطور الواي فاي مالهاش كمية يدوية: بتتقفل مع الجلسة، وحذفها هنا هيرجّعها التايمر تاني.
    if (row.line.wifi_session_id) return { error: wifiLineLockMessage }
    // بنقرا الكمية الحالية تاني قبل أي كتابة، لأن حد تاني ممكن يكون قللها من نافذة تانية.
    const fresh = await supabase.from('order_items').select('id,quantity').eq('id', row.line.id).maybeSingle()
    if (fresh.error) return { error: describeDbError(fresh.error, 'تعذر قراءة كمية الصنف.') }
    if (!fresh.data) return { error: 'الصنف اتشال من الأوردر خلاص. اقفل النافذة وافتحها تاني.' }
    const currentQuantity = Number(fresh.data.quantity || 0)
    const quantity = Math.min(row.quantity, currentQuantity)
    if (quantity <= 0) return { error: 'كمية الصنف بقت صفر. اقفل النافذة وافتحها تاني.' }
    const key = releaseKey(orderId, row.line.id, quantity)
    // الخامات بترجع قبل الحذف أو التقليل، لأن دالة الإرجاع بتحتاج سطر الصنف موجود.
    // اللي عليه علامة اتحضر خاماته اتخصمت وقت التحضير، فمش بنرجعها للمخزن تاني.
    // المخزن لو مقفول من إعدادات المحل، مفيش خصم اتحصل وقت البيع فمفيش حاجة ترجع للمخزن.
    if (!row.prepared && !releasedLines.has(key) && screenEnabled('inventory')) {
      const released = await supabase.rpc('release_order_item_stock', { p_order_item_id: row.line.id, p_removed_qty: quantity, p_original_qty: currentQuantity })
      if (released.error) return { error: 'تعذر إرجاع خامات الصنف للمخزن: ' + describeDbError(released.error, 'تعذر تنفيذ العملية') + ' — مفيش حاجة اتغيرت في الأوردر، جرب تاني.' }
      releasedLines.add(key)
    }
    const remaining = Number((currentQuantity - quantity).toFixed(3))
    removedLines.push({ line: row.line, quantity })
    const result = remaining === 0
      ? await supabase.from('order_items').delete().eq('id', row.line.id)
      : await supabase.from('order_items').update({
          quantity: remaining,
          line_total: Number((remaining * row.line.unit_price).toFixed(2)),
          service_amount: Number((remaining * row.line.unit_price * Number(row.line.service_rate || 0) / 100).toFixed(2)),
          tax_amount: Number((remaining * row.line.unit_price * Number(row.line.tax_rate || 0) / 100).toFixed(2))
        }).eq('id', row.line.id)
    if (result.error) return { error: describeDbError(result.error, 'تعذر تعديل أصناف الأوردر.') }
  }
  // بعد الحذف: لو الأوردر لسه فيه أصناف، الأصناف المحذوفة بتتحفظ في أوردر ملغي مستقل.
  const leftItems = await supabase.from('order_items').select('id').eq('order_id', orderId).limit(1)
  if (!leftItems.error && (leftItems.data || []).length > 0 && removedLines.length && sourceRow.data) {
    const src = sourceRow.data as Record<string, unknown>
    const linesTotal = Number(removedLines.reduce((sum, item) => sum + Number(item.line.unit_price || 0) * item.quantity, 0).toFixed(2))
    const now = new Date().toISOString()
    const split = await supabase.from('orders').insert({
      restaurant_id: src.restaurant_id, branch_id: src.branch_id, business_day_id: src.business_day_id,
      order_type: src.order_type, status: 'cancelled', device_id: src.device_id,
      table_id: src.table_id, customer_name: src.customer_name, customer_phone: src.customer_phone, customer_address: src.customer_address,
      subtotal: linesTotal, total: linesTotal, paid_amount: 0, discount: 0, service_amount: 0, tax_amount: 0, delivery_fee: 0,
      cancel_reason: 'أصناف ملغية من أوردر SH' + String(src.invoice_number ?? ''), cancelled_at: now, updated_at: now
    }).select('id').single()
    if (!split.error && split.data?.id) {
      const copied = removedLines.map((item, index) => ({
        order_id: split.data.id, product_id: item.line.product_id, variant_id: item.line.variant_id || null,
        product_name: item.line.product_name, variant_name: item.line.variant_name || null,
        quantity: item.quantity, unit_price: Number(item.line.unit_price || 0),
        line_total: Number((Number(item.line.unit_price || 0) * item.quantity).toFixed(2)),
        notes: item.line.notes || null, sort_order: index
      }))
      await supabase.from('order_items').insert(copied)
    }
  }
  const outcome = await recalcOrderTotals(orderId)
  if (!outcome.error) clearReleased(orderId)
  return outcome
}

export async function cancelOrderNow(orderId: string, prepared: boolean, reason: string): Promise<ActionResult> {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const orderRow = await supabase.from('orders').select('table_id,delivery_driver_received,status').eq('id', orderId).maybeSingle()
  if (orderRow.error) return { error: describeDbError(orderRow.error, 'تعذر قراءة الأوردر.') }
  if (!orderRow.data) return { error: staleOrderMessage }
  if (orderRow.data.status !== 'open') return { error: staleOrderMessage }
  const tableId = orderRow.data?.table_id || null
  // أوردر دليفري خرج مع الطيار: الأكل اتعمل وساب المحل، فالخامات مش بترجع للمخزن مهما كان اختيار اتحضر.
  const driverTookIt = Boolean(orderRow.data?.delivery_driver_received)
  // المخزن مقفول: الأوردر ماخصمش خامات وقت البيع، فإلغاؤه مابيلمسش المخزن.
  if (!prepared && !driverTookIt && screenEnabled('inventory')) {
    const lines = await supabase.from('order_items').select('id,quantity').eq('order_id', orderId)
    if (lines.error) return { error: 'تعذر قراءة أصناف الأوردر: ' + describeDbError(lines.error, 'تعذر تنفيذ العملية') }
    for (const line of lines.data || []) {
      const quantity = Number(line.quantity || 0)
      if (quantity <= 0) continue
      const key = releaseKey(orderId, line.id, quantity)
      if (releasedLines.has(key)) continue
      const released = await supabase.rpc('release_order_item_stock', { p_order_item_id: line.id, p_removed_qty: quantity, p_original_qty: quantity })
      if (released.error) return { error: 'تعذر إرجاع خامات الأصناف للمخزن: ' + describeDbError(released.error, 'تعذر تنفيذ العملية') + ' — الأوردر لسه مفتوح، راجع الخامات وجرب تاني.' }
      releasedLines.add(key)
    }
  }
  // جلسة الواي فاي بتتقفل مع الأوردر: من غير كده تفضل بتحسب على العميل والطاولة تفضل مشغولة.
  // الجلسة المتوقفة مؤقتًا بتتقفل عند لحظة الإيقاف، فالوقت اللي كانت واقفة فيه مايتحسبش.
  const endedAt = new Date().toISOString()
  const wifiRows = await supabase.from('wifi_sessions').select('id,status,paused_at').eq('order_id', orderId)
  if (wifiRows.error) return { error: 'تعذر قراءة جلسات الواي فاي قبل الإلغاء: ' + describeDbError(wifiRows.error, 'تعذر تنفيذ العملية') }
  for (const row of (wifiRows.data || []) as { id: string; status: string; paused_at?: string | null }[]) {
    if (!WIFI_ACTIVE_STATUSES.includes(row.status)) continue
    const closed = await supabase.from('wifi_sessions')
      .update({ status: 'stopped', ended_at: wifiSessionCutoff(row, Date.now()), charged_amount: 0, paused_at: null })
      .eq('id', row.id)
      .eq('status', row.status)
    if (closed.error) return { error: 'تعذر إيقاف جلسة الواي فاي قبل الإلغاء: ' + describeDbError(closed.error, 'تعذر تنفيذ العملية') }
  }
  // بنقفل جلسات الأوردر ده بس، أو جلسة على نفس الطاولة لسه مش مربوطة بأوردر.
  if (tableId) {
    const looseRows = await supabase.from('wifi_sessions').select('id,status,paused_at').eq('table_id', tableId).is('order_id', null)
    if (looseRows.error) return { error: 'تعذر قراءة جلسات الواي فاي قبل الإلغاء: ' + describeDbError(looseRows.error, 'تعذر تنفيذ العملية') }
    for (const row of (looseRows.data || []) as { id: string; status: string; paused_at?: string | null }[]) {
      if (!WIFI_ACTIVE_STATUSES.includes(row.status)) continue
      const closed = await supabase.from('wifi_sessions')
        .update({ status: 'stopped', ended_at: wifiSessionCutoff(row, Date.now()), charged_amount: 0, paused_at: null })
        .eq('id', row.id)
        .eq('status', row.status)
      if (closed.error) return { error: 'تعذر إيقاف جلسة الواي فاي قبل الإلغاء: ' + describeDbError(closed.error, 'تعذر تنفيذ العملية') }
    }
  }
  const result = await supabase.from('orders').update({ status: 'cancelled', wifi_amount: 0, cancel_requested_at: null, cancel_reason: reason.trim() || null, cancelled_by_user_id: await currentUserId(), cancelled_at: endedAt, updated_at: endedAt }).eq('id', orderId)
  if (result.error) return { error: describeDbError(result.error, 'تعذر إلغاء الأوردر.') }
  clearReleased(orderId)
  return {}
}

export async function transferOrderLines(sourceOrderId: string, destinationOrderId: string, rows: QueuedLine[]): Promise<ActionResult> {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const sourceState = await readOpenOrder(sourceOrderId)
  if (sourceState.error) return { error: sourceState.error }
  // بنقرا الأوردر اللي هينقل إليه من جديد، لأنه ممكن يكون اتقفل أو اتلغى بعد ما النافذة اتفتحت.
  const destination = await supabase.from('orders').select('id,status,kds_completed_at').eq('id', destinationOrderId).maybeSingle()
  if (destination.error) return { error: describeDbError(destination.error, 'تعذر قراءة الأوردر اللي بتنقل إليه.') }
  if (!destination.data) return { error: 'الأوردر اللي بتنقل إليه مش موجود.' }
  if (destination.data.status === 'cancelled' || destination.data.status === 'paid' || destination.data.kds_completed_at) {
    return { error: 'الأوردر اللي بتنقل إليه مقفول أو ملغي. اقفل النافذة واختار أوردر مفتوح.' }
  }
  for (const row of rows) {
    // سطر الواي فاي مرتبط بجلسة على الطاولة، فنقله لأوردر تاني بيفصل الجلسة عن فاتورتها.
    if (row.line.wifi_session_id) return { error: wifiLineLockMessage }
    // الكمية الحالية للصنف في الأوردر الأصلي، مفيش نقل أكتر منها.
    const fresh = await supabase.from('order_items').select('id,quantity').eq('id', row.line.id).maybeSingle()
    if (fresh.error) return { error: describeDbError(fresh.error, 'تعذر قراءة كمية الصنف.') }
    if (!fresh.data) return { error: 'الصنف اتشال من الأوردر خلاص. اقفل النافذة وافتحها تاني.' }
    const currentQuantity = Number(fresh.data.quantity || 0)
    const quantity = Math.min(row.quantity, currentQuantity)
    if (quantity <= 0) return { error: 'كمية الصنف بقت صفر. اقفل النافذة وافتحها تاني.' }
    const lineTotal = Number((quantity * row.line.unit_price).toFixed(2))
    const status = row.line.kds_status || 'pending'
    // الصنف اللي لسه بيتحضر لازم يفضل ظاهر في المطبخ عشان يتعمل، فبننقل بارتشن القسم معاه.
    // أما اللي خلص خلاص (جاهز أو اتسلم) فبينزل من غير بارتشن عشان مايرجعش يتعمل تاني.
    const keepPartition = (status === 'pending' || status === 'preparing') && row.line.kds_partition_id
    const inserted = await supabase.from('order_items').insert({
      order_id: destinationOrderId,
      product_id: row.line.product_id || null, variant_id: row.line.variant_id || null,
      product_name: row.line.product_name, variant_name: row.line.variant_name || null,
      quantity, unit_price: row.line.unit_price, line_total: lineTotal,
      service_rate: Number(row.line.service_rate || 0), service_amount: Number((lineTotal * Number(row.line.service_rate || 0) / 100).toFixed(2)),
      tax_rate: Number(row.line.tax_rate || 0), tax_amount: Number((lineTotal * Number(row.line.tax_rate || 0) / 100).toFixed(2)),
      printer_id: row.line.printer_id || null, notes: row.line.notes || null,
      kds_status: status,
      ...(keepPartition ? { kds_partition_id: keepPartition } : {})
    }).select('id').single()
    if (inserted.error) return { error: describeDbError(inserted.error, 'تعذر إضافة الصنف للأوردر التاني.') }
    const insertedId = inserted.data?.id
    const remaining = Number((currentQuantity - quantity).toFixed(3))
    const sourceChange = remaining === 0
      ? await supabase.from('order_items').delete().eq('id', row.line.id)
      : await supabase.from('order_items').update({
          quantity: remaining,
          line_total: Number((remaining * row.line.unit_price).toFixed(2)),
          service_amount: Number((remaining * row.line.unit_price * Number(row.line.service_rate || 0) / 100).toFixed(2)),
          tax_amount: Number((remaining * row.line.unit_price * Number(row.line.tax_rate || 0) / 100).toFixed(2))
        }).eq('id', row.line.id)
    if (sourceChange.error) {
      // النقل اتلغى: بنشيل السطر اللي اتضاف في الأوردر التاني عشان مايفضلش صنف مكرر.
      if (insertedId) await supabase.from('order_items').delete().eq('id', insertedId)
      return { error: 'تعذر تعديل الأوردر الأصلي فاتلغى النقل: ' + describeDbError(sourceChange.error, 'تعذر تنفيذ العملية') }
    }
  }
  const sourceResult = await recalcOrderTotals(sourceOrderId)
  if (sourceResult.error) return sourceResult
  clearReleased(sourceOrderId)
  const destinationResult = await recalcOrderTotals(destinationOrderId)
  if (destinationResult.error) return destinationResult
  return sourceResult.notice ? { notice: sourceResult.notice } : {}
}

type LinesDialogProps = {
  mode: 'transfer' | 'delete'
  invoiceLabel: string
  items: ActionLine[]
  destinations?: Destination[]
  /** نقل الأصناف: الوجهة بتتختار من شاشة الطاولات بعد الضغط، مش من قايمة أوردرات. */
  pickTable?: boolean
  busy: boolean
  error?: string
  onClose: () => void
  onConfirm: (rows: QueuedLine[], destinationId: string) => void
  onRefresh?: () => void | Promise<void>
}

export function OrderLinesDialog({ mode, invoiceLabel, items, destinations = [], pickTable = false, busy, error, onClose, onConfirm, onRefresh }: LinesDialogProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [queued, setQueued] = useState<QueuedLine[]>([])
  const [destinationId, setDestinationId] = useState('')
  const [localError, setLocalError] = useState('')
  const isDelete = mode === 'delete'
  const refreshRef = useRef(onRefresh)
  refreshRef.current = onRefresh

  // النافذة بتقرا الأصناف من جديد وهي مفتوحة، عشان الأرقام ماتبقاش قديمة.
  useEffect(() => {
    if (!refreshRef.current) return
    const timer = window.setInterval(() => { void refreshRef.current?.() }, 5000)
    return () => window.clearInterval(timer)
  }, [])

  // أي كمية في القائمة بتتقص على الكمية الحقيقية الحالية، والسطر اللي اتشال بيتشال من القائمة.
  useEffect(() => {
    setQueued(old => old.map(row => {
      const fresh = items.find(line => line.id === row.line.id)
      if (!fresh) return null
      return { ...row, line: fresh, quantity: Math.min(row.quantity, fresh.quantity) }
    }).filter((row): row is QueuedLine => Boolean(row)))
  }, [items])

  const queue = (line: ActionLine) => {
    const quantity = Number(quantities[line.id] || 0)
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > line.quantity) { setLocalError('الكمية غير صحيحة أو أكبر من كمية الصنف'); return }
    setQueued(old => [...old.filter(row => row.line.id !== line.id), { line, quantity, prepared: madeStatuses.includes(line.kds_status || '') }])
    setQuantities(old => ({ ...old, [line.id]: '' }))
    setLocalError('')
  }

  const submit = () => {
    if (!queued.length) { setLocalError(isDelete ? 'اختار الأصناف والكميات اللي عايز تحذفها الأول.' : 'اختار الأصناف والكميات اللي عايز تنقلها الأول.'); return }
    if (!isDelete && !pickTable && !destinationId) { setLocalError('اختار الأوردر اللي هتنقل إليه الأصناف.'); return }
    setLocalError('')
    onConfirm(queued, destinationId)
  }

  return <div className="pos-dialog-backdrop" role="presentation">
    <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true">
      <h2>{isDelete ? 'حذف أصناف من الأوردر' : 'نقل أصناف من الأوردر'}</h2>
      <p className="payment-dialog-invoice">{invoiceLabel}</p>
      <div className="item-action-columns">
        <div className="item-action-list"><b>أصناف الأوردر والكميات</b>
          {items.filter(line => !queued.some(row => row.line.id === line.id)).map(line => <div className="item-action-line" key={line.id}>
            <div><strong>{line.variant_name ? line.product_name + ' - ' + line.variant_name : line.product_name}</strong><small>{isDelete ? 'الكمية المتاحة للحذف' : 'الكمية المتاحة للنقل'}: {line.quantity} · السعر: {money(line.unit_price)} · {kdsStatusLabel(line.kds_status)}</small></div>
            <input type="text" inputMode="decimal" value={quantities[line.id] || ''} onChange={e => setQuantities(old => ({ ...old, [line.id]: normalizeAmountInput(e.target.value) }))} placeholder="الكمية" disabled={busy}/>
            <button onClick={() => queue(line)} disabled={busy}><Plus size={12}/> إضافة</button>
          </div>)}
          {!items.length && <small>مفيش أصناف متاحة في الأوردر ده.</small>}
        </div>
        <div className="item-action-list"><b>الأصناف المحددة {isDelete ? 'للحذف' : 'للنقل'}</b>
          {queued.map(row => <div className="queued-item-line" key={row.line.id}>
            {isDelete && <label className="queued-item-prepared" title="لو الصنف اتحضر في المطبخ خلاص، خاماته متترجعش للمخزن"><input type="checkbox" checked={row.prepared} disabled={busy} onChange={e => setQueued(old => old.map(x => x.line.id === row.line.id ? { ...x, prepared: e.target.checked } : x))}/> اتحضر</label>}
            <span>{(row.line.variant_name ? row.line.product_name + ' - ' + row.line.variant_name : row.line.product_name)} × {row.quantity}</span>
            <button onClick={() => setQueued(old => old.filter(x => x.line.id !== row.line.id))} disabled={busy}>إزالة</button>
          </div>)}
          {!queued.length && <small>لم يتم اختيار أصناف بعد</small>}
        </div>
      </div>
      {isDelete && <small className="item-action-hint">اللي عليه علامة «اتحضر» خاماته متترجعش للمخزن لأنه اتعمل خلاص، واللي من غير علامة كميته ترجع للمخزن.</small>}
      {!isDelete && pickTable && <small className="item-action-hint">بعد ما تختار الأصناف والكميات، هتفتح شاشة فيها كل طاولات المحل: المشغولة والفلضية، وتختار منها.</small>}
      {!isDelete && !pickTable && <label className="item-action-destination">الأوردر اللي هتنقل إليه<select value={destinationId} onChange={e => setDestinationId(e.target.value)} disabled={busy}><option value="">اختار الأوردر</option>{destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.label}</option>)}</select></label>}
      {(localError || error) && <p className="dining-pos-error">{localError || error}</p>}
      <div className="pos-dialog-actions">
        <button onClick={onClose} disabled={busy}>إلغاء</button>
        <button className="primary-btn" onClick={submit} disabled={busy}>{busy ? 'جارٍ التنفيذ...' : isDelete ? 'حذف المحدد' : 'نقل المحدد'}</button>
      </div>
    </section>
  </div>
}

type CancelDialogProps = {
  invoiceLabel: string
  items: ActionLine[]
  driverReceived?: boolean
  busy: boolean
  error?: string
  onClose: () => void
  onConfirm: (prepared: boolean, reason: string) => void
}

export function CancelOrderDialog({ invoiceLabel, items, driverReceived = false, busy, error, onClose, onConfirm }: CancelDialogProps) {
  const [prepared, setPrepared] = useState(false)
  const [touched, setTouched] = useState(false)
  const [reason, setReason] = useState('')
  // الأصناف اللي بقت جاهزة أو اتسلمت في المطبخ معناها إن الأكل اتعمل، فالحقل بيتفتح عليها لوحده.
  useEffect(() => {
    if (touched) return
    if (items.some(line => madeStatuses.includes(line.kds_status || ''))) setPrepared(true)
  }, [items, touched])
  return <div className="pos-dialog-backdrop" role="presentation">
    <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true">
      <h2>إلغاء الأوردر</h2>
      <p className="payment-dialog-invoice">{invoiceLabel}</p>
      {items.length > 0 && <div className="cancel-lines-list">
        {items.map(line => <div className="cancel-lines-row" key={line.id}>
          <span>{line.variant_name ? line.product_name + ' - ' + line.variant_name : line.product_name} × {line.quantity}</span>
          <small className={madeStatuses.includes(line.kds_status || '') ? 'cancel-line-made' : ''}>{kdsStatusLabel(line.kds_status)}</small>
        </div>)}
      </div>}
      <label className="cancel-prepared-field"><input type="checkbox" checked={driverReceived ? true : prepared} disabled={busy || driverReceived} onChange={e => { setTouched(true); setPrepared(e.target.checked) }}/> الأصناف اتحضرت في المطبخ</label>
      {driverReceived
        ? <p className="cancel-review-help">الأوردر ده خرج مع الطيار خلاص، فالأكل اتعمل وساب المحل: الخامات مش هترجع للمخزن، والكوميشن بيفضل محسوب للطيار.</p>
        : <p className="cancel-review-help">{prepared ? 'الأوردر هيتلغي، وخامات الأصناف هتفضل متخصومة من المخزن لأنها اتعملت خلاص.' : 'الأوردر هيتلغي، وكل خامات الأصناف هترجع للمخزن.'}</p>}
      <label className="cancel-reason-field">سبب الإلغاء (اختياري)<input type="text" autoFocus value={reason} disabled={busy} onChange={e => setReason(e.target.value)} placeholder="اكتب سبب الإلغاء"/></label>
      {error && <p className="dining-pos-error">{error}</p>}
      <div className="pos-dialog-actions">
        <button onClick={onClose} disabled={busy}>رجوع</button>
        <button className="primary-btn" onClick={() => onConfirm(prepared, reason)} disabled={busy}>{busy ? 'جارٍ الإلغاء...' : 'تأكيد إلغاء الأوردر'}</button>
      </div>
    </section>
  </div>
}
