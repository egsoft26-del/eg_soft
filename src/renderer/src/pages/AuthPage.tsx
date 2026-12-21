import { FormEvent, useState } from 'react'
import { LockKeyhole, Mail, Eye, EyeOff } from 'lucide-react'
import { supabase } from '../lib/supabase'

export default function AuthPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!supabase) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    setBusy(true); setError('')
    const identifier = email.trim();
    let loginEmail = identifier;
    if (!identifier.includes("@")) {
      if (!/^[\\p{L}\\p{N}._-]{3,32}$/u.test(identifier)) {
        setError("اكتب اسم مستخدم صحيح أو البريد الإلكتروني.");
        setBusy(false);
        return;
      }
      const normalized = identifier.toLowerCase();
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
      const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
      loginEmail = `u-${hash}@users.egsoft.local`;
    }
    const { error: authError } = await supabase.auth.signInWithPassword({ email: loginEmail, password })
    if (authError) setError(authError.message === 'Invalid login credentials' ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' : authError.message)
    setBusy(false)
  }

  return <main className="auth-page" dir="rtl">
    <form className="auth-card" onSubmit={submit}>
      <div className="auth-logo"><LockKeyhole size={28}/></div>
      <span className="auth-eyebrow">EG SOFT · RESTAURANT MANAGEMENT</span>
      <h1>تسجيل دخول الإدارة</h1>
      <p>سجّل الدخول للمتابعة إلى نظام إدارة المطعم.</p>
      <label className="auth-field"><span>اسم المستخدم أو البريد الإلكتروني</span><div><Mail size={17}/><input type="text" value={email} onChange={e=>setEmail(e.target.value)} placeholder="اسم المستخدم أو البريد الإلكتروني" autoComplete="username" required/></div></label>
      <label className="auth-field"><span>كلمة المرور</span><div><LockKeyhole size={17}/><input type={showPassword ? 'text' : 'password'} value={password} onChange={e=>setPassword(e.target.value)} placeholder="كلمة المرور" autoComplete="current-password" required/><button type="button" onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
      {error && <div className="auth-error">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy || !email.trim() || !password}>{busy ? 'جارٍ تسجيل الدخول...' : 'تسجيل الدخول'}</button>
      <small className="auth-footnote">يتم التحقق من الحساب من خلال قاعدة بيانات Supabase.</small>
    </form>
  </main>
}
