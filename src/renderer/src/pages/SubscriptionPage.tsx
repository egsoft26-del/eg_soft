import { useEffect, useState } from 'react'
import { ArrowRight, BadgeCheck, CalendarClock, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react'
import { ensureBranchIdentity, readSyncConfig } from '../lib/branchSync'
import { applyLicenseCode, LICENSE_ENFORCEMENT, licenseBlocks, licenseState, readLicense, type LicenseState } from '../lib/license'

// شاشة الاشتراك: حالة الاشتراك، لحد إمتى، وخانة الكود اللي بتتفعل على الجهاز من غير إنترنت.
// مفيش أي حاجة هنا بتمنع الكاشير: الحسم بيتحدد بمفتاح واحد في lib/license.ts.
const dateLabel = (iso: string) => {
  if (!iso) return '—'
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '—'
  return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' }).format(at)
}

export default function SubscriptionPage({ onBack }: { onBack: () => void }) {
  const [branchCode, setBranchCode] = useState('')
  const [state, setState] = useState<LicenseState>(() => licenseState())
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void (async () => {
      const config = await ensureBranchIdentity()
      if (!alive) return
      setBranchCode(config.branchCode || readSyncConfig().branchCode || '')
      setState(licenseState(config.branchCode || ''))
    })()
    return () => { alive = false }
  }, [])

  const refresh = () => { const next = licenseState(branchCode); setState(next); return next }

  const apply = async () => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await applyLicenseCode(code, branchCode)
      setState(result.state)
      if (result.ok) { setMessage(result.message); setCode('') } else setError(result.message)
    } finally { setBusy(false) }
  }

  const record = readLicense().current
  const statusLabel = state.status === 'active' ? 'ساري' : state.status === 'expiring' ? 'بينتهي قريب' : state.status === 'expired' ? 'منتهي' : 'مش مفعّل'
  const statusClass = state.status === 'active' ? 'license-status-active' : state.status === 'expiring' ? 'license-status-expiring' : state.status === 'expired' ? 'license-status-expired' : 'license-status-none'

  return <div className="devices-page license-page" dir="rtl">
    <header className="devices-header">
      <button className="devices-back" onClick={onBack}><ArrowRight size={17}/> رجوع</button>
      <div><h1>اشتراك البرنامج</h1><p>كل نسخة بتتفعل بكود شهري خاص بيها، وبيتحقق منه على الجهاز من غير إنترنت</p></div>
    </header>

    <section className="panel devices-card license-card">
      <div className="license-status-row">
        <span className={'license-badge ' + statusClass}><BadgeCheck size={16}/> {statusLabel}</span>
        <button className="license-refresh" onClick={refresh}><RefreshCw size={14}/> تحديث الحالة</button>
      </div>
      <div className="license-facts">
        <div><small>الحالة</small><b>{state.label}</b></div>
        <div><small>ساري لحد</small><b><CalendarClock size={14}/> {state.expiresAt ? dateLabel(state.expiresAt) : '—'}</b></div>
        <div><small>فاضل</small><b>{state.status === 'none' ? '—' : state.daysLeft + ' يوم'}</b></div>
        <div><small>كود الفرع</small><b>{branchCode || 'لسه مش متولد'}</b></div>
      </div>
      {state.status === 'expiring' && <p className="license-note">فاضل {state.daysLeft} يوم على آخر الشهر. كود الشهر الجديد بيتفعّل من نفس الخانة تحت.</p>}
      {state.status === 'expired' && <p className="license-note">الشهر خلص. فعّل كود الشهر الجديد من الخانة تحت.</p>}
      {state.status === 'none' && <p className="license-note">الجهاز ده لسه ما اتفعّلش. اكتب الكود اللي وصلك من صاحب البرنامج.</p>}
    </section>

    <section className="panel devices-card license-card">
      <h2><KeyRound size={17}/> تفعيل كود</h2>
      <p className="license-hint">الصق الكود زي ما وصلك (بشرطات أو مسافات، مش مشكلة). الكود بيشتغل على الفرع المسجل على الجهاز بس، وكل كود بيفتح شهره.</p>
      <textarea className="license-input" dir="ltr" rows={3} value={code} onChange={event => setCode(event.target.value)} placeholder="EGS-XXXXX-XXXXX-..." />
      <div className="license-actions">
        <button className="primary-btn" onClick={() => void apply()} disabled={busy || !code.trim()}>{busy ? 'جارٍ التحقق...' : 'تفعيل الاشتراك'}</button>
        {code.trim() && <span className="license-preview" dir="ltr">{code.trim().toUpperCase().slice(0, 28)}…</span>}
      </div>
      {message && <p className="license-success">{message}</p>}
      {error && <p className="license-error"><ShieldAlert size={15}/> {error}</p>}
      {record && <p className="license-stored">آخر كود اتفعّل: <span dir="ltr">{record.code.slice(0, 22)}…</span> · {dateLabel(record.appliedAt)}</p>}
    </section>

    <section className="panel devices-card license-card">
      <h2><ShieldAlert size={17}/> لما الشهر يخلص</h2>
      <p className="license-hint">
        {licenseBlocks(state)
          ? 'الوضع الحالي: البرنامج بيوقف الشاشات لما الاشتراك يخلص. (ده مش مفعّل دلوقتي، الرقم ده بيتظبط عند صاحب البرنامج.)'
          : 'الوضع الحالي: مفيش أي حاجة بتتمنع. الكاشير شغال عادي حتى لو الاشتراك خلص، والتنبيه بس اللي بيظهر.'}
      </p>
      <p className="license-stored">وضع الحسم المضبوط في النسخة دي: {LICENSE_ENFORCEMENT === 'off' ? 'تنبيه فقط، من غير منع' : LICENSE_ENFORCEMENT === 'warn' ? 'تنبيه واضح' : 'منع الشاشات'}</p>
    </section>
  </div>
}
