import { contextBridge, ipcRenderer } from 'electron'

// أول نافذة بتتفتح في كل تشغيل للتطبيق بتمسح جلسة الدخول المحفوظة، فالمستخدم بيسجل دخول من جديد
// بعد أي إغلاق أو إنهاء للبرنامج. النوافذ التانية في نفس التشغيل بتشارك نفس الجلسة عادي.
if (process.argv.includes('--egsoft-fresh-login')) {
  try {
    const keys: string[] = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key && /^sb-.*-auth-token/.test(key)) keys.push(key)
    }
    keys.forEach(key => window.localStorage.removeItem(key))
  } catch (error) {
    console.warn('تعذر مسح جلسة الدخول القديمة', error)
  }
}

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }
type PrinterTestResult = { ok: boolean; message: string }
type PrintResult = { ok: boolean; message: string; canceled?: boolean }
type PdfResult = { ok: boolean; canceled?: boolean; message: string; filePath?: string }
type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number }
type InstallerDevice = { role: 'main' | 'sub'; url: string; key: string; link: string; branchName: string; currency: string; problem: string }

// دور الجهاز وعنوانه ومفتاحه بيتحددوا وقت التثبيت (build/installer.nsh).
// بنقراهم من العملية الرئيسية قبل أي كود في الواجهة، وبنحطّهم في المكان اللي البرنامج بيقرا منه،
// فأي قيمة قديمة على الجهاز بتتبدّل باللي في المثبّت. مفيش شاشة في البرنامج بتكتب فيهم.
const installerDevice = ((): InstallerDevice | null => {
  try { return (ipcRenderer.sendSync('egsoft:installer-device') as InstallerDevice | null) || null } catch { return null }
})()
if (installerDevice) {
  try {
    if (installerDevice.url) window.localStorage.setItem('egsoft.server.url', installerDevice.url)
    if (installerDevice.key) window.localStorage.setItem('egsoft.server.key', installerDevice.key)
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
  appName: 'EGSOFT',
  openExternal: (url: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:open-external', url),
  freshLogin: process.argv.includes('--egsoft-fresh-login'),
  testPrinter: (args: PrinterTestArgs): Promise<PrinterTestResult> => ipcRenderer.invoke('egsoft:printer-test', args),
  printReceipt: (args: ReceiptPrintArgs): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print-receipt', args),
  printDocument: (html: string): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print', html),
  // عنوان النافذة بياخد اسم المطعم من الشاشة، فالتغيير بيبان على طول من غير إعادة تشغيل.
  setRestaurantName: (name: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:set-restaurant-name', name),
  exportPdf: (html: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-pdf', html, fileName),
  exportExcel: (workbook: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-excel', workbook, fileName),
  deviceInfo: (): Promise<{ hostname: string; addresses: { name: string; address: string }[]; isPackaged: boolean; autostart: boolean }> => ipcRenderer.invoke('egsoft:device-info'),
  identityRead: (): Promise<{ ok: boolean; machineId?: string; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }> => ipcRenderer.invoke('egsoft:identity-read'),
  identityWrite: (identity: { deviceId?: string; branchCode?: string; machineId?: string }): Promise<{ ok: boolean; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }> => ipcRenderer.invoke('egsoft:identity-write', identity),
  // موافقة اللوحة على نقل الجهاز: البصمة الحالية بتبقى هي بصمة النسخة، والرفع بيرجع.
  identityAdoptMachine: (): Promise<{ ok: boolean; machineId?: string; message?: string }> => ipcRenderer.invoke('egsoft:identity-adopt-machine'),
  // تسليم الجهاز بعد موافقة اللوحة على النقل: نسخة احتياطية وأرشفة، وبعدها البرنامج بيقوم من جديد.
  handoverReset: (): Promise<{ ok: boolean; backupPath?: string; archivedTo?: string; message?: string }> => ipcRenderer.invoke('egsoft:handover-reset'),
  setAutostart: (enabled: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:autostart-set', enabled),
  // بعد ما المالك يغيّر باسورده الأول: بنمسح علم «لسه أول مرة» عشان الباسورد ما يتعرضش تاني.
  ownerPasswordChanged: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:owner-password-changed'),
  // نقل الجهاز لمحل تاني: اختيار مجلد النسخة الاحتياطية، وبعدها الأرشفة.
  chooseFolder: (): Promise<{ ok: boolean; path?: string; canceled?: boolean; message?: string }> => ipcRenderer.invoke('egsoft:choose-folder'),
  branchReset: (options: { folder: string; shopName: string; confirmShopName: string }): Promise<{ ok: boolean; backupPath?: string; archivedTo?: string; message?: string }> => ipcRenderer.invoke('egsoft:branch-reset', options),
  reloadApp: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:reload-app'),
  backendManaged: (): Promise<{ managed: boolean }> => ipcRenderer.invoke('egsoft:backend-managed'),
  installerDevice,
  backendState: (): Promise<{ phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string }> => ipcRenderer.invoke('egsoft:backend-state'),
  backupStatus: (): Promise<BackupSnapshot> => ipcRenderer.invoke('egsoft:backup-status'),
  backupNow: (): Promise<BackupSnapshot> => ipcRenderer.invoke('egsoft:backup-now'),
  // نسخة عند إقفال يوم التشغيل: بترجع النتيجة والملف عشان الشاشة تعرضهم على طول.
  backupShiftClose: (): Promise<BackupSnapshot> => ipcRenderer.invoke('egsoft:backup-shift-close'),
  // نسخة القفل: الشاشة بتقراها في أول فتحة، وبعد ما الكاشير يقراها بنمسحها.
  backupQuitReport: (): Promise<QuitBackupReport | null> => ipcRenderer.invoke('egsoft:backup-quit-report'),
  backupQuitAck: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:backup-quit-ack'),
  openBackupsFolder: (): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:backup-open-folder'),
  backendStart: (): Promise<{ phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string }> => ipcRenderer.invoke('egsoft:backend-start'),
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
  appName: string;
  openExternal: (url: string) => Promise<{ ok: boolean; message?: string }>;
  freshLogin: boolean;
  testPrinter: (args: PrinterTestArgs) => Promise<PrinterTestResult>
  printReceipt: (args: ReceiptPrintArgs) => Promise<PrintResult>
  printDocument: (html: string) => Promise<PrintResult>
  setRestaurantName: (name: string) => Promise<{ ok: boolean }>
  exportPdf: (html: string, fileName: string) => Promise<PdfResult>,
  exportExcel: (workbook: string, fileName: string) => Promise<PdfResult>
  deviceInfo: () => Promise<{ hostname: string; addresses: { name: string; address: string }[]; isPackaged: boolean; autostart: boolean }>
  identityRead: () => Promise<{ ok: boolean; machineId?: string; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }>
  identityWrite: (identity: { deviceId?: string; branchCode?: string; machineId?: string }) => Promise<{ ok: boolean; identity: { deviceId: string; branchCode: string; createdAt: string } | null; message?: string }>
  identityAdoptMachine: () => Promise<{ ok: boolean; machineId?: string; message?: string }>
  handoverReset: () => Promise<{ ok: boolean; backupPath?: string; archivedTo?: string; message?: string }>
  setAutostart: (enabled: boolean) => Promise<{ ok: boolean }>
  ownerPasswordChanged: () => Promise<{ ok: boolean }>
  chooseFolder: () => Promise<{ ok: boolean; path?: string; canceled?: boolean; message?: string }>
  branchReset: (options: { folder: string; shopName: string; confirmShopName: string }) => Promise<{ ok: boolean; backupPath?: string; archivedTo?: string; message?: string }>
  reloadApp: () => Promise<{ ok: boolean }>
  backendManaged: () => Promise<{ managed: boolean }>
  installerDevice: InstallerDevice | null
  backendState: () => Promise<BackendSnapshot>
  backendStart: () => Promise<BackendSnapshot>
  onBackendProgress: (callback: (state: BackendSnapshot) => void) => () => void
  backupStatus: () => Promise<BackupSnapshot>
  backupNow: () => Promise<BackupSnapshot>
  backupShiftClose: () => Promise<BackupSnapshot>
  backupQuitReport: () => Promise<QuitBackupReport | null>
  backupQuitAck: () => Promise<{ ok: boolean }>
  openBackupsFolder: () => Promise<{ ok: boolean; message?: string }>
}
type BackupSnapshot = { running: boolean; lastBackupAt: string; lastBackupSize: number; count: number; error: string; errorDetail?: string; path?: string; timedOut?: boolean; enabled: boolean }
type QuitBackupReport = { id: string; at: string; ok: boolean; path: string; error: string; timedOut: boolean }
type BackendSnapshot = { phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string }

declare global {
  interface Window {
    egsoft: EgsoftBridge
  }
}
