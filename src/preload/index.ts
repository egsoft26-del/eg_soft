import { contextBridge, ipcRenderer } from 'electron'

// رقم التشغيل الحالي، جاي من العملية الرئيسية. الواجهة بتحفظ جلسة الدخول تحته،
// فكل تشغيل بيبدأ من شاشة الدخول، وكل نوافذ نفس التشغيل بتشارك نفس الجلسة.
// الطلب متزامن لأنه لازم يكون جاهز قبل ما الواجهة تبني اتصال قاعدة البيانات.
const sessionLaunchId = (() => {
  try {
    const value = ipcRenderer.sendSync('egsoft:session-launch-id')
    return typeof value === 'string' ? value : ''
  } catch (error) {
    console.warn('تعذر قراءة رقم التشغيل', error)
    return ''
  }
})()

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }
type PrinterTestResult = { ok: boolean; message: string }
type PrintResult = { ok: boolean; message: string; canceled?: boolean; queued?: boolean; duplicate?: boolean }
type PdfResult = { ok: boolean; canceled?: boolean; message: string; filePath?: string }
// key: مفتاح الورقة في طابور الطباعة، عشان نفس الفاتورة ما تتحفظش مرتين لو اتبعتت مرتين.
type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number; key?: string; label?: string }
type InstallerDevice = { role: 'main' | 'sub'; url: string; key: string; link: string; fallbackUrl: string; shopId: string; branchName: string; currency: string; restaurantName: string; branchCode: string; restaurantCode: string; setupMode: 'new' | 'branch'; problem: string }
// نتيجة اختبار الاتصال: خطوات بالعربي البسيط، ونتيجة واحدة مفهومة، وتفاصيل تقنية تحت سطر «تفاصيل».
type ConnectionStep = { id: string; ok: boolean; label: string }
type ConnectionTestResult = {
  ok: boolean
  device: 'main' | 'sub'
  target: string
  steps: ConnectionStep[]
  title: string
  advice: string
  fix: '' | 'firewall' | 'restart' | 'rediscover' | 'reinstall' | 'open-main'
  detail: string
}
// نتيجة تشخيص الاتصال بالجهاز الرئيسي (نفس اللي في اختبار الاتصال، بشكل مختصر لشاشة الدخول).
type MainConnectionResult = {
  ok: boolean
  url: string
  key: string
  title: string
  advice: string
  step: string
  detail: string
}
type GatewayInfo = {
  port: number
  lanUrl: string
  lanReachable: boolean
  firewall: string
  autostart: boolean
  hostname: string
  shopId: string
  addressUrl: string
  addressFallback: string
  gatewayMode: string
}
type DeviceInfo = {
  hostname: string
  addresses: { name: string; address: string }[]
  isPackaged: boolean
  autostart: boolean
  lanUrl: string
  lanReachable: boolean
  addressUrl: string
  addressFallback: string
  shopId: string
  firewall: string
  gatewayMode: string
}
// كلمة سر موقع المالك: الشاشة بتطلبها من العملية الرئيسية، وهي اللي بترفض الكتابة من جهاز فرعي.
type OwnerSitePasswordRequest = { endpoint: string; key: string; branchId: string; ingestKey: string; password: string }
type OwnerSitePasswordResult = { ok: boolean; message: string; code?: string; branchCode?: string }
// جدار الحماية: سطر واحد بيتعرض في شاشة الجهاز لو الأجهزة الفرعية مش قادرة توصل، مع زر بيحاول تاني.
type FirewallStatus = { applies: boolean; allowed: boolean; state: string; message: string }

// دور الجهاز وعنوانه ومفتاحه بيتحددوا وقت التثبيت (build/installer.nsh).
// بنقراهم من العملية الرئيسية قبل أي كود في الواجهة، وبنحطّهم في المكان اللي البرنامج بيقرا منه،
// فأي قيمة قديمة على الجهاز بتتبدّل باللي في المثبّت. مفيش شاشة في البرنامج بتكتب فيهم.
// اسم الفرع وعملته بيوصلوا للواجهة كمان: المثبّت بيسأل عنهم على الجهاز الرئيسي، والفرعي بياخدهم من كود الاتصال.
const installerDevice = ((): InstallerDevice | null => {
  try { return (ipcRenderer.sendSync('egsoft:installer-device') as InstallerDevice | null) || null } catch { return null }
})()
// العنوان اللي الفرع وصله آخر مرة (بالاسم أو بالمسح). بيقدّم على العنوان اللي في الكود،
// عشان لو الراوتر غيّر عنوان الجهاز الرئيسي الفرع يفتح على العنوان الجديد من غير إعادة تثبيت.
// وصلة الموقع: رابط مشروع Supabase والمفتاح المنشور، من ملف site.ini اللي جنب البرنامج
// (بيتكتب من connect-site.bat أو من شاشة الجهاز). متزامنة لأن الرفع بيتبني عليها.
const siteConnection = ((): { url: string; key: string; source: string } => {
  try { return (ipcRenderer.sendSync('egsoft:site-connection') as { url: string; key: string; source: string }) || { url: '', key: '', source: '' } } catch { return { url: '', key: '', source: '' } }
})()
const resolvedServer = ((): { url: string; key: string; shopId: string } | null => {
  try { return (ipcRenderer.sendSync('egsoft:resolved-server') as { url: string; key: string; shopId: string } | null) || null } catch { return null }
})()
if (installerDevice) {
  try {
    const url = resolvedServer?.url || installerDevice.url
    const key = resolvedServer?.key || installerDevice.key
    if (url) window.localStorage.setItem('egsoft.server.url', url)
    if (key) window.localStorage.setItem('egsoft.server.key', key)
    window.localStorage.setItem('egsoft.device.role', installerDevice.role === 'sub' ? 'client' : 'server')
  } catch (error) {
    console.warn('تعذر حفظ إعداد المثبّت', error)
  }
}

contextBridge.exposeInMainWorld('egsoft', {
  platform: process.platform,
  openWindow: (page: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:open-window', page),
  closeOtherWindows: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:close-other-windows'),
  setFullscreen: (enabled: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:set-fullscreen', enabled),
  // تركيز النافذة: بعد أي صندوق من ويندوز (رسالة/تأكيد/طباعة/حفظ) الكتابة بتقف لحد ما
  // التركيز يرجع. الواجهة بتطلب من العملية الرئيسية تشيله وترجّعه (blur + focus).
  focusFix: (): void => ipcRenderer.send('egsoft:focus-fix'),
  appName: 'EGSOFT',
  openExternal: (url: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:open-external', url),
  sessionLaunchId,
  // شاشة كود التثبيت (installGate.ts): بتبعت الكود للعملية الرئيسية، وهي اللي بتأكده.
  installCodeSubmit: (code: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:install-code-submit', code),
  testPrinter: (args: PrinterTestArgs): Promise<PrinterTestResult> => ipcRenderer.invoke('egsoft:printer-test', args),
  printReceipt: (args: ReceiptPrintArgs): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print-receipt', args),
  printDocument: (html: string): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print', html),
  // عنوان النافذة بياخد اسم المطعم من الشاشة، فالتغيير بيبان على طول من غير إعادة تشغيل.
  setRestaurantName: (name: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:set-restaurant-name', name),
  exportPdf: (html: string, fileName: string, options?: { title?: string; folder?: 'documents' | 'downloads' }): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-pdf', html, fileName, options),
  exportExcel: (workbook: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-excel', workbook, fileName),
  deviceInfo: (): Promise<DeviceInfo> => ipcRenderer.invoke('egsoft:device-info'),
  // اختبار الاتصال بالجهاز الرئيسي: طلبات حقيقية من العملية الرئيسية، والنتيجة بالعربي البسيط.
  testConnection: (): Promise<ConnectionTestResult> => ipcRenderer.invoke('egsoft:connection-test'),
  // شاشة الدخول بتسأل قبل ما تقول «تعذر تحميل المستخدمين»: إيه المرحلة اللي وقفت بالظبط؟
  mainConnection: (): Promise<MainConnectionResult> => ipcRenderer.invoke('egsoft:main-connection'),
  // «دوّر على الجهاز الرئيسي»: بيعيد البحث ويعمل مسح للشبكة لو الاسم والعنوان ماردوش.
  recoverMainAddress: (): Promise<{ ok: boolean; url: string; key: string; source: string; changed: boolean; detail: string; title: string; advice: string }> => ipcRenderer.invoke('egsoft:connection-recover'),
  gatewayRestart: (): Promise<{ ok: boolean; mode: string; message: string }> => ipcRenderer.invoke('egsoft:gateway-restart'),
  gatewayInfo: (): Promise<GatewayInfo> => ipcRenderer.invoke('egsoft:gateway-info'),
  // عنوان الجهاز الرئيسي اتغيّر: الشاشة بتحفظ الجديد وبتعيد التحميل.
  onMainAddress: (callback: (address: { url: string; key: string; source: string }) => void) => {
    const listener = (_event: unknown, address: { url: string; key: string; source: string }) => callback(address)
    ipcRenderer.on('egsoft:main-address', listener)
    return () => ipcRenderer.removeListener('egsoft:main-address', listener)
  },
  // أوردرات كانت مستنية الطابعة وطبعت لما رجعت: الشاشة بتقول للكاشير إن التأخير خلص.
  onPrintRecovered: (callback: (info: { count: number }) => void) => {
    const listener = (_event: unknown, info: { count: number }) => callback(info)
    ipcRenderer.on('egsoft:print-recovered', listener)
    return () => ipcRenderer.removeListener('egsoft:print-recovered', listener)
  },
  identityRead: (): Promise<{ ok: boolean; machineId?: string; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }> => ipcRenderer.invoke('egsoft:identity-read'),
  // كود المحل وكود الفرع وأكواد طاولات الفرع: الرئيسي بينشرهم للبوابة، والفرع بيقراهم من
  // /gateway/announce و/gateway/table-qr.
  publishCodes: (codes: { shopCode: string; branchCode: string }): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:codes-publish', codes),
  publishTableQr: (payload: { rows: { label: string; url: string; active: boolean }[]; changed: string[]; missing: string[] }): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:table-qr-publish', payload),
  // رابط صفحة المنيو: الرئيسي بينشره للبوابة، والفرع بيقراه من /gateway/menu-link.
  menuLinkPublish: (link: { url: string; slug: string; complaintUrl?: string }): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:menu-link-publish', link),
  identityWrite: (identity: { deviceId?: string; branchCode?: string; machineId?: string }): Promise<{ ok: boolean; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }> => ipcRenderer.invoke('egsoft:identity-write', identity),
  setAutostart: (enabled: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:autostart-set', enabled),
  // بعد ما المالك يغيّر باسورده الأول: بنمسح علم «لسه أول مرة» عشان الباسورد ما يتعرضش تاني.
  ownerPasswordChanged: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:owner-password-changed'),
  // شاشة التشغيل خلصت في التشغيل ده: النوافذ اللي تتفتح بعد كده ما بتعيدهاش.
  startupGateDone: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:startup-gate-done'),
  // كلمة سر موقع المالك: الكتابة بتمر بالعملية الرئيسية، والجهاز الفرعي بيترفض فيها.
  ownerSitePassword: (request: OwnerSitePasswordRequest): Promise<OwnerSitePasswordResult> => ipcRenderer.invoke('egsoft:owner-site-password', request),
  reloadApp: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:reload-app'),
  backendManaged: (): Promise<{ managed: boolean }> => ipcRenderer.invoke('egsoft:backend-managed'),
  firewallStatus: (): Promise<FirewallStatus> => ipcRenderer.invoke('egsoft:firewall-status'),
  firewallApply: (): Promise<FirewallStatus> => ipcRenderer.invoke('egsoft:firewall-apply'),
  installerDevice,
  // المشروع المتصل: القراءة من الملف، والكتابة بتمر بالعملية الرئيسية (نفس الملف اللي الـ.bat بيكتبه).
  siteConnection,
  saveSiteConnection: (payload: { url: string; key: string; skipCheck?: boolean }): Promise<{ ok: boolean; message: string; connection: { url: string; key: string; source: string } }> => ipcRenderer.invoke('egsoft:site-connection-save', payload),
  checkSiteConnection: (url: string, key: string): Promise<{ ok: boolean; message: string; status: number }> => ipcRenderer.invoke('egsoft:site-connection-check', url, key),
  onSiteConnection: (callback: (value: { url: string; key: string; source: string }) => void) => {
    const listener = (_event: unknown, value: { url: string; key: string; source: string }) => callback(value)
    ipcRenderer.on('egsoft:site-connection', listener)
    return () => ipcRenderer.removeListener('egsoft:site-connection', listener)
  },
  backendState: (): Promise<{ phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string; attempt?: number; attempts?: number }> => ipcRenderer.invoke('egsoft:backend-state'),
  backupStatus: (): Promise<BackupSnapshot> => ipcRenderer.invoke('egsoft:backup-status'),
  // نسخة يوم التشغيل: بتتاخد بعد الإقفال، باسم تاريخ اليوم، ومرة واحدة لكل يوم.
  backupDayClose: (businessDate: string): Promise<BackupSnapshot> => ipcRenderer.invoke('egsoft:backup-day-close', businessDate),
  openBackupsFolder: (): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:backup-open-folder'),
  backupFolder: (): Promise<{ folder: string; custom: boolean }> => ipcRenderer.invoke('egsoft:backup-folder'),
  chooseBackupFolder: (): Promise<{ ok: boolean; message?: string; folder: string }> => ipcRenderer.invoke('egsoft:backup-choose-folder'),
  // شاشة النسخ الاحتياطية: قائمة النسخ، وفتح نسخة للقراءة بس في قاعدة مؤقتة.
  backupList: (): Promise<BackupList> => ipcRenderer.invoke('egsoft:backup-list'),
  backupPreviewOpen: (name: string): Promise<BackupPreviewOpen> => ipcRenderer.invoke('egsoft:backup-preview-open', name),
  backupPreviewDay: (token: string, dayId: string): Promise<BackupPreviewDay> => ipcRenderer.invoke('egsoft:backup-preview-day', token, dayId),
  backupPreviewClose: (token: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:backup-preview-close', token),
  // إعادة ضبط المصنع: الجداول والعلاقات بتفضل، وكل الصفوف بتتمسح ما عدا رخصة الجهاز،
  // وبعدها المحل ومدير النظام بيتعملوا من جديد بباسورد جديد بيرجع للشاشة.
  wipeData: (): Promise<WipeDataResult> => ipcRenderer.invoke('egsoft:wipe-data'),
  backendStart: (): Promise<{ phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string; attempt?: number; attempts?: number }> => ipcRenderer.invoke('egsoft:backend-start'),
  onBackendProgress: (callback: (state: { phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string }) => void) => {
    const listener = (_event: unknown, state: { phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string }) => callback(state)
    ipcRenderer.on('egsoft:backend-progress', listener)
    return () => ipcRenderer.removeListener('egsoft:backend-progress', listener)
  }
})

export type EgsoftBridge = {
  platform: NodeJS.Platform;
  openWindow: (page: string) => Promise<{ ok: boolean; message?: string }>;
  closeOtherWindows: () => Promise<{ ok: boolean }>;
  setFullscreen: (enabled: boolean) => Promise<{ ok: boolean }>;
  focusFix: () => void;
  appName: string;
  openExternal: (url: string) => Promise<{ ok: boolean; message?: string }>;
  sessionLaunchId: string;
  installCodeSubmit: (code: string) => Promise<{ ok: boolean; message?: string }>
  testPrinter: (args: PrinterTestArgs) => Promise<PrinterTestResult>
  printReceipt: (args: ReceiptPrintArgs) => Promise<PrintResult>
  printDocument: (html: string) => Promise<PrintResult>
  setRestaurantName: (name: string) => Promise<{ ok: boolean }>
  exportPdf: (html: string, fileName: string, options?: { title?: string; folder?: 'documents' | 'downloads' }) => Promise<PdfResult>,
  exportExcel: (workbook: string, fileName: string) => Promise<PdfResult>
  deviceInfo: () => Promise<DeviceInfo>
  testConnection: () => Promise<ConnectionTestResult>
  mainConnection: () => Promise<MainConnectionResult>
  recoverMainAddress: () => Promise<{ ok: boolean; url: string; key: string; source: string; changed: boolean; detail: string; title: string; advice: string }>
  gatewayRestart: () => Promise<{ ok: boolean; mode: string; message: string }>
  gatewayInfo: () => Promise<GatewayInfo>
  onMainAddress: (callback: (address: { url: string; key: string; source: string }) => void) => () => void
  onPrintRecovered: (callback: (info: { count: number }) => void) => () => void
  identityRead: () => Promise<{ ok: boolean; machineId?: string; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }>
  identityWrite: (identity: { deviceId?: string; branchCode?: string; machineId?: string }) => Promise<{ ok: boolean; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }>
  publishCodes: (codes: { shopCode: string; branchCode: string }) => Promise<{ ok: boolean; message?: string }>
  publishTableQr: (payload: { rows: { label: string; url: string; active: boolean }[]; changed: string[]; missing: string[] }) => Promise<{ ok: boolean; message?: string }>
  menuLinkPublish: (link: { url: string; slug: string; complaintUrl?: string }) => Promise<{ ok: boolean; message?: string }>
  setAutostart: (enabled: boolean) => Promise<{ ok: boolean }>
  ownerPasswordChanged: () => Promise<{ ok: boolean }>
  startupGateDone: () => Promise<{ ok: boolean }>
  ownerSitePassword: (request: OwnerSitePasswordRequest) => Promise<OwnerSitePasswordResult>
  reloadApp: () => Promise<{ ok: boolean }>
  backendManaged: () => Promise<{ managed: boolean }>
  firewallStatus: () => Promise<FirewallStatus>
  firewallApply: () => Promise<FirewallStatus>
  installerDevice: InstallerDevice | null
  siteConnection: { url: string; key: string; source: string }
  saveSiteConnection: (payload: { url: string; key: string; skipCheck?: boolean }) => Promise<{ ok: boolean; message: string; connection: { url: string; key: string; source: string } }>
  checkSiteConnection: (url: string, key: string) => Promise<{ ok: boolean; message: string; status: number }>
  onSiteConnection: (callback: (value: { url: string; key: string; source: string }) => void) => () => void
  backendState: () => Promise<BackendSnapshot>
  backendStart: () => Promise<BackendSnapshot>
  onBackendProgress: (callback: (state: BackendSnapshot) => void) => () => void
  backupStatus: () => Promise<BackupSnapshot>
  backupDayClose: (businessDate: string) => Promise<BackupSnapshot>
  openBackupsFolder: () => Promise<{ ok: boolean; message?: string }>
  backupFolder: () => Promise<{ folder: string; custom: boolean }>
  chooseBackupFolder: () => Promise<{ ok: boolean; message?: string; folder: string }>
  backupList: () => Promise<BackupList>
  backupPreviewOpen: (name: string) => Promise<BackupPreviewOpen>
  backupPreviewDay: (token: string, dayId: string) => Promise<BackupPreviewDay>
  backupPreviewClose: (token: string) => Promise<{ ok: boolean }>
  wipeData: () => Promise<WipeDataResult>
}
type BackupSnapshot = { running: boolean; lastBackupAt: string; lastBackupDate?: string; lastBackupSize: number; count: number; error: string; errorDetail?: string; path?: string; timedOut?: boolean; skipped?: boolean; enabled: boolean }
type BackendSnapshot = { phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string; ownerPassword?: string; ownerPasswordResetHint?: boolean; startupGateDone?: boolean; attempt?: number; attempts?: number }
// شاشة النسخ الاحتياطية: القائمة، وفتح نسخة للقراءة بس.
type BackupFile = { name: string; date: string; size: number }
type BackupDayRow = {
  id: string; date: string; dayNumber: number | null; status: string; openedAt: string; closedAt: string
  ordersCount: number; total: number; cancelledTotal: number; closingReport: Record<string, unknown> | null
}
type BackupPreviewOrder = {
  id: string; number: string; type: string; status: string; createdAt: string; total: number; paid: number; customer: string
  items: { name: string; qty: number; total: number }[]
  payments: { method: string; amount: number }[]
}
type BackupList = { enabled: boolean; folder: string; backups: BackupFile[] }
type BackupPreviewOpen = { ok: boolean; message?: string; detail?: string; token?: string; backup?: BackupFile; days?: BackupDayRow[]; warnings?: string[] }
type BackupPreviewDay = { ok: boolean; message?: string; detail?: string; orders?: BackupPreviewOrder[] }
// إعادة ضبط المصنع: كل الصفوف بتتمسح، والمحل بيتعمل من جديد بنفس التنصيب، والباسورد
// الجديد لمدير النظام بيرجع هنا عشان يتعرض على الشاشة مرة واحدة.
type WipeDataResult = {
  ok: boolean
  message: string
  tables?: number
  rows?: number
  ownerPassword?: string
  restaurantName?: string
  branchName?: string
  currency?: string
  fromInstaller?: boolean
}

declare global {
  interface Window {
    egsoft: EgsoftBridge
  }
}
