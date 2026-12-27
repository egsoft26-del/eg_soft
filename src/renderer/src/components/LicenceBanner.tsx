import { useEffect, useState } from 'react'
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import { LICENCE_WARN_DAYS, licenceMessage, startLicenceWatch, subscribeLicence, type LicenceState } from '../lib/licence'

// شريط الترخيص: بيظهر لما الترخيص يخلص (أحمر) أو يبقى فاضل له أسبوع (أصفر).
// مفيش هنا أي خانة لتعديل التاريخ: الترخيص بيتظبط من ملف licence.bat على قاعدة البيانات،
// مش من البرنامج، عشان أي مستخدم للكاشير ما يقدرش يغيّره.
const bar = (background: string, color: string) => ({
  display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' as const,
  padding: '10px 16px', background, color, fontWeight: 600, fontSize: '14px',
  borderBottom: '1px solid rgba(0,0,0,0.18)', direction: 'rtl' as const,
})

export default function LicenceBanner() {
  const [state, setState] = useState<LicenceState>({ known: false, installedOn: '', endsOn: '', daysLeft: 0, expired: false })
  useEffect(() => {
    const unsubscribe = subscribeLicence(setState)
    const stop = startLicenceWatch()
    return () => { unsubscribe(); stop() }
  }, [])

  if (!state.known) return null

  if (state.expired) {
    return <div role="alert" style={bar('#7f1d1d', '#fee2e2')}>
      <ShieldAlert size={18}/>
      <span>{licenceMessage(state)}</span>
    </div>
  }

  if (state.daysLeft <= LICENCE_WARN_DAYS) {
    return <div role="status" style={bar('#78350f', '#fef3c7')}>
      <AlertTriangle size={18}/>
      <span>ترخيص البرنامج بينتهي بعد {state.daysLeft} يوم ({state.endsOn}). كلّم المورّد قبل الميعاد.</span>
    </div>
  }

  return null
}
