import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, Database, FolderOpen, HardDriveDownload, Laptop, Printer, RefreshCw, Save, Server, ShieldAlert, Wifi } from 'lucide-react'
import { readDeviceConfig } from '../lib/supabase'
import { clearLocalReceiptPrinter, readLocalReceiptPrinter, saveLocalReceiptPrinter, type LocalReceiptPrinter } from '../lib/devicePrinter'
import { ensureBranchIdentity, ownerUsernameProblem, passwordProblem, readSyncConfig, readSyncState, registerBranch, saveBranchCode, saveSyncConfig, setBranchPassword, syncConfigured, syncNow, syncRegistered } from '../lib/branchSync'
import RestaurantNameCard from '../components/RestaurantNameCard'
import ShopScreensCard from '../components/ShopScreensCard'
import { formatBusinessDate } from '../lib/businessDay'

type DeviceInfo = { hostname: string; addresses: { name: string; address: string }[]; isPackaged: boolean; autostart: boolean; lanUrl: string; lanReachable: boolean; addressUrl: string; addressFallback: string; shopId: string; firewall: string; gatewayMode: string }
type BackupSnapshot = { running: boolean; lastBackupAt: string; lastBackupDate?: string; lastBackupSize: number; count: number; error: string; enabled: boolean }
// جدار الحماية على الجهاز الرئيسي: لو القاعدة مش موجودة، الأجهزة الفرعية مش بتوصل للمنفذ 8000.
type FirewallStatus = { applies: boolean; allowed: boolean; state: string; message: string }

const backupSize = (bytes: number) => {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' كيلوبايت'
  return (bytes / (1024 * 1024)).toFixed(1) + ' ميجابايت'
}

// كود الاتصال: الاسم اللي الجهاز الرئيسي معروف بيه على الشبكة الأول، والعنوان الرقمي احتياطي،
// ورقم المحل عشان الفرع يتأكد إنه وصل لمحله. الاسم مش بيتغيّر لما الراوتر يوزّع عنوان جديد،
// فالكود بيفضل شغال.
const buildLink = (primary: string, fallback: string, key: string, shopId: string, branchName: string, currency: string) =>
  'egsoft://connect?url=' + encodeURIComponent(primary) + '&key=' + encodeURIComponent(key)
  + (fallback ? '&ip=' + encodeURIComponent(fallback) : '')
  + (shopId ? '&shop=' + encodeURIComponent(shopId) : '')
  + (branchName ? '&branch=' + encodeURIComponent(branchName) : '')
  + (currency ? '&currency=' + encodeURIComponent(currency) : '')

// نتيجة اختبار الاتصال: جاية من العملية الرئيسية بعد طلبات حقيقية على الشبكة.
type ConnectionTest = {
  ok: boolean
  device: 'main' | 'sub'
  target: string
  steps: { id: string; ok: boolean; label: string }[]
  title: string
  advice: string
  fix: '' | 'firewall' | 'restart' | 'rediscover' | 'reinstall' | 'open-main'
  detail: string
}
type GatewayInfo = { hostname: string; addressUrl: string; addressFallback: string; lanUrl: string; lanReachable: boolean; firewall: string; autostart: boolean; gatewayMode: string; shopId: string }

export default function DevicesSettingsPage({ onBack, isOwner, signedIn }: { onBack: () => void; isOwner: boolean; signedIn: boolean }) {
  // الموقع ممكن يرد إن الفرع محتاج كود تنصيب: بنطلّع الخانة فوق وقتها مع السبب.
  const [installRequired, setInstallRequired] = useState('')
  // الدور وعنوان الاتصال بيتحددوا في المثبّت بس، والبرنامج بيعرضهم هنا للقراءة.
  const installed = window.egsoft?.installerDevice || null
  const saved = readDeviceConfig()
  const role: 'server' | 'client' = installed ? (installed.role === 'sub' ? 'client' : 'server') : (saved.role === 'client' ? 'client' : 'server')
  const [info, setInfo] = useState<DeviceInfo | null>(null)
  const [autostart, setAutostart] = useState(false)
  const [backup, setBackup] = useState<BackupSnapshot | null>(null)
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
  // اختبار الاتصال بالجهاز الرئيسي: النتيجة بالعربي البسيط، والتفاصيل التقنية تحت سطر «تفاصيل».
  const [test, setTest] = useState<ConnectionTest | null>(null)
  const [testing, setTesting] = useState(false)
  const [showDetail, setShowDetail] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [gateway, setGateway] = useState<GatewayInfo | null>(null)
  // رفع ملخص الفرع للوحة المالك.
  const [sync, setSync] = useState(() => readSyncConfig())
  const [syncState, setSyncState] = useState(() => readSyncState())
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncAdvanced, setSyncAdvanced] = useState(false)
  // كلمة سر الفرع: مش بتتخزن على الجهاز ومش بتتعرض تاني بعد الحفظ.
  const [passwordDraft, setPasswordDraft] = useState('')
  const [passwordEditing, setPasswordEditing] = useState(false)
  // حساب المالك (كود الفرع + اسم المستخدم + كلمة السر) بيتحفظ من زرار واحد.
  const [ownerAccountBusy, setOwnerAccountBusy] = useState(false)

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
      const gatewayResult = await window.egsoft?.gatewayInfo?.()
      if (gatewayResult) setGateway(gatewayResult)
    }
    void load()
  }, [])

  const lanAddress = info?.addresses.find(entry => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(entry.address))?.address || ''
  // الاسم هو الأساس في كود الاتصال، والعنوان الرقمي احتياطي.
  const hostUrl = info?.addressUrl || (info?.hostname ? 'http://' + info.hostname + ':8000' : '')
  const ipUrl = info?.addressFallback || (lanAddress ? 'http://' + lanAddress + ':8000' : '')
  const parentUrl = hostUrl || ipUrl
  const branchName = installed?.branchName || sync.branchName
  const branchCurrency = installed?.currency || sync.currency
  const parentLink = parentUrl && saved.key
    ? buildLink(parentUrl, hostUrl ? ipUrl : '', saved.key, info?.shopId || gateway?.shopId || '', branchName, branchCurrency)
    : ''
  const firewallLabel = gateway?.firewall === 'ready' ? 'مسموح' : gateway?.firewall === 'missing' || gateway?.firewall === 'declined' || gateway?.firewall === 'failed' ? 'محتاج إذن' : '—'

  const copy = async (value: string, label: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('تم نسخ ' + label + '.') }
    catch { setError('مش قادر أنسخ. حدد النص وانسخه بإيدك.') }
  }

  // الاختبار بيتم في العملية الرئيسية: بتفتح اتصال حقيقي على المنفذ، وبتسأل الخدمة عن نفسها
  // وعن المفتاح وقاعدة البيانات، وبترجع نتيجة واحدة مفهومة. مفيش أرقام منافذ ولا أكواد هنا.
  const runTest = async () => {
    const bridge = window.egsoft
    if (!bridge?.testConnection) { setError('اختبار الاتصال متاح في التطبيق المثبت بس.'); return }
    setError(''); setNotice(''); setTesting(true); setShowDetail(false)
    try {
      const result = await bridge.testConnection()
      setTest(result)
      if (result.ok) setNotice(result.title)
      const gatewayResult = await bridge.gatewayInfo?.()
      if (gatewayResult) setGateway(gatewayResult)
      // العنوان المنشور ممكن يكون اتغيّر (الراوتر وزّع عنوان جديد)، فبنقراه تاني مع كل اختبار.
      const refreshed = await bridge.deviceInfo?.()
      if (refreshed) { setInfo(refreshed); setAutostart(Boolean(refreshed.autostart)) }
    } catch (error) {
      setError('مش قادر أكمّل الاختبار: ' + (error instanceof Error ? error.message : String(error)))
    } finally { setTesting(false) }
  }

  // إضافة استثناء جدار الحماية: ويندوز بيطلب صلاحية المسؤول، ولو اترفض بنقولها بوضوح.
  const fixFirewall = async () => {
    const bridge = window.egsoft
    if (!bridge?.firewallApply) return
    setError(''); setNotice(''); setFixing(true)
    try {
      const result = await bridge.firewallApply()
      setFirewall(result)
      if (result?.allowed) setNotice('سمحت للأجهزة التانية توصل للجهاز ده. جرّب الاختبار تاني.')
      else setError(result?.message || 'الاستثناء ماتضافش. وافق على سؤال ويندوز اللي بيطلب صلاحية المسؤول.')
      const gatewayResult = await bridge.gatewayInfo?.()
      if (gatewayResult) setGateway(gatewayResult)
    } finally { setFixing(false) }
  }

  // تشغيل البوابة من جديد على الجهاز الرئيسي من غير ما حد يقفل البرنامج.
  const restartGateway = async () => {
    const bridge = window.egsoft
    if (!bridge?.gatewayRestart) return
    setError(''); setNotice(''); setFixing(true)
    try {
      const result = await bridge.gatewayRestart()
      if (result.ok) setNotice('الاتصال شغال تاني.')
      else setError('مش قادر أشغّل الاتصال. اقفل البرنامج وافتحه تاني.')
    } finally { setFixing(false) }
    await runTest()
  }

  // الجهاز الفرعي بيدوّر على الرئيسي تاني: بالاسم، بالعنوان، وبمسح الشبكة.
  const recoverMain = async () => {
    const bridge = window.egsoft
    if (!bridge?.recoverMainAddress) return
    setError(''); setNotice(''); setFixing(true)
    try {
      const result = await bridge.recoverMainAddress()
      if (!result.ok) { setError('مش لاقي الجهاز الرئيسي على الشبكة. اتأكد إنه شغال ومتوصّل على نفس الراوتر.'); return }
      try {
        window.localStorage.setItem('egsoft.server.url', result.url)
        if (result.key) window.localStorage.setItem('egsoft.server.key', result.key)
      } catch { /* بنكمل بالعنوان القديم */ }
      setNotice('لقيت الجهاز الرئيسي. البرنامج هيعيد التحميل دلوقتي.')
      window.setTimeout(() => window.location.reload(), 1200)
    } finally { setFixing(false) }
  }

  const saveSync = async () => {
    setError(''); setNotice('')
    saveSyncConfig(sync)
    // كود الفرع بيتثبت في ملف الهوية كمان، عشان اللوحة والجهاز يفضلوا بيقولوا نفس الكود.
    if (sync.branchCode) await saveBranchCode(sync.branchCode)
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

  // حساب المالك على الموقع: كود الفرع واسم الفرع واسم المستخدم وكلمة السر، ومعاهم علامة
  // «إضافة فرع» اللي بتقول إن الفرع ده بيتضاف على حساب موجود ولا بيعمل الحساب أول مرة.
  // الاسم والكود بيتحفظوا على الجهاز (مش أسرار)، وكلمة السر بتتبعت للوحة بالـingest key وبس
  // وما بيتحفظش منها حاجة على الجهاز غير وقت آخر تغيير.
  const saveOwnerAccount = async () => {
    setError(''); setNotice('')
    // صاحب المحل بس: الهوية مش صلاحية، فمستخدم معاه كل الصلاحيات ما يقدرش يبعت اسم مستخدم
    // ولا كلمة سر لحساب المالك حتى لو الخانات اتنادات من مكان تاني.
    if (!isOwner) { setError('حساب المالك على الموقع بيتظبط من حساب صاحب المحل بس.'); return }
    // الجهاز الفرعي: مفيش خانات ولا حفظ. بيانات الحساب بتتظبط من الرئيسي بس.
    if (role !== 'server') { setError('حساب موقع المالك بيتظبط من الجهاز الرئيسي، ومش من الجهاز ده.'); return }
    const username = String(sync.ownerUsername || '').trim()
    const usernameProblem = ownerUsernameProblem(username)
    if (usernameProblem) { setError(usernameProblem); return }
    const branchCode = String(sync.branchCode || '').trim().toUpperCase()
    if (!branchCode) { setError('كود الفرع لسه بيتثبت. اقفل الشاشة وافتحها تاني وجرب.'); return }
    const siteBranchName = String(sync.siteBranchName || '').trim() || String(branchName || '').trim()
    if (!siteBranchName) { setError('اكتب اسم الفرع اللي هيظهر بيه على موقع المالك.'); return }
    if (!syncConfigured(sync)) { setError('كمّل كود المحل الأول.'); return }
    const changingPassword = Boolean(passwordDraft)
    if (changingPassword) {
      const problem = passwordProblem(passwordDraft)
      if (problem) { setError(problem); return }
    } else if (!syncState.passwordSetAt) {
      // أول مرة على الجهاز الرئيسي: الاسم والكلمة بيتكتبوا مع بعض.
      setError('اكتب كلمة السر اللي بتدخل بيه على موقع المالك.')
      return
    }
    setOwnerAccountBusy(true)
    try {
      // الكود والاسم بيتحفظوا الأول، عشان لو النت قطع بعد كده القيم تفضل على الجهاز.
      // الاسم بيتحفظ قبل الكود: saveBranchCode بيكمل على الإعدادات المحفوظة.
      saveSyncConfig({ ...sync, ownerUsername: username, siteBranchName })
      setSync(branchCode !== sync.branchCode ? await saveBranchCode(branchCode) : readSyncConfig())
      let late = ''
      if (!syncRegistered(readSyncConfig())) {
        // أول تسجيل: اسم المستخدم بيروح مع التسجيل نفسه.
        const registered = await registerBranch()
        setSync(readSyncConfig()); setSyncState(readSyncState())
        if (!registered.ok) { setError('اسم المستخدم اتحفظ على الجهاز، بس تسجيل الفرع مافيش نجحش: ' + registered.message); return }
      } else {
        // الفرع متسجل قبل كده: الاسم بيوصل اللوحة مع الرفع، فالرفع بيتبعت على طول بعد الحفظ.
        const pushed = await syncNow('manual')
        setSync(readSyncConfig()); setSyncState(readSyncState())
        if (!pushed.ok && pushed.status !== 'skipped') late = 'اسم المستخدم اتحفظ على الجهاز وهيبعت مع أول رفع ناجح.'
      }
      if (changingPassword) {
        const result = await setBranchPassword(passwordDraft)
        setSync(readSyncConfig()); setSyncState(readSyncState())
        setPasswordDraft('')
        if (!result.ok) { setError(late ? late + ' ' + result.message : result.message); return }
        setPasswordEditing(false)
      }
      setNotice([late, changingPassword ? 'اتحفظت بيانات الحساب واتظبطت كلمة السر على الموقع. استخدمهم مع كود الفرع على موقع المالك.' : 'اتحفظ اسم المستخدم على الجهاز.'].filter(Boolean).join(' '))
    } finally {
      setOwnerAccountBusy(false)
    }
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
      {/* اسم المطعم اللي اتكتب في المثبّت مش بيتغيّر من هنا: الخانة بتظهر بس للنسخ القديمة
          اللي اتسطبت قبل ما المثبّت يسأل عنه. */}
      {installed?.restaurantName ? null : <RestaurantNameCard />}
      <ShopScreensCard />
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

      {/* الاختبار بيفتح اتصال حقيقي ويسأل: الجهاز بيرد؟ المنفذ مفتوح؟ المفتاح مقبول؟ قاعدة البيانات شغالة؟
          والنتيجة جملة واحدة، والتفاصيل التقنية تحت سطر «تفاصيل» بس. */}
      <div className="devices-actions">
        <button type="button" className="printer-test" onClick={() => void runTest()} disabled={testing}>{testing ? 'بجرب...' : 'اختبار الاتصال بالجهاز الرئيسي'}</button>
        {test?.fix === 'firewall' && <button type="button" className="primary-btn" onClick={() => void fixFirewall()} disabled={fixing}>{fixing ? 'بسمح...' : 'اسمح للأجهزة التانية'}</button>}
        {test?.fix === 'restart' && <button type="button" className="primary-btn" onClick={() => void restartGateway()} disabled={fixing}>{fixing ? 'بشغّل...' : 'تشغيل الاتصال من جديد'}</button>}
        {test?.fix === 'rediscover' && <button type="button" className="primary-btn" onClick={() => void recoverMain()} disabled={fixing}>{fixing ? 'بدوّر...' : 'دوّر على الجهاز الرئيسي'}</button>}
      </div>
      {test && <div className={test.ok ? 'devices-test devices-test-ok' : 'devices-test devices-test-bad'}>
        <b>{test.title}</b>
        {test.advice && <p>{test.advice}</p>}
        <ul className="devices-steps">
          {test.steps.map(step => <li key={step.id} className={step.ok ? 'devices-step-ok' : 'devices-step-bad'}>{step.ok ? '✓' : '✗'} {step.label}</li>)}
        </ul>
        <button type="button" className="devices-advanced-toggle" onClick={() => setShowDetail(value => !value)}>{showDetail ? 'إخفاء التفاصيل' : 'تفاصيل'}</button>
        {showDetail && <pre className="startup-detail" dir="ltr">{test.detail || 'مفيش تفاصيل.'}</pre>}
      </div>}
      {firewall?.applies && !firewall.allowed && <div className="devices-error devices-firewall">
        <ShieldAlert size={16}/>
        <span>{firewall.message}</span>
        <button type="button" className="printer-test" onClick={() => void allowFirewall()} disabled={firewallBusy}>{firewallBusy ? 'بسمح...' : 'اسمح'}</button>
      </div>}
    </section>

    {/* الجهاز الفرعي مالوش دعوة بالرفع خالص: الكارت ده بيتشال من شاشته، مش بيتقفل ولا بيتعطّل،
        عشان ما يبقاش فيه زرار بيرفض ولا كود محل بيقول حاجة غير اللي الموقع عارفه. */}
    {role === 'server' && <section className="panel devices-card devices-sync-card">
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
          <div className="devices-field"><label>مفتاح الرفع (ingest key) من الموقع</label><input dir="ltr" value={sync.ingestKey} onChange={e => setSync(old => ({ ...old, ingestKey: e.target.value }))} placeholder="لو الفرع اتعمل على الموقع، الصق المفتاح هنا"/></div>
          <small className="devices-hint">لو الفرع جديد، سيب الخانة دي فاضية: البرنامج هيسجّله ويجيب المفتاح لوحده. كود الفرع اللي هيتسجل بيه فوق في خانة حساب المالك.</small>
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
      {/* حساب المالك على الموقع: كود الفرع واسم الفرع واسم المستخدم وكلمة السر. أول فرع بيعمل
          الحساب، وأي فرع تاني بيتضاف على نفس الحساب بنفس الاسم والكلمة. الفرعي مالوش أي خانة منهم.
          وكله لصاحب المحل بس: أي مستخدم تاني — حتى لو معاه كل الصلاحيات — مايشوفش الجزء ده خالص. */}
      {isOwner ? (role === 'server' ? <>
        <div className="devices-subhead"><b>حساب المالك على الموقع</b></div>
        <small className="devices-hint">كود الفرع واسم الفرع واسم المستخدم وكلمة السر دول اللي بتدخل بيهم على موقع المالك. أول فرع بيعمل الحساب، وأي فرع تاني على جهاز رئيسي تاني بيتضاف على نفس الحساب بنفس اسم المستخدم ونفس كلمة السر، والفرعين بيظهروا على الموقع تحت حساب واحد.</small>
        {!syncRegistered(sync) && <>
          <label className="devices-check"><input type="checkbox" checked={sync.ownerAccountExists} onChange={e => setSync(old => ({ ...old, ownerAccountExists: e.target.checked }))}/> إضافة فرع</label>
          <small className="devices-hint">{sync.ownerAccountExists
            ? 'عندك حساب على الموقع بالفعل: الفرع ده هيتضاف عليه بنفس اسم المستخدم وكلمة السر، وما بيتعملش حساب تاني.'
            : 'ده أول فرع: الحساب هيتعمل على الموقع باسم المستخدم وكلمة السر اللي تحت. لو الحساب موجود بالفعل، علّم «إضافة فرع».'}</small>
        </>}
        {!syncRegistered(sync) && <div className="devices-field">
          <label>كود الفرع</label>
          {/* للقراءة بس: الكود بيتولد على الجهاز ده لوحده، واللي بيتعرض هو اللي الفرع هيتسجل بيه. */}
          <input dir="ltr" value={sync.branchCode} readOnly placeholder="بيتولد..." onFocus={e => e.currentTarget.select()}/>
          <small className="devices-hint">الكود ده بيتولد على الجهاز ده لوحده أول ما الشاشة تفتح، والفرع بيتسجل بيه على الموقع. مش محتاج تكتبه ولا تغيّره، وبعد التسجيل بيثبت.</small>
        </div>}
        {!syncRegistered(sync) && <div className="devices-field">
          <label>اسم الفرع على الموقع</label>
          <input value={sync.siteBranchName} onChange={e => setSync(old => ({ ...old, siteBranchName: e.target.value }))} placeholder={branchName || 'مثال: فرع المعادي'}/>
          <small className="devices-hint">الاسم اللي هتشوف بيه الفرع على موقع المالك. لو سيبته فاضي، البرنامج بيستخدم اسم الفرع اللي اتكتب وقت التثبيت.</small>
        </div>}
        {syncRegistered(sync) && <div className="devices-summary">
          <div><small>كود الفرع (بتكتبه على الموقع)</small><b dir="ltr">{sync.serverBranchCode || sync.branchCode}</b></div>
          <div><small>اسم الفرع على الموقع</small><b>{sync.siteBranchName || branchName || '—'}</b></div>
          <div><small>الفرع</small><b>{sync.ownerAccountExists ? 'متضاف على حساب موجود' : 'أول فرع في الحساب'}</b></div>
        </div>}
        <div className="devices-field">
          <label>اسم المستخدم على موقع المالك (الإيميل أو اسم المستخدم)</label>
          <input dir="ltr" value={sync.ownerUsername} onChange={e => setSync(old => ({ ...old, ownerUsername: e.target.value }))} placeholder="name@example.com" autoComplete="username" spellCheck={false}/>
          <small className="devices-hint">{syncState.ownerUsernameSent && syncState.ownerUsernameSent === sync.ownerUsername ? 'اسم المستخدم ده متسجل على الموقع للفرع.' : 'اسم المستخدم مش سر: بيتحفظ مع كود الفرع، وبيتبعت مع تسجيل الفرع ومع كل رفع، والموقع بيربط بيه الفرع بحسابك.'}</small>
        </div>
        {syncState.passwordSetAt && !passwordEditing && <div className="devices-notice"><CheckCircle2 size={16}/> كلمة السر متظبطة — آخر تغيير {new Date(syncState.passwordSetAt).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
        {(!syncState.passwordSetAt || passwordEditing) && <div className="devices-field">
          <label>{syncState.passwordSetAt ? 'كلمة السر الجديدة' : 'كلمة السر'}</label>
          <input type="password" dir="ltr" value={passwordDraft} onChange={e => setPasswordDraft(e.target.value)} placeholder="8 حروف أو أرقام على الأقل" autoComplete="new-password"/>
          <small className="devices-hint">كلمة السر مش بتتخزن على الجهاز ومش بتتعرض تاني بعد الحفظ. لو نسيتها، اكتب واحدة جديدة هنا والتغيير بيسري على الموقع على طول.</small>
        </div>}
        <div className="devices-actions">
          <button type="button" className="primary-btn" onClick={() => void saveOwnerAccount()} disabled={ownerAccountBusy}><Save size={16}/> {ownerAccountBusy ? 'جاري الحفظ...' : syncState.passwordSetAt && !passwordEditing ? 'حفظ اسم المستخدم' : 'حفظ بيانات الحساب'}</button>
          {syncState.passwordSetAt && !passwordEditing && <button type="button" className="printer-test" onClick={() => { setPasswordEditing(true); setError(''); setNotice('') }}>تغيير كلمة السر</button>}
          {passwordEditing && <button type="button" className="printer-cancel" onClick={() => { setPasswordEditing(false); setPasswordDraft('') }}>إلغاء</button>}
        </div>
      </> : <>
        {/* الجهاز الفرعي: بيانات الحساب بتتظبط من الرئيسي. سطر واحد بالمعنى، ومفيش خانات ولا كود فرع. */}
        <div className="devices-subhead"><b>حساب المالك على الموقع</b></div>
        <small className="devices-hint">حساب المالك على الموقع (كود الفرع واسم الفرع واسم المستخدم وكلمة السر) بيتظبط من الجهاز الرئيسي، ومش بيتغيّر من الجهاز ده.</small>
      </>) : !signedIn ? <>
        {/* مفيش حد داخل: مفيش خانات ولا قيم، بس سطر يقول إن الجزء ده لصاحب المحل بعد الدخول. */}
        <div className="devices-subhead"><b>حساب المالك على الموقع</b></div>
        <small className="devices-hint">حساب المالك على الموقع بيظهر بعد تسجيل الدخول بحساب صاحب المحل.</small>
      </> : null}

      <div className="devices-actions">
        <button type="button" className="primary-btn" onClick={() => void saveSync()} disabled={syncBusy}><Save size={16}/> {syncBusy ? 'جاري التسجيل...' : 'حفظ وتسجيل الفرع'}</button>
        <button type="button" className="printer-test" onClick={() => void uploadNow()} disabled={syncBusy}>{syncBusy ? 'بيترفع...' : 'ارفع دلوقتي'}</button>
      </div>
    </section>}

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
      <div className="devices-summary">
        <div><small>اسم الجهاز على الشبكة</small><b dir="ltr">{info?.hostname || gateway?.hostname || '—'}</b></div>
        <div><small>العنوان</small><b dir="ltr">{hostUrl || '—'}</b></div>
        <div><small>العنوان الاحتياطي</small><b dir="ltr">{ipUrl || '—'}</b></div>
        <div><small>جدار الحماية</small><b>{firewallLabel}</b></div>
      </div>
      {/* لو جدار الحماية لسه مش مسموح، السطر اللي فوق في «نوع الجهاز» هو اللي بيقولها وبيضيفها بضغطة. */}
      <small className="devices-hint">لو الأجهزة التانية لسه مش بتوصل، اضغط «اختبار الاتصال بالجهاز الرئيسي» فوق وهو هيقولك السبب بالظبط.</small>
      {parentUrl ? <>
        <div className="devices-link"><code dir="ltr">{parentLink || parentUrl}</code>
          <button type="button" onClick={() => void copy(parentLink || parentUrl, 'الكود')} disabled={!parentLink && !parentUrl}><Copy size={15}/> نسخ</button>
        </div>
        <small className="devices-hint">الكود بيشيل اسم الجهاز (مش بيتغيّر لما الراوتر يوزّع عنوان جديد) والعنوان الرقمي كاحتياطي، فالفرع بيفضل واصل حتى لو العنوان اتغيّر. لو الكود ناقص مفتاح، افتح البرنامج مرة تانية بعد ما قاعدة البيانات تجهز وهيطلع كامل.</small>
      </> : <small className="devices-hint">مفيش عنوان شبكة ظاهر على الجهاز ده. وصّل الجهاز بكابل أو Wi-Fi وشغّل الصفحة تاني.</small>}
    </section>}

    {role === 'server' && <section className="panel devices-card">
      <h2><Database size={17}/> قاعدة البيانات على الجهاز ده</h2>
      <p className="devices-hint">البرنامج بيشغّل قاعدة البيانات وخدمة الاتصال بنفسه مع كل فتح، وبيستنى لحد ما تجهز قبل شاشة الدخول. الإعداد ده جاي مع التثبيت ومفيش خانة هنا بتغيّره.</p>
    </section>}

    {role === 'server' && <section className="panel devices-card">
      <h2><HardDriveDownload size={17}/> النسخ الاحتياطية</h2>
      <p className="devices-hint">البرنامج بيعمل نسخة واحدة كل يوم، بعد ما تقفل يوم التشغيل، وباسم تاريخ اليوم نفسه. لو اليوم ده ليه نسخة موجودة، مفيش نسخة تانية بتتاخد، وبيحتفظ بآخر 30 نسخة ويمسح الأقدم. تقدر تشوف أي نسخة من غير ما تلمس بياناتك من شاشة «النسخ الاحتياطية».</p>
      <div className="devices-summary devices-backup-summary">
        <div><span>آخر نسخة</span><b>{backup ? (backup.lastBackupDate ? formatBusinessDate(backup.lastBackupDate) : 'لسه مفيش نسخة') : '...'}</b></div>
        <div><span>حجمها</span><b>{backup ? backupSize(backup.lastBackupSize) : '...'}</b></div>
        <div><span>عدد النسخ المحفوظة</span><b>{backup ? backup.count : '...'}</b></div>
      </div>
      {backup?.error && <div className="devices-error">{backup.error}</div>}
      <div className="devices-actions">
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
