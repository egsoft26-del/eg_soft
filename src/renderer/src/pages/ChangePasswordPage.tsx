import { useState } from 'react'
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react'
import { supabase } from '../lib/supabase'

// شاشة بين الدخول والبرنامج: أول دخول بعد التنصيب لازم يتغيّر الباسورد.
// لو التغيير فشل، المستخدم بيفضل داخل ومش بيتقفل برّه — بيشوف السبب ويجرّب تاني.
type Result = { ok?: boolean; error?: string }

export default function ChangePasswordPage({ onDone, onLogout, userName }: { onDone: () => void; onLogout: () => void; userName: string }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (busy) return
    setError('')
    if (next.length < 8) { setError('الباسورد الجديد قصير. خليه 8 حروف أو أرقام على الأقل.'); return }
    if (next !== confirm) { setError('الباسورد الجديد وتأكيده مش زي بعض.'); return }
    if (!supabase) { setError('قاعدة البيانات مش متصلة.'); return }
    setBusy(true)
    try {
      const result = await supabase.rpc('change_own_password', { p_current: current, p_new: next })
      if (result.error) { setError('مش قادر أغيّر الباسورد دلوقتي: ' + result.error.message); return }
      const body = (result.data || {}) as Result
      if (!body.ok) { setError(body.error || 'مش قادر أغيّر الباسورد.'); return }
      // بعد التغيير بنقفل شاشة التشغيل من كلمة السر الأولى.
      try { await window.egsoft?.ownerPasswordChanged?.() } catch { /* الملف هيتظبط في التشغيل الجاي */ }
      onDone()
    } catch (thrown) {
      setError('مش قادر أغيّر الباسورد دلوقتي: ' + (thrown instanceof Error ? thrown.message : String(thrown)))
    } finally { setBusy(false) }
  }

  return <div className="startup-gate" dir="rtl">
    <div className="startup-card change-password-card">
      <div className="startup-icon"><KeyRound size={26}/></div>
      <h1>غيّر باسوردك الأول</h1>
      <p>الباسورد اللي معاك دلوقتي هو باسورد أول مرة بس، ولازم يتغيّر قبل ما تكمّل{userName ? ' يا ' + userName : ''}.</p>
      <div className="devices-field"><label>الباسورد الحالي</label><input type="password" dir="ltr" value={current} onChange={event => setCurrent(event.target.value)} autoComplete="current-password"/></div>
      <div className="devices-field"><label>الباسورد الجديد</label><input type="password" dir="ltr" value={next} onChange={event => setNext(event.target.value)} autoComplete="new-password" placeholder="8 حروف أو أرقام على الأقل"/></div>
      <div className="devices-field"><label>تأكيد الباسورد الجديد</label><input type="password" dir="ltr" value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password"/></div>
      {error && <div className="startup-error"><ShieldAlert size={16}/> {error}</div>}
      <button type="button" className="primary-btn" onClick={() => void submit()} disabled={busy || !current || !next}>{busy ? 'بغيّر الباسورد...' : 'تغيير الباسورد والبدء'}</button>
      <button type="button" className="startup-detail-btn" onClick={onLogout}><LogOut size={15}/> خروج</button>
      <small className="devices-hint">لو مش عارف الباسورد الحالي، صاحب البرنامج يقدر يساعدك. البرنامج مش بيقفل عليك، بس مش هينفع تكمّل من غير التغيير ده.</small>
    </div>
  </div>
}
