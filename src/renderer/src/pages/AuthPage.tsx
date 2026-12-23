import { FormEvent, useEffect, useState } from 'react'
import { LockKeyhole, UserRound, Eye, EyeOff } from 'lucide-react'
import { supabase } from '../lib/supabase'
import AboutEgsoft from '../components/AboutEgsoft'
import egsoftMark from '../../egsoft-mark.svg'

type LoginUser = { username: string; display_name: string }

export default function AuthPage() {
  const [users, setUsers] = useState<LoginUser[]>([])
  const [selectedUser, setSelectedUser] = useState('')
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showAbout, setShowAbout] = useState(false)

  useEffect(() => {
    let active = true
    const loadUsers = async () => {
      if (!supabase) {
        if (active) {
          setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env')
          setLoadingUsers(false)
        }
        return
      }
      const { data, error: usersError } = await supabase.functions.invoke('login-users')
      if (!active) return
      if (usersError) {
        setError('تعذر تحميل قائمة المستخدمين. تأكد من الاتصال بقاعدة البيانات.')
      } else {
        const availableUsers = Array.isArray(data?.users) ? data.users as LoginUser[] : []
        setUsers(availableUsers)
        if (availableUsers.length) setSelectedUser(availableUsers[0].username)
        else setError('لا يوجد مستخدمون مفعّلون للدخول.')
      }
      setLoadingUsers(false)
    }
    void loadUsers()
    return () => { active = false }
  }, [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!supabase) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    if (!selectedUser) { setError('اختار المستخدم الأول.'); return }
    setBusy(true); setError('')
    const normalized = selectedUser.trim().toLowerCase()
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized))
    const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
    const loginEmail = `u-${hash}@users.egsoft.local`
    const { error: authError } = await supabase.auth.signInWithPassword({ email: loginEmail, password })
    if (authError) setError(authError.message === 'Invalid login credentials' ? 'كلمة المرور غير صحيحة.' : authError.message)
    setBusy(false)
  }

  return <main className="auth-page" dir="rtl">
    <form className="auth-card" onSubmit={submit}>
      <div className="auth-logo"><img src={egsoftMark} alt="EGSOFT" /></div>
      <span className="auth-eyebrow">EGSOFT · SMART BUSINESS SOLUTIONS</span>
      <h1>تسجيل دخول الإدارة</h1>
      <p>سجّل الدخول للمتابعة إلى نظام إدارة المطعم.</p>
      <label className="auth-field"><span>المستخدم</span><div><UserRound size={17}/><select value={selectedUser} onChange={e=>setSelectedUser(e.target.value)} required disabled={loadingUsers || users.length===0}><option value="" disabled>{loadingUsers ? 'جارٍ تحميل المستخدمين...' : 'اختر المستخدم'}</option>{users.map(user=><option key={user.username} value={user.username}>{user.display_name}</option>)}</select></div></label>
      <label className="auth-field"><span>كلمة المرور</span><div><LockKeyhole size={17}/><input type={showPassword ? 'text' : 'password'} value={password} onChange={e=>setPassword(e.target.value)} placeholder="كلمة المرور" autoComplete="current-password" required/><button type="button" onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
      {error && <div className="auth-error">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy || loadingUsers || !selectedUser || !password}>{busy ? 'جارٍ تسجيل الدخول...' : 'تسجيل الدخول'}</button>
      <button className="auth-about-link" type="button" onClick={() => setShowAbout(true)}>About EGSOFT</button>
        <small className="auth-footnote">يتم التحقق من الحساب من خلال قاعدة بيانات Supabase.</small>
    </form>
    {showAbout && <AboutEgsoft onClose={() => setShowAbout(false)} />}
  </main>
}