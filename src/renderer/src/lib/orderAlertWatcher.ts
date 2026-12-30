// تنبيه الطلبات الجاية من منيو QR من أي شاشة: الشاشة اللي قدام الكاشير مش شرط تكون
// شاشة الطاولات. الواتشر بيسأل طابور طلبات الجهاز كل شوية، وأول ما يوصل طلب جديد
// بينبّه بالنغمة المختارة — من غير ما ياخد الطلب ولا يقفله (القراءة بس).
import { startDeviceMenuInboxPoll } from './menuOrderInbox'
import { playOrderAlert, readOrderTone } from './orderAlert'

const alerted = new Set<string>()
const EVENT = 'egsoft:menu-order-arrived'

export const startOrderAlertWatcher = (deviceId: string): (() => void) => {
  if (!String(deviceId || '').trim()) return () => {}
  const stop = startDeviceMenuInboxPoll(deviceId, (row) => {
    const key = String(row.boardOrderId || '')
    // نفس الطلب بيتقرا أكتر من مرة لحد ما حد يستلمه: ننبّه عليه مرة واحدة بس.
    if (key && alerted.has(key)) return
    if (key) alerted.add(key)
    // الشاشة اللي مهتمة (الطاولات) بتسمع الحدث ده وتعرض الطلب؛ التنبيه نفسه بيحصل هنا.
    window.dispatchEvent(new CustomEvent(EVENT, { detail: row }))
    // التنبيه من العملية الرئيسية أولًا: بيرن والنافذة مصغّرة أو برنامج تاني قدامها.
    const bridge = (window as unknown as { egsoft?: { orderAlert?: (tone: string) => Promise<{ ok: boolean }> } }).egsoft
    const tone = readOrderTone()
    if (bridge?.orderAlert) void bridge.orderAlert(tone).then(result => { if (!result?.ok) void playOrderAlert(tone) })
    else void playOrderAlert(tone)
  })
  return () => { stop(); alerted.clear() }
}
