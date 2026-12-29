import { FormEvent, useEffect, useState } from 'react'
import { LockKeyhole, UserRound, Eye, EyeOff, Headset, Settings } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { MakerContactDialog, MAKER_COMPANY, MAKER_VERSION, MAKER_SUPPORT } from '../components/MakerContact'

type LoginUser = { username: string; display_name: string }

// passwordResetHint: البرنامج لقى إن باسورد المالك في القاعدة مش هو اللي في ملف الإعدادات،
// ومفيش علامة إن صاحب المحل هو اللي غيّره. بدل ما المحل يفضل واقف من غير كلام، بنقول
// بصراحة إن ملف إعادة الضبط موجود جنب البرنامج.
export default function AuthPage({ onOpenDevices, initialError, onConsumeInitialError, passwordResetHint }: { onOpenDevices?: () => void; initialError?: string; onConsumeInitialError?: () => void; passwordResetHint?: boolean } = {}) {
  const [users, setUsers] = useState<LoginUser[]>([])
  const [selectedUser, setSelectedUser] = useState('')
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // السبب بالعربي البسيط اللي جاي من العملية الرئيسية (المرحلة اللي وقفت)، وزر البحث
  // عن الجهاز الرئيسي لما يكون الجهاز ده فرعي.
  const [advice, setAdvice] = useState('')
  const [canRecover, setCanRecover] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const [makerOpen, setMakerOpen] = useState(false)

  // لو اتطرد من الشاشة لأن حسابه اتوقف أو مش مسجل، السبب بيظهر هنا بدل ما يرجع لشاشة الدخول من غير كلام.
  useEffect(() => {
    if (!initialError) return
    setError(initialError)
    onConsumeInitialError?.()
  }, [initialError, onConsumeInitialError])

  // تحميل المستخدمين: لو الطلب فشل، بنسأل العملية الرئيسية عن المرحلة اللي وقفت بالظبط
  // (اسم الجهاز مش معروف؟ الباب مقفول؟ الفايروول مانع؟ القاعدة واقعة؟) بدل رسالة عامة
  // بتقول «تأكد من الاتصال بقاعدة البيانات» والكاشير مش عارف يعمل إيه.
  useEffect(() => {
    let active = true
    const invokeUsers = () => supabase!.functions.invoke('login-users')
    const loadUsers = async () => {
      if (!supabase) {
        if (active) {
          setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env')
          setLoadingUsers(false)
        }
        return
      }
      let result = await invokeUsers()
      if (result.error) {
        // ممكن الجهاز الرئيسي لسه بيقوم: بنسأل عن السبب وفي نفس الوقت بنجرّب تاني مرة.
        const diagnosisPromise = (window.egsoft?.mainConnection?.() ?? Promise.resolve(null)).catch(() => null)
        await new Promise(resolve => window.setTimeout(resolve, 900))
        result = await invokeUsers()
        if (result.error) {
          const diagnosis = await diagnosisPromise
          if (!active) return
          // العملية الرئيسية لقيت الرئيسي على عنوان تاني: بنحفظه ونعيد التحميل بدل ما نقول خطأ.
          // لو العنوان هو هو، مفيش فايدة من إعادة التحميل (وبتبقى حلقة)، فبنقول السبب.
          const saved = window.localStorage.getItem('egsoft.server.url') || ''
          if (diagnosis?.ok && diagnosis.url && diagnosis.url !== saved) {
            try {
              window.localStorage.setItem('egsoft.server.url', diagnosis.url)
              if (diagnosis.key) window.localStorage.setItem('egsoft.server.key', diagnosis.key)
            } catch { /* مش قادر أحفظ: بنكمل بالعنوان القديم */ }
            window.location.reload()
            return
          }
          // الرسالة العامة دي هي اللي كانت بتخلّي الكاشير مش عارف يعمل إيه، وهي اللي بانت
          // على الجهاز الفرعي وهو متصل تمام. لو التشخيص رجع فاضي (نسخة قديمة أو العملية
          // الرئيسية مشغولة)، الرسالة بتقول إن المشكلة في الاتصال بالجهاز الرئيسي، مش في قاعدة بيانات.
          setError(diagnosis?.title || (diagnosis?.ok ? 'الجهاز الرئيسي بيرد بس قائمة المستخدمين مش راجعة. جرّب تاني.' : 'مش قادر أوصل للجهاز الرئيسي من الشبكة.'))
          setAdvice(diagnosis?.advice || 'اتأكد إن الجهاز الرئيسي مفتوح على نفس الراوتر، وبعدها اضغط «دوّر على الجهاز الرئيسي».')
          setCanRecover(Boolean(window.egsoft?.recoverMainAddress))
          setLoadingUsers(false)
          return
        }
      }
      if (!active) return
      const data = result.data
      const availableUsers = Array.isArray(data?.users) ? data.users as LoginUser[] : []
      setUsers(availableUsers)
      if (availableUsers.length) setSelectedUser(availableUsers[0].username)
      else setError('لا يوجد مستخدمون مفعّلون للدخول.')
      setLoadingUsers(false)
    }
    void loadUsers()
    return () => { active = false }
  }, [])

  // «دوّر على الجهاز الرئيسي»: بيعيد البحث بالكود وبمسح الشبكة، ولو لقاه بيفتح على العنوان الجديد.
  const recoverMain = async () => {
    const bridge = window.egsoft
    if (!bridge?.recoverMainAddress) return
    setRecovering(true)
    setAdvice('')
    try {
      const result = await bridge.recoverMainAddress()
      if (!result.ok) {
        setError(result.title || 'مش لاقي الجهاز الرئيسي على الشبكة. اتأكد إنه شغال ومتوصّل على نفس الراوتر.')
        setAdvice(result.advice || '')
        return
      }
      try {
        window.localStorage.setItem('egsoft.server.url', result.url)
        if (result.key) window.localStorage.setItem('egsoft.server.key', result.key)
      } catch { /* بنكمل بالعنوان القديم */ }
      window.location.reload()
    } finally {
      setRecovering(false)
    }
  }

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
    if (authError) setError(/invalid login credentials/i.test(authError.message || '') ? 'كلمة المرور غير صحيحة.' : /email not confirmed/i.test(authError.message || '') ? 'الحساب محتاج تأكيد من الإدارة.' : /rate limit|too many/i.test(authError.message || '') ? 'محاولات دخول كتير، استنى شوية وجرب تاني.' : 'مش قادر أسجل الدخول دلوقتي. اتأكد من الاتصال وجرب تاني.')
    setBusy(false)
  }

  return <main className="auth-page" dir="rtl">
    {/* إعدادات الجهاز: تروس صغيرة في الكورنر بدل زر ظاهر، عشان مايبانش للكاشير إن فيه إعدادات هنا.
        اللي بيدوّر عليها بيلاقيها، والباقي مش بيتشد ليها. */}
    {onOpenDevices && <button type="button" className="auth-gear" onClick={onOpenDevices} aria-label="إعدادات الجهاز" title="إعدادات الجهاز"><Settings size={16}/></button>}
    <form className="auth-card" onSubmit={submit}>
      <div className="auth-logo"><LockKeyhole size={28}/></div>
      <span className="auth-eyebrow">EG SOFT · RESTAURANT MANAGEMENT</span>
      <h1>تسجيل دخول الإدارة</h1>
      <p>سجّل الدخول للمتابعة إلى نظام إدارة المطعم.</p>
      <label className="auth-field"><span>المستخدم</span><div><UserRound size={17}/><select value={selectedUser} onChange={e=>setSelectedUser(e.target.value)} required disabled={loadingUsers || users.length===0}><option value="" disabled>{loadingUsers ? 'جارٍ تحميل المستخدمين...' : 'اختر المستخدم'}</option>{users.map(user=><option key={user.username} value={user.username}>{user.display_name}</option>)}</select></div></label>
      <label className="auth-field"><span>كلمة المرور</span><div><LockKeyhole size={17}/><input type={showPassword ? 'text' : 'password'} value={password} onChange={e=>setPassword(e.target.value)} placeholder="كلمة المرور" autoComplete="current-password" required/><button type="button" onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
      {error && <div className="auth-error">{error}
        {advice && <small className="auth-advice">{advice}</small>}
        {canRecover && <button type="button" className="auth-recover" onClick={() => void recoverMain()} disabled={recovering}>{recovering ? 'بيدوّر على الجهاز الرئيسي...' : 'دوّر على الجهاز الرئيسي'}</button>}
      </div>}
      {passwordResetHint && <div className="auth-reset-hint">
        <strong>مش قادر تدخل بباسورد المالك؟</strong>
        <span>فيه ملف اسمه <code dir="ltr">egsoft-tools.bat</code> جنب البرنامج بيعمل باسورد جديد للمالك، ومش محتاج الباسورد القديم.</span>
      </div>}
      <button className="auth-submit" type="submit" disabled={busy || loadingUsers || !selectedUser || !password}>{busy ? 'جارٍ تسجيل الدخول...' : 'تسجيل الدخول'}</button>
      {/* بيانات الشركة المصنعة مش ظاهرة على طول: زر صغير بيفتح نفس نافذة التواصل. */}
      <button type="button" className="auth-maker-btn" onClick={() => setMakerOpen(true)}><Headset size={15}/> بيانات الشركة المصنعة</button>
      <div className="auth-page-credit"><span>{MAKER_COMPANY}</span><small>الإصدار {MAKER_VERSION}{MAKER_SUPPORT ? ' · ' + MAKER_SUPPORT : ''}</small></div>
    </form>
    <MakerContactDialog open={makerOpen} onClose={() => setMakerOpen(false)} />
  </main>
}
