import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Notification, powerSaveBlocker, shell , screen } from 'electron'
import { isIP, Socket } from 'node:net'
import { join } from 'node:path'
import { hostname, networkInterfaces } from 'node:os'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { backendState, dataRootPath, detachBackend, factoryResetLocalData, finishLaunchStartup, markOwnerPasswordChanged, refreshOwnerPasswordState, replaceDatabaseFromDump, resetOwnerPasswordFromFile, shopNameFromDatabase, startBackend, stopClientsForRestore, verifyDatabaseReady, repairLoyaltyTables, startPostgrestWatchdog } from './backend'
import { backupStatus, backupsDir, readBackupFolder, runDailyBackup, runExitBackup, saveRemoteBackup, setBackupFolder } from './backup'
import { runCloseFlow } from './closeBackup'
import { cleanupPreviewDatabases, closeBackupPreview, listBackupFiles, openBackupPreview, readBackupPreviewDay } from './backupPreview'
import { runRestore } from './restoreBackup'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { prepareDataRoot } from './dataPath'
import { deviceRunsLocalDatabase, readDeviceRoleMarker, readInstallerDevice, writeDeviceRoleMarker } from './installerDevice'
import { applyFirewallRules, firewallStatusNow } from './firewall'
import { verifyLicencePassword } from './licence-password'
import { installCodeAccepted } from './installProof.ts'
import { seedInstalledBranchCode } from './installerBranchCode.ts'
import { startInstallGate } from './installGate.ts'
import { setOwnerSitePassword, type OwnerSitePasswordRequest } from './ownerSitePassword'
import { mainConnectionStatus, rediscoverMain, resolveMainBeforeWindow, runConnectionTest } from './connectionTest'
import { readCachedServer, readPublishedAddress } from './mainAddress'
import { readFirewallStatus } from './firewall'
import { ensureGatewayRunning, GATEWAY_PORT, gatewayAutostartRegistered, gatewayProcessInfo, runGatewayOnlyMode } from './gateway-daemon'
import { receiptPrintArgsProblem, sendReceiptToPrinter, type ReceiptPrintArgs } from './printer'
import { createPrintQueue, type PrintQueue } from './printQueue'
import { focusWindow, repairWindowFocus } from './windowFocus'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }

// البرنامج بيخدم الفرع ولوحة المالك طول ما هو مفتوح، مش بس وهو قدام. ويندوز وكروم بيبطّئوا
// (وأحياناً بيوقّفوا) المؤقتات والطلبات بتاعة البرنامج لما نافذته تتصغّر أو تبقى ورا برنامج
// تاني، فالخدمة كانت بتقف والفرع يقول «مفيش رد» لحد ما حد يرجّع النافذة. الإعدادات دي
// بتشيل التبطيء ده من أوله: مفيش تبطيء للمؤقتات، ومفيش اعتبار للنافذة «مخفية» لما حد يغطيها،
// والحارس اللي تحت بيمنع ويندوز من تعليق العملية أصلاً.
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// كروم بيحسب «النافذة متغطية» بنفسه على ويندوز وبيعتبرها مخفية؛ الحساب ده هو اللي بيخلي
// الشاشة تتوقف لما حد يفتح كروم فوقها، فبنقفله (من غير ما نلغي أي ميزة تانية متقفلة أصلاً).
const disabledFeatures = app.commandLine.getSwitchValue('disable-features')
app.commandLine.appendSwitch('disable-features', [disabledFeatures, 'CalculateNativeWinOcclusion'].filter(Boolean).join(','))

// حارس العملية: powerSaveBlocker بـprevent-app-suspension بيقول لويندوز «متعلّقش العملية دي».
// من غيره العملية ممكن تتنطش وهي في الخلفية، وكل حاجة جوّاها (البوابة الاحتياطية، طلبات
// الشاشات، الرد على الموقع) تقف معاها.
let backgroundGuard: number | null = null
const keepProcessRunning = () => {
  if (backgroundGuard !== null) {
    try { if (powerSaveBlocker.isStarted(backgroundGuard)) return } catch { /* بنجرّب من جديد */ }
  }
  try { backgroundGuard = powerSaveBlocker.start('prevent-app-suspension') } catch (error) { console.warn('[power] guard', error) }
}

// وضع «البوابة بس»: مهمة الويندوز بتشغّل البرنامج بالوضع ده وقت الدخول عشان البوابة تفضل شغالة
// حتى لو محدش فتح البرنامج. مفيش نافذة بتفتح ومفيش قاعدة بيانات بتتشغّل من هنا (بتقوم بمهمتها هي).
const gatewayOnly = process.argv.includes('--gateway-only')

// أداة الترخيص اللي جنب البرنامج (licence.bat) بتتأكد من باسورد المالك من هنا، قبل ما
// تلمس أي حاجة في قاعدة البيانات. الباسورد بييجي على stdin، ومش بيتكتب في أي لوج ولا على
// الشاشة: النتيجة كلها في كود الخروج (0 = الباسورد صح، 1 = غلط). الوضع ده بيقفل على طول
// قبل ما أي نافذة تفتح أو قاعدة البيانات تقوم، فمفيش أي أثر ليه في البرنامج.
// الباسورد بييجي في متغير بيئة من الأداة (مش على سطر الأوامر عشان محدش يقراه من قائمة
// العمليات)، ولو مش موجود بنقراه من stdin. كود الخروج: 0 صح، 1 غلط، 2 الأداة ماقدرتش
// توصّل الباسورد أصلاً (مشكلة في النافذة نفسها، مش في الباسورد).
const secretFromEnv = (name: string): string | null => {
  const value = process.env[name]
  return value === undefined || value === '' ? null : value
}
const readStdinLines = (): string[] => {
  try { return readFileSync(0, 'utf8').split(/\r?\n/) } catch { return [] }
}

if (process.argv.includes('--licence-check')) {
  const fromEnv = secretFromEnv('EGSOFT_LICENCE_PASSWORD')
  const licencePassword = fromEnv ?? (readStdinLines()[0] || '')
  if (licencePassword === '') process.exit(2)
  process.exit(verifyLicencePassword(licencePassword) ? 0 : 1)
}

// إعداد إدارة قاعدة البيانات: بيتخزن في ملف جانب بيانات المستخدم، والافتراضي إنه مقفول
// عشان أي نسخة شغالة على Docker ماتتأثرش.
const backendConfigPath = () => join(app.getPath('userData'), 'backend-config.json')
const readBackendConfig = (): { managed: boolean } => {
  // المثبّت هو اللي بيحدد الدور: جهاز فرعي مايشغّلش قاعدة بيانات ولا مرة، ومفيش أي مسار
  // في البرنامج بيغيّر الاختيار ده (شاشة إعدادات الجهاز مابقاش فيها دور ولا عنوان ولا مفتاح).
  if (installerDevice) return { managed: deviceRunsLocalDatabase(installerDevice) }
  // ملف المثبّت مش موجود، بس علامة الدور بتقول إن الجهاز ده اتسطّب فرع قبل كده:
  // مايشغّلش قاعدة بيانات محلية على نفسه، وإلا يبقى بيدوّر على نفسه بدل الرئيسي.
  if (readDeviceRoleMarker(dataRootChoice.root) === 'sub') return { managed: false }
  try {
    if (!existsSync(backendConfigPath())) {
      // نسخة مسطّبة على جهاز محل بتدير قاعدة بياناتها بنفسها من أول تشغيل.
      if (app.isPackaged) {
        writeFileSync(backendConfigPath(), JSON.stringify({ managed: true }, null, 2))
        return { managed: true }
      }
      return { managed: false }
    }
    const parsed = JSON.parse(readFileSync(backendConfigPath(), 'utf8')) as { managed?: boolean }
    return { managed: parsed.managed === true }
  } catch { return { managed: false } }
}

// مجلد البيانات: لازم يكون إنجليزي بالكامل، لأن بوستجريس المدمج بيرفض المسارات اللي فيها حروف عربية
// وبيقف من أول خطوة (وده اللي كان بيوقف البرنامج على أجهزة المحلات).
// بنحدد المسار قبل أي حاجة تقرا userData، وبننقل بيانات النسخة القديمة لو كانت موجودة.
const dataRootChoice = prepareDataRoot({
  portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
  programData: process.env.ProgramData || process.env.PROGRAMDATA,
  legacyUserData: app.getPath('userData')
})
try {
  app.setPath('userData', dataRootChoice.root)
  console.warn('[config] data root ' + dataRootChoice.root + ' (' + dataRootChoice.source + ')' + (dataRootChoice.migratedFrom ? ', moved from ' + dataRootChoice.migratedFrom : ''))
} catch (error) { console.warn('[config] userData', error) }

// إعادة ضبط باسورد المالك من ملف أداة egsoft-tools.bat اللي جنب البرنامج.
// الـstdin فيه تلات سطور: باسورد الترخيص، والباسورد الجديد، وسطر أخير بيقول مين اللي كتب الباسورد.
// باسورد الترخيص بيتأكد جوه البرنامج نفسه، فمفيش أي مسار إعادة ضبط بيفتح من غيره، ومفيش نافذة بتفتح.
// الكود اللي بيرجع: 0 تم، 1 فشل، 2 باسورد الترخيص غلط.
if (process.argv.includes('--owner-password-reset')) {
  void (async () => {
    const lines = readStdinLines()
    const licencePassword = secretFromEnv('EGSOFT_LICENCE_PASSWORD') ?? lines[0] ?? ''
    const freshPassword = secretFromEnv('EGSOFT_ADMIN_PASSWORD') ?? lines[1] ?? ''
    const typedByOwner = (secretFromEnv('EGSOFT_ADMIN_MODE') ?? lines[2] ?? '').trim() === 'owner-chosen'
    if (licencePassword === '' || freshPassword === '') process.exit(2)
    const code = await resetOwnerPasswordFromFile(licencePassword, freshPassword, typedByOwner)
    process.exit(code)
  })()
}

// اختيار المثبّت: رئيسي ولا فرعي، والعنوان والمفتاح لو فرعي.
// ده المصدر الوحيد للدور، وبيتقرا مرة واحدة بعد ما مجلد البيانات يتحدد.
const installerDevice = readInstallerDevice(dataRootChoice.root)
if (installerDevice) {
  console.warn('[config] installer device ' + installerDevice.role + ' from ' + installerDevice.source + (installerDevice.problem ? ' (' + installerDevice.problem + ')' : ''))
}

// أيقونة التطبيق: في التطوير بتتقرا من مجلد resources، وبعد التثبيت من موارد التطبيق.
const appIconPath = () => (app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../resources/icon.png'))

ipcMain.handle('egsoft:printer-test', async (_event, args: PrinterTestArgs) => {
  if (!args || typeof args.ipAddress !== 'string' || isIP(args.ipAddress) === 0) {
    return { ok: false, message: 'عنوان IP الطابعة مش صحيح. اكتبه زي 192.168.1.150.' }
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) {
    return { ok: false, message: 'رقم المنفذ مش صحيح.' }
  }
  if (args.paperWidth !== 58 && args.paperWidth !== 80) {
    return { ok: false, message: 'عرض الورق ده مش مدعوم.' }
  }

  return await new Promise<{ ok: boolean; message: string }>((resolve) => {
    const socket = new Socket()
    let settled = false
    const finish = (result: { ok: boolean; message: string }) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(5000)
    socket.once('timeout', () => finish({ ok: false, message: 'الاتصال بالطابعة خد وقت طويل. اتأكد إنها شغالة وعلى نفس الشبكة والمنفذ صح.' }))
    socket.once('error', (error: NodeJS.ErrnoException) => {
      const message = error.code === 'ECONNREFUSED'
        ? 'الطابعة رفضت الاتصال. راجع الـIP والمنفذ وتأكد إن الطباعة الشبكية مفعّلة.'
        : error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH'
          ? 'الطابعة مش ظاهرة على الشبكة. راجع كابل الشبكة والـIP.'
          : 'مش قادر أتصل بالطابعة: ' + (error.code || error.message)
      finish({ ok: false, message })
    })
    socket.connect(args.port, args.ipAddress, () => {
      const width = args.paperWidth === 58 ? 32 : 48
      const line = '-'.repeat(width)
      const payload = Buffer.concat([
        Buffer.from([0x1b, 0x40, 0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01]),
        Buffer.from('EG SOFT\n', 'ascii'),
        Buffer.from([0x1b, 0x45, 0x00]),
        Buffer.from('NETWORK PRINTER TEST\n', 'ascii'),
        Buffer.from(line + '\n', 'ascii'),
        Buffer.from('Connection: OK\nPaper: ' + args.paperWidth + 'mm\n', 'ascii'),
        Buffer.from(line + '\n\n\n', 'ascii'),
        Buffer.from([0x1d, 0x56, 0x00])
      ])
      socket.end(payload, () => finish({ ok: true, message: 'تم إرسال ورقة الاختبار.' }))
    })
  })
})

type ReceiptPrintRequest = ReceiptPrintArgs & { key?: string; label?: string }

// طابور الطباعة: ملفه جانب بيانات المحل، فالأوردرات اللي الطابعة كانت مقفولة عليها بتفضل
// محفوظة لو البرنامج اتقفل واتفتح تاني، وبتطبع لوحدها أول ما الطابعة ترجع.
let printQueue: PrintQueue | null = null
const getPrintQueue = () => {
  if (!printQueue) {
    printQueue = createPrintQueue({
      filePath: join(dataRootPath(), 'print-queue.json'),
      send: (args) => sendReceiptToPrinter(args, appIconPath()),
      onRecovered: (count) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send('egsoft:print-recovered', { count })
        }
      },
    })
  }
  return printQueue
}

ipcMain.handle('egsoft:repair-loyalty', async () => repairLoyaltyTables())

ipcMain.handle('egsoft:print-receipt', async (_event, args: ReceiptPrintRequest) => {
  const problem = receiptPrintArgsProblem(args)
  if (problem) return { ok: false, message: problem }
  // مفتاح الورقة بييجي من الشاشة: نفس الفاتورة أو نفس أصناف المطبخ لنفس الأوردر بتتحفظ مرة واحدة.
  return await getPrintQueue().enqueue({
    key: String(args.key || '').trim(),
    label: String(args.label || '').trim() || 'طباعة',
    args: { html: args.html, ipAddress: args.ipAddress, port: args.port, paperWidth: args.paperWidth, copies: args.copies, layoutWidth: args.layoutWidth },
  })
})

ipcMain.handle('egsoft:set-restaurant-name', async (_event, name: unknown) => {
  const clean = String(name || '').trim()
  // عنوان النافذة الرئيسية بس: اسم المطعم اللي صاحب المحل كتبه، من غير أي اسم مكتوب في الكود.
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.setTitle(clean ? clean + ' | EG SOFT POS' : 'EG SOFT POS') } catch (error) { console.warn('[title] set', error) }
  }
  return { ok: true }
})

// تركيز النافذة: أي صندوق حوار من ويندوز (رسالة، تأكيد، طباعة، حفظ) بيسيب تركيز النافذة
// معلّق، فبعدها الخانات بتاخد كليك ومش بتاخد كتابة لحد ما التركيز يرجع. الواجهة بتطلب ده
// من هنا، وده نفس الحل المعروف للمشكلة دي على ويندوز: نشيل التركيز ونرجّعه.
ipcMain.on('egsoft:focus-fix', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  repairWindowFocus(win)
})

ipcMain.handle('egsoft:print', async (event, html: string) => {
  if (typeof html !== 'string' || !html.trim()) {
    return { ok: false, message: 'مفيش بيانات جاهزة للطباعة.' }
  }
  // صندوق الطباعة بتاع ويندوز بياخد التركيز، وبنرجّعه للنافذة اللي طلبت الطباعة بعده.
  const requester = BrowserWindow.fromWebContents(event.sender)

  const printWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    show: true,
    icon: appIconPath(),
    title: 'طباعة مستند المخزن - EG SOFT',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    return await new Promise<{ ok: boolean; message: string }>((resolve) => {
      printWindow.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        if (!printWindow.isDestroyed()) printWindow.close()
        repairWindowFocus(requester)
        resolve(success
          ? { ok: true, message: 'تم إرسال مستند الطباعة.' }
          : { ok: false, message: failureReason === 'Print job canceled' ? 'تم إلغاء الطباعة.' : 'الطباعة ماحصلتش. راجع الطابعة وجرب تاني.' })
      })
    })
  } catch (error) {
    if (!printWindow.isDestroyed()) printWindow.close()
    repairWindowFocus(requester)
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('egsoft:export-excel', async (event, workbook: string, suggestedName: string) => {
  if (typeof workbook !== 'string' || !workbook.trim()) return { ok: false, message: 'مفيش بيانات جاهزة للتصدير.' }
  const safeName = (typeof suggestedName === 'string' ? suggestedName : 'EGSOFT-Orders').replace(/[\\/:*?"<>|]/g, '-')
  const choice = await dialog.showSaveDialog({
    title: 'حفظ شيت الأوردرات Excel',
    defaultPath: join(app.getPath('documents'), safeName + '.xml'),
    filters: [{ name: 'Excel XML Workbook', extensions: ['xml'] }]
  })
  // صندوق الحفظ بتاع ويندوز بياخد التركيز، وبنرجّعه للنافذة اللي طلبت التصدير.
  repairWindowFocus(BrowserWindow.fromWebContents(event.sender))
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true, message: 'تم إلغاء التصدير.' }
  try {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(choice.filePath, '\uFEFF' + workbook, 'utf8')
    return { ok: true, message: 'تم حفظ شيت Excel بنجاح.', filePath: choice.filePath }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('egsoft:export-pdf', async (event, html: string, suggestedName: string, options?: { title?: string; folder?: 'documents' | 'downloads' }) => {
  if (typeof html !== 'string' || !html.trim()) return { ok: false, message: 'مفيش بيانات جاهزة للتصدير.' }
  const safeName = (typeof suggestedName === 'string' ? suggestedName : 'EGSOFT-Inventory').replace(/[\\/:*?"<>|]/g, '-')
  // اسم النافذة والمجلد اللي بيبدأ منه الحفظ: الشاشة اللي بتصدّر هي اللي بتقولهم، والافتراضي
  // زي الأول (تقارير في المستندات) عشان باقي الشاشات ما تتغيّرش.
  const folder = options?.folder === 'downloads' ? 'downloads' : 'documents'
  const choice = await dialog.showSaveDialog({
    title: String(options?.title || 'حفظ PDF'),
    defaultPath: join(app.getPath(folder), safeName + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  repairWindowFocus(BrowserWindow.fromWebContents(event.sender))
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true, message: 'تم إلغاء التصدير.' }

  const pdfWindow = new BrowserWindow({
    show: false,
    icon: appIconPath(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  try {
    await pdfWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    const pdf = await pdfWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(choice.filePath, pdf)
    return { ok: true, message: 'تم حفظ ملف PDF بنجاح.', filePath: choice.filePath }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!pdfWindow.isDestroyed()) pdfWindow.close()
  }
})

type AppWindowPage = 'admin' | 'pos' | 'menu' | 'printers' | 'inventory' | 'billing' | 'employees' | 'attendance' | 'revenue' | 'users' | 'kds' | 'kds-screen' | 'devices' | 'backups'

// فتح روابط الاتصال بالبريد أو التليفون من برنامج سطح المكتب، ببروتوكولات محددة بس.
ipcMain.handle('egsoft:open-external', async (_event, target: string) => {
  const allowed = ['http:', 'https:', 'tel:', 'mailto:']
  try {
    const url = new URL(String(target || ''))
    if (!allowed.includes(url.protocol)) return { ok: false, message: 'الرابط ده مش مسموح.' }
    await shell.openExternal(url.toString())
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'رابط غير صالح' }
  }
})

// معلومات الجهاز: الاسم وعناوين الشبكة، عشان شاشة الجهاز تبني رابط الاتصال.
// الدور والعنوان والمفتاح بيتقروا من المثبّت للعرض بس: مفيش IPC بيغيّرهم.
ipcMain.handle('egsoft:backend-managed', () => readBackendConfig())
// جدار الحماية: الجهاز الرئيسي هو اللي بيستقبل اتصال الأجهزة الفرعية على المنفذ 8000.
// الشاشة بتقرا الحالة، والزر بيرجع يحاول يضيف القاعدة (بطلب صلاحية لو لسه مش موجودة).
ipcMain.handle('egsoft:firewall-status', () => firewallStatusNow(readBackendConfig().managed))
ipcMain.handle('egsoft:firewall-apply', () => applyFirewallRules(readBackendConfig().managed))
ipcMain.on('egsoft:installer-device', (event) => {
  event.returnValue = installerDevice
    ? { role: installerDevice.role, url: installerDevice.url, key: installerDevice.key, link: installerDevice.link, branchName: installerDevice.branchName, currency: installerDevice.currency, restaurantName: installerDevice.restaurantName, branchCode: installerDevice.branchCode, restaurantCode: installerDevice.restaurantCode, setupMode: installerDevice.setupMode, problem: installerDevice.problem }
    : null
})
ipcMain.handle('egsoft:backend-state', () => backendState())
ipcMain.handle('egsoft:backend-start', () => {
  // جهاز فرعي مالوش قاعدة بيانات على الجهاز خالص، فمافيش أي طريقة نشغّلها.
  if (installerDevice && !deviceRunsLocalDatabase(installerDevice)) {
    return { ...backendState(), phase: 'idle' as const, step: '', progress: 0, message: 'الجهاز ده فرعي: قاعدة البيانات شغالة على الجهاز الرئيسي.', apiUrl: '', apiKey: '', detail: '', reason: '' }
  }
  return startBackend()
})

// هوية الجهاز: كود الفرع بيتولد مرة واحدة وبيتخزن في ملف جوه مجلد بيانات البرنامج (مش في التطبيق نفسه)،
// فإعادة التثبيت فوق نفس الجهاز بتحتفظ بنفس الكود، والتثبيت على جهاز تاني بياخد كود جديد.
const identityPath = () => join(app.getPath('userData'), 'device-identity.json')
// بصمة الجهاز: معرّف ويندوز الثابت (MachineGuid) ولو مش مقروء بنستخدم اسم الجهاز.
// الغرض إن كود الفرع يبقى مشتق من حاجة خاصة بالجهاز، مش من عدّاد ولا من المحل.
const machineFingerprint = () => {
  try {
    if (process.platform === 'win32') {
      const output = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true })
      const match = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/.exec(output)
      if (match) return match[1]
    }
  } catch { /* مش مقروء: بنكمل باسم الجهاز */ }
  try { return hostname() } catch { return '' }
}
ipcMain.handle('egsoft:owner-password-changed', async () => {
  try {
    markOwnerPasswordChanged()
    // القاعدة هي اللي بتقرر: بنسألها من جديد بدل ما نفضل شايلين الباسورد المؤقت في الذاكرة،
    // فأي نافذة تتفتح بعد التغيير ما تلاقيهوش معروض تاني.
    await refreshOwnerPasswordState()
    return { ok: true }
  } catch (error) { return { ok: false, message: String(error) } }
})
// شاشة التشغيل خلصت في التشغيل ده: كل النوافذ تعتبرها خلصت، وكلمة السر الأولى تتشال من الحالة.
ipcMain.handle('egsoft:startup-gate-done', () => {
  try { finishLaunchStartup(); return { ok: true } } catch (error) { return { ok: false, message: String(error) } }
})
// كلمة سر موقع المالك: كل الكتابة بتمر من هنا. الجهاز الفرعي بيترفض قبل ما أي طلب يخرج للنت،
// فالشاشة المخفية مش الحماية الوحيدة.
ipcMain.handle('egsoft:owner-site-password', (_event, request: OwnerSitePasswordRequest) => setOwnerSitePassword(request || {}, installerDevice))
ipcMain.handle('egsoft:identity-read', () => {
  try {
    const current = machineFingerprint()
    if (!existsSync(identityPath())) return { ok: true, machineId: current, foreign: false, identity: null }
    const parsed = JSON.parse(readFileSync(identityPath(), 'utf8')) as { deviceId?: string; branchCode?: string; createdAt?: string; machineId?: string }
    if (!parsed || typeof parsed !== 'object') return { ok: true, machineId: current, foreign: false, identity: null }
    // البصمة المحفوظة من وقت التنصيب. لو مختلفة عن بصمة الجهاز ده، يبقى النسخة اتنقلت/اتنسخت.
    // ملفات قديمة من غير بصمة: بنعتبرها بتاعة الجهاز ده لحد ما تتكتب (ما بنقفلش على حد شغله).
    const stored = String(parsed.machineId || '')
    const foreign = Boolean(stored) && stored !== current
    return { ok: true, machineId: current, storedMachineId: stored, foreign, identity: { deviceId: String(parsed.deviceId || ''), branchCode: String(parsed.branchCode || ''), createdAt: String(parsed.createdAt || ''), machineId: stored } }
  } catch (error) { return { ok: false, machineId: machineFingerprint(), identity: null, message: String(error) } }
})
// كود المحل وكود الفرع: الرئيسي بيكتبهم في مجلد البوابة (والبوابة بترجّعهم للفرع في
// /gateway/announce)، فالفرع الواحد يبقى ليه كود محل وكود فرع واحد مهما كان فيه كام جهاز.
// الفرعي ما بيكتبش هنا أبدًا: هو بياخد الكودين من الرئيسي مش العكس.
ipcMain.handle('egsoft:codes-publish', (_event, codes: { shopCode?: string; branchCode?: string }) => {
  try {
    const device = readInstallerDevice(dataRootPath())
    if (device?.role === 'sub') return { ok: false, message: 'الجهاز الفرعي ما بينشرش الأكواد.' }
    const shopCode = String(codes?.shopCode || '').trim().toUpperCase()
    const branchCode = String(codes?.branchCode || '').trim().toUpperCase()
    if (!/^[A-Z0-9-]{4,32}$/.test(shopCode)) return { ok: false, message: 'كود المحل مش مفهوم.' }
    const dir = join(dataRootPath(), 'gateway')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'shop-code.txt'), shopCode, 'utf8')
    // كود الفرع بيتكتب بس لو موجود: الفرع الجديد بيولّده قبل التسجيل، فمفيش حالة يتبعت فيها فاضي.
    if (/^[A-Z0-9-]{4,32}$/.test(branchCode)) writeFileSync(join(dir, 'branch-code.txt'), branchCode, 'utf8')
    return { ok: true, message: '' }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})
// أكواد طاولات الفرع اللي الرئيسي جابها من الموقع: بتتحفظ في مجلد البوابة، والفرع بيقراها من
// /gateway/table-qr ويرسم الورقة بنفسه. مفيش مفتاح رفع ولا رقم فرع بيتبعت للفرع.
ipcMain.handle('egsoft:table-qr-publish', (_event, payload: { rows?: unknown[]; changed?: unknown[]; missing?: unknown[] }) => {
  try {
    const device = readInstallerDevice(dataRootPath())
    if (device?.role === 'sub') return { ok: false, message: 'الجهاز الفرعي ما بينشرش أكواد الطاولات.' }
    const rows = (Array.isArray(payload?.rows) ? payload.rows : [])
      .map(row => row as Record<string, unknown>)
      .map(row => ({ label: String(row?.label || '').trim(), url: String(row?.url || '').trim(), active: row?.active !== false }))
      .filter(row => row.label && row.url)
    const changed = (Array.isArray(payload?.changed) ? payload.changed : []).map(value => String(value))
    const missing = (Array.isArray(payload?.missing) ? payload.missing : []).map(value => String(value))
    const dir = join(dataRootPath(), 'gateway')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'table-qr.json'), JSON.stringify({ rows, changed, missing, at: new Date().toISOString() }), 'utf8')
    return { ok: true, message: '' }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})
// رابط صفحة المنيو اللي الرئيسي جابه من اللوحة: بيتحفظ في مجلد البوابة، والفرع بيقراه من
// /gateway/menu-link ويطبع الكود بنفسه. الفرع مالوش مفتاح رفع ولا بيسأل الموقع.
// تنبيه طلبات المنيو: النغمة المختارة بتتشغّل من العملية الرئيسية (ملف صوت جوه التطبيق)
// عشان ترن والنافذة مصغّرة أو برنامج تاني قدامها، وصوت ويندوز بيتشغّل كبديل بس لو
// الملف مش موجود أو التشغيل فشل. الإشعار بيطلع صامت عشان مايتسمعش صوتين مع بعض.
const ALERT_TONES: Record<string, string> = {
  'classic-bell': '1-classic-bell',
  'rising-two-tone': '2-rising-two-tone',
  'double-ding': '3-double-ding',
  'fast-triple-beep': '4-fast-triple-beep',
  'deep-bell': '5-deep-bell',
  'ding-dong': '6-ding-dong',
}
const ALERT_REPEATS = 2
const toneFilePath = (tone: string): string => {
  const file = ALERT_TONES[String(tone || '')] || ALERT_TONES['double-ding']
  // WAV مقصود: SoundPlayer بتاع ويندوز بيشغّله من غير أي مكتبة صوت زيادة.
  const packagedWav = join(process.resourcesPath || '', 'tones', file + '.wav')
  if (existsSync(packagedWav)) return packagedWav
  const devWav = join(app.getAppPath(), 'resources', 'tones', file + '.wav')
  if (existsSync(devWav)) return devWav
  const packagedMp3 = join(process.resourcesPath || '', 'tones', file + '.mp3')
  if (existsSync(packagedMp3)) return packagedMp3
  return join(app.getAppPath(), 'resources', 'tones', file + '.mp3')
}
// صوت ويندوز الرسمي: بديل لما النغمة ما تتشغّلش.
const playWindowsSound = () => {
  try {
    const sound = join(process.env.SystemRoot || 'C:\\Windows', 'Media', 'Windows Notify System Generic.wav')
    if (!existsSync(sound)) return
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `(New-Object System.Media.SoundPlayer '${sound.replace(/'/g, "''")}').PlaySync()`], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  } catch { /* البديل مش شرط */ }
}
// تشغيل النغمة من نظام ويندوز نفسه: WAV + System.Media.SoundPlayer، وPlaySync عشان
// الصوت يخلص قبل ما العملية تقفل. مابيعتمدش على أي حاجة في تشغيل الصوت جوه البرنامج،
// وبيشتغل ولو النافذة مصغّرة أو برنامج تاني قدامها. النغمة بتتكرر مرتين.
const playToneFile = (tone: string): Promise<{ ok: boolean; detail: string }> => {
  const file = toneFilePath(tone)
  const exists = existsSync(file)
  if (!exists) return Promise.resolve({ ok: false, detail: 'ملف النغمة مش موجود: ' + file })
  try {
    const path = file.replace(/'/g, "''")
    const script = [
      '$ErrorActionPreference = "Stop"',
      'try {',
      `  $p = New-Object System.Media.SoundPlayer '${path}'`,
      '  $p.Load()',
      '  for ($i = 0; $i -lt ' + ALERT_REPEATS + '; $i++) { $p.PlaySync() }',
      '  "PLAYED"',
      '} catch { "ERR " + $_.Exception.Message }'
    ].join('; ')
    // زرار التجربة بيستنى النتيجة عشان يقول السبب بالحرف؛ الطلب الحقيقي مابيستناش
    // عشان الواجهة ما تتجمّدش ثانيتين مع كل أوردر.
    // نفس الطريق للزرار وللطلب الحقيقي: بنستنى نتيجة ويندوز في الحالتين، عشان لو
    // الصوت ماشتغلش نعرف السبب بالحرف بدل ما الطلب يعدي في صمت.
    return new Promise<{ ok: boolean; detail: string }>(resolve => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { encoding: 'utf8', timeout: 20000, windowsHide: true }, (error, stdout) => {
        const output = String(stdout || '').trim()
        if (!error && output.includes('PLAYED')) resolve({ ok: true, detail: 'اتشغّلت من ويندوز: ' + file })
        else resolve({ ok: false, detail: 'ويندوز رجّع: ' + (output || (error ? error.message : 'مفيش رد')) + ' | الملف: ' + file })
      })
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Promise.resolve({ ok: false, detail: 'فشل تشغيل الملف: ' + message + ' | الملف: ' + file })
  }
}
ipcMain.handle('egsoft:order-alert', async (_event, payload: { title?: string; body?: string; tone?: string; test?: boolean; source?: string }) => {
  const title = String(payload?.title || 'طلب جديد').slice(0, 120)
  const body = String(payload?.body || '').slice(0, 240)
  const tone = String(payload?.tone || 'double-ding')
  const played = await playToneFile(tone)
  // سجل صغير في مجلد البيانات: كل تنبيه ونتيجة الصوت بالحرف، عشان لو رنّ ولا
  // ماشرنّش نعرف السبب بعدين من غير ما نعيد التجربة.
  try {
    appendFileSync(join(dataRootPath(), 'alert.log'), JSON.stringify({ at: new Date().toISOString(), source: String(payload?.source || (payload?.test ? 'test' : 'order')), tone, ok: played.ok, detail: played.detail }) + '\n', 'utf8')
  } catch { /* السجل مش شرط */ }
  // صوت ويندوز الرسمي بس لو ملف النغمة ماشتغلش، عشان مايتسمعش صوتين.
  if (!played.ok) playWindowsSound()
  let notificationNote = ''
  try {
    if (Notification.isSupported()) {
      // الإشعار صامت: الصوت جاي من الملف، وما بنبغيش صوتين فوق بعض.
      const notification = new Notification({ title, body, silent: true, urgency: 'critical', timeoutType: 'default' })
      notification.show()
    } else {
      notificationNote = ' | الإشعارات مش مدعومة على الجهاز'
    }
  } catch (error) {
    notificationNote = ' | الإشعار فشل: ' + (error instanceof Error ? error.message : String(error))
  }
  return { ok: played.ok, message: played.detail + notificationNote, detail: played.detail }
})

ipcMain.handle('egsoft:save-remote-backup', (_event, name: string, bytes: Uint8Array) => saveRemoteBackup(name, bytes))

ipcMain.handle('egsoft:menu-link-publish', (_event, link: { url?: string; slug?: string; complaintUrl?: string }) => {
  try {
    const device = readInstallerDevice(dataRootPath())
    if (device?.role === 'sub') return { ok: false, message: 'الجهاز الفرعي ما بينشرش رابط المنيو.' }
    const url = String(link?.url || '').trim()
    const complaintOnly = String(link?.complaintUrl || '').trim()
    // رابط الشكوى لوحده كفاية: الفرع بيطبع كود الشكوى من غير ما يكون فيه رابط منيو.
    if (!/^https?:\/\//i.test(url) && !/^https?:\/\//i.test(complaintOnly)) return { ok: false, message: 'رابط المنيو مش مفهوم.' }
    const dir = join(dataRootPath(), 'gateway')
    mkdirSync(dir, { recursive: true })
    // رابط صفحة الشكاوى بيروح مع نفس الملف: الفاتورة على الجهاز الفرعي بتطبع نفس كود QR
    // اللي بيطبعه الرئيسي، بدل ما تطلع من غيره.
    const complaintUrl = String(link?.complaintUrl || '').trim()
    writeFileSync(join(dir, 'menu-link.json'), JSON.stringify({
      url,
      slug: String(link?.slug || '').trim(),
      complaintUrl: /^https?:\/\//i.test(complaintUrl) ? complaintUrl : '',
      at: new Date().toISOString(),
    }), 'utf8')
    return { ok: true, message: '' }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})
ipcMain.handle('egsoft:identity-write', (_event, identity: { deviceId?: string; branchCode?: string; machineId?: string }) => {
  try {
    const file = identityPath()
    const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as { deviceId?: string; branchCode?: string; createdAt?: string; machineId?: string } : {}
    const next = {
      // الكود القائم ما بيتغيّرش أبدًا: الكتابة بتكمّل الناقص بس.
      deviceId: String(existing.deviceId || identity?.deviceId || ''),
      branchCode: String(existing.branchCode || identity?.branchCode || ''),
      createdAt: String(existing.createdAt || new Date().toISOString()),
      // بصمة الجهاز اللي الهوية دي اتنصبت عليه، وقت التنصيب. مش بتتغيّر بعد كده.
      machineId: String(existing.machineId || identity?.machineId || machineFingerprint()),
      updatedAt: new Date().toISOString(),
    }
    writeFileSync(file, JSON.stringify(next, null, 2))
    return { ok: true, identity: next }
  } catch (error) { return { ok: false, identity: null, message: String(error) } }
})

ipcMain.handle('egsoft:device-info', () => {
  const addresses: { name: string; address: string }[] = []
  const interfaces = networkInterfaces()
  for (const [name, list] of Object.entries(interfaces)) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push({ name, address: entry.address })
    }
  }
  let autostart = false
  try { autostart = app.getLoginItemSettings().openAtLogin } catch (error) { console.warn('[config] autostart read', error) }
  const state = backendState()
  const published = readPublishedAddress()
  return {
    hostname: hostname(),
    addresses,
    isPackaged: app.isPackaged,
    autostart,
    // عنوان الجهاز الرئيسي كما هو منشور الآن: شاشة الجهاز بتبني كود الاتصال منه.
    lanUrl: state.lanUrl || published?.fallbackUrl || '',
    lanReachable: state.lanReachable === true,
    addressUrl: state.addressUrl || published?.url || '',
    addressFallback: state.addressFallback || published?.fallbackUrl || '',
    shopId: state.shopId || published?.shopId || '',
    firewall: state.firewall || 'unknown',
    gatewayMode: state.gatewayMode || ''
  }
})

// اختبار الاتصال: بيعمل طلبات حقيقية من العملية الرئيسية عشان يفرّق بين «الجهاز مش موجود»،
// و«المنفذ مقفول»، و«المفتاح مرفوض»، و«قاعدة البيانات واقعة» — والواجهة بتقول النتيجة بالعربي.
ipcMain.handle('egsoft:connection-test', () => runConnectionTest(installerDevice, readBackendConfig().managed))
// «دوّر على الجهاز الرئيسي»: بيعيد البحث بالكود والكاش ويعمل مسح للشبكة لو الاتنين ماردوش.
ipcMain.handle('egsoft:connection-recover', () => rediscoverMain(installerDevice))
// شاشة الدخول بتسأل قبل ما تقول «تعذر تحميل المستخدمين»: إيه المرحلة اللي وقفت بالظبط؟
// نفس التشخيص اللي في اختبار الاتصال، فالرسالة على شاشة الدخول بتقول السبب الحقيقي.
ipcMain.handle('egsoft:main-connection', () => mainConnectionStatus(installerDevice, readBackendConfig().managed))
// البوابة ماتت وهي شغالة (أو حد قفلها): بنشغّلها تاني من غير ما حد يقفل البرنامج.
ipcMain.handle('egsoft:gateway-restart', () => ensureGatewayRunning(backendState().apiKey))
ipcMain.handle('egsoft:gateway-info', async () => {
  const state = backendState()
  return {
    port: GATEWAY_PORT,
    lanUrl: state.lanUrl || '',
    lanReachable: state.lanReachable === true,
    firewall: state.firewall || (await readFirewallStatus(readBackendConfig().managed)).state,
    autostart: await gatewayAutostartRegistered(),
    hostname: state.hostname || hostname(),
    shopId: state.shopId || '',
    addressUrl: state.addressUrl || '',
    addressFallback: state.addressFallback || '',
    gatewayMode: state.gatewayMode || ''
  }
})
// العنوان اللي الفرع وصله آخر مرة: الواجهة بتقراه قبل ما تبني الاتصال،
// فلو الـDHCP غيّر عنوان الرئيسي الفرع بيفضل داخل على العنوان الصح.
ipcMain.on('egsoft:resolved-server', (event) => {
  event.returnValue = readCachedServer()
})

// الفتح مع الويندوز: بيتسجل على مستوى النظام، وبيشتغل في النسخة المثبتة والمحمولة.
ipcMain.handle('egsoft:autostart-set', (_event, enabled: boolean) => {
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: [] })
    return { ok: app.getLoginItemSettings().openAtLogin === Boolean(enabled) }
  } catch (error) {
    console.warn('[config] autostart write', error)
    return { ok: false }
  }
})

// بعد تغيير إعدادات الاتصال، كل النوافذ بتعيد التحميل عشان تقرا الإعدادات الجديدة.
ipcMain.handle('egsoft:reload-app', () => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.reloadIgnoringCache()
  }
  return { ok: true }
})

ipcMain.handle('egsoft:set-fullscreen', (event, enabled: boolean) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return { ok: false }
  win.setFullScreen(enabled === true)
  return { ok: true }
})

ipcMain.handle('egsoft:close-other-windows', (event) => {
  const currentWindow = BrowserWindow.fromWebContents(event.sender)
  for (const win of BrowserWindow.getAllWindows()) {
    if (win !== currentWindow && !win.isDestroyed()) win.close()
  }
  return { ok: true }
})

ipcMain.handle('egsoft:open-window', (_event, requestedPage: string) => {
  const stationMatch = /^kds-screen:([0-9a-f-]{36})$/i.exec(requestedPage)
  if (stationMatch) { createWindow('kds-screen', stationMatch[1]); return { ok: true } }
  const allowedPages: AppWindowPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'billing', 'employees', 'attendance', 'revenue', 'users', 'kds', 'devices', 'backups']
  if (!allowedPages.includes(requestedPage as AppWindowPage)) return { ok: false, message: 'الشاشة المطلوبة مش متاحة.' }
  createWindow(requestedPage as AppWindowPage)
  return { ok: true }
})

// رقم التشغيل: بيتولد مرة واحدة كل ما البرنامج يقوم، وكل نوافذ نفس التشغيل بتاخده.
// الواجهة بتحفظ جلسة الدخول تحت الرقم ده، فتشغيل جديد مابيشوفش جلسة اللي قبله
// (المستخدم بيسجل دخول من الأول)، والنوافذ اللي بتتفتح بعد كده بتشارك نفس الجلسة.
// بيتقرا بطلب متزامن من الـpreload، لأن معاملات سطر الأوامر مش مضمونة جوه النافذة المعزولة.
const sessionLaunchId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
ipcMain.on('egsoft:session-launch-id', (event) => {
  event.returnValue = sessionLaunchId
})

// قفلة البرنامج: زرار X بيسأل الأول، وبعد الموافقة بياخد نسخة من البيانات قبل
// ما العملية تقفل، وبعدها بيقفل. القفل مابيستناش إذن: لو النسخة فشلت بيقول السبب
// وبيقفل برضه (البرنامج مش هيقفل عشان قاعدة بيانات واقفة).
function attachCloseFlow(win: BrowserWindow) {
  let closing = false
  let allowed = false
  win.on('close', (event) => {
    if (allowed) return
    event.preventDefault()
    if (closing) return
    closing = true
    void runCloseFlow({
      ask: async () => {
        const answer = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: ['إغلاق', 'إلغاء'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
          message: 'هل تريد الإغلاق؟',
          detail: 'هيتم أخذ نسخة احتياطية من بيانات المحل قبل ما البرنامج يقفل.',
        })
        return answer.response === 0
      },
      // اسم المحل في اسم النسخة، ولو القاعدة مش متاحة بنرجع للاسم الافتراضي بدل ما نفشل النسخة.
      backup: async () => runExitBackup(new Date(), (await shopNameFromDatabase()) || 'EGSOFT'),
      tellFailure: async (message) => {
        await dialog.showMessageBox(win, { type: 'warning', buttons: ['حسنًا'], noLink: true, message })
      },
      log: (message) => console.log('[close] ' + message),
    }).then((result) => {
      closing = false
      if (!result.close) return
      allowed = true
      if (!win.isDestroyed()) win.close()
    })
  })
}

function createWindow(page?: AppWindowPage, stationId?: string) {
  // النافذة ما تبقاش أكبر من شاشة الجهاز، وإلا المحتوى بيتقص من فوق ومن تحت.
  // على شاشة أصغر من الحد الأدنى، الحد الأدنى نفسه بينزل مع الشاشة بدل ما يكبّر النافذة برهها.
  const work = screen.getPrimaryDisplay().workAreaSize
  const winWidth = Math.min(1600, work.width)
  const winHeight = Math.min(1000, work.height)
  const win = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    show: false,
    icon: appIconPath(),
    minWidth: Math.min(1100, winWidth),
    minHeight: Math.min(720, winHeight),
    backgroundColor: '#f5f7fb',
    title: page ? 'EG SOFT | ' + ({ admin: 'الإدارة', pos: 'نقاط البيع', menu: 'إدارة المنيو', printers: 'الطابعات والطاولات', inventory: 'المخزن', billing: 'إعدادات الحسابات', employees: 'إدارة الموظفين', attendance: 'الحضور والانصراف', revenue: 'الإيراد اليومي', users: 'المستخدمون والصلاحيات', kds: 'إدارة شاشات التشغيل', 'kds-screen': 'شاشة تشغيل القسم', devices: 'إعدادات الجهاز', backups: 'النسخ الاحتياطية' }[page]) : 'EG SOFT POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // البرنامج لازم يفضل بيرد على لوحة صاحب المطعم وهو في الخلفية: تفاصيل
      // الأوردر الملغي بتتجاب من الجهاز، ولما النافذة تبقى مش قدام (صفحة
      // المتصفح مفتوحة فوقها) كروم بيبطّئ التايمرات جوه الواجهة لحد ما تختفي،
      // فالسؤال بيقف والموقع يقول «جهاز المطعم ما ردّش». الإيقاف ده بيخلي
      // التايمرات تمشي بنفس السرعة والنافذة مش قدام.
      backgroundThrottling: false
    }
  })

  if (!page) attachCloseFlow(win)
  win.once('ready-to-show', () => {
    if (page === 'pos') {
      win.setFullScreen(true)
    } else {
      win.maximize()
    }
    win.show()
    // النافذة اللي بتفتح هي اللي بتمسك التركيز والكتابة. من غير السطر ده الشاشة بتظهر
    // والنافذة مش ماسكة التركيز، فالخانات بتاخد كليك ومش بتاخد حرف.
    focusWindow(win)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    const targetUrl = new URL(process.env.ELECTRON_RENDERER_URL)
    if (page) targetUrl.searchParams.set('egsoftWindow', page)
    if (stationId) targetUrl.searchParams.set('egsoftStation', stationId)
    void win.loadURL(targetUrl.toString())
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), page ? { query: { egsoftWindow: page, ...(stationId ? { egsoftStation: stationId } : {}) } } : undefined)
  }

  return win
}

// النسخ الاحتياطية: الحالة، نسخة يوم التشغيل عند الإقفال، فتح المجلد، وعرض نسخة للقراءة بس.
ipcMain.handle('egsoft:backup-status', async () => ({ ...backupStatus(), enabled: readBackendConfig().managed }))
// نسخة يوم التشغيل: بتتاخد بعد ما اليوم يتقفل، باسم تاريخ اليوم، ومرة واحدة لكل يوم.
ipcMain.handle('egsoft:backup-day-close', async (_event, businessDate: string, dayNumber?: number | string) => {
  if (!readBackendConfig().managed) return { ...backupStatus(), enabled: false }
  // لو فيه نسخة شغالة (اليوم اللي قبله مثلاً) بنستناها تخلص بدل ما نرجع نتيجتها على إنها نسخة النهاردة.
  for (let waited = 0; waited < 120000 && backupStatus().running; waited += 500) {
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  return { ...(await runDailyBackup(String(businessDate || ''), dayNumber ?? null)), enabled: true }
})
// استرجاع نسخة احتياطية على قاعدة التشغيل: نسخة أمان الأول، وبعدها القاعدة بترجع من
// الملف المختار. الترتيب والرجوع لو حصل فشل في restoreBackup.ts.
ipcMain.handle('egsoft:backup-restore', async (_event, name: string) => {
  if (!readBackendConfig().managed) return { ok: false, step: 'off', message: 'الاسترجاع بيتعمل على الجهاز الرئيسي اللي عليه قاعدة البيانات.' }
  const backup = listBackupFiles().find(file => file.name === name)
  if (!backup) return { ok: false, step: 'file', message: 'النسخة دي مش موجودة في مجلد النسخ.' }
  const file = join(backupsDir(), backup.name)
  if (!existsSync(file)) return { ok: false, step: 'file', message: 'ملف النسخة مش موجود على الجهاز.' }
  const result = await runRestore(file, {
    safetyBackup: async () => runExitBackup(new Date(), (await shopNameFromDatabase()) || 'EGSOFT'),
    stopBackend: async () => { stopClientsForRestore() },
    replaceDatabase: (path) => replaceDatabaseFromDump(path),
    recover: (path) => replaceDatabaseFromDump(path),
    startBackend: async () => { await startBackend() },
    verify: () => verifyDatabaseReady(),
    log: (message) => console.log('[restore] ' + message),
  })
  return result
})

ipcMain.handle('egsoft:backup-open-folder', async () => {
  try {
    const { shell } = await import('electron')
    const folder = backupsDir()
    const result = await shell.openPath(folder)
    return result ? { ok: false, message: result } : { ok: true }
  } catch (error) {
    return { ok: false, message: String(error) }
  }
})
// شاشة النسخ الاحتياطية: قائمة النسخ، وفتح النسخة المختارة للقراءة بس في قاعدة مؤقتة.
// كلها على الجهاز الرئيسي، لأن النسخ ملفات على قرصه هو، ومفيش هنا أي أمر بيكتب على قاعدة التشغيل.
ipcMain.handle('egsoft:backup-list', async () => ({ enabled: readBackendConfig().managed, folder: backupsDir(), backups: listBackupFiles() }))
// مجلد النسخ: صاحب المحل يختاره مرة، وكل النسخ (اليومية ونسخة الخروج) بتروح عليه.
ipcMain.handle('egsoft:backup-folder', async () => ({ folder: backupsDir(), custom: Boolean(readBackupFolder()) }))
ipcMain.handle('egsoft:backup-choose-folder', async () => {
  const picked = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'اختار مجلد النسخ الاحتياطية' })
  if (picked.canceled || !picked.filePaths.length) return { ok: false, message: '', folder: backupsDir() }
  const result = setBackupFolder(picked.filePaths[0])
  return { ok: result.ok, message: result.message, folder: result.folder }
})
// إعادة ضبط المصنع: كل الصفوف بتتمسح، وبعدها المطعم والفرع ومدير النظام بيتعملوا من جديد
// بباسورد جديد بيرجع للشاشة عشان يتعرض مرة واحدة. بيتم على الجهاز الرئيسي اللي عليه القاعدة.
ipcMain.handle('egsoft:wipe-data', async () => {
  if (!readBackendConfig().managed) return { ok: false, message: 'تصفير البيانات بيتعمل من الجهاز الرئيسي اللي عليه قاعدة البيانات.' }
  return factoryResetLocalData()
})
ipcMain.handle('egsoft:backup-preview-open', async (_event, name: string) => {
  if (!readBackendConfig().managed) return { ok: false, message: 'النسخ الاحتياطية بتتفتح على جهاز الكاشير الرئيسي بس.' }
  return openBackupPreview(String(name || ''))
})
ipcMain.handle('egsoft:backup-preview-day', async (_event, token: string, dayId: string) => readBackupPreviewDay(String(token || ''), String(dayId || '')))
ipcMain.handle('egsoft:backup-preview-close', async (_event, token: string) => closeBackupPreview(String(token || '')))

// نسخة واحدة بس من البرنامج: دوسة تانية على أيقونة البرنامج بترجّع النافذة المفتوحة
// للمقدمة بدل ما تفتح نسخة تانية على نفس قاعدة البيانات ونفس الطابعات.
const singleInstanceLock = app.requestSingleInstanceLock()
if (!singleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed())
    if (!win) return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  })
}

app.whenReady().then(async () => {
  // ويندوز ميعتبرش العملية دي «في الخلفية» ويتعامل معاها على إنها واقفة.
  keepProcessRunning()
  // إعادة ضبط الباسورد بتقفل العملية بنفسها، فمافيش نافذة بتفتح في الوضع ده.
  if (process.argv.includes('--owner-password-reset')) return
  // وضع البوابة بس: مفيش نافذة ومفيش واجهة، البوابة بتقوم وخلاص.
  if (gatewayOnly) {
    // البوابة بتخدم قاعدة المحل للأجهزة الفرعية من غير واجهة، فلو الجهاز ده مامرش
    // على كود التثبيت (ملفات مفكوكة من المثبّت مثلاً) البوابة ما تقومش.
    if (!installCodeAccepted(dataRootChoice.root)) {
      console.warn('[install] كود التثبيت مش متأكد منه: البوابة مش هتقوم.')
      app.quit()
      return
    }
    void runGatewayOnlyMode().then((result) => {
      // لو البوابة قامت كعملية مستقلة، العملية دي مالهاش لازمة وتقفل (المهمة بترجّعها كل
      // 5 دقايق لو وقعت). لو اضطرت تخدم جوه العملية دي، بتفضل عايشة هي الخدمة.
      if (result.ok && !gatewayProcessInfo().inProcess) app.quit()
    })
    return
  }
  // ويندوز بيستخدم المعرّف ده لشريط المهام والأيقونة، وبيتظبط كمان من إعدادات البناء.
  if (process.platform === 'win32') app.setAppUserModelId('com.egsoft.pos')
  // كود التثبيت قبل أي حاجة: نافذة صغيرة بتطلب الكود (نفس باسورد اللايسنس) على أي جهاز
  // مامرش على المثبّت. بعد المرة الأولى الكود بيتحفظ كإثبات والبرنامج بيفتح على طول.
  const installGate = await startInstallGate(dataRootChoice.root)
  if (!installGate.unlocked) {
    app.quit()
    return
  }
  // كود الفرع اللي اتكتب في المثبّت: بيتحفظ في ملف الهوية أول تشغيل، فالبرنامج ما يولّدش
  // كود تاني مكانه. لو الملف فيه كود بالفعل، القديم بيفضل زي ما هو.
  seedInstalledBranchCode(identityPath(), installerDevice?.branchCode || '', machineFingerprint())
  // علامة الدور: المثبّت بيقراها في الترقية لو مفيش ملف اختيار.
  writeDeviceRoleMarker(dataRootChoice.root, readBackendConfig().managed ? 'main' : 'sub')
  // لو الجهاز ده بيدير قاعدة البيانات بنفسه، بنشغّلها قبل ما النافذة تفتح.
  if (readBackendConfig().managed) {
    void startBackend().then(() => { void cleanupPreviewDatabases(); startPostgrestWatchdog() })
    // جدار الحماية: قاعدة دخول على الشبكة المحلية عشان الأجهزة الفرعية توصل للمنفذ 8000.
    // مرة واحدة في كل تشغيل، ولو القاعدة موجودة مفيش أي طلب صلاحية ولا رسالة.
    void applyFirewallRules(true)
  } else if (installerDevice) {
    // جهاز فرعي: بنلاقي عنوان الرئيسي قبل ما النافذة تفتح. قبل كده كان البحث بيبدأ بعد
    // ما النافذة تفتح، فأول طلب لقائمة المستخدمين كان بيخرج على العنوان اللي في كود الاتصال
    // (اسم الجهاز) ويفشل، والكاشير كان بيشوف خطأ قبل ما البرنامج يلاقي العنوان الصح
    // ويعيد التحميل. المهلة محدودة: لو الشبكة بطيئة النافذة بتفتح عادي والباقي بيكمّل في الخلفية.
    const announce = (found: { url: string; key: string; source: string; changed: boolean }) => {
      if (!found.changed) return
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('egsoft:main-address', { url: found.url, key: found.key, source: found.source })
      }
    }
    const resolved = await resolveMainBeforeWindow(installerDevice, 5000, announce)
    if (resolved.ok) announce(resolved)
  }
  const mainWindow = createWindow()
  // نافذة كود التثبيت بتتقفل بعد ما الشاشة الرئيسية تفتح (مش قبلها، عشان البرنامج ما يقفلش).
  // وقفلها بياخد التركيز معاها، فبنرجّعه للشاشة الرئيسية بعدها.
  installGate.close()
  focusWindow(mainWindow)
  // أوردرات الطابعة اللي كانت مستنية من التشغيل اللي فات بتتعاد أول ما البرنامج يقوم.
  getPrintQueue().start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// عند القفل: مفيش نسخة احتياطية بتتاخد. النسخ بقت نسخة واحدة لكل يوم تشغيل، بتتاخد
// لما اليوم يتقفل بس. قاعدة البيانات وخدمة الاتصال بيفضلوا شغالين في الخلفية،
// فأول ما البرنامج يتفتح تاني بيلاقيهم جاهزين من غير استنى ولا إعادة محاولة.
app.on('before-quit', () => {
  if (printQueue) printQueue.close()
  detachBackend()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})