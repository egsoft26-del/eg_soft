// تنبيه الطلبات الجاية من منيو QR من أي شاشة، وعلى كل طلب جديد فعلاً:
//   • بيقرا طابور طلبات الجهاز ده كل ٣ ثواني (الجهاز اللي الطلب بينزل عليه بس).
//   • كل طلب لسه ما اتنبّهش عليه بينبّه عليه، مش أول صف في الرد بس.
//   • علامة «شفت» بتتحفظ على الجهاز، فالطلب اللي كان في الطابور قبل ما البرنامج يفتح
//     بينبّه عليه مرة واحدة، وإعادة تشغيل البرنامج ما بتعيدش تنبيه الطلبات القديمة.
import { startDeviceMenuInboxPoll, type DeviceMenuOrderRow } from './menuOrderInbox'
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

const status: OrderAlertStatus = { deviceId: '', lastPollAt: '', unseenTotal: 0, lastFiredAt: '', lastOrderNumber: 0, pollCount: 0, seenCount: 0 }
const writeStatus = () => {
  try { window.localStorage.setItem(STATUS_KEY, JSON.stringify(status)) } catch { /* مش مشكلة */ }
}
export const orderAlertStatus = (): OrderAlertStatus => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STATUS_KEY) || 'null') as OrderAlertStatus | null
    if (saved && (!status.lastPollAt || String(saved.lastPollAt) > String(status.lastPollAt))) return saved
  } catch { /* نرجع اللي في الذاكرة */ }
  return status
}

const orderNumberOf = (row: DeviceMenuOrderRow): number => Number((row as unknown as { order?: { order_number?: number } })?.order?.order_number || 0)

export const startOrderAlertWatcher = (deviceId: string): (() => void) => {
  if (!String(deviceId || '').trim()) return () => {}
  status.deviceId = deviceId
  const seen = readSeen(deviceId)
  status.seenCount = seen.size
  // بنكتب الحالة من أول لحظة، عشان شاشة الإعدادات تقول المشغّل شغال على الجهاز ده
  // حتى قبل ما يوصل أي طلب.
  writeStatus()
  const handleRows = (rows: DeviceMenuOrderRow[]) => {
    status.lastPollAt = new Date().toISOString()
    status.pollCount += 1
    const list = Array.isArray(rows) ? rows : []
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
    status.unseenTotal += unseen.length
    const latest = unseen[unseen.length - 1]
    status.lastFiredAt = new Date().toISOString()
    status.lastOrderNumber = orderNumberOf(latest)
    writeStatus()
    window.dispatchEvent(new CustomEvent('egsoft:menu-order-arrived', { detail: latest }))
    // الصوت من ويندوز (WAV + SoundPlayer) من العملية الرئيسية؛ ولو الجسر مش موجود
    // (نسخة الويب) النغمة جوه الصفحة.
    const bridge = (window as unknown as { egsoft?: { orderAlert?: (payload: { title: string; body: string; tone?: string }) => Promise<{ ok: boolean }> } }).egsoft
    const tone = readOrderTone()
    const number = status.lastOrderNumber
    if (bridge?.orderAlert) {
      void bridge.orderAlert({ title: 'طلب جديد' + (number ? ' رقم ' + number : ''), body: 'طلب جديد من منيو QR', tone })
        .then(result => { if (!result?.ok) void playOrderAlert(tone) })
    } else {
      void playOrderAlert(tone)
    }
  }
  const stop = startDeviceMenuInboxPoll(deviceId, () => { /* شاشة الطاولات بتعرض الطلب بنفسها */ }, handleRows)
  return () => { stop() }
}
