import { app, BrowserWindow, dialog, ipcMain, shell , screen } from 'electron'
import { isIP, Socket } from 'node:net'
import { basename, join } from 'node:path'
import { hostname, networkInterfaces } from 'node:os'
import { execFileSync } from 'node:child_process'
import { backendState, dataRootPath, markOwnerPasswordChanged, startBackend, stopBackend } from './backend'
import { backupStatus, backupsDir, clearQuitBackupReport, lastBackupPath, QUIT_BACKUP_MS, readQuitBackupReport, runBackup, runQuitBackup, startDailyBackup } from './backup'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { prepareDataRoot } from './dataPath'
import { deviceRunsLocalDatabase, readInstallerDevice, writeDeviceRoleMarker } from './installerDevice'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }

// إعداد إدارة قاعدة البيانات: بيتخزن في ملف جانب بيانات المستخدم، والافتراضي إنه مقفول
// عشان أي نسخة شغالة على Docker ماتتأثرش.
const backendConfigPath = () => join(app.getPath('userData'), 'backend-config.json')
const readBackendConfig = (): { managed: boolean } => {
  // المثبّت هو اللي بيحدد الدور: جهاز فرعي مايشغّلش قاعدة بيانات ولا مرة، ومفيش أي مسار
  // في البرنامج بيغيّر الاختيار ده (شاشة إعدادات الجهاز مابقاش فيها دور ولا عنوان ولا مفتاح).
  if (installerDevice) return { managed: deviceRunsLocalDatabase(installerDevice) }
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

type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number }

ipcMain.handle('egsoft:print-receipt', async (_event, args: ReceiptPrintArgs) => {
  if (!args || typeof args.html !== 'string' || !args.html.trim() || isIP(args.ipAddress) === 0) {
    return { ok: false, message: 'بيانات الفاتورة أو عنوان الطابعة مش صحيح.' }
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535 || ![58,80].includes(args.paperWidth)) {
    return { ok: false, message: 'إعدادات الطابعة مش صحيحة.' }
  }
  const copies = Math.min(5, Math.max(1, Math.floor(args.copies || 1)))
  const width = args.paperWidth === 58 ? 384 : 512
  const printWindow = new BrowserWindow({
    show: false, width, height: 1200, useContentSize: true, icon: appIconPath(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(args.html))
    const height = await printWindow.webContents.executeJavaScript('Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, 200)')
    printWindow.setContentSize(width, Math.min(12000, Math.ceil(height + 8)))
    await new Promise(resolve => setTimeout(resolve, 250))
    const capturedImage = await printWindow.webContents.capturePage({ x: 0, y: 0, width, height: Math.min(12000, Math.ceil(height + 8)) })
    // Normalize the captured bitmap to the printer's exact dot width. Electron may
    // capture at a different device scale factor, which can make the right edge clip.
    const image = capturedImage.resize({ width, quality: 'best' })
    const size = image.getSize()
    const bitmap = image.toBitmap()
    const bytesPerRow = Math.ceil(size.width / 8)
    const raster = Buffer.alloc(bytesPerRow * size.height)
    // Shift the receipt slightly to the right to compensate for the printer's
    // physical printable-area offset, balancing the right and left side margins.
    const horizontalShift = 16
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width - horizontalShift; x++) {
        const pixel = (y * size.width + x) * 4
        const blue = bitmap[pixel], green = bitmap[pixel + 1], red = bitmap[pixel + 2]
        const luminance = (red * 299 + green * 587 + blue * 114) / 1000
        if (luminance < 170) {
          const targetX = x + horizontalShift
          raster[y * bytesPerRow + Math.floor(targetX / 8)] |= (0x80 >> (targetX % 8))
        }
      }
    }
    const xL = bytesPerRow & 0xff, xH = (bytesPerRow >> 8) & 0xff
    const yL = size.height & 0xff, yH = (size.height >> 8) & 0xff
    const command = Buffer.from([0x1b,0x40,0x1d,0x76,0x30,0x00,xL,xH,yL,yH])
    const job = Buffer.concat([command,raster,Buffer.from([0x0a,0x0a,0x0a,0x1d,0x56,0x00])])
    const result = await new Promise<{ok:boolean;message:string}>((resolve) => {
      const socket = new Socket()
      let settled = false
      const finish = (value:{ok:boolean;message:string}) => { if (settled) return; settled=true; socket.destroy(); resolve(value) }
      socket.setTimeout(10000)
      socket.once('timeout',()=>finish({ok:false,message:'الاتصال بالطابعة خد وقت طويل.'}))
      socket.once('error',(error:NodeJS.ErrnoException)=>{ console.warn('[print] send failed', error.code || error.message); finish({ok:false,message:'مش قادر أبعت الفاتورة للطابعة. اتأكد من الـIP والمنفذ إن الطابعة شغالة.'}) })
      socket.connect(args.port,args.ipAddress,()=>{
        const jobs = Buffer.concat(Array.from({length:copies},()=>job))
        socket.end(jobs,()=>finish({ok:true,message:'تم إرسال الفاتورة الحرارية للطابعة.'}))
      })
    })
    return result
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close()
  }
})

ipcMain.handle('egsoft:set-restaurant-name', async (_event, name: unknown) => {
  const clean = String(name || '').trim()
  // عنوان النافذة الرئيسية بس: اسم المطعم اللي صاحب المحل كتبه، من غير أي اسم مكتوب في الكود.
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.setTitle(clean ? clean + ' | EG SOFT POS' : 'EG SOFT POS') } catch (error) { console.warn('[title] set', error) }
  }
  return { ok: true }
})

ipcMain.handle('egsoft:print', async (_event, html: string) => {
  if (typeof html !== 'string' || !html.trim()) {
    return { ok: false, message: 'مفيش بيانات جاهزة للطباعة.' }
  }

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
        resolve(success
          ? { ok: true, message: 'تم إرسال مستند الطباعة.' }
          : { ok: false, message: failureReason === 'Print job canceled' ? 'تم إلغاء الطباعة.' : 'الطباعة ماحصلتش. راجع الطابعة وجرب تاني.' })
      })
    })
  } catch (error) {
    if (!printWindow.isDestroyed()) printWindow.close()
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('egsoft:export-excel', async (_event, workbook: string, suggestedName: string) => {
  if (typeof workbook !== 'string' || !workbook.trim()) return { ok: false, message: 'مفيش بيانات جاهزة للتصدير.' }
  const safeName = (typeof suggestedName === 'string' ? suggestedName : 'EGSOFT-Orders').replace(/[\\/:*?"<>|]/g, '-')
  const choice = await dialog.showSaveDialog({
    title: 'حفظ شيت الأوردرات Excel',
    defaultPath: join(app.getPath('documents'), safeName + '.xml'),
    filters: [{ name: 'Excel XML Workbook', extensions: ['xml'] }]
  })
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true, message: 'تم إلغاء التصدير.' }
  try {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(choice.filePath, '\uFEFF' + workbook, 'utf8')
    return { ok: true, message: 'تم حفظ شيت Excel بنجاح.', filePath: choice.filePath }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('egsoft:export-pdf', async (_event, html: string, suggestedName: string) => {
  if (typeof html !== 'string' || !html.trim()) return { ok: false, message: 'مفيش بيانات جاهزة للتصدير.' }
  const safeName = (typeof suggestedName === 'string' ? suggestedName : 'EGSOFT-Inventory').replace(/[\\/:*?"<>|]/g, '-')
  const choice = await dialog.showSaveDialog({
    title: 'حفظ تقرير المخزن PDF',
    defaultPath: join(app.getPath('documents'), safeName + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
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

type AppWindowPage = 'admin' | 'pos' | 'menu' | 'printers' | 'inventory' | 'billing' | 'employees' | 'attendance' | 'revenue' | 'users' | 'kds' | 'kds-screen' | 'devices'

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
ipcMain.on('egsoft:installer-device', (event) => {
  event.returnValue = installerDevice
    ? { role: installerDevice.role, url: installerDevice.url, key: installerDevice.key, link: installerDevice.link, problem: installerDevice.problem }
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
// نقل الجهاز لمحل تاني: نسخة احتياطية إجبارية في مجلد بيختاره هو، وبعدها بنأرشف مجلد بيانات
// المحل القديم (بنعيد تسميته) وبنسيب البرنامج يبدأ بقاعدة جديدة. مفيش حذف: البيانات القديمة بتفضل على الجهاز.
ipcMain.handle('egsoft:choose-folder', async () => {
  try {
    const result = await dialog.showOpenDialog({ title: 'اختار مجلد النسخة الاحتياطية', properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
    return { ok: true, path: result.filePaths[0] }
  } catch (error) { return { ok: false, message: String(error) } }
})

ipcMain.handle('egsoft:branch-reset', async (_event, options: { folder?: string; confirmShopName?: string; shopName?: string }) => {
  try {
    const folder = String(options?.folder || '')
    const confirm = String(options?.confirmShopName || '').trim()
    const shopName = String(options?.shopName || '').trim()
    if (!folder) return { ok: false, message: 'اختار مجلد النسخة الاحتياطية الأول.' }
    if (!shopName || confirm !== shopName) return { ok: false, message: 'اسم المحل اللي كتبته مش مطابق. اكتبه زي ما هو عشان نتأكد.' }
    // 1) نسخة احتياطية إجبارية قبل أي حاجة، وبنروح بيها للمجلد اللي اختاره.
    await runBackup('before-branch-reset')
    const latest = lastBackupPath()
    if (!latest || !existsSync(latest)) return { ok: false, message: 'النسخة الاحتياطية ما اتعملتش، فما اتعملش أي حاجة.' }
    mkdirSync(folder, { recursive: true })
    const target = join(folder, basename(latest))
    copyFileSync(latest, target)
    if (!existsSync(target) || statSync(target).size < 1024) return { ok: false, message: 'نسخة المجلد اللي اخترته ما اتحفظتش كاملة، فما اتعملش أي حاجة.' }
    // 2) بنوقف قاعدة البيانات، وبعدها بنأرشف مجلد بيانات المحل القديم بالكامل.
    await stopBackend()
    const source = dataRootPath()
    const archived = source + '-archived-' + new Date().toISOString().replace(/[:.]/g, '-')
    renameSync(source, archived)
    return { ok: true, backupPath: target, archivedTo: archived }
  } catch (error) { return { ok: false, message: String(error) } }
})
// موافقة اللوحة على نقل الجهاز: بنسجّل بصمة الجهاز الحالي في ملف الهوية، والرفع بيرجع يشتغل.
ipcMain.handle('egsoft:identity-adopt-machine', () => {
  try {
    const file = identityPath()
    if (!existsSync(file)) return { ok: false, message: 'ملف هوية الجهاز مش موجود.' }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const next = { ...parsed, machineId: machineFingerprint(), adoptedAt: new Date().toISOString() }
    writeFileSync(file, JSON.stringify(next, null, 2))
    return { ok: true, machineId: next.machineId }
  } catch (error) { return { ok: false, message: String(error) } }
})

// تسليم الجهاز بعد موافقة اللوحة على النقل: نسخة احتياطية في مجلد البرنامج، وبعدها أرشفة مجلد
// بيانات المحل القديم وإعادة التشغيل. مفيش حذف، والبرنامج بيقوم كأنه تنصيب جديد.
ipcMain.handle('egsoft:handover-reset', async () => {
  try {
    await runBackup('before-machine-handover')
    const latest = lastBackupPath()
    if (!latest || !existsSync(latest)) return { ok: false, message: 'النسخة الاحتياطية ما اتعملتش، فما اتعملش أي حاجة.' }
    await stopBackend()
    const source = dataRootPath()
    const archived = source + '-archived-' + new Date().toISOString().replace(/[:.]/g, '-')
    renameSync(source, archived)
    return { ok: true, backupPath: latest, archivedTo: archived }
  } catch (error) { return { ok: false, message: String(error) } }
})

ipcMain.handle('egsoft:owner-password-changed', () => {
  try { markOwnerPasswordChanged(); return { ok: true } } catch (error) { return { ok: false, message: String(error) } }
})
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
ipcMain.handle('egsoft:identity-write', (_event, identity: { deviceId?: string; branchCode?: string; machineId?: string }) => {
  try {
    const file = identityPath()
    const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as { deviceId?: string; branchCode?: string; createdAt?: string; machineId?: string } : {}
    const next = {
      // الكود القائم ما بيتغيّرش أبدًا: الكتابة بتكمّل الناقص بس.
      deviceId: String(existing.deviceId || identity?.deviceId || ''),
      branchCode: String(existing.branchCode || identity?.branchCode || ''),
      createdAt: String(existing.createdAt || new Date().toISOString()),
      // بصمة الجهاز اللي الهوية دي اتنصبت عليه. بتتغيّر بس لما اللوحة توافق على نقل الجهاز.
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
  return { hostname: hostname(), addresses, isPackaged: app.isPackaged, autostart }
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
  const allowedPages: AppWindowPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'billing', 'employees', 'attendance', 'revenue', 'users', 'kds', 'devices']
  if (!allowedPages.includes(requestedPage as AppWindowPage)) return { ok: false, message: 'الشاشة المطلوبة مش متاحة.' }
  createWindow(requestedPage as AppWindowPage)
  return { ok: true }
})

let firstWindowCreated = false

function createWindow(page?: AppWindowPage, stationId?: string) {
  // أول نافذة بس هي اللي بتمسح جلسة الدخول القديمة، وباقي النوافذ بتشارك نفس الجلسة.
  const freshLogin = !firstWindowCreated
  firstWindowCreated = true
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
    title: page ? 'EG SOFT | ' + ({ admin: 'الإدارة', pos: 'نقاط البيع', menu: 'إدارة المنيو', printers: 'الطابعات والطاولات', inventory: 'المخزن', billing: 'إعدادات الحسابات', employees: 'إدارة الموظفين', attendance: 'الحضور والانصراف', revenue: 'الإيراد اليومي', users: 'المستخدمون والصلاحيات', kds: 'إدارة شاشات التشغيل', 'kds-screen': 'شاشة تشغيل القسم', devices: 'إعدادات الجهاز' }[page]) : 'EG SOFT POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: freshLogin ? ['--egsoft-fresh-login'] : []
    }
  })

  win.once('ready-to-show', () => {
    if (page === 'pos') {
      win.setFullScreen(true)
    } else {
      win.maximize()
    }
    win.show()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    const targetUrl = new URL(process.env.ELECTRON_RENDERER_URL)
    if (page) targetUrl.searchParams.set('egsoftWindow', page)
    if (stationId) targetUrl.searchParams.set('egsoftStation', stationId)
    void win.loadURL(targetUrl.toString())
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), page ? { query: { egsoftWindow: page, ...(stationId ? { egsoftStation: stationId } : {}) } } : undefined)
  }
}

// النسخ الاحتياطية: الحالة، نسخة فورية، وفتح المجلد.
ipcMain.handle('egsoft:backup-status', async () => ({ ...backupStatus(), enabled: readBackendConfig().managed }))
ipcMain.handle('egsoft:backup-now', async () => {
  if (!readBackendConfig().managed) return { ...backupStatus(), enabled: false }
  return { ...(await runBackup('manual')), enabled: true }
})
// نسخة عند إقفال يوم التشغيل: الشاشة بتستنى النتيجة عشان تقول للكاشير إنها اتعملت وفين.
ipcMain.handle('egsoft:backup-shift-close', async () => {
  if (!readBackendConfig().managed) return { ...backupStatus(), enabled: false }
  // لو فيه نسخة شغالة (يدوية أو يومية) بنستناها تخلص بدل ما نعرض نتيجتها على إنها نسخة الإقفال.
  for (let waited = 0; waited < 60000 && backupStatus().running; waited += 500) {
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  return { ...(await runBackup('shift-close')), enabled: true }
})
// نسخة القفل: نتيجتها بتتكتب على الجهاز، والشاشة بتقراها أول ما البرنامج يفتح تاني.
ipcMain.handle('egsoft:backup-quit-report', async () => readQuitBackupReport())
ipcMain.handle('egsoft:backup-quit-ack', async () => { clearQuitBackupReport(); return { ok: true } })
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

app.whenReady().then(() => {
  // ويندوز بيستخدم المعرّف ده لشريط المهام والأيقونة، وبيتظبط كمان من إعدادات البناء.
  if (process.platform === 'win32') app.setAppUserModelId('com.egsoft.pos')
  // علامة الدور: المثبّت بيقراها في الترقية لو مفيش ملف اختيار.
  writeDeviceRoleMarker(dataRootChoice.root, readBackendConfig().managed ? 'main' : 'sub')
  // لو الجهاز ده بيدير قاعدة البيانات بنفسه، بنشغّلها قبل ما النافذة تفتح.
  if (readBackendConfig().managed) {
    void startBackend().then(() => startDailyBackup())
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// عند القفل: بنعمل نسخة احتياطية بعد ما النوافذ تتقفل، وبعدها بنقفل قاعدة البيانات.
// النسخة ليها ثواني معدودة بس: البرنامج بيقفل على أي حال، والنتيجة بتتكتب على الجهاز
// عشان تتعرض للكاشير أول ما البرنامج يفتح تاني.
let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  const managed = readBackendConfig().managed
  if (!managed) { stopBackend(); return }
  event.preventDefault()
  quitting = true
  void runQuitBackup(QUIT_BACKUP_MS)
    .catch(error => console.warn('[backup] quit', error))
    .finally(() => { stopBackend(); app.quit() })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})