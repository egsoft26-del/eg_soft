import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, Database, FolderOpen, HardDriveDownload, Laptop, Printer, RefreshCw, Save, Server, ShieldAlert, Wifi } from 'lucide-react'
import { readDeviceConfig } from '../lib/supabase'
import { clearLocalReceiptPrinter, readLocalReceiptPrinter, saveLocalReceiptPrinter, type LocalReceiptPrinter } from '../lib/devicePrinter'
import { ensureBranchIdentity, passwordProblem, readSyncConfig, readSyncState, registerBranch, saveSyncConfig, setBranchPassword, syncConfigured, syncNow, syncRegistered } from '../lib/branchSync'
import RestaurantNameCard from '../components/RestaurantNameCard'

type DeviceInfo = { hostname: string; addresses: { name: string; address: string }[]; isPackaged: boolean; autostart: boolean }
type BackupSnapshot = { running: boolean; lastBackupAt: string; lastBackupSize: number; count: number; error: string; enabled: boolean }
// جدار الحماية على الجهاز الرئيسي: لو القاعدة مش موجودة، الأجهزة الفرعية مش بتوصل للمنفذ 8000.
type FirewallStatus = { applies: boolean; allowed: boolean; state: string; message: string }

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

// كود الاتصال بيشيل معاه اسم الفرع وعملته، فالجهاز الفرعي بياخدهم من غير ما حد يكتبهم.
const buildLink = (url: string, key: string, branchName: string, currency: string) =>
  'egsoft://connect?url=' + encodeURIComponent(url) + '&key=' + encodeURIComponent(key)
  + (branchName ? '&branch=' + encodeURIComponent(branchName) : '')
  + (currency ? '&currency=' + encodeURIComponent(currency) : '')

export default function DevicesSettingsPage({ onBack }: { onBack: () => void }) {
  // الموقع ممكن يرد إن الفرع محتاج كود تنصيب: بنطلّع الخانة فوق وقتها مع السبب.
  const [installRequired, setInstallRequired] = useState('')
  // الدور وعنوان الاتصال بيتحددوا في المثبّت بس، والبرنامج بيعرضهم هنا للقراءة.
  const installed = window.egsoft?.installerDevice || null
  const saved = readDeviceConfig()
  const role: 'server' | 'client' = installed ? (installed.role === 'sub' ? 'client' : 'server') : (saved.role === 'client' ? 'client' : 'server')
  const [info, setInfo] = useState<DeviceInfo | null>(null)
  const [autostart, setAutostart] = useState(false)
  const [busy, setBusy] = useState(false)
  const [backup, setBackup] = useState<BackupSnapshot | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  // جدار الحماية: بيتبان سطر واحد بس لو الجهاز ده رئيسي والقاعدة لسه مش موجودة.
  const [firewall, setFirewall] = useState<FirewallStatus | null>(null)
  const [firewallBusy, setFirewallBusy] = useState(false)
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
      const backupResult = await window.egsoft?.backupStatus?.()
      if (backupResult) setBackup(backupResult)
      const firewallResult = await window.egsoft?.firewallStatus?.()
      if (firewallResult) setFirewall(firewallResult)
    }
    void load()
  }, [])

  const lanAddress = info?.addresses.find(entry => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(entry.address))?.address || ''
  const parentUrl = lanAddress ? 'http://' + lanAddress + ':8000' : ''
  const branchName = installed?.branchName || sync.branchName
  const branchCurrency = installed?.currency || sync.currency
  const parentLink = parentUrl && saved.key ? buildLink(parentUrl, saved.key, branchName, branchCurrency) : ''

  const copy = async (value: string, label: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('تم نسخ ' + label + '.') }
    catch { setError('مش قادر أنسخ. حدد النص وانسخه بإيدك.') }
  }

  const testConnection = async () => {
    setError(''); setNotice('')
    const target = String(saved.url || '').replace(/\/+$/, '')
    if (!target) { setError('مفيش عنوان اتصال متسجل على الجهاز ده.'); return }
    setBusy(true)
    // مهلة قصيرة: عنوان مش موجود ممكن يعلّق دقايق، والشاشة كانت بتقفل على «جاري الاختبار».
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(target + '/rest/v1/', { method: 'GET', headers: saved.key ? { apikey: saved.key } : undefined, signal: controller.signal })
      if (response.status >= 500) setError('السيرفر موجود بس بيرد بخطأ. راجع قاعدة البيانات على الجهاز الرئيسي.')
      else setNotice('السيرفر بيرد. الاتصال تمام.')
    } catch (error) {
      setError(controller.signal.aborted
        ? 'السيرفر ماردش في الوقت المتوقع. اتأكد إن الجهاز الرئيسي شغال وعلى نفس الشبكة.'
        : 'مش قادر أوصل للعنوان ده. اتأكد إن الجهاز الرئيسي شغال وعلى نفس الشبكة.')
    } finally { window.clearTimeout(timer); setBusy(false) }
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
    // الجهاز الفرعي: مفيش خانة ولا حفظ. الكلمة بتتظبط من الرئيسي بس.
    if (role !== 'server') { setError('كلمة سر موقع المالك بتتظبط من الجهاز الرئيسي، ومش بتتغيّر من الجهاز ده.'); return }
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

  // إعادة المحاولة: بترجع تطلب الصلاحية وتضيف قاعدة المنفذ 8000 على الشبكة المحلية.
  const allowFirewall = async () => {
    const bridge = window.egsoft
    if (!bridge?.firewallApply) return
    setError(''); setNotice('')
    setFirewallBusy(true)
    try {
      const result = await bridge.firewallApply()
      if (result) setFirewall(result)
      if (result?.allowed) setNotice('Windows Firewall now allows branch devices on the local network.')
    } finally { setFirewallBusy(false) }
  }

  const toggleAutostart = async (next: boolean) => {
    const bridge = window.egsoft
    if (!bridge?.setAutostart) { setError('فتح مع الويندوز متاح في النسخة المثبتة بس.'); return }
    const result = await bridge.setAutostart(next)
    if (result?.ok) { setAutostart(next); setNotice(next ? 'التطبيق هيفتح مع الويندوز.' : 'اتقفل الفتح التلقائي.') }
    else setError('مش قادر أغير إعداد الفتح مع الويندوز.')
  }

  return <div className="devices-page" dir="rtl">
      <RestaurantNameCard />
    <header className="devices-header">
      <button className="printer-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1><Laptop size={20}/> إعدادات الجهاز ده</h1><p>نوع الجهاز (رئيسي أو فرعي) وعنوان الاتصال بيتحددوا وقت تثبيت البرنامج، ومش بيتغيّروا من هنا. الباقي في الشاشة دي إعدادات الجهاز ده لوحده.</p></div>
    </header>

    {notice && <div className="devices-notice"><CheckCircle2 size={16}/>{notice}</div>}
    {error && <div className="devices-error">{error}</div>}

    <section className="panel devices-card">
      <h2><Server size={17}/> نوع الجهاز</h2>
      <div className="devices-summary">
        <div><small>الدور</small><b>{role === 'client' ? 'جهاز فرعي' : 'جهاز رئيسي'}</b></div>
        <div><small>عنوان الاتصال</small><b dir="ltr">{saved.url || '—'}</b></div>
        <div><small>اسم الجهاز</small><b>{info?.hostname || '—'}</b></div>
      </div>
      {installed?.problem && <div className="devices-error">{installed.problem}</div>}
      <p className="devices-hint">الدور وعنوان الاتصال والمفتاح بيتحددوا في خطوة «نوع الجهاز» وقت التثبيت، عشان أي مستخدم للبرنامج ما يقدرش يغيّر نظام المحل. لو محتاج تغيّرهم، أعد تثبيت البرنامج من جديد.</p>
      <div className="devices-actions">
        <button type="button" className="printer-test" onClick={() => void testConnection()} disabled={busy}>{busy ? 'بجرب...' : 'اختبار الاتصال'}</button>
      </div>
      {firewall?.applies && !firewall.allowed && <div className="devices-error devices-firewall">
        <ShieldAlert size={16}/>
        <span>{firewall.message}</span>
        <button type="button" className="printer-test" onClick={() => void allowFirewall()} disabled={firewallBusy}>{firewallBusy ? 'Allowing...' : 'Allow'}</button>
      </div>}
    </section>

    <section className="panel devices-card devices-sync-card">
      <h2><Database size={17}/> رفع بيانات الفرع للوحة المالك</h2>
      <p className="devices-hint">البرنامج بيرفع ملخص الفرع (المبيعات، الفواتير، الأصناف، الحضور) للوحة المالك كل ربع ساعة، ومرة على طول لما تقفل يوم التشغيل، ولما اللوحة تطلب تحديث. لو النت قطع، الرفع بيستنى ويرفع آخر حالة لما يرجع، ومش بيوقف الكاشير أبدًا.</p>
      {syncRegistered(sync) ? (
        <>
          <div className="devices-summary">
            <div><small>كود المحل</small><b dir="ltr">{sync.shopCode}</b></div>
            <div><small>كود الفرع</small><b dir="ltr">{sync.branchCode}</b></div>
            <div><small>الفرع</small><b>{branchName || '—'} · {branchCurrency}</b></div>
          </div>
          <small className="devices-hint">كود المحل وكود الفرع ثابتين للجهاز ده ومش بيتغيّروا بعد التسجيل، عشان بيانات الفرع ما تتلخبطش مع فرع تاني.</small>
        </>
      ) : (
        <>
          <div className="devices-summary">
            <div><small>كود المحل</small><b dir="ltr">{sync.shopCode}</b></div>
            <div><small>الفرع</small><b>{branchName || '—'} · {branchCurrency}</b></div>
            <div><small>كود الفرع</small><b dir="ltr">{sync.branchCode || 'بيتثبت...'}</b></div>
          </div>
          <small className="devices-hint">كود المحل واسم الفرع وعملته جايين مع تثبيت البرنامج، وكود الفرع بيتولّد على الجهاز ده أول تشغيل. بعد ما تسجّل، الكودين بيفضلوا ثابتين على الجهاز ده.</small>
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
      {syncState.lastStatus === 'foreign' && <div className="devices-error">النسخة دي شغالة على جهاز غير اللي اتنصبت عليه. المحل شغال عادي والرفع واقف.</div>}
      {syncState.lastError && syncState.lastStatus !== 'foreign' && <div className="devices-error">آخر خطأ: {syncState.lastError}</div>}
      {syncRegistered(sync) && (role === 'server' ? <>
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
      </> : <>
        {/* الجهاز الفرعي: الكلمة بتتظبط من الرئيسي. سطر واحد بالمعنى، ومفيش خانات ولا كود فرع. */}
        <div className="devices-subhead"><b>كلمة سر موقع المالك</b></div>
        <small className="devices-hint">كلمة سر موقع المالك بتتظبط من الجهاز الرئيسي، ومش بتتغيّر من الجهاز ده.</small>
      </>)}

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

    {role === 'server' && <section className="panel devices-card">
      <h2><Wifi size={17}/> ربط جهاز فرعي بالجهاز ده</h2>
      <p className="devices-hint">الكود ده بيتاخد من الجهاز الرئيسي ويتحط وقت تثبيت الجهاز الفرعي في خطوة «نوع الجهاز». من غير الكود ده الجهاز الفرعي ما يقدرش يوصل للمحل.</p>
      {lanAddress ? <>
        <div className="devices-link"><code dir="ltr">{parentLink || parentUrl}</code>
          <button type="button" onClick={() => void copy(parentLink || parentUrl, 'الكود')} disabled={!parentLink && !parentUrl}><Copy size={15}/> نسخ</button>
        </div>
        <small className="devices-hint">عنوان الجهاز على الشبكة: {lanAddress} · منفذ قاعدة البيانات 8000. لو الكود ناقص مفتاح، افتح البرنامج مرة تانية بعد ما قاعدة البيانات تجهز وهيطلع كامل.</small>
      </> : <small className="devices-hint">مفيش عنوان شبكة ظاهر على الجهاز ده. وصّل الجهاز بكابل أو Wi-Fi وشغّل الصفحة تاني.</small>}
    </section>}

    {role === 'server' && <section className="panel devices-card">
      <h2><Database size={17}/> قاعدة البيانات على الجهاز ده</h2>
      <p className="devices-hint">البرنامج بيشغّل قاعدة البيانات وخدمة الاتصال بنفسه مع كل فتح، وبيستنى لحد ما تجهز قبل شاشة الدخول. الإعداد ده جاي مع التثبيت ومفيش خانة هنا بتغيّره.</p>
    </section>}

    {role === 'server' && <section className="panel devices-card">
      <h2><HardDriveDownload size={17}/> النسخ الاحتياطية</h2>
      <p className="devices-hint">البرنامج بيعمل نسخة من قاعدة البيانات لوحده كل مرة تقفل يوم التشغيل، وكل مرة تقفل البرنامج، ومرة كل يوم لو سايبه فاتح. بيحتفظ بآخر 14 نسخة ويمسح الأقدم.</p>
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
  </div>
}
