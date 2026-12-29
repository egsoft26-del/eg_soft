import { useEffect, useState } from 'react'
import { CalendarDays, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import { LICENCE_WARN_DAYS, UNKNOWN_LICENCE, startLicenceWatch, subscribeLicence, type LicenceState } from '../lib/licence'

// كارت الترخيص في شاشة الإدارة: للعرض بس.
// فترة الترخيص بتتقرا من صف الترخيص اللي في قاعدة البيانات، واللي بيحددها المورّد من أداة
// الترخيص اللي جنب البرنامج. التواريخ دي بتاعة الترخيص مش يوم التشغيل، والأيام الباقية
// بتتحسب من تاريخ النهارده الحقيقي. مفيش هنا أي خانة ولا زر بيعدّل التاريخ.

const dateLabel = (iso: string) => {
  if (!iso) return '—'
  const date = new Date(iso + 'T12:00:00')
  if (Number.isNaN(date.getTime())) return iso
  try { return date.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }) } catch { return iso }
}

// عدد أيام الفترة نفسها، شامل أول يوم وآخر يوم.
const periodDays = (from: string, to: string) => {
  const start = Date.parse(from + 'T00:00:00Z')
  const end = Date.parse(to + 'T00:00:00Z')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0
  return Math.round((end - start) / 86400000) + 1
}

// «يوم» و«يومين» و«أيام» بالعربي الصح حسب الرقم.
const daysLabel = (days: number) => {
  if (days === 1) return 'يوم واحد'
  if (days === 2) return 'يومين'
  if (days >= 3 && days <= 10) return days + ' أيام'
  return days + ' يوم'
}

export default function LicenceCard() {
  const [state, setState] = useState<LicenceState>(UNKNOWN_LICENCE)
  useEffect(() => {
    const unsubscribe = subscribeLicence(setState)
    const stop = startLicenceWatch()
    return () => { unsubscribe(); stop() }
  }, [])

  const tone = !state.known ? 'unknown' : state.expired ? 'expired' : state.daysLeft <= LICENCE_WARN_DAYS ? 'soon' : 'active'
  const total = state.known ? periodDays(state.installedOn, state.endsOn) : 0
  const left = Math.max(0, state.daysLeft)
  const used = state.expired ? total : Math.max(0, total - (left + 1))
  const percent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : state.expired ? 100 : 0

  const title = !state.known ? 'حالة الترخيص'
    : state.expired ? 'الترخيص منتهي'
    : state.daysLeft <= LICENCE_WARN_DAYS ? 'الترخيص قرب يخلص'
    : 'الترخيص ساري'
  const remaining = !state.known ? '—'
    : state.expired ? 'منتهي من ' + daysLabel(Math.abs(state.daysLeft))
    : state.daysLeft === 0 ? 'آخر يوم في الترخيص'
    : 'فاضل ' + daysLabel(state.daysLeft)
  const note = !state.known
    ? 'مش قادرين نقرا حالة الترخيص دلوقتي. لو فضلت كده اتأكد إن قاعدة البيانات شغالة.'
    : state.expired && state.blocksOrders
      ? 'الأوردرات الجديدة موقوفة لحد التجديد، والمحل لازم يكلم المورّد.'
      : state.expired
        ? 'الترخيص خلص، لكن يوم التشغيل المفتوح بيكمّل لحد ما تقفله؛ أول يوم تشغيل جديد بعد كده مش هيفتح غير بعد التجديد.'
        : 'فترة الترخيص دي متسجلة على قاعدة البيانات من الشركة المصنعة، والكارت للعرض بس. مفيش تعديل من البرنامج.'

  return <section className={'admin-licence ' + tone} dir="rtl" aria-label="ترخيص البرنامج">
    <div className="admin-licence-head">
      <span className="admin-licence-icon">
        {tone === 'expired' ? <ShieldAlert size={22}/> : tone === 'unknown' ? <ShieldQuestion size={22}/> : <ShieldCheck size={22}/>}
      </span>
      <div className="admin-licence-title">
        <small>ترخيص البرنامج</small>
        <b>{title}</b>
      </div>
    </div>
    {state.known && <div className="admin-licence-days">
      <small>{state.expired ? 'الانتهاء' : 'المتبقي'}</small>
      <b>{remaining}</b>
    </div>}
    <div className="admin-licence-period">
      <CalendarDays size={16}/>
      <span>فترة الترخيص</span>
      <b>{state.known ? 'من ' + dateLabel(state.installedOn) + ' إلى ' + dateLabel(state.endsOn) : 'مش متاحة'}</b>
      {total > 0 && <em>{total} يوم</em>}
    </div>
    {state.known && <div className="admin-licence-bar" role="presentation"><span style={{ width: percent + '%' }}/></div>}
    <p className="admin-licence-note">{note}</p>
  </section>
}
