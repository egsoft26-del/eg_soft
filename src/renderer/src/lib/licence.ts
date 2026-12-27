// ترخيص البرنامج: تاريخ النهاية في قاعدة البيانات، والبرنامج بيقراه وبس.
// مفيش أي شاشة في البرنامج بتعدّل الترخيص: صاحب المحل بيحدده من ملف licence.bat اللي جنب
// البرنامج، والقاعدة نفسها هي اللي بترفض الأوردرات بعد التاريخ. اللي هنا للعرض بس:
// بنقول للكاشير إن الترخيص خلص، وبنمنع فتح شاشة طلب جديد من غير ما نستنى رد القاعدة.
import { supabase } from './supabase'
import { currentDeviceId } from './deviceId'

export type LicenceState = {
  known: boolean
  // installedOn هو أول يوم في الفترة المالية، و endsOn آخر يوم فيها.
  installedOn: string
  endsOn: string
  daysLeft: number
  expired: boolean
}

const UNKNOWN: LicenceState = { known: false, installedOn: '', endsOn: '', daysLeft: 0, expired: false }

// رسالة واحدة، مكتوبة هنا مرة واحدة، عشان كل الشاشات تقول نفس الكلام للكاشير.
export const LICENCE_ENDED_MESSAGE = 'انتهت صلاحية ترخيص البرنامج، فالأوردرات موقوفة. المحل لازم يكلم المورّد لتجديد الترخيص.'
export const licenceMessage = (state: LicenceState = current) =>
  state.endsOn ? LICENCE_ENDED_MESSAGE + ' (الترخيص كان لحد ' + state.endsOn + ')' : LICENCE_ENDED_MESSAGE

let current: LicenceState = UNKNOWN
const listeners = new Set<(state: LicenceState) => void>()

const publish = (next: LicenceState) => {
  current = next
  for (const listener of Array.from(listeners)) { try { listener(next) } catch { /* شاشة اتقفلت */ } }
}

export const licenceState = () => current
export const licenceExpired = () => current.expired

// أقل من الأيام دي يعني الترخيص قرب يخلص، والشريط والكارت بيلوّنوا نفسه.
export const LICENCE_WARN_DAYS = 7

type RawState = { installed_on?: string; ends_on?: string; days_left?: number | string; expired?: boolean }

const parse = (raw: RawState | null): LicenceState => {
  if (!raw || !raw.ends_on) return UNKNOWN
  const daysLeft = Number(raw.days_left)
  return {
    known: true,
    installedOn: String(raw.installed_on || ''),
    endsOn: String(raw.ends_on || ''),
    daysLeft: Number.isFinite(daysLeft) ? daysLeft : 0,
    expired: raw.expired === true || (Number.isFinite(daysLeft) && daysLeft < 0),
  }
}

// بنسأل الدالة اللي في القاعدة. أي فشل معناه «مش عارف»: الشاشة ما بتقفلش المحل،
// والقاعدة نفسها هي اللي بتمنع البيع في الآخر.
export const readLicence = async (): Promise<LicenceState> => {
  if (!supabase) return UNKNOWN
  // الترخيص بقى لكل جهاز: بنسأل عن ترخيص الجهاز اللي شغال عليه البرنامج دلوقتي.
  const device = await currentDeviceId()
  if (!device) return UNKNOWN
  try {
    const result = await supabase.rpc('licence_state', { p_device: device })
    if (result.error) return UNKNOWN
    const row = (Array.isArray(result.data) ? result.data[0] : result.data) as RawState | null
    return parse(row)
  } catch { return UNKNOWN }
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
