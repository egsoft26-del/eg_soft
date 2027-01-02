// يوم التشغيل في البرنامج تاريخ ميلادي كامل، مش رقم متسلسل:
// أول يوم بياخد تاريخ النهارده الحقيقي بتوقيت القاهرة، وكل إقفال بيزوّد يوم واحد بس.
// القواعد دي مكتوبة كمان في قاعدة البيانات (resources/backend/sql/07-business-day-date.sql)،
// واللي هنا للعرض والتحقق على الشاشة.
export const CAIRO_TIME_ZONE = 'Africa/Cairo'

// تاريخ بتوقيت القاهرة على شكل YYYY-MM-DD، نفس شكل عمود business_date.
export const cairoDate = (at: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const pick = (type: string) => parts.find(part => part.type === type)?.value || ''
  return pick('year') + '-' + pick('month') + '-' + pick('day')
}

// تاريخ اليوم الحقيقي في القاهرة.
export const todayBusinessDate = (now = new Date()) => cairoDate(now)

// إضافة أيام على تاريخ YYYY-MM-DD من غير ساعة الجهاز ولا التوقيت الصيفي،
// لأن الحساب بيتم على منتصف يوم UTC وبناخد التاريخ بس.
export const addDays = (value: string, days: number) => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  const date = new Date(Date.UTC(year || 1970, (month || 1) - 1, day || 1))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// اليوم اللي بعد الإقفال: آخر يوم + يوم واحد، وأول يوم في التنصيب تاريخ النهارده.
export const nextBusinessDate = (lastDate: string | null | undefined, today = todayBusinessDate()) =>
  lastDate ? addDays(lastDate, 1) : today

// العرض للكاشير: dd/mm/yyyy
export const formatBusinessDate = (value?: string | null) => {
  if (!value) return '—'
  const [year, month, day] = value.slice(0, 10).split('-')
  return year && month && day ? day + '/' + month + '/' + year : value
}

// صيغة التاريخ الوحيدة في التطبيق: يوم/شهر/سنة (dd/mm/yyyy)، ووقت 24 ساعة بتوقيت القاهرة.
const cairoParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: CAIRO_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const pick = (type: string) => parts.find(part => part.type === type)?.value || ''
  return { year: pick('year'), month: pick('month'), day: pick('day') }
}
export const formatDateValue = (value?: string | Date | null) => {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const { year, month, day } = cairoParts(date)
  return day + '/' + month + '/' + year
}
export const formatDateTimeValue = (value?: string | Date | null) => {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: CAIRO_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
  return formatDateValue(date) + ' ' + time
}
