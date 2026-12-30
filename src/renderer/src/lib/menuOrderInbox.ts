import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { decideMenuOrder, parseMenuOrder, type MenuOrder } from './menuOrders'

// طلب دليفري/تيك أواي لجهاز غير الرئيسي:
//   • الرئيسي هو الوحيد اللي بيسأل اللوحة (الفرعي مالوش مفتاح رفع)، فلما النوع ده
//     يبقى على جهاز تاني بيسجّله هنا للأجهزة المسؤولة بدل ما يعرضه.
//   • أكتر من جهاز يقدروا ياخدوا نفس النوع: الطلب بيظهر عليهم كلهم، وأول واحد يقرر
//     بيكسب. اللي بيقرر بيمسك الطلب الأول (claim) عشان التاني مايحفظش أوردر تاني،
//     والتاني بيشوف إن الطلب اتاخد على جهاز تاني وبيتقفل عنده.
//   • القرار بيتسجل هنا، والرئيسي بيوصّله للوحة (decide_menu_order) وبيعيد المحاولة
//     لحد ما يوصل. اللوحة نفسها بترفض قرار تاني على نفس الطلب، فالقرار بيوصل مرة واحدة.

export type DeviceMenuOrderRow = {
  boardOrderId: string
  order: MenuOrder
  state: string
  decidedBy: string
  createdAt: string
}

export type MenuRelayRow = {
  boardOrderId: string
  accept: boolean
  invoiceNumber: number
  readyMinutes: number
  refuseCode: string
  refuseReason: string
}

export type ClaimOutcome = 'claimed' | 'taken' | 'none'

const POLL_MS = 3000
const KEEP_MINUTES = 30
// مسك الطلب من جهاز ومحدش كمّله (الجهاز قفل أو الشبكة قطعت): بعد المدة دي جهاز تاني
// يقدر ياخده. الرئيسي هو اللي بيرجّعه للطابور في دورة التوصيل.
const CLAIM_STALE_MS = 90_000

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// الطلب بيتسجل للأجهزة المسؤولة مرة واحدة: لو اتحفظ قبل كده (الرئيسي بيسأل اللوحة
// كل 90 ثانية وهو لسه معلق) مابنكتبش فوق القرار اللي أي جهاز خده.
export const queueMenuOrder = async (order: MenuOrder, deviceIds: string[]): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  const devices = Array.from(new Set((deviceIds || []).map(id => String(id || '').trim()).filter(Boolean)))
  if (!order?.id || !devices.length) return { ok: false, message: 'الطلب أو الأجهزة مش محددة.' }
  try {
    const result = await supabase.from('device_menu_orders').upsert({
      board_order_id: order.id,
      device_ids: devices,
      payload: order,
      state: 'pending',
    }, { onConflict: 'board_order_id', ignoreDuplicates: true })
    if (result.error) return { ok: false, message: 'تعذر تحويل الطلب للأجهزة المسؤولة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

const expired = (order: MenuOrder) => {
  const at = Date.parse(text(order.expires_at))
  return Number.isFinite(at) && at < Date.now()
}

// طلبات الجهاز اللي لسه مستنية قرار: الجديدة، واللي هو نفسه ماسكها (لو الحفظ فشل
// وعايز يجرّب تاني). الطلب اللي وقته فات بيتشال من الطابور.
export const readDeviceMenuInbox = async (deviceId: string): Promise<DeviceMenuOrderRow[]> => {
  const id = String(deviceId || '').trim()
  if (!supabase || !id) return []
  try {
    const result = await supabase.from('device_menu_orders')
      .select('board_order_id,payload,state,decided_by,created_at')
      .in('state', ['pending', 'deciding'])
      .contains('device_ids', [id])
      .order('created_at', { ascending: true })
      .limit(20)
    if (result.error) return []
    const rows: DeviceMenuOrderRow[] = []
    const stale: string[] = []
    for (const raw of (result.data || []) as Record<string, unknown>[]) {
      const order = parseMenuOrder(raw.payload)
      const boardOrderId = text(raw.board_order_id)
      const state = text(raw.state)
      const decidedBy = text(raw.decided_by)
      if (!order || !boardOrderId) continue
      // جهاز تاني مسك الطلب: مابنعرضوش هنا، هو اللي هيقرر.
      if (state === 'deciding' && decidedBy && decidedBy !== id) continue
      if (expired(order)) { stale.push(boardOrderId); continue }
      rows.push({ boardOrderId, order, state, decidedBy, createdAt: text(raw.created_at) })
    }
    if (stale.length) await supabase.from('device_menu_orders').delete().in('board_order_id', stale)
    return rows
  } catch { return [] }
}

// مسك الطلب قبل الحفظ: لو جهاز تاني مسكه، مابنحفظش أوردر تاني.
// 'none' معناها إن الطلب مش متسجل هنا أصلاً (الرئيسي بيتعامل معاه من اللوحة على طول).
export const claimDeviceMenuOrder = async (boardOrderId: string, deviceId: string): Promise<ClaimOutcome> => {
  const id = String(deviceId || '').trim()
  if (!supabase || !boardOrderId || !id) return 'none'
  const claimed = { state: 'deciding', decided_by: id, decided_at: new Date().toISOString(), relay_error: null }
  try {
    const first = await supabase.from('device_menu_orders').update(claimed)
      .eq('board_order_id', boardOrderId).eq('state', 'pending').select('board_order_id')
    if (!first.error && (first.data || []).length) return 'claimed'
    // نفس الجهاز بيعيد المحاولة على مسكه هو (الحفظ فشل في المرة اللي فاتت).
    const mine = await supabase.from('device_menu_orders').update(claimed)
      .eq('board_order_id', boardOrderId).eq('state', 'deciding').eq('decided_by', id).select('board_order_id')
    if (!mine.error && (mine.data || []).length) return 'claimed'
    const exists = await supabase.from('device_menu_orders').select('board_order_id').eq('board_order_id', boardOrderId).maybeSingle()
    if (exists.error) return 'taken'
    return exists.data ? 'taken' : 'none'
  } catch { return 'taken' }
}

// قرار الجهاز: قبول (بعد ما الأوردر اتحفظ) أو رفض بكود معروف، ووقت الجاهزية مع القبول.
export const recordDeviceMenuDecision = async (input: {
  boardOrderId: string
  accept: boolean
  deviceId?: string
  invoiceNumber?: number
  readyMinutes?: number
  refuseCode?: string
  refuseReason?: string
}): Promise<{ ok: boolean; message: string }> => {
  if (!supabase || !input.boardOrderId) return { ok: false, message: 'الطلب مش محدد.' }
  try {
    const result = await supabase.from('device_menu_orders').update({
      state: input.accept ? 'accepted' : 'refused',
      decided_by: String(input.deviceId || '').trim() || null,
      invoice_number: input.accept ? Math.round(num(input.invoiceNumber)) : null,
      ready_minutes: input.accept ? Math.max(0, Math.round(num(input.readyMinutes))) : null,
      refuse_code: input.accept ? null : String(input.refuseCode || 'other'),
      refuse_reason: input.accept ? null : String(input.refuseReason || ''),
      decided_at: new Date().toISOString(),
      relay_error: null,
    }).eq('board_order_id', input.boardOrderId)
    if (result.error) return { ok: false, message: 'تعذر تسجيل القرار: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// «لاحقًا»: الطلب بيتشال من طابور الجهاز، والرئيسي هيسجّله تاني في الدورة الجاية.
export const dropDeviceMenuOrder = async (boardOrderId: string): Promise<{ ok: boolean; message: string }> => {
  if (!supabase || !boardOrderId) return { ok: true, message: '' }
  try {
    const result = await supabase.from('device_menu_orders').delete().eq('board_order_id', boardOrderId)
    if (result.error) return { ok: false, message: 'تعذر إرجاع الطلب للطابور: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// القرارات اللي لسه ما وصلتش للوحة: الرئيسي بس هو اللي بيوصّلها.
export const readMenuDecisionsToRelay = async (): Promise<MenuRelayRow[]> => {
  if (!supabase) return []
  try {
    const result = await supabase.from('device_menu_orders')
      .select('board_order_id,state,invoice_number,ready_minutes,refuse_code,refuse_reason')
      .in('state', ['accepted', 'refused'])
      .is('relayed_at', null)
      .order('decided_at', { ascending: true })
      .limit(10)
    if (result.error) return []
    return ((result.data || []) as Record<string, unknown>[]).map(row => ({
      boardOrderId: text(row.board_order_id),
      accept: text(row.state) === 'accepted',
      invoiceNumber: num(row.invoice_number),
      readyMinutes: num(row.ready_minutes),
      refuseCode: text(row.refuse_code) || 'other',
      refuseReason: text(row.refuse_reason),
    })).filter(row => row.boardOrderId)
  } catch { return [] }
}

export const markMenuDecisionRelayed = async (boardOrderId: string, error = ''): Promise<void> => {
  if (!supabase || !boardOrderId) return
  try {
    await supabase.from('device_menu_orders').update({
      state: 'done',
      relayed_at: new Date().toISOString(),
      relay_error: error ? String(error).slice(0, 300) : null,
    }).eq('board_order_id', boardOrderId)
  } catch { /* المحاولة الجاية هتعيد */ }
}

// مسك قديم محدش كمّله: الطلب بيرجع للطابور عشان جهاز تاني يقدر ياخده.
export const releaseStaleMenuClaims = async (): Promise<void> => {
  if (!supabase) return
  try {
    const before = new Date(Date.now() - CLAIM_STALE_MS).toISOString()
    await supabase.from('device_menu_orders').update({ state: 'pending', decided_by: null, decided_at: null })
      .eq('state', 'deciding').lt('decided_at', before)
  } catch { /* المحاولة الجاية هتعيد */ }
}

export const cleanupDeviceMenuOrders = async (): Promise<void> => {
  if (!supabase) return
  try {
    const before = new Date(Date.now() - KEEP_MINUTES * 60_000).toISOString()
    await supabase.from('device_menu_orders').delete().lt('created_at', before)
  } catch { /* التنضيف مش مستعجل */ }
}

// الرسائل اللي معناها إن الرد مالوش لازمة خلاص: الطلب اتقرر أو وقته فات أو مش موجود.
export const menuDecisionIsFinal = (message: string): boolean => /اتقرر خلاص|وقت الطلب فات|مش موجود/.test(String(message || ''))

// سؤال دوري لطابور طلبات المنيو على الجهاز: كل 3 ثواني.
export const startDeviceMenuInboxPoll = (deviceId: string, onOrder: (row: DeviceMenuOrderRow, rows: DeviceMenuOrderRow[]) => void, onPoll?: (rows: DeviceMenuOrderRow[]) => void): (() => void) => {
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
      const rows = await readDeviceMenuInbox(deviceId)
      // كل قراءة بتبلّغ عن نفسها حتى لو الطابور فاضي، عشان حالة التنبيه تبان في الشاشة.
      onPoll?.(rows)
      if (rows.length) onOrder(rows[0], rows)
    } finally { busy = false }
    schedule(POLL_MS)
  }
  schedule(2500)
  return () => { stopped = true; window.clearTimeout(timer) }
}

// توصيل قرارات الأجهزة للوحة: على الجهاز الرئيسي بس، ومن أي شاشة.
// المحاولة الفاشلة بتعيد لوحدها، والطلب اللي بقى مالوش لازمة بيتقفل من غير لف.
export const startMenuDecisionRelay = (onError?: (message: string) => void): (() => void) => {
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
      const rows = await readMenuDecisionsToRelay()
      for (const row of rows) {
        const result = await decideMenuOrder({
          orderId: row.boardOrderId,
          accept: row.accept,
          appOrderNo: row.accept ? String(row.invoiceNumber || '') : undefined,
          readyMinutes: row.accept ? row.readyMinutes : undefined,
          refuseCode: row.accept ? undefined : row.refuseCode,
          refuseReason: row.accept ? undefined : row.refuseReason,
        })
        if (result.ok || menuDecisionIsFinal(result.message)) { await markMenuDecisionRelayed(row.boardOrderId, result.ok ? '' : result.message); continue }
        await supabase?.from('device_menu_orders').update({ relay_error: String(result.message || 'تعذر إرسال القرار.').slice(0, 300) }).eq('board_order_id', row.boardOrderId)
        onError?.(result.message || '')
      }
      await releaseStaleMenuClaims()
      if (rows.length) await cleanupDeviceMenuOrders()
    } finally { busy = false }
    schedule(RELAY_MS)
  }
  schedule(3000)
  return () => { stopped = true; window.clearTimeout(timer) }
}

// توصيل قرار واحد على طول: الرئيسي بيستخدمها بعد ما هو نفسه يقرر طلبًا متسجل
// للجهاز، عشان العميل مايستناش دورة التوصيل.
export const relayMenuDecisionNow = async (boardOrderId: string): Promise<void> => {
  const rows = await readMenuDecisionsToRelay()
  const row = rows.find(item => item.boardOrderId === boardOrderId)
  if (!row) return
  const result = await decideMenuOrder({
    orderId: row.boardOrderId,
    accept: row.accept,
    appOrderNo: row.accept ? String(row.invoiceNumber || '') : undefined,
    readyMinutes: row.accept ? row.readyMinutes : undefined,
    refuseCode: row.accept ? undefined : row.refuseCode,
    refuseReason: row.accept ? undefined : row.refuseReason,
  })
  if (result.ok || menuDecisionIsFinal(result.message)) await markMenuDecisionRelayed(row.boardOrderId, result.ok ? '' : result.message)
}
