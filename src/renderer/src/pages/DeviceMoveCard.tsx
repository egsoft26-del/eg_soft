import { useState } from 'react'
import { AlertTriangle, FolderOpen, LogOut } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { readSyncConfig, syncBusy } from '../lib/branchSync'

// نقل الجهاز لمحل تاني: بيشيل هوية المحل من الجهاز بعد نسخة احتياطية إجبارية،
// وبعدها الجهاز يبقى زي جهاز جديد. مفيش حذف: مجلد بيانات المحل القديم بيتأرشف على الجهاز.
// الشاشة دي مش موجودة في شاشات الكاشير، وبتطلب باسورد المدير تاني وقت التنفيذ نفسه.
const KEYS = [
  'egsoft.sync.config', 'egsoft.sync.state', 'egsoft.sync.subscription',
  'egsoft.identity', 'egsoft.license', 'egsoft.license.lastSeenAt',
  'egsoft.menu.slug', 'egsoft.menu.url',
]

export default function DeviceMoveCard({ shopName, onDone }: { shopName: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [folder, setFolder] = useState('')
  const [typedName, setTypedName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const pickFolder = async () => {
    setError('')
    const result = await window.egsoft?.chooseFolder?.()
    if (!result?.ok) { if (!result?.canceled) setError(result?.message || 'مش قادر أفتح اختيار المجلد.'); return }
    setFolder(String(result.path || ''))
  }

  const run = async () => {
    if (busy) return
    setError(''); setNotice('')
    if (!supabase) { setError('قاعدة البيانات مش متصلة.'); return }
    // 1) مفيش يوم تشغيل مفتوح: الأرقام لازم تتقفل الأول.
    const branch = await supabase.from('branches').select('id').eq('is_active', true).limit(1).maybeSingle()
    const openDay = branch.data?.id
      ? await supabase.from('business_days').select('id').eq('branch_id', branch.data.id).eq('status', 'open').limit(1).maybeSingle()
      : { data: null }
    if (openDay.data?.id) { setError('مينفعش تنقل الجهاز وفيه يوم تشغيل مفتوح. اقفل اليوم الأول.'); return }
    // 2) مفيش رفع شغال ولا نسخة احتياطية شغالة.
    if (syncBusy()) { setError('فيه رفع شغال دلوقتي. استنى ثانية وجرّب تاني.'); return }
    const backup = await window.egsoft?.backupStatus?.()
    if (backup?.running) { setError('فيه نسخة احتياطية شغالة. استنى تخلص وجرّب تاني.'); return }
    // 3) المجلد واسم المحل.
    if (!folder) { setError('اختار مجلد النسخة الاحتياطية الأول.'); return }
    if (!shopName || typedName.trim() !== shopName.trim()) { setError('اكتب اسم المحل زي ما هو بالظبط عشان نتأكد إنك قاصد.'); return }
    // 4) باسورد المدير، بيتأكد من قاعدة البيانات نفسها.
    const check = await supabase.rpc('verify_own_password', { p_password: password })
    const body = (check.data || {}) as { ok?: boolean; valid?: boolean; error?: string }
    if (check.error) { setError('مش قادر أتأكد من الباسورد دلوقتي: ' + check.error.message); return }
    if (!body.ok || !body.valid) { setError(body.error || 'باسورد المدير مش صح.'); return }

    setBusy(true)
    try {
      const result = await window.egsoft?.branchReset?.({ folder, shopName, confirmShopName: typedName })
      if (!result?.ok) { setError(result?.message || 'مش قادر أنقل الجهاز.'); return }
      for (const key of KEYS) { try { window.localStorage.removeItem(key) } catch { /* مش موجود */ } }
      setNotice('الجهاز اتنقل. النسخة الاحتياطية في: ' + (result.backupPath || folder))
      onDone()
      window.setTimeout(() => window.location.reload(), 1200)
    } finally { setBusy(false) }
  }

  const ready = Boolean(folder) && typedName.trim() === shopName.trim() && password.length > 0

  return <section className="panel devices-card device-move-card">
    <h2><LogOut size={17}/> نقل الجهاز لمحل تاني</h2>
    {!open ? <>
      <p className="devices-hint">بتشيل هوية المحل من الجهاز ده (كود الفرع، مفتاح الرفع، كود المحل، الاشتراك، وصلة المنيو، آخر حالة رفع)، والجهاز يبقى زي جهاز جديد تدخل عليه كود المحل الجديد. بتعمل نسخة احتياطية الأول ومفيش حاجة بتتمسح من على الجهاز.</p>
      <button type="button" className="printer-test" onClick={() => { setOpen(true); setError('') }}>نقل الجهاز لمحل تاني</button>
    </> : <>
      <div className="device-move-warning">
        <strong><AlertTriangle size={15}/> اقرأ ده قبل ما تكمّل</strong>
        <p>هوية المحل هتتشال من الجهاز: كود الفرع، مفتاح الرفع، كود المحل، الاشتراك، وصلة المنيو، وآخر حالة رفع. بعد كده الجهاز يبقى زي جهاز جديد، وهتسجّله بكود المحل الجديد.</p>
        <p><b>بيانات المحل الحالي:</b> هتتشال من البرنامج وتتحفظ في نسخة احتياطية في المجلد اللي هتختاره، والبرنامج هيبدأ بقاعدة جديدة فاضية. مجلد بيانات المحل القديم بيتحفظ على الجهاز باسم تاني، فمفيش حاجة بتتمسح نهائي.</p>
      </div>
      <div className="devices-field"><label>مجلد النسخة الاحتياطية</label>
        <div className="device-move-folder"><input dir="ltr" value={folder} readOnly placeholder="اختار مجلد"/><button type="button" className="printer-test" onClick={() => void pickFolder()}><FolderOpen size={15}/> اختار</button></div>
      </div>
      <div className="devices-field"><label>اكتب اسم المحل الحالي للتأكيد: {shopName || '—'}</label><input value={typedName} onChange={event => setTypedName(event.target.value)} placeholder={shopName}/></div>
      <div className="devices-field"><label>باسورد المدير</label><input type="password" dir="ltr" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password"/></div>
      {error && <div className="devices-error">{error}</div>}
      {notice && <div className="devices-notice">{notice}</div>}
      <div className="devices-actions">
        <button type="button" className="primary-btn device-move-run" onClick={() => void run()} disabled={busy || !ready}>{busy ? 'بنقل الجهاز...' : 'تأكيد نقل الجهاز'}</button>
        <button type="button" className="printer-cancel" onClick={() => { setOpen(false); setError('') }} disabled={busy}>إلغاء</button>
      </div>
    </>}
  </section>
}
