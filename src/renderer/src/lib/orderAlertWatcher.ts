// تنبيه الطلبات الجاية من منيو QR من أي شاشة، وعلى كل طلب جديد فعلاً.
//
// الطلب بيوصل البرنامج من طريقين مختلفين، والتنبيه لازم يغطيهم الاتنين:
//   • الجهاز الرئيسي: بيسأل اللوحة كل ثانية/3 ثواني (startMenuOrderPoll) وهي اللي
//     بترجّع الطلب. ده الطريق اللي شاشة الطاولات بتعرض منه الطلب، ومابيعديش على
//     طابور الأجهزة خالص لما الرئيسي هو الجهاز المسؤول الوحيد.
//   • أي جهاز: طابور device_menu_orders اللي الرئيسي بيسجّل فيه الطلبات للأجهزة
//     المسؤولة (startDeviceMenuInboxPoll).
// عشان كده التنبيه بقى دالة واحدة (noteMenuOrderArrived) بينادي عليها الاتنين،
// وعلامة «شفت» بتتحفظ على الجهاز بنفس المعرّف، فمفيش تنبيه مكرر لنفس الطلب.
import { startDeviceMenuInboxPoll, type DeviceMenuOrderRow } from './menuOrderInbox'
import { peekMenuOrders } from './menuOrders'
import { peekTableOrders } from './tableOrders'
import { isMainDevice } from './deviceRole'
import { playOrderAlert, readOrderTone } from './orderAlert'

const SEEN_KEY = 'egsoft.orderAlert.seen'
const STATUS_KEY = 'egsoft.orderAlert.status'
const MAX_SEEN = 200

type SeenState = { deviceId: string; ids: string[] }
export type OrderAlertStatus = {
  deviceId: string
  lastPollAt: string
  unseenTotal: number
  lastFiredAt: string
  lastOrderNumber: number
  pollCount: number
  seenCount: number
  // طلبات وصلت من سؤال اللوحة (الجهاز الرئيسي) - الطريق اللي كان التنبيه أعمى عنه.
  boardOrders: number
  // آخر تنبيه: جه منين (اللوحة ولا الطابور)، والصوت اشتغل ولا لأ وليه.
  lastRingSource: string
  lastSound: string
  // طريقة متابعة اللوحة: peek (الدالة موجودة) أو claim (مش موجودة فبناخد ونرجّع).
  peekMode: string
  // عدد الطلبات المستنية قرار دلوقتي (منيو + طاولات)، والتكرار شغال ولا لأ.
  waiting: number
  repeating: boolean
}

const readSeen = (deviceId: string): Set<string> => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SEEN_KEY) || 'null') as SeenState | null
    if (!raw || raw.deviceId !== deviceId) return new Set()
    return new Set(raw.ids)
  } catch { return new Set() }
}
const writeSeen = (deviceId: string, seen: Set<string>) => {
  try {
    const ids = [...seen].slice(-MAX_SEEN)
    window.localStorage.setItem(SEEN_KEY, JSON.stringify({ deviceId, ids } satisfies SeenState))
  } catch { /* التخزين مقفول: نشتغل بالذاكرة */ }
}

const status: OrderAlertStatus = { deviceId: '', lastPollAt: '', unseenTotal: 0, lastFiredAt: '', lastOrderNumber: 0, pollCount: 0, seenCount: 0, boardOrders: 0, lastRingSource: '', lastSound: '', peekMode: '', waiting: 0, repeating: false }
const writeStatus = () => {
  try { window.localStorage.setItem(STATUS_KEY, JSON.stringify(status)) } catch { /* مش مشكلة */ }
}
export const orderAlertStatus = (): OrderAlertStatus => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STATUS_KEY) || 'null') as OrderAlertStatus | null
    if (saved && (!status.lastPollAt || String(saved.lastPollAt) > String(status.lastPollAt))) {
      return { ...saved, boardOrders: Number(saved.boardOrders || 0), lastRingSource: String(saved.lastRingSource || ''), lastSound: String(saved.lastSound || ''), peekMode: String(saved.peekMode || ''), waiting: Number(saved.waiting || 0), repeating: Boolean(saved.repeating) }
    }
  } catch { /* نرجع اللي في الذاكرة */ }
  return status
}

// علامة «شفت» في الذاكرة، مربوطة بمعرّف الجهاز اللي المشغّل شغال عليه.
let seenIds: Set<string> | null = null
let seenFor = ''
const seenSet = (deviceId: string): Set<string> => {
  if (seenIds && seenFor === deviceId) return seenIds
  seenFor = deviceId
  seenIds = readSeen(deviceId)
  status.seenCount = seenIds.size
  return seenIds
}

type ArrivedOrder = { id?: string; order_number?: number }
type OrderAlertBridge = { orderAlert?: (payload: { title: string; body: string; tone?: string; source?: string }) => Promise<{ ok: boolean; detail?: string; message?: string }> }

const ring = (order: ArrivedOrder, source: 'board' | 'queue' | 'repeat') => {
  const number = Number(order?.order_number || 0)
  lastRingAt = Date.now()
  status.lastFiredAt = new Date().toISOString()
  status.lastOrderNumber = number
  status.lastRingSource = source
  status.lastSound = 'بيجرّب…'
  window.dispatchEvent(new CustomEvent('egsoft:menu-order-arrived', { detail: order }))
  // الصوت من ويندوز (WAV + SoundPlayer) من العملية الرئيسية؛ ولو الجسر مش موجود
  // (نسخة الويب) النغمة جوه الصفحة. بنسجّل النتيجة في الحالة عشان شاشة الإعدادات
  // تقول الصوت اشتغل ولا لأ وليه، بدل ما نفضل نخمّن.
  const bridge = (window as unknown as { egsoft?: OrderAlertBridge }).egsoft
  const tone = readOrderTone()
  if (bridge?.orderAlert) {
    void bridge.orderAlert({ title: 'طلب جديد' + (number ? ' رقم ' + number : ''), body: 'طلب جديد من منيو QR', tone, source })
      .then(result => {
        status.lastSound = result?.ok ? 'اتشغّل' : 'فشل: ' + String(result?.detail || result?.message || 'من غير سبب')
        writeStatus()
        if (!result?.ok) void playOrderAlert(tone)
      })
      .catch(error => {
        status.lastSound = 'فشل: ' + (error instanceof Error ? error.message : String(error))
        writeStatus()
        void playOrderAlert(tone)
      })
  } else {
    status.lastSound = 'من غير جسر ويندوز (النغمة جوه الصفحة)'
    void playOrderAlert(tone)
  }
  writeStatus()
}

// أي طلب منيو وصل البرنامج - من اللوحة أو من طابور الأجهزة. بينبّه مرة واحدة بس
// لكل طلب، مهما اتقرا تاني ومهما وصل من الطريقين مع بعض.
export const noteMenuOrderArrived = (order: ArrivedOrder | null | undefined, source: 'board' | 'queue'): void => {
  const key = String(order?.id || '')
  if (source === 'board') status.boardOrders += 1
  if (!key) { writeStatus(); return }
  const deviceId = status.deviceId || seenFor || 'unknown'
  const seen = seenSet(deviceId)
  if (seen.has(key)) { writeStatus(); return }
  seen.add(key)
  writeSeen(deviceId, seen)
  status.seenCount = seen.size
  status.unseenTotal += 1
  ring(order as ArrivedOrder, source)
  writeStatus()
}

const orderNumberOf = (row: DeviceMenuOrderRow): number => Number((row as unknown as { order?: { order_number?: number } })?.order?.order_number || 0)

// التنبيه بيفضل يعيد نفس النغمة كل شوية طول ما فيه طلب مستني قرار، وبيقف أول ما
// مفيش طلب مستني (الكاشير قبل أو رفض، أو الطلب خلص وقته). الفاصل ثواني قليلة
// عشان اللي بعيد يسمع، ومش أسرع من كده عشان ما يبقاش إزعاج.
const REPEAT_EVERY_MS = 8000
let lastRingAt = 0
let waitingNow = 0
let repeatTimer = 0

export const startOrderAlertWatcher = (deviceId: string): (() => void) => {
  if (!String(deviceId || '').trim()) return () => {}
  status.deviceId = deviceId
  seenSet(deviceId)
  // بنكتب الحالة من أول لحظة، عشان شاشة الإعدادات تقول المشغّل شغال على الجهاز ده
  // حتى قبل ما يوصل أي طلب.
  writeStatus()
  const handleRows = (rows: DeviceMenuOrderRow[]) => {
    status.lastPollAt = new Date().toISOString()
    status.pollCount += 1
    const list = Array.isArray(rows) ? rows : []
    const seen = seenSet(deviceId)
    const unseen = list.filter(item => {
      const key = String(item.boardOrderId || '')
      return key && !seen.has(key)
    })
    for (const item of list) {
      const key = String(item.boardOrderId || '')
      if (key) seen.add(key)
    }
    writeSeen(deviceId, seen)
    status.seenCount = seen.size
    if (!unseen.length) { writeStatus(); return }
    // تنبيه واحد لكل دفعة، على آخر طلب وصل (نفس سلوك النسخة اللي قبل كده).
    status.unseenTotal += unseen.length
    const latest = unseen[unseen.length - 1]
    ring({ id: latest.boardOrderId, order_number: orderNumberOf(latest) }, 'queue')
    writeStatus()
  }
  const stop = startDeviceMenuInboxPoll(deviceId, () => { /* شاشة الطاولات بتعرض الطلب بنفسها */ }, handleRows)
  // الرئيسي كمان بيسأل اللوحة سؤال قراءة بس (من غير ما ياخد الطلب): الطلبات بتوصل
  // من شاشة الطاولات، ولو الكاشير واقف على شاشة تانية التنبيه كان بيسكت. كده بيرن
  // من أي شاشة، والطلب بيفضل مستني على اللوحة لحد ما حد ياخده.
  let peekTimer = 0
  let menuPending = 0
  let tablePending = 0
  const stopRepeat = () => {
    if (repeatTimer) { window.clearInterval(repeatTimer); repeatTimer = 0 }
    status.repeating = false
  }
  const startRepeat = () => {
    if (repeatTimer) return
    status.repeating = true
    repeatTimer = window.setInterval(() => {
      if (waitingNow <= 0) { stopRepeat(); writeStatus(); return }
      if (Date.now() - lastRingAt < REPEAT_EVERY_MS) return
      // نفس النغمة تاني، من غير ما نحسبها طلب جديد: الطلب لسه هو هو مستني قرار.
      ring({ id: 'waiting', order_number: status.lastOrderNumber }, 'repeat')
    }, 1000)
  }
  const refreshWaiting = () => {
    waitingNow = menuPending + tablePending
    status.waiting = waitingNow
    if (waitingNow > 0) startRepeat()
    else stopRepeat()
    writeStatus()
  }
  const stopPeek = () => { if (peekTimer) { window.clearInterval(peekTimer); peekTimer = 0 }; stopRepeat() }
  if (isMainDevice()) {
    const peek = async () => {
      const menu = await peekMenuOrders()
      status.peekMode = menu.mode
      menuPending = menu.ok ? menu.pending : 0
      if (menu.ok && menu.latestId) noteMenuOrderArrived({ id: menu.latestId }, 'board')
      // طلبات الصالة كمان: كانت بتوصل من غير رنة لأن البصّة كانت للمنيو بس.
      const table = await peekTableOrders()
      tablePending = table.ok ? table.pending : 0
      if (table.ok && table.latestId) noteMenuOrderArrived({ id: table.latestId }, 'board')
      refreshWaiting()
    }
    void peek()
    peekTimer = window.setInterval(() => { void peek() }, 3000)
  }
  return () => { stop(); stopPeek() }
}
