import { clearOrdersCache } from './pages/OrdersPage'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import PosPage from './pages/PosPage'
import NewOrderPage from './pages/NewOrderPage'
import AdminPage from './pages/AdminPage'
import DevicesSettingsPage from './pages/DevicesSettingsPage'
import ChangePasswordPage from './pages/ChangePasswordPage'
import LicenceBanner from './components/LicenceBanner'
import BackupNotice from './components/BackupNotice'
import { licenceBlocksOrders, licenceMessage } from './lib/licence'
import { unlockOrderAudio } from './lib/orderAlert'
import { startOrderAlertWatcher } from './lib/orderAlertWatcher'
import { currentDevice } from './lib/deviceHalls'
import { isMainDevice } from './lib/deviceRole'
import { resolveComplaintUrl } from './lib/branchSync'
import { registerDeviceName } from './lib/deviceNames'
import { syncBackupFromMain } from './lib/backupPull'
import LinkBanner from './components/LinkBanner'
import DeviceOrderRelay from './components/DeviceOrderRelay'
import WifiSliceTicker from './components/WifiSliceTicker'
import { probeLink, readLink, startLinkWatch, subscribeLink, type LinkSnapshot } from './lib/link'
import StartupGate from './pages/StartupGate'
import ScreenBoundary from './components/ScreenBoundary'
import { startBranchSync, syncCodesFromMain } from './lib/branchSync'
import { startTableQrCache } from './lib/tableQr'
import { startMenuPush } from './lib/menuPush'
import { startLiveSignals } from './lib/liveSignals'
import { startOrderDetailPoll } from './lib/orderDetails'
import { setOwnerAccountSignedIn } from './lib/ownerAccount'
import { installRowKeyboardNav } from './lib/rowKeyboardNav'
import MenuManagementPage from './pages/MenuManagementPage'
import AuthPage from './pages/AuthPage'
import PrinterManagementPage from './pages/PrinterManagementPage'
import InventoryManagementPage from './pages/InventoryManagementPage'
import BillingSettingsPage from './pages/BillingSettingsPage'
import EmployeesManagementPage from './pages/EmployeesManagementPage'
import AttendanceManagementPage from './pages/AttendanceManagementPage'
import DailyRevenuePage from './pages/DailyRevenuePage'
import LoyaltyPage from './pages/LoyaltyPage'
import UsersPermissionsPage from './pages/UsersPermissionsPage'
import KdsManagementPage from './pages/KdsManagementPage'
import KdsScreenPage from './pages/KdsScreenPage'
import ComplaintsPage from './pages/ComplaintsPage'
import BackupsPage from './pages/BackupsPage'
import { isSupabaseConfigured, readDeviceConfig, supabase } from './lib/supabase'
import { createSessionGuard } from './lib/sessionGuard'
import { createFetchWithTimeout } from './lib/fetchTimeout'
import { CONNECTION_RESTORED_EVENT, CONNECTION_RETRY_EVENT, REQUEST_FAILED_EVENT, looksLikeNetworkError, reportConnectionLost, reportConnectionRestored } from './lib/connection'
import { describeDbError } from './lib/dbErrors'
import { applyWindowTitle, readRestaurant } from './lib/restaurantName'
import ShopCodeNotice from './components/ShopCodeNotice'
import NoticeHost from './components/NoticeHost'
import { focusedAnchor } from './lib/notices'
import PasswordResetNotice from './components/PasswordResetNotice'
import { readShopScreens, startShopScreensWatch, subscribeShopScreens, type ShopScreens } from './lib/shopScreens'

export type PosSection = 'hall' | 'takeaway' | 'delivery' | 'all'
type AppPage = 'admin' | 'pos' | 'new-order' | 'menu' | 'printers' | 'inventory' | 'billing' | 'employees' | 'attendance' | 'revenue' | 'users' | 'kds' | 'kds-screen' | 'complaints' | 'devices' | 'backups' | 'loyalty'
const appWindowPages: AppPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'billing', 'employees', 'attendance', 'revenue', 'users', 'kds', 'kds-screen', 'complaints', 'devices', 'backups', 'loyalty']

// نافذة شاشة: البرنامج فتحها على شاشة معيّنة (كاشير، مطبخ، عرض...).
// النوافذ دي بتفتح على طول من غير خطوات تشغيل ولا باسورد: الباسورد بتاع فتح البرنامج نفسه.
const openedAsScreen = () => Boolean(new URLSearchParams(window.location.search).get('egsoftWindow'))

// نافذة شاشة فتحت والبرنامج لسه ما سجلش دخول: بنستنى في سكوت لحد ما الدخول يحصل من نافذة
// البرنامج، وبعدها الشاشة بتفتح لوحدها. مفيش خانة باسورد هنا خالص.
function ScreenAwaitingSignIn() {
  useEffect(() => {
    const timer = window.setInterval(() => {
      // البرنامج لسه ما ظبطش عنوان الجهاز الرئيسي في النافذة دي: أول ما يتظبط بنعيد التحميل.
      if (!isSupabaseConfigured) {
        if (window.localStorage.getItem('egsoft.server.url')) window.location.reload()
        return
      }
      void supabase?.auth.getSession().then(({ data }) => { if (data.session) window.location.reload() })
    }, 2000)
    return () => window.clearInterval(timer)
  }, [])
  return <div className="auth-loading" dir="rtl">الشاشة دي بتفتح لوحدها بعد ما تسجّل الدخول من نافذة البرنامج.</div>
}

// الشاشات اللي بتتقفل من إعدادات المحل: المطبخ والريسيبشن والمخزن.
// الشاشة المقفولة بتختفي من القوائم ومسارها مايفتحش، وشاشة الكاشير مش منهم.
const pageAllowedByScreens = (target: AppPage, screens: ShopScreens = readShopScreens()) => {
  if (target === 'kds' || target === 'kds-screen') return screens.kitchen || screens.reception
  if (target === 'inventory') return screens.inventory
  return true
}

// آخر صلاحيات اتأكدنا منها من قاعدة البيانات، محفوظة على الجهاز عشان انقطاع الشبكة
// ما يخليش البرنامج ينسى مين اللي داخل ويقفل الشاشات في وش الكاشير.
type AccessCache = { userId: string; isOwner: boolean; keys: string[] }
const ACCESS_CACHE_KEY = 'egsoft.access.cache'
const readAccessCache = (userId: string): AccessCache | null => {
  try {
    const raw = window.localStorage.getItem(ACCESS_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AccessCache
    if (parsed && parsed.userId === userId && Array.isArray(parsed.keys)) return parsed
  } catch { /* الكاش مش مقروء: بنكمل من غير كاش */ }
  return null
}
const writeAccessCache = (cache: AccessCache) => {
  try { window.localStorage.setItem(ACCESS_CACHE_KEY, JSON.stringify(cache)) } catch { /* مش قادر أكتب: بنكمل */ }
}

// قبل ما نطرد مستخدم من البرنامج بنسأل عن حسابه أكتر من مرة: رد فاضي مرة واحدة مش دليل
// إن الحساب اتشال، وممكن يكون مجرد لحظة اتصال وحشة.
const ACCOUNT_READ_ATTEMPTS = 3
const ACCOUNT_READ_RETRY_MS = 1500

export default function App() {
  // تنبيه طلبات منيو QR من أي شاشة: الواتشر بيقرا طابور الجهاز ده بس (فالطلب بيرن على
  // الجهاز اللي الطلب بينزل عليه)، والصوت بيتفتح مع أول لمسة عشان ويندوز يسمح بالتشغيل.
  useEffect(() => {
    unlockOrderAudio()
    let stop: (() => void) | null = null
    let backupPullTimer = 0
    let cancelled = false
    // نفس تعريف الجهاز اللي شاشة الطاولات بتستخدمه: الطلبات بتتوجّه للجهاز بالمعرّف
    // ده بالظبط، فأي معرّف تاني (زي بصمة الترخيص) بيخلي الطابور يبان فاضي وما يرنش.
    void currentDevice().then(device => {
      if (cancelled || !device.deviceId) return
      stop = startOrderAlertWatcher(device.deviceId)
      // رابط الشكوى بيتحل مرة عند فتح البرنامج على الرئيسي: بيتحفظ في قاعدة البرنامج
      // المشتركة، فالجهاز الفرعي بيطبع كود الشكوى من غير ما يستنى الرئيسي يطبع فاتورة.
      if (isMainDevice()) void resolveComplaintUrl()
      // كل جهاز بيسجّل اسمه، عشان شاشات الإيراد وإقفال اليوم تقول الاسم مش «غير معروف».
      void registerDeviceName()
      // الفرعي بينزّل أحدث نسخة احتياطية من الرئيسي: عند الفتح، وكل نص ساعة.
      if (!isMainDevice()) {
        void syncBackupFromMain()
        backupPullTimer = window.setInterval(() => { void syncBackupFromMain() }, 30 * 60 * 1000)
      }
    })
    return () => { cancelled = true; if (stop) stop(); if (backupPullTimer) window.clearInterval(backupPullTimer) }
  }, [])

  const [session, setSession] = useState<Session | null>(null)
  // حراسة الجلسة: لو قاعدة البيانات شالت الجلسة لوحدها (تجديد التوكن فشل مرة)، بنرجّعها
  // بدل ما نطرد الكاشير. الخروج اللي بيعمله المستخدم بنفسه مش بنرجّعه.
  const sessionGuard = useMemo(() => createSessionGuard({
    // بنجدد التوكن من نفس نقطة التجديد اللي المكتبة بتستخدمها، بس من غير مدة التهدئة:
    // المكتبة بعد أي محاولة فاشلة بترفض نفس التوكن دقيقة كاملة من غير ما تطلب، والمحل مش مستني.
    refresh: async (refreshToken) => {
      if (!supabase) return false
      const config = readDeviceConfig()
      if (!config.url) return false
      const response = await createFetchWithTimeout()(config.url.replace(/\/+$/, '') + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: config.key },
        body: JSON.stringify({ refresh_token: refreshToken })
      })
      if (!response.ok) return false
      const body = await response.json().catch(() => null) as { access_token?: string; refresh_token?: string } | null
      if (!body?.access_token || !body.refresh_token) return false
      const { error } = await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token })
      return !error
    }
  }), [])
  const [authLoading, setAuthLoading] = useState(true)
  const [page, setPage] = useState<AppPage>(() => { const requested = new URLSearchParams(window.location.search).get('egsoftWindow') as AppPage | null; if (!requested || !appWindowPages.includes(requested)) return 'admin'; return pageAllowedByScreens(requested) ? requested : 'admin' })
  const [section, setSection] = useState<PosSection>('hall')
  const stationId = new URLSearchParams(window.location.search).get('egsoftStation') || ''
  const [newOrderType, setNewOrderType] = useState<'صالة' | 'تيك أواي' | 'دليفري'>('دليفري')
  const [newOrderTableId, setNewOrderTableId] = useState('')
  const [existingOrderId, setExistingOrderId] = useState('')
  // طلب طاولة جاي من QR: بنفتح شاشة الطلب الجديد مليانة بأصنافه، والقرار بيتاخد بعد الحفظ.
  const [globalError, setGlobalError] = useState('')
  // الزرار اللي كان الكاشير داس عليه وقت ظهور الخطأ: الرسالة بتتعلق بيه بدل أول الصفحة.
  const [globalErrorAnchor, setGlobalErrorAnchor] = useState<Element | null>(null)
  // الاتصال بجهاز الكاشير الرئيسي: لو ضاع، بنحاول لوحدنا لحد ما يرجع وبنحمّل الشاشة تاني.
  const [offline, setOffline] = useState(false)
  const [pageKey, setPageKey] = useState(0)
  const [printNotice, setPrintNotice] = useState<{ text: string; kind: 'failed' | 'queued' | 'recovered' } | null>(null)
  // شاشات المحل (مطبخ / ريسيبشن / مخزن): بتتقفل وتتفتح من الإعدادات، وبتتطبق على كل الأجهزة.
  const [screens, setScreens] = useState<ShopScreens>(() => readShopScreens())
  // شاشة التشغيل بتظهر بس لو الجهاز ده بيدير قاعدة البيانات بنفسه.
  const [backend, setBackend] = useState<{ phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string; reason?: string; dataRoot?: string; ownerPassword?: string; ownerPasswordResetHint?: boolean; startupGateDone?: boolean; attempt?: number; attempts?: number } | null>(null)
  // نافذة الشاشة دي مش بتشترك في شاشة التشغيل ولا في طلب الباسورد (فوق).
  const [screenWindow] = useState(openedAsScreen)
  // شاشة التشغيل بتفضل ظاهرة بكلمة سر المالك لحد ما يقر إنه كتبها.
  const [ownerPasswordSeen, setOwnerPasswordSeen] = useState(false)
  // أول دخول بعد التنصيب: لازم يتغيّر الباسورد قبل أي شاشة تانية.
  // لو السؤال نفسه فشل (نسخة قديمة من غير الدالة) بنكمّل عادي: ما بنقفلش المحل بسبب خطأ.
  const [mustChangePassword, setMustChangePassword] = useState(false)
  // وصلة اللوحة: بتتقاس بطلب رخيص على المشروع نفسه، وبتظهر في كل شاشة الكاشير بيشتغل عليها.
  const [link, setLink] = useState<LinkSnapshot>(() => readLink())
  // اسم المطعم لعنوان النافذة: بيتقرا مرة عند الفتح، وبيتغيّر من الإعدادات على طول.
  useEffect(() => {
    void (async () => { const restaurant = await readRestaurant(); if (restaurant) applyWindowTitle(restaurant.name) })()
  }, [])

  // أسهم الكيبورد فوق وتحت بتتنقل بين صفوف أي جدول ظاهر في الشاشة.
  useEffect(() => installRowKeyboardNav(), [])

  // شاشة التشغيل بتاعت التشغيل كله: أول ما قاعدة البيانات تبقى جاهزة ومفيش كلمة سر أول معروضة،
  // بنقول للعملية الرئيسية إن التشغيل خلص، فأي نافذة تتفتح بعد كده ما تعيدش الخطوات.
  const gateClosed = useRef(false)
  useEffect(() => {
    if (!backend || backend.startupGateDone === true || gateClosed.current) return
    if (backend.phase !== 'ready' || backend.ownerPassword) return
    gateClosed.current = true
    void window.egsoft?.startupGateDone?.()
  }, [backend])

  useEffect(() => {
    const unsubscribe = subscribeShopScreens(setScreens)
    const stop = startShopScreensWatch()
    return () => { unsubscribe(); stop() }
  }, [])

  // شاشة اتقفلت من الإعدادات وهي مفتوحة (أو النافذة اتفتحت على مسارها): بنرجع للإدارة على طول.
  useEffect(() => { if (!pageAllowedByScreens(page, screens)) setPage('admin') }, [page, screens])

  useEffect(() => {
    const unsubscribe = subscribeLink(setLink)
    const stop = startLinkWatch()
    return () => { unsubscribe(); stop() }
  }, [])

  // الجهاز الرئيسي غيّر عنوانه على الشبكة (أو الفرع لقاه على عنوان جديد): بنحفظ العنوان
  // الجديد ونعيد التحميل، فالشاشة تكمل على الرئيسي من غير ما حد يعيد التثبيت.
  useEffect(() => {
    const bridge = window.egsoft
    if (!bridge?.onMainAddress) return
    return bridge.onMainAddress(address => {
      if (!address?.url) return
      try {
        window.localStorage.setItem('egsoft.server.url', address.url)
        if (address.key) window.localStorage.setItem('egsoft.server.key', address.key)
      } catch { /* مش قادر أحفظ: بنكمل بالعنوان القديم */ }
      window.location.reload()
    })
  }, [])

  useEffect(() => {
    let alive = true
    const db = supabase
    if (!session || !db) { setMustChangePassword(false); return }
    const ask = async () => {
      try {
        const result = await db.rpc('my_password_state')
        if (!alive) return
        const body = (result.data || {}) as { ok?: boolean; must_change_password?: boolean }
        // أي فشل في السؤال معناه «مفيش طلب تغيير»: البرنامج بيكمّل بدل ما يقفل الشاشة على صاحب المحل.
        setMustChangePassword(Boolean(result.error) ? false : Boolean(body?.ok && body?.must_change_password))
      } catch { if (alive) setMustChangePassword(false) }
    }
    void ask()
    return () => { alive = false }
  }, [session])

  useEffect(() => {
    const bridge = window.egsoft
    if (!bridge?.backendManaged) return
    let alive = true
    void bridge.backendManaged().then(({ managed }) => {
      if (!alive || !managed) return
      void bridge.backendState().then(state => { if (alive) setBackend(state) })
      const off = bridge.onBackendProgress?.(state => { if (alive) setBackend(state) })
      // أول ما الحزمة المحلية تجهز، بنوجّه التطبيق عليها لوحده من غير ما حد يكتب حاجة.
      const applyLocalServer = (state: { phase: string; apiUrl: string; apiKey?: string }) => {
        if (state.phase !== 'ready' || !state.apiUrl) return
        const nextKey = state.apiKey || 'egsoft-local-gateway'
        const currentUrl = window.localStorage.getItem('egsoft.server.url') || ''
        const currentKey = window.localStorage.getItem('egsoft.server.key') || ''
        if (currentUrl === state.apiUrl && currentKey === nextKey) return
        // نفس العنوان بمفتاح جديد (تنصيب جديد بعد مسح، أو أسرار جديدة): المفتاح المحفوظ من
        // التنصيب القديم مش بتاع قاعدة البيانات دي، وخدمة الاتصال بترفضه بـ401 على كل طلب.
        // بنحفظ المفتاح اللي التنصيب ده ولّده ونعيد التحميل عشان الاتصال يتبني بيه.
        const fingerprint = state.apiUrl + '|' + nextKey
        if (window.sessionStorage.getItem('egsoft.localServerApplied') === fingerprint) return
        window.localStorage.setItem('egsoft.server.url', state.apiUrl)
        window.localStorage.setItem('egsoft.server.key', nextKey)
        window.localStorage.setItem('egsoft.device.role', 'server')
        window.sessionStorage.setItem('egsoft.localServerApplied', fingerprint)
        window.location.reload()
      }
      const offApply = bridge.onBackendProgress?.(applyLocalServer)
      void bridge.backendStart()
      return () => { off?.(); offApply?.() }
    })
    return () => { alive = false }
  }, [])

  // رفع ملخص الفرع للوحة المالك: كل ساعة، وبعد إقفال اليوم، ولما اللوحة تطلب، ولما النت يرجع.
  useEffect(() => {
    // السوكيت اللي بيبلّغ بالطلبات الجديدة وطلبات التحديث. لو وقع، السؤال
    // الاحتياطي في كل شاشة بيلقط اللي فات.
    startLiveSignals()
    const stop = startBranchSync()
    // الفرع بياخد كود المحل وكود الفرع من الرئيسي مع الفتح، ومرة تانية بعد شوية لو الرئيسي
    // كان لسه بيقوم.
    void syncCodesFromMain()
    const retry = window.setTimeout(() => { void syncCodesFromMain() }, 20000)
    return () => { window.clearTimeout(retry); stop() }
  }, [])

  // أكواد طاولات الفرع: الرئيسي بيجيبها من الموقع ويحفظها للأجهزة التانية، فأي جهاز يطبع
  // ورقة الأكواد من غير ما يبقى هو مربوط بالموقع.
  useEffect(() => startTableQrCache(), [])

  // منيو الموقع بيشيل نسبة الخدمة والضريبة مع كل صنف، والنسب دي بتتحسب من قواعد المحل.
  // الرفع بيبدأ مع البرنامج نفسه (مش مع شاشة المنيو بس)، فأول ما النسب تتغير الموقع
  // بياخد الجديد لوحده، من غير ما حد يفتح إدارة المنيو.
  useEffect(() => {
    if (!session) return
    const stop = startMenuPush()
    return stop
  }, [session?.user.id])

  // تفاصيل الأوردر الملغي: لوحة المالك بتطلب أوردر، والجهاز الرئيسي بيرد من قاعدته.
  // الرد عرض للقراءة بس، والموقع بيمسحه أول ما يقراه.
  useEffect(() => {
    const stop = startOrderDetailPoll()
    return stop
  }, [])

  // أي طلب بيرجع بخطأ شبكة معناه إن الجهاز الرئيسي مش متاح، فبنعلنها مرة واحدة ونبدأ نحاول نوصل تاني.
  useEffect(() => {
    const onRequestFailed = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail || {}
      if (!looksLikeNetworkError(detail.message)) return
      reportConnectionLost()
      setOffline(true)
    }
    window.addEventListener(REQUEST_FAILED_EVENT, onRequestFailed)
    return () => window.removeEventListener(REQUEST_FAILED_EVENT, onRequestFailed)
  }, [])

  // نتيجة فحص الاتصال: السيرفر رد ولا لأ، ولو رد هل رد بنجاح ولا بخطأ.
  // «رد بخطأ» مش اتصال راجع: الشاشة لو اتعملت من جديد في اللحظة دي مش هتلاقي بيانات،
  // وإعادة تركيبها كل خمس ثواني بتقفل أي خانة المستخدم بيكتب فيها، فمش بنعيد التركيب
  // غير لما الطلب ينجح فعلًا. أي خطأ تاني (503 أو 401) بيتعامل معاه الشاشة نفسها.
  const probeConnection = async (): Promise<'ok' | 'answered' | 'down'> => {
    if (!supabase) return 'down'
    try {
      const result = await supabase.from('restaurants').select('id').limit(1)
      if (!result.error) return 'ok'
      return looksLikeNetworkError(result.error) ? 'down' : 'answered'
    } catch { return 'down' }
  }

  const comeBackOnline = () => {
    reportConnectionRestored()
    setOffline(false)
    // أول ما الاتصال يرجع بنسأل عن الصلاحيات تاني، وبعدها بنخلي الشاشة تقرا بياناتها من جديد.
    setAccessAttempt(attempt => attempt + 1)
    // إعادة تركيب الشاشة الحالية بتخليها تقرا بياناتها من جديد، من غير ما حد يقفل البرنامج.
    setPageKey(key => key + 1)
  }

  // السيرفر رد لكن بخطأ: الاتصال رجع، والشاشة تسيب الشريط وتوري خطأها بنفسها من غير ما تتمسح.
  const serverAnswered = () => {
    reportConnectionRestored()
    setOffline(false)
    setAccessAttempt(attempt => attempt + 1)
  }

  useEffect(() => {
    if (!offline) return
    let alive = true
    const tick = async () => {
      const outcome = await probeConnection()
      if (!alive || outcome === 'down') return
      if (outcome === 'ok') comeBackOnline()
      else serverAnswered()
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 5000)
    const onRestored = () => { if (alive) setOffline(false) }
    window.addEventListener(CONNECTION_RESTORED_EVENT, onRestored)
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener(CONNECTION_RESTORED_EVENT, onRestored) }
  }, [offline])

  // الكاشير داس على مؤشر الحالة في الشريط الجانبي: بنجرب نوصل دلوقتي بدل ما نستنى المحاولة الجاية.
  useEffect(() => {
    const onRetry = () => {
      void probeConnection().then(outcome => {
        if (outcome === 'ok') comeBackOnline()
        else if (outcome === 'answered') serverAnswered()
      })
    }
    window.addEventListener(CONNECTION_RETRY_EVENT, onRetry)
    return () => window.removeEventListener(CONNECTION_RETRY_EVENT, onRetry)
  }, [])

  useEffect(() => {
    const onPrintFailed = (event: Event) => {
      const detail = (event as CustomEvent<{ label?: string; message?: string }>).detail || {}
      const raw = String(detail.message || '')
      // خطأ الشبكة بييجي بالإنجليزي (ECONNREFUSED وغيره)، فبنستبدله بجملة مفهومة.
      const message = /[\u0600-\u06FF]/.test(raw) ? raw : 'الطابعة مش متاحة. اتأكد إنها متوصلة بالكهرباء والشبكة.'
      setPrintNotice({ text: 'الطباعة ماحصلتش: ' + message, kind: 'failed' })
    }
    // الطابعة مش متاحة: الورقة اتحفظت في الطابور وهتطبع لوحدها، فالكاشير ما يطبعش بإيده.
    const onPrintQueued = (event: Event) => {
      const count = Number((event as CustomEvent<{ count?: number }>).detail?.count || 0)
      setPrintNotice({ text: 'الطابعة مش متاحة. ' + (count > 1 ? count + ' أوراق اتحفظوا' : 'الورقة اتحفظت') + ' في الطابور وهتطبع لوحدها أول ما الطابعة ترجع.', kind: 'queued' })
    }
    window.addEventListener('egsoft:print-failed', onPrintFailed as EventListener)
    window.addEventListener('egsoft:print-queued', onPrintQueued as EventListener)
    // الطابعة رجعت وطبعت اللي كان مستني: بنقول للكاشير إن التأخير خلص.
    const stopRecovered = window.egsoft.onPrintRecovered?.((info) => {
      const count = Number(info?.count) || 0
      if (count > 0) setPrintNotice({ text: 'الطابعة رجعت: اطبع ' + count + ' ورقة كانت مستنية في الطابور.', kind: 'recovered' })
    })
    return () => {
      window.removeEventListener('egsoft:print-failed', onPrintFailed as EventListener)
      window.removeEventListener('egsoft:print-queued', onPrintQueued as EventListener)
      if (stopRecovered) stopRecovered()
    }
  }, [])
  useEffect(() => {
    if (!printNotice) return
    const timer = window.setTimeout(() => setPrintNotice(null), 8000)
    return () => window.clearTimeout(timer)
  }, [printNotice])
  const [accessLoading, setAccessLoading] = useState(true)
  const [isOwner, setIsOwner] = useState(false)
  const [permissionKeys, setPermissionKeys] = useState<string[]>([])
  // الصلاحيات بتتحسب لمستخدم معيّن؛ لحد ما تخلص مالناش نعرض «ليس لديك صلاحية».
  const [accessUserId, setAccessUserId] = useState('')
  // آخر صلاحيات اتأكدنا منها بتتحفظ على الجهاز: لو الشبكة قطعت بعدها بنكمل بيها بدل ما نطرد الكاشير.
  const [accessOffline, setAccessOffline] = useState('')
  const [accessAttempt, setAccessAttempt] = useState(0)
  const [accessRetrying, setAccessRetrying] = useState(false)
  const canOpen = (permission: string) => isOwner || permissionKeys.includes(permission)
  // اللي داخل صاحب المحل ولا مستخدم تاني: ده اللي بيحدد مين يقدر يعمل حاجات المالك (زي كلمة سر
  // موقع المالك). الشاشة اللي كانت بتعرضها اتشالت، والعلم بيفضل صح لأي حاجة مالك تانية.
  // بيتمشي مع نفس القراءة اللي جاية من app_users.is_owner (ومن الكاش وقت انقطاع الشبكة).
  useEffect(() => { setOwnerAccountSignedIn(isOwner) }, [isOwner])

  useEffect(() => {
    void window.egsoft.setFullscreen(page === 'pos' || page === 'new-order' || page === 'kds-screen')
  }, [page])

  useEffect(() => {
    const showError = (message: string) => {
      if (!message.trim()) return
      setGlobalErrorAnchor(focusedAnchor())
      setGlobalError(message)
      window.setTimeout(() => setGlobalError(current => current === message ? '' : current), 6000)
    }
    const onAppError = (event: Event) => showError(String((event as CustomEvent<string>).detail || 'حدث خطأ غير متوقع'))
    const onWindowError = (event: ErrorEvent) => showError(event.message || 'حدث خطأ غير متوقع في التطبيق')
    const onUnhandled = (event: PromiseRejectionEvent) => showError(event.reason instanceof Error ? event.reason.message : String(event.reason || 'حدث خطأ أثناء تنفيذ العملية'))
    window.addEventListener('egsoft:app-error', onAppError)
    window.addEventListener('error', onWindowError)
    window.addEventListener('unhandledrejection', onUnhandled)
    return () => {
      window.removeEventListener('egsoft:app-error', onAppError)
      window.removeEventListener('error', onWindowError)
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  }, [])

  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return }
    void supabase.auth.getSession().then(({ data }) => {
      sessionGuard.remember(data.session)
      setSession(data.session)
      setAuthLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      sessionGuard.remember(nextSession)
      setSession(nextSession)
      setAuthLoading(false)
      if (nextSession) return
      setPage('admin')
      // الجلسة وقعت من غير ما الكاشير يضغط خروج: بنحاول نرجّعها بتوكن التجديد اللي معانا.
      // (برة رد النداء نفسه، عشان مكتبة الدخول مش بتحب تتنادى وهي بتوزع الأحداث.)
      if (event === 'SIGNED_OUT') window.setTimeout(() => { void sessionGuard.recover() }, 0)
    })
    return () => subscription.unsubscribe()
  }, [sessionGuard])

  // أي انتهاء للجلسة (توكن خلص أو حساب اتقفل) بيفضّي كاش الفواتير معاه.
  useEffect(() => { if (!session) clearOrdersCache() }, [session?.user.id])
  useEffect(() => {
    if (!supabase || !session) {
      setIsOwner(false); setPermissionKeys([]); setAccessUserId(''); setAccessLoading(false); setAccessOffline('');
      return;
    }
    let active = true;
    const db = supabase;
    // آخر صلاحيات معروفة بتتطبق على طول، فالبرنامج ما يقفش على شاشة تحميل وهو مش قادر يوصل للجهاز الرئيسي.
    const cachedAtStart = readAccessCache(session.user.id);
    if (cachedAtStart) {
      setIsOwner(cachedAtStart.isOwner);
      setPermissionKeys(cachedAtStart.keys);
      setAccessUserId(session.user.id);
      setAccessLoading(false);
    } else if (accessAttempt === 0) {
      // شاشة التحميل الكاملة بتحل الشاشة الحالية: لما تكون دي إعادة محاولة في الخلفية
      // (بعد انقطاع) مش بنعملها، عشان الشاشة اللي المستخدم بيكتب فيها ما تتقفلش تحت إيده.
      setAccessLoading(true);
    }
    const loadAccount = () => Promise.all([
      db.from('app_users').select('is_owner,is_active').eq('id', session.user.id).maybeSingle(),
      db.from('app_user_permissions').select('permission_key').eq('user_id', session.user.id),
    ])
    // رد فاضي من غير خطأ معناه «مفيش صف»، ومش بناخده كدليل من أول مرة: بنسأل تاني
    // قبل ما نطرد الكاشير، لأن لحظة اتصال وحشة ممكن ترجع رد فاضي.
    const readAccount = async () => {
      let results = await loadAccount()
      for (let attempt = 1; attempt < ACCOUNT_READ_ATTEMPTS; attempt += 1) {
        const [profile] = results
        if (profile.error || profile.data) break
        await new Promise(resolve => setTimeout(resolve, ACCOUNT_READ_RETRY_MS))
        if (!active) return results
        results = await loadAccount()
      }
      return results
    }
    void readAccount().then(([profileResult, permissionsResult]) => {
      if (!active) return;
      // فشل في القراءة مش دليل إن الحساب موقوف: الشبكة أو جهاز الكاشير الرئيسي ممكن يكونوا واقعين.
      // في الحالة دي بنسيب الجلسة زي ما هي، بنكمّل بآخر صلاحيات اتأكدنا منها، وبنقول للمستخدم بصراحة.
      if (profileResult.error || permissionsResult.error) {
        const cached = readAccessCache(session.user.id);
        setAccessUserId(session.user.id);
        setAccessOffline('تعذر التحقق من صلاحيات المستخدم دلوقتي (مفيش اتصال بجهاز الكاشير الرئيسي). البرنامج شغال بآخر صلاحيات معروفة، وبيحاول تاني لوحده.');
        if (cached) { setIsOwner(cached.isOwner); setPermissionKeys(cached.keys); }
        setAccessLoading(false);
        return;
      }
      // الرد نفسه هو اللي بيقول إن الحساب موقوف أو مش مسجل: هنا بس بنطلّعه برّه.
      if (!profileResult.data || !profileResult.data.is_active) {
        setAccessUserId(session.user.id);
        setGlobalError('الحساب غير مفعل أو لم يتم تسجيله في إدارة المستخدمين.');
        // الخروج التلقائي بيفضّي كاش الفواتير كمان، مش زرار الخروج بس.
        clearOrdersCache()
        // حساب موقوف فعلاً: مفيش رجوع تلقائي للجلسة في الحالة دي.
        sessionGuard.forget()
        setSession(null);
        void db.auth.signOut();
        setAccessLoading(false);
        return;
      }
      const keys = (permissionsResult.data || []).map(row => row.permission_key);
      const owner = profileResult.data.is_owner === true;
      setPermissionKeys(keys);
      setIsOwner(owner);
      setAccessUserId(session.user.id);
      setAccessOffline('');
      setAccessLoading(false);
      writeAccessCache({ userId: session.user.id, isOwner: owner, keys });
    }).catch(error => {
      if (!active) return;
      const cached = readAccessCache(session.user.id);
      setAccessUserId(session.user.id);
      setAccessOffline(describeDbError(error, 'تعذر التحقق من الصلاحيات دلوقتي.'));
      if (cached) { setIsOwner(cached.isOwner); setPermissionKeys(cached.keys); }
      setAccessLoading(false);
    });
    return () => { active = false; };
  }, [session?.user.id, accessAttempt, sessionGuard]);

  // بنحاول نعرف الصلاحيات تاني لوحدنا كل ٨ ثواني لحد ما الاتصال يرجع، من غير ما نطرد حد.
  useEffect(() => {
    if (!accessOffline) return;
    const timer = window.setInterval(() => setAccessAttempt(attempt => attempt + 1), 8000);
    return () => window.clearInterval(timer);
  }, [accessOffline]);

  const logout = async () => {
    // كاش الفواتير بيتفضّى مع الخروج، فمايفضلش من حساب لتاني.
    clearOrdersCache()
    // الخروج اللي الكاشير بيطلبه نهائي: مفيش رجوع تلقائي للجلسة بعد كده.
    sessionGuard.forget()
    await window.egsoft.closeOtherWindows()
    setPage('admin')
    if (supabase) await supabase.auth.signOut()

  }

  if (authLoading) return <div className="auth-loading" dir="rtl">جارٍ التحقق من تسجيل الدخول...</div>
  // شاشة إعدادات الأجهزة بتتفتح قبل تسجيل الدخول كمان، عشان جهاز جديد يتوصل بالرئيسي الأول.
  if (page === 'devices') {
    if (!isOwner && !canOpen('devices.view')) return <div className="access-denied" dir="rtl">إعدادات الجهاز مش ضمن صلاحياتك.<button onClick={() => setPage('admin')}>رجوع</button></div>
    return <DevicesSettingsPage onBack={() => setPage('admin')} canOpen={canOpen} isOwner={isOwner} signedIn={Boolean(session)} />
  }
  // قاعدة البيانات لسه بتقوم: بنعرض التقدم بدل شاشة الدخول.
  // وشاشة التشغيل بتفضل كمان لو فيها كلمة سر المالك الأول، لحد ما يضغط «كتبتها»:
  // كلمة السر دي بتتعرض مرة واحدة، وما ينفعش تفلت منه وهو مش واخد باله.
  // الشاشة دي بتاعة نافذة البرنامج بس: نافذة شاشة (كاشير، مطبخ، عرض) بتفتح على طول،
  // وما بتعيدش خطوات التشغيل ولا بتسأل عن باسورد، حتى لو اتقفلت واتفتحت تاني.
  if (!screenWindow && backend && backend.startupGateDone !== true && (backend.phase !== 'ready' || (backend.ownerPassword && !ownerPasswordSeen))) return <StartupGate snapshot={backend} onRetry={() => { void window.egsoft?.backendStart?.() }} onOwnerPasswordSeen={() => { setOwnerPasswordSeen(true); void window.egsoft?.startupGateDone?.() }} />
  if (!isSupabaseConfigured || !session) return screenWindow
    ? <ScreenAwaitingSignIn/>
    : <AuthPage onOpenDevices={() => setPage('devices')} initialError={globalError} onConsumeInitialError={() => setGlobalError('')} passwordResetHint={backend?.ownerPasswordResetHint === true} />
  // الباسورد الأول لازم يتغيّر قبل أي شاشة. الفشل في التغيير بيسيب المستخدم داخل ومش بيقفله.
  // ونافذة الشاشة ما بتوقفش على التغيير ده: البرنامج نفسه هو اللي بيطلبه أول ما حد يدخل.
  if (!screenWindow && mustChangePassword) return <ChangePasswordPage
    userName={String((session.user.user_metadata as { display_name?: string } | undefined)?.display_name || '')}
    onDone={() => setMustChangePassword(false)}
    onLogout={() => void logout()}
  />
  if (accessLoading || accessUserId !== session.user.id) return <div className="auth-loading" dir="rtl">جارٍ تحميل صلاحيات المستخدم...</div>

  // مفيش صلاحيات معروفة ومفيش اتصال: بنقولها بصراحة ونسمح بإعادة المحاولة، بدل ما نطرد الكاشير
  // أو نعرض «ليس لديك صلاحية» على شاشات هو أصلاً من حقه يفتحها.
  if (accessOffline && !isOwner && permissionKeys.length === 0) return <div className="access-retry" dir="rtl">
    <h2>مفيش اتصال بجهاز الكاشير الرئيسي</h2>
    <p>{accessOffline}</p>
    <p className="access-retry-note">الجلسة مفتوحة زي ما هي، وأول ما الاتصال يرجع البرنامج بيكمّل لوحده.</p>
    <button type="button" onClick={() => { setAccessRetrying(true); setAccessAttempt(attempt => attempt + 1); window.setTimeout(() => setAccessRetrying(false), 1500) }}>{accessRetrying ? 'بنحاول...' : 'إعادة المحاولة'}</button>
    <button type="button" className="access-retry-logout" onClick={() => void logout()}>تسجيل الخروج</button>
  </div>


  const screenTitles: Record<AppPage, string> = { admin: 'لوحة التحكم', pos: 'نقاط البيع', 'new-order': 'شاشة الطلب', menu: 'إدارة المنيو', printers: 'الطابعات والطاولات', inventory: 'المخزن', billing: 'إعدادات الحسابات', employees: 'إدارة الموظفين', attendance: 'الحضور والانصراف', revenue: 'الإيراد اليومي', users: 'المستخدمون والصلاحيات', kds: 'شاشات التشغيل', 'kds-screen': 'شاشة تشغيل القسم', complaints: 'شكاوى العملاء', devices: 'إعدادات الجهاز', backups: 'النسخ الاحتياطية', loyalty: 'كارت الولاء' }
  return <div className="app-shell" dir="rtl">
    {/* شرايط الحالة بتطفو فوق الشاشة: مالهاش مساحة في الصفحة، فظهورها ما بيزقّش
        ولا بيعمل سكرول في شاشات الكاشير (المبيعات والطلبات). */}
    <div className="app-float-stack" dir="rtl">
      <LicenceBanner />
      <LinkBanner snapshot={link} onRetry={() => { void probeLink() }} />
      <PasswordResetNotice onOpenDevices={() => setPage('devices')} />
      {accessOffline && <div className="app-access-warning" role="status"><strong>شغالين بآخر صلاحيات معروفة</strong><span>{accessOffline}</span></div>}
      <BackupNotice />
    </div>
    <ShopCodeNotice />
    <DeviceOrderRelay />
    <WifiSliceTicker />
    <NoticeHost extra={globalError ? { text: globalError, tone: 'error', anchor: globalErrorAnchor, onClose: () => { setGlobalError(''); setGlobalErrorAnchor(null) } } : null} />
    <ScreenBoundary key={page + ':' + pageKey} title={screenTitles[page] || 'الشاشة'} onRetry={() => setPageKey(key => key + 1)}>
    {page === 'revenue' ? (canOpen('revenue.view') ? <DailyRevenuePage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الإيراد اليومي.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'users' ? (canOpen('users.manage') ? <UsersPermissionsPage onBack={() => setPage('admin')} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية إدارة المستخدمين.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'attendance' ? (canOpen('attendance.view') ? <AttendanceManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الحضور والانصراف.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'employees' ? (canOpen('employees.view') ? <EmployeesManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح إدارة الموظفين.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'billing' ? (canOpen('billing.view') ? <BillingSettingsPage onBack={() => setPage('admin')} onOpenMenu={() => setPage('menu')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح إعدادات الحسابات.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'inventory' ? (canOpen('inventory.view') ? <InventoryManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح المخزن.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'printers' ? (canOpen('printers.view') ? <PrinterManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الطابعات والطاولات.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'menu' ? (canOpen('menu.view') ? <MenuManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح إدارة المنيو.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'kds' ? (canOpen('kds.manage') ? <KdsManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية إدارة شاشات التشغيل.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'kds-screen' ? ((canOpen('kds.view') || canOpen('kds.manage')) ? <KdsScreenPage stationId={stationId} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح شاشة التشغيل.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'complaints' ? (isOwner || canOpen('complaints.view') ? <ComplaintsPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">شكاوى العملاء بتظهر لصاحب المحل بس.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'backups' ? (isOwner || canOpen('backups.view') ? <BackupsPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">النسخ الاحتياطية بتظهر لصاحب المحل بس.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'loyalty' ? <LoyaltyPage onBack={() => setPage('admin')} />
    : page === 'admin' ? <AdminPage onOpenLoyalty={() => setPage('loyalty')} onOpenDevices={() => setPage('devices')} onOpenBackups={() => setPage('backups')} onOpenPos={() => setPage('pos')} onOpenMenu={() => setPage('menu')} onOpenPrinters={() => setPage('printers')} onOpenInventory={() => setPage('inventory')} onOpenEmployees={() => setPage('employees')} onOpenAttendance={() => setPage('attendance')} onOpenRevenue={() => setPage('revenue')} onOpenUsers={() => setPage('users')} onOpenKds={() => setPage('kds')} onOpenComplaints={() => setPage('complaints')} isOwner={isOwner} onOpenInNewWindow={(target) => { void window.egsoft.openWindow(target) }} canOpen={canOpen} onLogout={() => void logout()} />
      : page === 'pos' ? (canOpen('pos.view') ? <PosPage key={pageKey} canOpen={canOpen} section={section} onSectionChange={setSection} onNewOrder={(tableId, orderId, requestedType) => { if (licenceBlocksOrders()) { setGlobalError(licenceMessage()); return } setNewOrderType(requestedType || (section === 'hall' ? 'صالة' : section === 'takeaway' ? 'تيك أواي' : 'دليفري')); setNewOrderTableId(tableId || ''); setExistingOrderId(orderId || ''); setPage('new-order') }} onBackToAdmin={() => setPage('admin')} onOpenInventory={() => setPage('inventory')} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح نقاط البيع.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : ((existingOrderId ? canOpen('orders.edit') : canOpen('orders.create')) ? <NewOrderPage canOpen={canOpen} initialType={newOrderType} initialTableId={newOrderTableId} existingOrderId={existingOrderId} onBack={() => { setExistingOrderId(''); setPage('pos') }} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية تنفيذ العملية المطلوبة.<button onClick={() => setPage('pos')}>رجوع</button></div>)}
    </ScreenBoundary>
    {printNotice && <div className={'print-failed-notice print-notice-' + printNotice.kind} dir="rtl" role="status"><span>{printNotice.text}</span><button onClick={() => setPrintNotice(null)}>إخفاء</button></div>}
  </div>
}
