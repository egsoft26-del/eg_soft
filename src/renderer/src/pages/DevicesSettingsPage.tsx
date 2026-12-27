import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, Database, FolderOpen, HardDriveDownload, Laptop, Monitor, Printer, RefreshCw, Save, Server, Wifi } from 'lucide-react'
import { readDeviceConfig } from '../lib/supabase'
import { clearLocalReceiptPrinter, readLocalReceiptPrinter, saveLocalReceiptPrinter, type LocalReceiptPrinter } from '../lib/devicePrinter'
import DeviceMoveCard from './DeviceMoveCard'
import { readMoveDecision } from '../lib/branchSync'
import { ensureBranchIdentity, passwordProblem, readSyncConfig, readSyncState, registerBranch, saveSyncConfig, setBranchPassword, syncConfigured, syncNow, syncRegistered } from '../lib/branchSync'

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
  // الموقع ممكن يرد إن الفرع محتاج كود تنصيب: بنطلّع الخانة فوق وقتها مع السبب.
  const [installRequired, setInstallRequired] = useState('')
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
  // طابعة فاتورة العميل على الجهاز ده: بتتحفظ على الجهاز نفسه، مش في قاعدة البيانات المشتركة.
  const [devicePrinter, setDevicePrinter] = useState<LocalReceiptPrinter | null>(() => readLocalReceiptPrinter())
  const [printerName, setPrinterName] = useState(() => readLocalReceiptPrinter()?.name || '')
  const [printerIp, setPrinterIp] = useState(() => readLocalReceiptPrinter()?.ip_address || '')
  const [printerPort, setPrinterPort] = useState(() => String(readLocalReceiptPrinter()?.port ?? 9100))
  const [printerWidth, setPrinterWidth] = useState(() => String(readLocalReceiptPrinter()?.paper_width ?? 80))
  const [printerTesting, setPrinterTesting] = useState(false)
  // رفع ملخص الفرع للوحة المالك.
  const [sync, setSync] = useState(() => readSyncConfig())
  const [syncState, setSyncState] = useState(() => readSyncState())
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncAdvanced, setSyncAdvanced] = useState(false)
  // كلمة سر الفرع: مش بتتخزن على الجهاز ومش بتتعرض تاني بعد الحفظ.
  const [passwordDraft, setPasswordDraft] = useState('')
  const [passwordEditing, setPasswordEditing] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)

  // كود الفرع بيتثبت عند أول تشغيل، وبعد التسجيل بيبقى للقراءة بس.
  useEffect(() => { void ensureBranchIdentity().then(next => setSync(next)) }, [])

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

  const saveSync = async () => {
    setError(''); setNotice('')
    saveSyncConfig(sync)
    setSync(readSyncConfig())
    setSyncState(readSyncState())
    if (!syncConfigured()) { setError('اكتب كود المحل وكود الفرع الأول.'); return }
    setSyncBusy(true)
    const registered = await registerBranch()
    setSync(readSyncConfig())
    setSyncState(readSyncState())
    setSyncBusy(false)
    if (registered.ok) { setInstallRequired(''); setNotice('اتحفظ واتسجل الفرع على اللوحة.') }
    else {
      // لو الرفض سببه كود التنصيب، بنطلّع الخانة فوق بالسبب بدل ما نخبيه في الإعدادات المتقدمة.
      const needsInstall = /install|تنصيب|تثبيت|تركيب|كود الفرع مطلوب/i.test(registered.message)
      setInstallRequired(needsInstall ? registered.message : '')
      setError('اتحفظ، بس تسجيل الفرع مافيش نجحش: ' + registered.message)
    }
  }

  const uploadNow = async () => {
    setError(''); setNotice('')
    if (!syncConfigured()) { setError('اكتب كود المحل وكود الفرع الأول.'); return }
    saveSyncConfig(sync)
    setSyncBusy(true)
    const result = await syncNow('manual')
    setSync(readSyncConfig())
    setSyncState(readSyncState())
    setSyncBusy(false)
    if (result.ok) setNotice('تم رفع بيانات الفرع دلوقتي.')
    else setError(result.status === 'offline' ? 'مفيش إنترنت دلوقتي. هنجرب لوحده لما يرجع.' : 'الرفع مافيش نجحش: ' + result.message)
  }

  const saveBranchPassword = async () => {
    setError(''); setNotice('')
    const problem = passwordProblem(passwordDraft)
    if (problem) { setError(problem); return }
    setPasswordBusy(true)
    const result = await setBranchPassword(passwordDraft)
    setPasswordBusy(false)
    setPasswordDraft('')
    setSyncState(readSyncState())
    // كود الفرع اللي اللوحة رجعته بيتعرض على طول جنب كلمة السر.
    setSync(readSyncConfig())
    if (result.ok) { setPasswordEditing(false); setNotice('اتظبطت كلمة سر الفرع. استخدمها مع كود الفرع على موقع المالك.') }
    else setError(result.message)
  }

  const saveDevicePrinter = () => {
    setError(''); setNotice('')
    const ip = printerIp.trim()
    const port = Number(printerPort)
    if (!ip) { setError('اكتب عنوان IP لطابعة الجهاز ده.'); return }
    if (!Number.isInteger(port) || port < 1 || port > 65535) { setError('المنفذ لازم يكون رقم من 1 إلى 65535.'); return }
    const next: LocalReceiptPrinter = { name: printerName.trim() || 'طابعة الجهاز', ip_address: ip, port, paper_width: Number(printerWidth) === 58 ? 58 : 80, copies: 1 }
    saveLocalReceiptPrinter(next)
    setDevicePrinter(next)
    setPrinterName(next.name)
    setNotice('اتحفظت طابعة الجهاز ده: ' + next.ip_address + ':' + next.port + '. فاتورة العميل من الجهاز ده هتطبع عليها.')
  }

  const clearDevicePrinter = () => {
    setError(''); setNotice('')
    clearLocalReceiptPrinter()
    setDevicePrinter(null)
    setPrinterName(''); setPrinterIp(''); setPrinterPort('9100'); setPrinterWidth('80')
    setNotice('اتمسح إعداد الجهاز ده. فاتورة العميل هترجع لطابعة الكاشير المشتركة.')
  }

  const testDevicePrinter = async () => {
    setError(''); setNotice('')
    const bridge = window.egsoft
    if (!bridge?.testPrinter) { setError('اختبار الطباعة متاح في التطبيق المثبت بس.'); return }
    const ip = printerIp.trim()
    const port = Number(printerPort)
    if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) { setError('اكتب عنوان IP ومنفذ صحيحين الأول.'); return }
    setPrinterTesting(true)
    try {
      const result = await bridge.testPrinter({ ipAddress: ip, port, paperWidth: Number(printerWidth) === 58 ? 58 : 80 })
      if (result?.ok) setNotice(result.message || 'تم إرسال ورقة الاختبار للطابعة.')
      else setError(result?.message || 'الطابعة مردتش. اتأكد إنها على نفس الشبكة ومفعّلة.')
    } catch (error) {
      setError('مش قادر أبعت للطابعة: ' + (error instanceof Error ? error.message : String(error)))
    } finally { setPrinterTesting(false) }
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

    <section className="panel devices-card devices-sync-card">
      <h2><Database size={17}/> رفع بيانات الفرع للوحة المالك</h2>
      <p className="devices-hint">البرنامج بيرفع ملخص الفرع (المبيعات، الفواتير، الأصناف، الحضور) للوحة المالك كل ربع ساعة، ومرة على طول لما تقفل يوم التشغيل، ولما اللوحة تطلب تحديث. لو النت قطع، الرفع بيستنى ويرفع آخر حالة لما يرجع، ومش بيوقف الكاشير أبدًا.</p>
      {syncRegistered(sync) ? (
        <>
          <div className="devices-summary">
            <div><small>كود المحل</small><b dir="ltr">{sync.shopCode}</b></div>
            <div><small>كود الفرع</small><b dir="ltr">{sync.branchCode}</b></div>
            <div><small>الفرع</small><b>{sync.branchName || '—'} · {sync.currency}</b></div>
          </div>
          <small className="devices-hint">كود المحل وكود الفرع ثابتين للجهاز ده ومش بيتغيّروا بعد التسجيل، عشان بيانات الفرع ما تتلخبطش مع فرع تاني. لو محتاج تنقل الفرع لجهاز تاني، ده بيتعمل من لوحة المالك.</small>
        </>
      ) : (
        <>
          <div className="devices-field"><label>كود المحل</label><input dir="ltr" value={sync.shopCode} onChange={e => setSync(old => ({ ...old, shopCode: e.target.value }))} placeholder="EE0819800E"/></div>
          <div className="devices-field"><label>اسم الفرع</label><input value={sync.branchName} onChange={e => setSync(old => ({ ...old, branchName: e.target.value }))} placeholder="الفرع الرئيسي"/></div>
          <div className="devices-field"><label>عملة الفرع</label><select value={sync.currency} onChange={e => setSync(old => ({ ...old, currency: e.target.value }))}><option value="EGP">جنيه مصري (EGP)</option><option value="SAR">ريال سعودي (SAR)</option><option value="AED">درهم إماراتي (AED)</option><option value="USD">دولار أمريكي (USD)</option></select></div>
          <small className="devices-hint">كود الفرع لسه بيتثبت. بعد ما تسجّل، الكودين بيفضلوا ثابتين على الجهاز ده.</small>
        </>
      )}
      {installRequired && !syncRegistered(sync) && <div className="devices-install-required">
        <div className="devices-field"><label>كود التنصيب مطلوب للفرع ده</label><input dir="ltr" value={sync.installCode} onChange={e => setSync(old => ({ ...old, installCode: e.target.value.toUpperCase() }))} placeholder="الكود اللي الموقع بيديه"/></div>
        <small className="devices-hint">الموقع رفض التسجيل لأنه محتاج كود تنصيب. الكود ده بتجيبه من موقع المالك لما تضيف الفرع، وبيتحط هنا مرة واحدة. سبب الرفع: {installRequired}</small>
      </div>}
      {/* الإعدادات التقنية مخفية: صاحب المحل مش المفروض يشوف عنوان قاعدة بيانات ولا مفتاح. */}
      <button type="button" className="devices-advanced-toggle" onClick={() => setSyncAdvanced(value => !value)}>{syncAdvanced ? 'إخفاء الإعدادات المتقدمة' : 'إعدادات متقدمة'}</button>
      {syncAdvanced && <>
        <div className="devices-field"><label>عنوان اللوحة (URL)</label><input dir="ltr" value={sync.urlOverride} onChange={e => setSync(old => ({ ...old, urlOverride: e.target.value }))} placeholder="https://xxxx.supabase.co"/></div>
        <div className="devices-field"><label>المفتاح المنشور (publishable)</label><input dir="ltr" value={sync.keyOverride} onChange={e => setSync(old => ({ ...old, keyOverride: e.target.value }))} placeholder="المفتاح المنشور للمشروع"/></div>
        {syncRegistered(sync) ? null : <div className="devices-field"><label>كود التنصيب (لو الموقع طلبه)</label><input dir="ltr" value={sync.installCode} onChange={e => setSync(old => ({ ...old, installCode: e.target.value.toUpperCase() }))} placeholder="اتركه فاضي لو مش معاك"/><small className="devices-hint">الموقع بيديك الكود ده لما تضيف الفرع عليه. لو الفرع مش محتاج كود، سيبه فاضي.</small></div>}
        <small className="devices-hint">العنوان والمفتاح بيتحطوا وقت بناء النسخة، والرفع ما بيشتغلش غير لو موجودين. مفتاح الخدمة (service) مش موجود في التطبيق ومش المفروض يتكتب هنا.</small>
        {syncRegistered(sync) ? null : <>
          <div className="devices-field"><label>الفرع اتعمل على الموقع بالفعل؟ اكتب كود الفرع هنا</label><input dir="ltr" value={sync.branchCode} onChange={e => setSync(old => ({ ...old, branchCode: e.target.value }))} placeholder="اتركه فاضي لو بتسجّل الفرع من هنا"/></div>
          <div className="devices-field"><label>مفتاح الرفع (ingest key) من الموقع</label><input dir="ltr" value={sync.ingestKey} onChange={e => setSync(old => ({ ...old, ingestKey: e.target.value }))} placeholder="لو الفرع اتعمل على الموقع، الصق المفتاح هنا"/></div>
          <small className="devices-hint">لو الفرع جديد، سيب الخانتين دول فاضيين: البرنامج هيسجّله ويجيب المفتاح لوحده، وكود الفرع بيتولّد ويتثبت على الجهاز.</small>
        </>}
      </>}
      <div className="devices-summary">
        <div><small>آخر رفع ناجح</small><b>{syncState.lastSuccessAt ? new Date(syncState.lastSuccessAt).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'لسه مفيش رفع'}</b></div>
        <div><small>آخر محاولة</small><b>{syncState.lastAttemptAt ? new Date(syncState.lastAttemptAt).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}</b></div>
        <div><small>الحالة</small><b>{syncState.lastStatus === 'ok' ? 'بيترفع تمام' : syncState.lastStatus === 'failed' ? 'فشل آخر رفع' : syncState.lastStatus === 'offline' ? 'مستني النت' : sync.branchId ? 'متسجل وجاهز' : 'لسه ما اتسجلش'}</b></div>
      </div>
      {/* أول رفع ناجح: بيبان بالاسم والوقت، عشان صاحب المحل يقول بنظرة واحدة إن فرعه وصل للوحة. */}
      {syncState.firstSuccessAt && <div className="devices-notice"><CheckCircle2 size={16}/> أول مرة يوصل الفرع للوحة: {syncState.firstSuccessBranch || 'الفرع'} — {new Date(syncState.firstSuccessAt).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
      {readMoveDecision() && <div className="devices-notice">قرار الموقع بخصوص نقل الجهاز: {(readMoveDecision()?.decision === 'handed_over' || readMoveDecision()?.startOver) ? 'موافقة على التسليم — الجهاز بيسلّم المحل ويبدأ من جديد' : readMoveDecision()?.decision === 'approved' ? 'موافقة على استبدال الجهاز — نفس المحل هيكمل على الجهاز ده' : readMoveDecision()?.decision === 'refused' ? 'مرفوض — الجهاز بيفضل شغال محلي من غير رفع' : 'مستني قرار الموقع'}</div>}
      {syncState.lastStatus === 'foreign' && <div className="devices-error">النسخة دي شغالة على جهاز غير اللي اتنصبت عليه. المحل شغال عادي والرفع واقف، وطلب النقل اتبعت للموقع ومستني موافقة صاحب البرنامج. لو الجهاز اتباع لمحل تاني، الموافقة بتسلّمه للمحل الجديد وبيبدأ من جديد.</div>}
      {syncState.lastError && syncState.lastStatus !== 'foreign' && <div className="devices-error">آخر خطأ: {syncState.lastError}</div>}
      {syncRegistered(sync) && <>
        <div className="devices-subhead"><b>كلمة سر الفرع على موقع المالك</b></div>
        <div className="devices-summary"><div><small>كود الفرع (بتكتبه مع كلمة السر على الموقع)</small><b dir="ltr">{sync.serverBranchCode || sync.branchCode}</b></div></div>
        <small className="devices-hint">كود الفرع وكلمة السر دول اللي بتكتبهم على موقع المالك عشان تضيف الفرع ده لحسابك. كلمة السر مش بتتخزن على الجهاز ومش بتتعرض تاني بعد الحفظ، ولو نسيتها اضغط «تغيير كلمة السر» وحطّ واحدة جديدة — التغيير بيسري على الموقع على طول.</small>
        {syncState.passwordSetAt && !passwordEditing && <div className="devices-notice"><CheckCircle2 size={16}/> كلمة السر متظبطة — آخر تغيير {new Date(syncState.passwordSetAt).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
        {(!syncState.passwordSetAt || passwordEditing) && <>
          <div className="devices-field"><label>كلمة السر الجديدة</label><input type="password" dir="ltr" value={passwordDraft} onChange={e => setPasswordDraft(e.target.value)} placeholder="8 حروف أو أرقام على الأقل" autoComplete="new-password"/></div>
          <div className="devices-actions">
            <button type="button" className="primary-btn" onClick={() => void saveBranchPassword()} disabled={passwordBusy}>{passwordBusy ? 'جاري الحفظ...' : syncState.passwordSetAt ? 'حفظ كلمة السر الجديدة' : 'حفظ كلمة السر'}</button>
            {passwordEditing && <button type="button" className="printer-cancel" onClick={() => { setPasswordEditing(false); setPasswordDraft('') }}>إلغاء</button>}
          </div>
        </>}
        {syncState.passwordSetAt && !passwordEditing && <div className="devices-actions"><button type="button" className="printer-test" onClick={() => { setPasswordEditing(true); setError(''); setNotice('') }}>تغيير كلمة السر</button></div>}
      </>}

      <div className="devices-actions">
        <button type="button" className="primary-btn" onClick={() => void saveSync()} disabled={syncBusy}><Save size={16}/> {syncBusy ? 'جاري التسجيل...' : 'حفظ وتسجيل الفرع'}</button>
        <button type="button" className="printer-test" onClick={() => void uploadNow()} disabled={syncBusy}>{syncBusy ? 'بيترفع...' : 'ارفع دلوقتي'}</button>
      </div>
    </section>

    <section className="panel devices-card devices-printer-card">
      <h2><Printer size={17}/> طابعة فاتورة العميل على الجهاز ده</h2>
      <p className="devices-hint">كل جهاز بيطبع فاتورة العميل على طابعته هو، عشان جهازين في نفس المحل ما يطبعوش على ورق بعض. الإعداد ده بيتحفظ على الجهاز ده بس، ومش بيتشارك مع الأجهزة التانية. طابعات المطبخ والبار بتفضل مشتركة من إعدادات الطابعات.</p>
      {devicePrinter ? (
        <div className="devices-summary">
          <div><small>الطابعة المستخدمة على الجهاز ده</small><b>{devicePrinter.name}</b></div>
          <div><small>العنوان</small><b dir="ltr">{devicePrinter.ip_address}:{devicePrinter.port}</b></div>
          <div><small>عرض الورق</small><b>{devicePrinter.paper_width} مم</b></div>
        </div>
      ) : (
        <p className="devices-hint">الجهاز ده لسه ماتظبطش، ففاتورة العميل بتطبع على طابعة الكاشير المشتركة من إعدادات الطابعات.</p>
      )}
      <div className="devices-field"><label>اسم الطابعة</label><input value={printerName} onChange={e => setPrinterName(e.target.value)} placeholder="مثال: طابعة كاشير 1"/></div>
      <div className="devices-field"><label>عنوان IP للطابعة</label><input dir="ltr" value={printerIp} onChange={e => setPrinterIp(e.target.value)} placeholder="192.168.1.150"/></div>
      <div className="devices-field"><label>Port / منفذ RAW</label><input dir="ltr" inputMode="numeric" value={printerPort} onChange={e => setPrinterPort(e.target.value.replace(/[^0-9]/g, ''))} placeholder="9100"/></div>
      <div className="devices-field"><label>عرض الورق</label><select value={printerWidth} onChange={e => setPrinterWidth(e.target.value)}><option value="80">80 مم (عريض)</option><option value="58">58 مم (صغير)</option></select></div>
      <div className="devices-actions">
        <button type="button" className="printer-test" onClick={() => void testDevicePrinter()} disabled={printerTesting}>{printerTesting ? 'جاري الاختبار' : 'اختبار الطباعة'}</button>
        <button type="button" className="primary-btn" onClick={saveDevicePrinter}><Save size={16}/> حفظ على الجهاز ده</button>
        {devicePrinter && <button type="button" className="printer-cancel" onClick={clearDevicePrinter}>امسح إعداد الجهاز</button>}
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

    <DeviceMoveCard shopName={sync.branchName || sync.shopCode} onDone={() => { setNotice('الجهاز اتنقل لمحل جديد. سجّل الفرع الجديد من نفس الشاشة.') }} />
  </div>
}
