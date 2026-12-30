// تنبيه الطلبات الجاية من منيو QR من أي شاشة: الشاشة اللي قدام الكاشير مش شرط تكون
// شاشة الطاولات. الواتشر بيسأل طابور طلبات الجهاز كل شوية، وأول ما يوصل طلب جديد
// بينبّه بالنغمة المختارة — من غير ما ياخد الطلب ولا يقفله (القراءة بس).
import { startDeviceMenuInboxPoll } from './menuOrderInbox'
import { playOrderAlert, readOrderTone } from './orderAlert'

const alerted = new Set<string>()

// نص الإشعار: نوع الطلب ورقم الأوردر والطاولة لو موجودة، عشان الكاشير يعرف من غير ما يفتح.
const orderAlertSummary = (row: unknown): { title: string; body: string } => {
  const order = ((row as { order?: Record<string, unknown> })?.order || {}) as Record<string, unknown>
  const type = String(order.order_type || order.type || '')
  const label = type === 'delivery' ? 'توصيل' : type === 'takeaway' ? 'تيك أواي' : type === 'dine_in' ? 'صالة' : 'طلب'
  const number = String(order.order_number || order.number || '')
  const table = String(order.table_label || order.table_name || '')
  const total = Number(order.total || 0)
  const title = 'طلب ' + label + (number ? ' رقم ' + number : '')
  const parts: string[] = []
  if (table) parts.push('طاولة ' + table)
  if (total > 0) parts.push(total.toFixed(2) + ' ج.م')
  return { title, body: parts.join(' · ') || 'طلب جديد من منيو QR' }
}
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
    // التنبيه إشعار من ويندوز نفسه (بصوت ويندوز): بيرن والنافذة مصغّرة أو برنامج تاني
    // قدامها. لو الجسر مش موجود (نسخة الويب) بنشغّل النغمة محليًا كبديل.
    const bridge = (window as unknown as { egsoft?: { orderAlert?: (payload: { title: string; body: string; tone?: string }) => Promise<{ ok: boolean }> } }).egsoft
    const summary = orderAlertSummary(row)
    if (bridge?.orderAlert) void bridge.orderAlert({ ...summary, tone: readOrderTone() }).then(result => { if (!result?.ok) void playOrderAlert(readOrderTone()) })
    else void playOrderAlert(readOrderTone())
  })
  return () => { stop(); alerted.clear() }
}
