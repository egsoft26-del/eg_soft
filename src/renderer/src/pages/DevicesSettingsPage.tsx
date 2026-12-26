import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, Database, FolderOpen, HardDriveDownload, Laptop, Monitor, RefreshCw, Save, Server, Wifi } from 'lucide-react'
import { readDeviceConfig } from '../lib/supabase'

type DeviceInfo = { hostname: string; addresses: { name: string; address: string }[]; isPackaged: boolean; autostart: boolean }
type BackupSnapshot = { running: boolean; lastBackupAt: string; lastBackupSize: number; count: number; error: string; enabled: boolean }

const backupTime = (iso: string) => {
  if (!iso) return 'لسه مفيش نسخة'
  const date = new Date(iso)
  const diffMinutes = (Date.now() - date.getTime()) / 60000
  const label = date.toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  if (diffMinutes < 2) return 'دلوقتي · ' + label
  if (diffMinutes < 60) return 'من ' + Math.round(diffMinutes) + ' دقيقة · ' + label
  if (diffMinutes < 60 * 24) return 'من ' + Math.round(diffMinutes / 60) + ' ساعة · ' + label
  return label
}
const backupSize = (bytes: number) => {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' كيلوبايت'
  return (bytes / (1024 * 1024)).toFixed(1) + ' ميجابايت'
}

const buildLink = (url: string, key: string) => 'egsoft://connect?url=' + encodeURIComponent(url) + '&key=' + encodeURIComponent(key)
const parseLink = (value: string) => {
  const text = value.trim()
  if (!text) return null
  try {
    if (text.startsWith('egsoft://')) {
      const parsed = new URL(text)
      return { url: parsed.searchParams.get('url') || '', key: parsed.searchParams.get('key') || '' }
    }
    if (/^https?:\/\//i.test(text)) return { url: text.replace(/\/+$/, ''), key: '' }
  } catch { return null }
  return null
}

export default function DevicesSettingsPage({ onBack }: { onBack: () => void }) {
  const saved = readDeviceConfig()
  const [role, setRole] = useState<'server' | 'client'>(saved.role === 'client' ? 'client' : 'server')
  const [serverUrl, setServerUrl] = useState(saved.url || '')
  const [serverKey, setServerKey] = useState(saved.key || '')
  const [linkInput, setLinkInput] = useState('')
  const [info, setInfo] = useState<DeviceInfo | null>(null)
  const [autostart, setAutostart] = useState(false)
  const [managed, setManaged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [backup, setBackup] = useState<BackupSnapshot | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const load = async () => {
      const bridge = window.egsoft
      if (!bridge?.deviceInfo) return
      const result = await bridge.deviceInfo()
      setInfo(result)
      setAutostart(Boolean(result.autostart))
      const backendConfig = await window.egsoft?.backendManaged?.()
      if (backendConfig) setManaged(Boolean(backendConfig.managed))
      const backupResult = await window.egsoft?.backupStatus?.()
      if (backupResult) setBackup(backupResult)
    }
    void load()
  }, [])

  const lanAddress = info?.addresses.find(entry => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(entry.address))?.address || ''
  const parentUrl = lanAddress ? 'http://' + lanAddress + ':8000' : ''
  const parentLink = parentUrl && serverKey ? buildLink(parentUrl, serverKey) : ''

  const copy = async (value: string, label: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('تم نسخ ' + label + '.') }
    catch { setError('مش قادر أنسخ. حدد النص وانسخه بإيدك.') }
  }

  const applyLink = () => {
    const parsed = parseLink(linkInput)
    if (!parsed || !parsed.url) { setError('الرابط مش مفهوم. الصقه زي ما هو من الجهاز الرئيسي.'); return }
    setServerUrl(parsed.url)
    if (parsed.key) setServerKey(parsed.key)
    setRole('client')
    setError(''); setNotice('اتقرأ الرابط. اضغط حفظ وإعادة التشغيل.')
  }

  const testConnection = async () => {
    setError(''); setNotice('')
    const target = (role === 'server' ? serverUrl : serverUrl).replace(/\/+$/, '')
    if (!target) { setError('اكتب عنوان الاتصال الأول.'); return }
    setBusy(true)
    // مهلة قصيرة: عنوان مش موجود ممكن يعلّق دقايق، والشاشة كانت بتقفل على «جاري الاختبار».
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(target + '/rest/v1/', { method: 'GET', headers: serverKey ? { apikey: serverKey } : undefined, signal: controller.signal })
      if (response.status >= 500) setError('السيرفر موجود بس بيرد بخطأ. راجع قاعدة البيانات على الجهاز الرئيسي.')
      else setNotice('السيرفر بيرد. الاتصال تمام.')
    } catch (error) {
      setError(controller.signal.aborted
        ? 'السيرفر ماردش في الوقت المتوقع. اتأكد إن الجهاز الرئيسي شغال وعلى نفس الشبكة.'
        : 'مش قادر أوصل للعنوان ده. اتأكد إن الجهاز الرئيسي شغال وعلى نفس الشبكة.')
    } finally { window.clearTimeout(timer); setBusy(false) }
  }

  const save = async () => {
    setError(''); setNotice('')
    const url = (role === 'server' ? (serverUrl || 'http://127.0.0.1:8000') : serverUrl).trim()
    if (!url) { setError('اكتب عنوان الاتصال الأول.'); return }
    if (!/^https?:\/\//i.test(url)) { setError('العنوان لازم يبدأ بـ http:// أو https://'); return }
    window.localStorage.setItem('egsoft.server.url', url.replace(/\/+$/, ''))
    if (serverKey.trim()) window.localStorage.setItem('egsoft.server.key', serverKey.trim())
    window.localStorage.setItem('egsoft.device.role', role)
    if (info?.hostname) window.localStorage.setItem('egsoft.device.name', info.hostname)
    setBusy(true)
    const bridge = window.egsoft
    if (bridge?.reloadApp) await bridge.reloadApp()
    else window.location.reload()
  }

  const toggleAutostart = async (next: boolean) => {
    const bridge = window.egsoft
    if (!bridge?.setAutostart) { setError('فتح مع الويندوز متاح في النسخة المثبتة بس.'); return }
    const result = await bridge.setAutostart(next)
    if (result?.ok) { setAutostart(next); setNotice(next ? 'التطبيق هيفتح مع الويندوز.' : 'اتقفل الفتح التلقائي.') }
    else setError('مش قادر أغير إعداد الفتح مع الويندوز.')
  }

  return <div className="devices-page" dir="rtl">
    <header className="devices-header">
      <button className="printer-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1><Laptop size={20}/> إعدادات الأجهزة</h1><p>حدد الجهاز الرئيسي اللي عليه قاعدة البيانات، ووصّل باقي الأجهزة عليه من غير ما تعدل أي كود.</p></div>
    </header>

    {notice && <div className="devices-notice"><CheckCircle2 size={16}/>{notice}</div>}
    {error && <div className="devices-error">{error}</div>}

    <section className="panel devices-card">
      <h2><Server size={17}/> دور الجهاز</h2>
      <div className="devices-role">
        <button type="button" className={role === 'server' ? 'devices-role-btn active' : 'devices-role-btn'} onClick={() => { setRole('server'); setServerUrl('http://127.0.0.1:8000') }}>
          <Server size={18}/><b>جهاز رئيسي</b><small>قاعدة البيانات شغالة على نفس الجهاز</small>
        </button>
        <button type="button" className={role === 'client' ? 'devices-role-btn active' : 'devices-role-btn'} onClick={() => setRole('client')}>
          <Monitor size={18}/><b>جهاز فرعي</b><small>بيتصل بالجهاز الرئيسي على الشبكة</small>
        </button>
      </div>
      <div className="devices-field"><label>عنوان الاتصال</label><input dir="ltr" value={serverUrl} onChange={e => setServerUrl(e.target.value)} placeholder={role === 'server' ? 'http://127.0.0.1:8000' : 'http://192.168.1.20:8000'}/></div>
      <div className="devices-field"><label>مفتاح الاتصال (apikey)</label><input dir="ltr" value={serverKey} onChange={e => setServerKey(e.target.value)} placeholder="المفتاح اللي في ملف .env"/></div>
      <div className="devices-actions">
        <button type="button" className="printer-test" onClick={() => void testConnection()} disabled={busy}>اختبار الاتصال</button>
        <button type="button" className="primary-btn" onClick={() => void save()} disabled={busy}><Save size={16}/> حفظ وإعادة التشغيل</button>
      </div>
    </section>

    <section className="panel devices-card">
      <h2><Wifi size={17}/> ربط جهاز تاني بالجهاز الرئيسي</h2>
      <p className="devices-hint">الرابط ده بيتبني من عنوان الشبكة بتاع الجهاز الرئيسي. انسخه وابعته للجهاز التاني، وهناك الصقه في الخانة تحت واضغط «قراءة الرابط».</p>
      {role === 'server' ? (
        lanAddress ? <>
          <div className="devices-link"><code dir="ltr">{parentLink || parentUrl}</code>
            <button type="button" onClick={() => void copy(parentLink || parentUrl, 'الرابط')} disabled={!parentLink && !parentUrl}><Copy size={15}/> نسخ</button>
          </div>
          <small className="devices-hint">عنوان الجهاز على الشبكة: {lanAddress} · منفذ قاعدة البيانات 8000. لو الرابط ناقص مفتاح، اكتب المفتاح فوق الأول.</small>
        </> : <small className="devices-hint">مفيش عنوان شبكة ظاهر على الجهاز ده. وصّل الجهاز بكابل أو Wi-Fi وشغّل الصفحة تاني.</small>
      ) : <small className="devices-hint">انت على جهاز فرعي. الرابط اللي بيتنسخ من الجهاز الرئيسي هو اللي تحتاجه.</small>}
      <div className="devices-field"><label>الصق رابط الاتصال هنا</label><input dir="ltr" value={linkInput} onChange={e => setLinkInput(e.target.value)} placeholder="egsoft://connect?url=http://192.168.1.20:8000&key=..."/></div>
      <div className="devices-actions"><button type="button" className="printer-test" onClick={applyLink} disabled={!linkInput.trim()}>قراءة الرابط</button></div>
    </section>

    <section className="panel devices-card">
      <h2><Database size={17}/> قاعدة البيانات على الجهاز ده</h2>
      <label className="devices-check"><input type="checkbox" checked={managed} onChange={async e => {
        const next = e.target.checked
        const result = await window.egsoft?.setBackendManaged?.(next)
        setManaged(Boolean(result?.managed ?? next))
        setNotice(next ? 'البرنامج هيدير قاعدة البيانات بنفسه عند التشغيل الجاي.' : 'البرنامج هيعتمد على قاعدة البيانات اللي في الإعدادات.')
      }}/> البرنامج يشغّل قاعدة البيانات وخدمة الاتصال بنفسه (الجهاز الرئيسي)</label>
      <small className="devices-hint">لما تكون معلّمة، البرنامج بيشغّل قاعدة البيانات مع فتحه ويستنى لحد ما تجهز قبل شاشة الدخول. الأجهزة الفرعية مالهاش دعوة بالإعداد ده.</small>
    </section>

    {role === 'server' && <section className="panel devices-card">
      <h2><HardDriveDownload size={17}/> النسخ الاحتياطية</h2>
      <p className="devices-hint">البرنامج بيعمل نسخة من قاعدة البيانات لوحده كل مرة تقفل البرنامج، ومرة كل يوم لو سايبه فاتح. بيحتفظ بآخر 14 نسخة ويمسح الأقدم.</p>
      <div className="devices-summary devices-backup-summary">
        <div><span>آخر نسخة</span><b>{backup ? backupTime(backup.lastBackupAt) : '...'}</b></div>
        <div><span>حجمها</span><b>{backup ? backupSize(backup.lastBackupSize) : '...'}</b></div>
        <div><span>عدد النسخ المحفوظة</span><b>{backup ? backup.count : '...'}</b></div>
      </div>
      {backup?.error && <div className="devices-error">{backup.error}</div>}
      <div className="devices-actions">
        <button type="button" className="printer-test" disabled={backupBusy} onClick={async () => {
          setBackupBusy(true); setNotice(''); setError('')
          const result = await window.egsoft?.backupNow?.()
          if (result) setBackup(result)
          setBackupBusy(false)
          if (result && !result.error) setNotice('اتعملت نسخة احتياطية جديدة.')
          else setError(result?.error || 'النسخة ما كملتش. اتأكد إن قاعدة البيانات شغالة.')
        }}><HardDriveDownload size={15}/> {backupBusy ? 'بناخد نسخة...' : 'خد نسخة دلوقتي'}</button>
        <button type="button" className="printer-test" onClick={async () => {
          const result = await window.egsoft?.openBackupsFolder?.()
          if (result && !result.ok) setError('مش قادر أفتح المجلد: ' + (result.message || ''))
        }}><FolderOpen size={15}/> افتح مجلد النسخ</button>
      </div>
      <small className="devices-hint">النسخ محفوظة في مجلد بيانات التطبيق على الجهاز ده. انسخهم على فلاشة أو الهارد من وقت للتاني، عشان لو الجهاز باظ تبقى البيانات معاك.</small>
    </section>}

    <section className="panel devices-card">
      <h2><RefreshCw size={17}/> التشغيل مع الويندوز</h2>
      <label className="devices-check"><input type="checkbox" checked={autostart} onChange={e => void toggleAutostart(e.target.checked)}/> افتح التطبيق لوحده أول ما الويندوز يقوم</label>
      <small className="devices-hint">ده بيفتح التطبيق بس. قاعدة البيانات على الجهاز الرئيسي لازم تكون شغالة قبله (Docker أو الخدمة اللي بتشغلها).</small>
    </section>

    <section className="panel devices-card devices-summary">
      <h2>الوضع الحالي</h2>
      <div><span>اسم الجهاز</span><b>{info?.hostname || '—'}</b></div>
      <div><span>الدور</span><b>{saved.role === 'client' ? 'جهاز فرعي' : saved.role === 'server' ? 'جهاز رئيسي' : 'مش متظبط'}</b></div>
      <div><span>عنوان الاتصال</span><b dir="ltr">{saved.url || '—'}</b></div>
      <div><span>النسخة</span><b>{info?.isPackaged ? 'مثبتة' : 'تشغيل تطوير'}</b></div>
    </section>
  </div>
}
