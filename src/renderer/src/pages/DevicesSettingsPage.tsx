import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, Copy, Database, FolderOpen, HardDriveDownload, Laptop, Printer, RefreshCw, Save, Server, ShieldAlert, Tag, Wifi } from 'lucide-react'
import { readDeviceConfig } from '../lib/supabase'
import { clearLocalReceiptPrinter, readLocalReceiptPrinter, saveLocalReceiptPrinter, type LocalReceiptPrinter } from '../lib/devicePrinter'
import { ensureBranchIdentity, readSyncConfig, readSyncState, registerBranch, saveBranchCode, saveSyncConfig, syncConfigured, syncNow, syncRegistered } from '../lib/branchSync'
import RestaurantNameCard from '../components/RestaurantNameCard'
import { myDeviceName, setMyDeviceName } from '../lib/deviceNames'
import ShopScreensCard from '../components/ShopScreensCard'
import { formatBusinessDate } from '../lib/businessDay'
import { ORDER_TONES, DEFAULT_ORDER_TONE, readOrderTone, writeOrderTone, playOrderAlert, type OrderToneId } from '../lib/orderAlert'
import { orderAlertStatus } from '../lib/orderAlertWatcher'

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

// isOwner وsignedIn بيفضلوا في الخصائص عشان الشاشة اللي بتفتحها، ومش مستخدمين هنا: قسم حساب
// المالك اتشال من الشاشة خلاص.
export default function DevicesSettingsPage({ onBack, canOpen }: { onBack: () => void; isOwner: boolean; signedIn: boolean; canOpen?: (permission: string) => boolean }) {
  const canManageDevices = canOpen ? canOpen('devices.manage') : false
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
  // نغمة تنبيه طلبات المنيو: اختيار على الجهاز نفسه، وزرار تجربة بيشغّل نفس التنبيه.
  const [orderTone, setOrderTone] = useState<OrderToneId>(DEFAULT_ORDER_TONE)
  const [alertNote, setAlertNote] = useState('')
  // حالة المشغّل: كام مرة سأل الطابور، وشاف كام طلب، وآخر مرة نَبّه إمتى — عشان لو
  // سكت نعرف إذا كان شايف الطلب أصلاً ولا لأ.
  const [triggerNote, setTriggerNote] = useState('')
  useEffect(() => { setOrderTone(readOrderTone()) }, [])
  useEffect(() => {
    const read = () => {
      const state = orderAlertStatus()
      if (!state.deviceId) { setTriggerNote('المشغّل لسه ماشتغلش على الجهاز ده.'); return }
      const last = state.lastPollAt ? new Date(state.lastPollAt).toLocaleTimeString('ar-EG-u-nu-latn') : '—'
      const fired = state.lastFiredAt ? new Date(state.lastFiredAt).toLocaleTimeString('ar-EG-u-nu-latn') : 'ولا مرة'
      setTriggerNote('المشغّل شاف ' + state.unseenTotal + ' طلب جديد من ' + state.pollCount + ' قراءة (' + state.boardOrders + ' منهم من اللوحة). آخر قراءة ' + last + '، آخر تنبيه ' + fired + ' | مستني قرار: ' + state.waiting + (state.repeating ? ' (التنبيه بيعيد)' : '') + ' | متابعة اللوحة: ' + (state.peekMode === 'peek' ? 'قراءة' : state.peekMode === 'claim' ? 'قراءة بديلة (الدالة الجديدة مش منزّلة)' : state.peekMode === 'none' ? 'واقفة' : '—') + ' | آخر تنبيه من: ' + (state.lastRingSource === 'board' ? 'اللوحة' : state.lastRingSource === 'queue' ? 'طابور الأجهزة' : '—') + ' | الصوت: ' + (state.lastSound || '—') + (state.lastOrderNumber ? ' (أوردر ' + state.lastOrderNumber + ')' : '') + '.')
    }
    read()
    const timer = window.setInterval(read, 5000)
    return () => window.clearInterval(timer)
  }, [])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  // اسم الجهاز اللي بيكتبه صاحب المحل: بيفضل هو الاسم المعروض بدل كود الجهاز.
  const [deviceNameDraft, setDeviceNameDraft] = useState('')
  const [deviceNameBusy, setDeviceNameBusy] = useState(false)
  const [deviceNameNote, setDeviceNameNote] = useState('')
  useEffect(() => {
    let stopped = false
    void (async () => {
      const name = await myDeviceName()
      if (!stopped) setDeviceNameDraft(name)
    })()
    return () => { stopped = true }
  }, [])
  const saveDeviceName = async () => {
    setDeviceNameBusy(true); setDeviceNameNote('')
    const saved = await setMyDeviceName(deviceNameDraft)
    setDeviceNameBusy(false)
    setDeviceNameNote(saved ? 'الاسم اتحفظ: ' + saved : 'اكتب اسم الأول.')
  }
  const resetDeviceName = async () => {
    setDeviceNameBusy(true); setDeviceNameNote('')
    const saved = await setMyDeviceName(await (async () => {
      try {
        const info = await (window as unknown as { egsoft?: { deviceInfo?: () => Promise<{ hostname?: string }> } }).egsoft?.deviceInfo?.()
        return String(info?.hostname || '').trim()
      } catch { return '' }
    })())
    setDeviceNameBusy(false)
    setDeviceNameDraft(saved)
    setDeviceNameNote(saved ? 'رجّعنا الاسم لاسم ويندوز: ' + saved : 'مش قادر أقرا اسم ويندوز.')
  }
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

  // نفس اللي بيحصل عند وصول طلب حقيقي: إشعار ويندوز بصوته من العملية الرئيسية،
  // ولو الجسر مش موجود (نسخة الويب) بنشغّل النغمة المختارة جوه الصفحة.
  const testOrderAlert = async (tone: OrderToneId) => {
    setAlertNote('')
    const bridge = (window as unknown as { egsoft?: { orderAlert?: (payload: { title: string; body: string; tone?: string; test?: boolean }) => Promise<{ ok: boolean; message?: string; detail?: string }> } }).egsoft
    if (bridge?.orderAlert) {
      const result = await bridge.orderAlert({ title: 'طلب جديد (تجربة)', body: 'ده نفس التنبيه اللي بيجي مع طلب المنيو.', tone, test: true })
      // بنقول اللي حصل بالحرف: الملف اللي اتجرّب، وهل اتشغّل، وأي رسالة من ويندوز.
      setAlertNote((result?.ok ? 'اتشغّل التنبيه. ' : 'التنبيه ماشتغلش. ') + (result?.detail || result?.message || 'مفيش تفاصيل'))
      return
    }
    const played = await playOrderAlert(tone)
    setAlertNote(played ? 'اتشغّلت النغمة على الجهاز ده.' : 'الجهاز مابيدعمش تشغيل الصوت.')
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
        {/* على الرئيسي: العنوان اللي الأجهزة الفرعية بتوصل منه (مش عنوان الجهاز لنفسه). */}
        <div><small>عنوان الاتصال</small><b dir="ltr">{role === 'client' ? (saved.url || '—') : (hostUrl || ipUrl || '—')}</b></div>
        <div><small>اسم الجهاز</small><b>{info?.hostname || '—'}</b></div>
      </div>
      {installed?.problem && <div className="devices-error">{installed.problem}</div>}
      <p className="devices-hint">الدور وعنوان الاتصال والمفتاح بيتحددوا في خطوة «نوع الجهاز» وقت التثبيت، عشان أي مستخدم للبرنامج ما يقدرش يغيّر نظام المحل. لو محتاج تغيّرهم، أعد تثبيت البرنامج من جديد.</p>

      {/* الاختبار بيفتح اتصال حقيقي ويسأل: الجهاز بيرد؟ المنفذ مفتوح؟ المفتاح مقبول؟ قاعدة البيانات شغالة؟
          والنتيجة جملة واحدة، والتفاصيل التقنية تحت سطر «تفاصيل» بس. */}
      <div className="devices-actions">
        <button type="button" className="printer-test" onClick={() => void runTest()} disabled={testing}>{testing ? 'بجرب...' : 'اختبار الاتصال بالجهاز الرئيسي'}</button>
        {test?.fix === 'firewall' && <button type="button" className="primary-btn" onClick={() => void fixFirewall()} disabled={fixing || !canManageDevices}>{fixing ? 'بسمح...' : 'اسمح للأجهزة التانية'}</button>}
        {test?.fix === 'restart' && <button type="button" className="primary-btn" onClick={() => void restartGateway()} disabled={fixing || !canManageDevices}>{fixing ? 'بشغّل...' : 'تشغيل الاتصال من جديد'}</button>}
        {test?.fix === 'rediscover' && <button type="button" className="primary-btn" onClick={() => void recoverMain()} disabled={fixing || !canManageDevices}>{fixing ? 'بدوّر...' : 'دوّر على الجهاز الرئيسي'}</button>}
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
          <small className="devices-hint">لو الفرع جديد، سيب الخانة دي فاضية: البرنامج هيسجّله ويجيب المفتاح لوحده. الفرع بيتسجل بكود الفرع اللي فوق.</small>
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
      {/* حساب المالك على الموقع اتشال من الشاشة: الحساب بيتعمل على موقع المالك نفسه،
          والبرنامج بيسجّل الفرع ويرفعله بياناته في الخلفية من غير ما يطلب اسم مستخدم
          ولا كلمة سر. */}

      <div className="devices-actions">
        <button type="button" className="primary-btn" onClick={() => void saveSync()} disabled={syncBusy}><Save size={16}/> {syncBusy ? 'جاري التسجيل...' : 'حفظ وتسجيل الفرع'}</button>
        <button type="button" className="printer-test" onClick={() => void uploadNow()} disabled={syncBusy}>{syncBusy ? 'بيترفع...' : 'ارفع دلوقتي'}</button>
      </div>
    </section>}

    <section className="panel devices-card">
      <h2>تنبيه طلبات المنيو</h2>
      <p>أي طلب جاي من منيو QR (توصيل، تيك أواي، صالة) بينبّه بصوت ويندوز وإشعار على الجهاز ده، حتى لو البرنامج مصغّر أو برنامج تاني قدامه. الطلب بيرن على الجهاز اللي الطلب بينزل عليه بس.</p>
      <div className="devices-actions">
        <label>نغمة التنبيه
          <select value={orderTone} onChange={event => { const next = event.target.value as OrderToneId; setOrderTone(next); writeOrderTone(next) }}>
            {ORDER_TONES.map(tone => <option key={tone.id} value={tone.id}>{tone.label}</option>)}
          </select>
        </label>
        <button onClick={() => void testOrderAlert(orderTone)}>جرّب التنبيه</button>
      </div>
      {alertNote && <small>{alertNote}</small>}
      {triggerNote && <small>{triggerNote}</small>}
      <small>لو مفيش صوت: اتأكد إن إشعارات التطبيق مسموحة في ويندوز، وإن Focus assist (عدم الإزعاج) مقفول، وإن صوت النظام مش مكتوم.</small>
    </section>
    <section className="panel devices-card">
      <h2><Tag size={17}/> اسم الجهاز ده</h2>
      <p className="devices-hint">الاسم اللي بيكتبه هنا هو اللي بيظهر في الفواتير والتقارير: «الجهاز اللي سدّد». لو سبته فاضي، بنستخدم اسم الجهاز في ويندوز.</p>
      <div className="devices-field"><label>اسم الجهاز</label><input value={deviceNameDraft} onChange={e => setDeviceNameDraft(e.target.value)} placeholder="مثال: كاشير ١" /></div>
      <div className="devices-actions">
        <button type="button" className="primary-btn" onClick={() => void saveDeviceName()} disabled={deviceNameBusy}>{deviceNameBusy ? 'بيتحفظ...' : 'حفظ الاسم'}</button>
        <button type="button" className="printer-test" onClick={() => void resetDeviceName()}>رجّعه لاسم ويندوز</button>
      </div>
      {deviceNameNote && <small>{deviceNameNote}</small>}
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
      <div className="devices-field"><label>عرض الورق</label><select value={printerWidth} onChange={e => setPrinterWidth(e.target.value)}><option value="80">80 مم (عريض)</option><option value="58">58 مم (صغير)</option></select><small>فاتورة العميل بتطبع بمقاس ورق المحل اللي في شاشة الطابعات، وده مقاس تجربة الطباعة على الجهاز ده.</small></div>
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
