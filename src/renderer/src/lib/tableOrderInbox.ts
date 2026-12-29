import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { decideTableOrder, parseTableOrder, type TableOrder } from './tableOrders'

// طلب طاولة لصالة على جهاز مش الرئيسي:
//   • الرئيسي هو الوحيد اللي بيسأل اللوحة (الفرعي مالوش مفتاح رفع)، فلما الطلب يبقى
//     لصالة على جهاز تاني بيسجّله هنا للجهاز ده بدل ما يعرضه.
//   • الجهاز المسؤول بيقرا الطلب من الجدول ده، بيعرضه للكاشير، وبيقرر: قبل أو رفض.
//   • القرار بيتسجل هنا، والرئيسي بيوصّله للوحة (decide_table_order) وبيعيد المحاولة
//     لحد ما يوصل. الأوردر نفسه بيتحفظ في قاعدة البرنامج على الجهاز اللي قرر، زي أي أوردر.
// الجدول على قاعدة الجهاز الرئيسي، فكل الأجهزة شايفاه.

export type DeviceOrderRow = {
  boardOrderId: string
  deviceId: string
  order: TableOrder
  state: string
  createdAt: string
}

export type RelayRow = {
  boardOrderId: string
  accept: boolean
  invoiceNumber: number
  tableOpen: boolean | null
  refuseCode: string
  refuseReason: string
}

const POLL_MS = 3000
// القرار اللي مااتوصّلش بيتفضل في الجدول، لكن مش للأبد: بعد كده الطلب نفسه بقى قديم.
const KEEP_MINUTES = 30

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// الطلب بيتسجل للجهاز المسؤول مرة واحدة: لو الطلب اتحفظ قبل كده (الرئيسي بيسأل
// اللوحة كل 90 ثانية وهو لسه معلق) مابنكتبش فوق القرار اللي الجهاز خده.
export const handOffTableOrder = async (order: TableOrder, deviceId: string): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  if (!order?.id || !String(deviceId || '').trim()) return { ok: false, message: 'الطلب أو الجهاز مش محدد.' }
  try {
    const result = await supabase.from('device_table_orders').upsert({
      board_order_id: order.id,
      device_id: String(deviceId).trim(),
      payload: order,
      state: 'pending',
    }, { onConflict: 'board_order_id', ignoreDuplicates: true })
    if (result.error) return { ok: false, message: 'تعذر تحويل الطلب للجهاز المسؤول: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

const expired = (order: TableOrder) => {
  const at = Date.parse(text(order.expires_at))
  return Number.isFinite(at) && at < Date.now()
}

// طلبات الجهاز اللي لسه مستنية قرار. الطلبات اللي وقتها فات بتتشال من الطابور،
// لأن اللوحة كمان بتعتبرها خلصت والعميل بيشوف رسالة إن الوقت خلص.
export const readDeviceInbox = async (deviceId: string): Promise<DeviceOrderRow[]> => {
  if (!supabase || !String(deviceId || '').trim()) return []
  try {
    const result = await supabase.from('device_table_orders')
      .select('board_order_id,device_id,payload,state,created_at')
      .eq('device_id', String(deviceId).trim())
      .eq('state', 'pending')
      .order('created_at', { ascending: true })
      .limit(20)
    if (result.error) return []
    const rows: DeviceOrderRow[] = []
    const stale: string[] = []
    for (const raw of (result.data || []) as Record<string, unknown>[]) {
      const order = parseTableOrder(raw.payload)
      const id = text(raw.board_order_id)
      if (!order || !id) continue
      if (expired(order)) { stale.push(id); continue }
      rows.push({ boardOrderId: id, deviceId: text(raw.device_id), order, state: text(raw.state), createdAt: text(raw.created_at) })
    }
    if (stale.length) await supabase.from('device_table_orders').delete().in('board_order_id', stale)
    return rows
  } catch { return [] }
}

// قرار الجهاز: قبول (بعد ما الأوردر اتحفظ) أو رفض بكود معروف. القرار بيتسجل هنا
// والرئيسي هو اللي بيوصّله للوحة.
export const recordDeviceDecision = async (input: {
  boardOrderId: string
  accept: boolean
  invoiceNumber?: number
  tableOpen?: boolean | null
  refuseCode?: string
  refuseReason?: string
}): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  if (!input.boardOrderId) return { ok: false, message: 'الطلب مش محدد.' }
  try {
    const result = await supabase.from('device_table_orders').update({
      state: input.accept ? 'accepted' : 'refused',
      invoice_number: input.accept ? Math.round(num(input.invoiceNumber)) : null,
      table_open: typeof input.tableOpen === 'boolean' ? input.tableOpen : null,
      refuse_code: input.accept ? null : String(input.refuseCode || 'other'),
      refuse_reason: input.accept ? null : String(input.refuseReason || ''),
      decided_at: new Date().toISOString(),
      relay_error: null,
    }).eq('board_order_id', input.boardOrderId)
    if (result.error) return { ok: false, message: 'تعذر تسجيل القرار: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// «لاحقًا»: الطلب بيرجع للطابور، والرئيسي هيسجّله للجهاز تاني في الدورة الجاية.
export const dropDeviceOrder = async (boardOrderId: string): Promise<{ ok: boolean; message: string }> => {
  if (!supabase || !boardOrderId) return { ok: true, message: '' }
  try {
    const result = await supabase.from('device_table_orders').delete().eq('board_order_id', boardOrderId)
    if (result.error) return { ok: false, message: 'تعذر إرجاع الطلب للطابور: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// القرارات اللي لسه ما وصلتش للوحة: الرئيسي بس هو اللي بيوصّلها.
export const readDecisionsToRelay = async (): Promise<RelayRow[]> => {
  if (!supabase) return []
  try {
    const result = await supabase.from('device_table_orders')
      .select('board_order_id,state,invoice_number,table_open,refuse_code,refuse_reason')
      .in('state', ['accepted', 'refused'])
      .is('relayed_at', null)
      .order('decided_at', { ascending: true })
      .limit(10)
    if (result.error) return []
    return ((result.data || []) as Record<string, unknown>[]).map(row => ({
      boardOrderId: text(row.board_order_id),
      accept: text(row.state) === 'accepted',
      invoiceNumber: num(row.invoice_number),
      tableOpen: typeof row.table_open === 'boolean' ? row.table_open : null,
      refuseCode: text(row.refuse_code) || 'other',
      refuseReason: text(row.refuse_reason),
    })).filter(row => row.boardOrderId)
  } catch { return [] }
}

// الرد وصل للوحة (أو بقى مستحيل يوصل: الطلب اتقرر أو وقته فات) → الطلب بيتقفل.
export const markDecisionRelayed = async (boardOrderId: string, error = ''): Promise<void> => {
  if (!supabase || !boardOrderId) return
  try {
    await supabase.from('device_table_orders').update({
      state: 'done',
      relayed_at: new Date().toISOString(),
      relay_error: error ? String(error).slice(0, 300) : null,
    }).eq('board_order_id', boardOrderId)
  } catch { /* المحاولة الجاية هتعيد */ }
}

// الرسائل اللي معناها إن الرد مالوش لازمة خلاص: الطلب اتقرر أو وقته فات أو مش موجود.
export const decisionIsFinal = (message: string): boolean => /اتقرر خلاص|وقت الطلب فات|مش موجود/.test(String(message || ''))

// الطلبات القديمة بتتشال: قرار اتوصّل، أو طلب من ساعات ومحدش لمسه.
export const cleanupDeviceOrders = async (): Promise<void> => {
  if (!supabase) return
  try {
    const before = new Date(Date.now() - KEEP_MINUTES * 60_000).toISOString()
    await supabase.from('device_table_orders').delete().lt('created_at', before)
  } catch { /* التنضيف مش مستعجل */ }
}

// سؤال دوري لطابور الجهاز: كل 3 ثواني، وشغال والنافذة في الخلفية كمان — الطلب
// اللي بيتاخد هنا طلب عميل مستني، فما ينفعش يتأجل لحد ما حد يبص على البرنامج.
export const startDeviceInboxPoll = (deviceId: string, onOrder: (row: DeviceOrderRow) => void): (() => void) => {
  if (!String(deviceId || '').trim()) return () => {}
  let stopped = false
  let busy = false
  let timer = 0
  const schedule = (delay: number) => { window.clearTimeout(timer); timer = window.setTimeout(tick, delay) }
  const tick = async () => {
    if (stopped) return
    if (busy) { schedule(POLL_MS); return }
    busy = true
    try {
      const rows = await readDeviceInbox(deviceId)
      if (rows.length) onOrder(rows[0])
    } finally { busy = false }
    schedule(POLL_MS)
  }
  schedule(2000)
  return () => { stopped = true; window.clearTimeout(timer) }
}

// توصيل قرارات الأجهزة للوحة: على الجهاز الرئيسي بس، وبيشتغل من أي شاشة.
// المحاولة الفاشلة بتعيد لوحدها، والطلب اللي بقى مالوش لازمة بيتقفل من غير لف.
export const startDecisionRelay = (onError?: (message: string) => void): (() => void) => {
  let stopped = false
  let busy = false
  let timer = 0
  const RELAY_MS = 4000
  const schedule = (delay: number) => { window.clearTimeout(timer); timer = window.setTimeout(tick, delay) }
  const tick = async () => {
    if (stopped) return
    if (busy) { schedule(RELAY_MS); return }
    busy = true
    try {
      const rows = await readDecisionsToRelay()
      for (const row of rows) {
        const result = await decideTableOrder({
          orderId: row.boardOrderId,
          accept: row.accept,
          appOrderNo: row.accept ? String(row.invoiceNumber || '') : undefined,
          refuseCode: row.accept ? undefined : row.refuseCode,
          refuseReason: row.accept ? undefined : row.refuseReason,
          tableOpen: row.tableOpen === null ? undefined : row.tableOpen,
        })
        if (result.ok || decisionIsFinal(result.message)) { await markDecisionRelayed(row.boardOrderId, result.ok ? '' : result.message); continue }
        await supabase?.from('device_table_orders').update({ relay_error: String(result.message || 'تعذر إرسال القرار.').slice(0, 300) }).eq('board_order_id', row.boardOrderId)
        onError?.(result.message || '')
      }
      if (rows.length) await cleanupDeviceOrders()
    } finally { busy = false }
    schedule(RELAY_MS)
  }
  schedule(3000)
  return () => { stopped = true; window.clearTimeout(timer) }
}
