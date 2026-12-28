// ترخيص البرنامج: تاريخ البداية وتاريخ النهاية في قاعدة البيانات، والبرنامج بيقراه وبس.
// مفيش أي شاشة في البرنامج بتعدّل الترخيص: صاحب المحل بيحدده من ملف licence.bat اللي جنب
// البرنامج، والقاعدة نفسها هي اللي بترفض الأوردرات. اللي هنا للعرض بس: بنقول للكاشير إن
// الترخيص خلص، وبنمنع فتح شاشة طلب جديد لما القاعدة فعلاً بترفض.
//
// الأيام الباقية والانتهاء بيتحسبوا من تاريخ النهارده الحقيقي على الجهاز (بتوقيت القاهرة)
// في lib/licenceDates.ts، مش من يوم التشغيل ولا من الفترة المالية.
import { supabase } from './supabase'
import { currentDeviceId } from './deviceId'
import { licenceMessageFor, licenceStateFromRaw, UNKNOWN_LICENCE, type LicenceState } from './licenceDates'

export { LICENCE_ENDED_MESSAGE, UNKNOWN_LICENCE, licenceDaysLeft, licenceExpiredOn, licenceMessageFor, licenceStateFromRaw } from './licenceDates'
export type { LicenceState } from './licenceDates'

export const licenceMessage = (state: LicenceState = current) => licenceMessageFor(state)

let current: LicenceState = UNKNOWN_LICENCE
const listeners = new Set<(state: LicenceState) => void>()

const publish = (next: LicenceState) => {
  current = next
  for (const listener of Array.from(listeners)) { try { listener(next) } catch { /* شاشة اتقفلت */ } }
}

export const licenceState = () => current
export const licenceExpired = () => current.expired
// لما القاعدة فعلاً بترفض الأوردرات: الترخيص خلص ومفيش يوم تشغيل مفتوح من قبل الانتهاء.
// الترخيص ممكن يبقى منتهي والمحل لسه بيكمّل في يومه، وساعتها دي بتبقى false.
export const licenceBlocksOrders = () => current.blocksOrders

// أقل من الأيام دي يعني الترخيص قرب يخلص، والشريط والكارت بيلوّنوا نفسه.
export const LICENCE_WARN_DAYS = 7

// بنسأل الدالة اللي في القاعدة. أي فشل معناه «مش عارف»: الشاشة ما بتقفلش المحل،
// والقاعدة نفسها هي اللي بتمنع البيع في الآخر.
export const readLicence = async (): Promise<LicenceState> => {
  if (!supabase) return UNKNOWN_LICENCE
  // الترخيص بقى لكل جهاز: بنسأل عن ترخيص الجهاز اللي شغال عليه البرنامج دلوقتي.
  const device = await currentDeviceId()
  if (!device) return UNKNOWN_LICENCE
  try {
    const result = await supabase.rpc('licence_state', { p_device: device })
    if (result.error) return UNKNOWN_LICENCE
    const row = (Array.isArray(result.data) ? result.data[0] : result.data) as Parameters<typeof licenceStateFromRaw>[0]
    return licenceStateFromRaw(row)
  } catch { return UNKNOWN_LICENCE }
}

export const refreshLicence = async () => {
  const next = await readLicence()
  publish(next)
  return next
}

export const subscribeLicence = (listener: (state: LicenceState) => void) => {
  listeners.add(listener)
  listener(current)
  return () => { listeners.delete(listener) }
}

// بنقرا الحالة أول ما التطبيق يقوم، وبعدها كل دقيقة ولما النافذة ترجع للشغل،
// فلو صاحب المحل كتب تاريخ جديد من licence.bat الأوردرات بترجع تشتغل من غير ما حد يقفل البرنامج.
// الشريط وكارت الإدارة بيشتركوا في نفس القراءة: مؤقّت واحد بس مهما كان عدد الشاشات المفتوحة،
// وبيتوقف لما آخر شاشة تقفل.
let watchCount = 0
let stopWatch: (() => void) | null = null

export const startLicenceWatch = () => {
  if (!stopWatch) {
    void refreshLicence()
    const timer = window.setInterval(() => void refreshLicence(), 60 * 1000)
    const onWake = () => { void refreshLicence() }
    window.addEventListener('focus', onWake)
    document.addEventListener('visibilitychange', onWake)
    stopWatch = () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onWake)
      document.removeEventListener('visibilitychange', onWake)
      stopWatch = null
    }
  }
  watchCount += 1
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    watchCount -= 1
    if (watchCount <= 0 && stopWatch) stopWatch()
  }
}
