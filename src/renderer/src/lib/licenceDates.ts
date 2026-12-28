// حساب أيام الترخيص: من تاريخ النهارده الحقيقي على الجهاز (بتوقيت القاهرة)، مش من يوم
// التشغيل ولا من الفترة المالية. يوم التشغيل ممكن يتأخر يومين عن التاريخ الحقيقي، والترخيص
// مالوش علاقة بيه: أول يوم وآخر يوم بحددهم المورّد من licence.bat.
// الملف ده مافيهوش أي اتصال بقاعدة البيانات عشان الحساب يتختبر لوحده.

export type LicenceState = {
  known: boolean
  // installedOn و endsOn هما أول وآخر يوم في فترة الترخيص اللي حددها المورّد.
  installedOn: string
  endsOn: string
  // الأيام الباقية من التاريخ الحقيقي النهارده: صفر معناها النهارده آخر يوم، وسالب معناها عدّى.
  daysLeft: number
  expired: boolean
  // blocksOrders: الأوردرات هتترفض دلوقتي فعلاً. الترخيص ممكن يبقى منتهي والمحل لسه بيكمّل
  // في يوم التشغيل المفتوح، وساعتها دي بتبقى false.
  blocksOrders: boolean
}

export const UNKNOWN_LICENCE: LicenceState = { known: false, installedOn: '', endsOn: '', daysLeft: 0, expired: false, blocksOrders: false }

const dayNumber = (value: string) => {
  const parsed = Date.parse(String(value || '').slice(0, 10) + 'T00:00:00Z')
  return Number.isFinite(parsed) ? Math.round(parsed / 86400000) : NaN
}

// الأيام الباقية = آخر يوم - النهارده الحقيقي.
export const licenceDaysLeft = (endsOn: string, today: string) => {
  const end = dayNumber(endsOn)
  const now = dayNumber(today)
  return Number.isFinite(end) && Number.isFinite(now) ? end - now : NaN
}

export const licenceExpiredOn = (endsOn: string, today: string) => {
  const left = licenceDaysLeft(endsOn, today)
  return Number.isFinite(left) ? left < 0 : false
}

type RawLicence = {
  installed_on?: string
  ends_on?: string
  days_left?: number | string
  expired?: boolean
  today?: string
  blocks_orders?: boolean
}

// اللي جاي من دالة licence_state في القاعدة. القاعدة بترجع «النهارده» الحقيقي بتوقيت المحل،
// وبنحسب الأيام منه هنا كمان عشان الرقم اللي بيتعرض على الكاشير هو نفس الرقم اللي بيتحاسب عليه.
export const licenceStateFromRaw = (raw: RawLicence | null | undefined): LicenceState => {
  if (!raw || !raw.ends_on) return UNKNOWN_LICENCE
  const endsOn = String(raw.ends_on).slice(0, 10)
  const today = String(raw.today || '').slice(0, 10)
  const computed = licenceDaysLeft(endsOn, today)
  const fallbackDays = Number(raw.days_left)
  const daysLeft = Number.isFinite(computed) ? computed : Number.isFinite(fallbackDays) ? fallbackDays : 0
  const expired = Number.isFinite(computed) ? computed < 0 : raw.expired === true
  return {
    known: true,
    installedOn: String(raw.installed_on || '').slice(0, 10),
    endsOn,
    daysLeft,
    expired,
    // القاعدة هي اللي بتقول الأوردرات واقفة ولا لأ؛ ولو ماوصلش الحقل، المنتهي معناه واقفة.
    blocksOrders: typeof raw.blocks_orders === 'boolean' ? raw.blocks_orders : expired,
  }
}

// رسالة واحدة، مكتوبة هنا مرة واحدة، عشان كل الشاشات تقول نفس الكلام للكاشير.
export const LICENCE_ENDED_MESSAGE = 'انتهت صلاحية ترخيص البرنامج. المحل لازم يكلم المورّد لتجديد الترخيص.'

export const licenceMessageFor = (state: LicenceState) => {
  const since = state.endsOn ? ' (الترخيص كان لحد ' + state.endsOn + ')' : ''
  if (!state.expired) return LICENCE_ENDED_MESSAGE + since
  if (state.blocksOrders) return LICENCE_ENDED_MESSAGE + since + ' الأوردرات الجديدة موقوفة.'
  return LICENCE_ENDED_MESSAGE + since + ' الأوردرات شغالة لحد ما تقفل يوم التشغيل الحالي، وبعدها بتقف لحد التجديد.'
}
