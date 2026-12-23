import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { isIP, Socket } from 'node:net'
import { join } from 'node:path'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }

async function writeStartupLog(message: string) {
  try {
    const { appendFile, mkdir } = await import('node:fs/promises')
    const folder = join(app.getPath('userData'), 'logs')
    await mkdir(folder, { recursive: true })
    await appendFile(join(folder, 'startup.log'), new Date().toISOString() + ' ' + message + '\\n', 'utf8')
  } catch {
    // Startup diagnostics must never prevent the application from opening.
  }
}

ipcMain.handle('egsoft:printer-test', async (_event, args: PrinterTestArgs) => {
  if (!args || typeof args.ipAddress !== 'string' || isIP(args.ipAddress) === 0) {
    return { ok: false, message: 'عنوان IP غير صحيح. اكتب عنوان IP للطابعة مثل 192.168.1.150.' }
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) {
    return { ok: false, message: 'رقم المنفذ غير صحيح.' }
  }
  if (args.paperWidth !== 58 && args.paperWidth !== 80) {
    return { ok: false, message: 'عرض الورق غير مدعوم.' }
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
    socket.once('timeout', () => finish({ ok: false, message: 'انتهت مهلة الاتصال. تأكد أن الطابعة شغالة وعلى نفس الشبكة وأن المنفذ صحيح.' }))
    socket.once('error', (error: NodeJS.ErrnoException) => {
      const message = error.code === 'ECONNREFUSED'
        ? 'الطابعة رفضت الاتصال. راجع عنوان IP والمنفذ وتأكد من تفعيل Network Printing.'
        : error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH'
          ? 'الطابعة غير ظاهرة على الشبكة. راجع كابل الشبكة وعنوان IP.'
          : 'فشل الاتصال بالطابعة: ' + (error.code || error.message)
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

async function printReceiptNow(args: ReceiptPrintArgs) {
  if (!args || typeof args.html !== 'string' || !args.html.trim() || isIP(args.ipAddress) === 0) {
    return { ok: false, message: 'بيانات الفاتورة أو عنوان الطابعة غير صحيح.' }
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535 || ![58,80].includes(args.paperWidth)) {
    return { ok: false, message: 'إعدادات الطابعة غير صحيحة.' }
  }
  const copies = Math.min(5, Math.max(1, Math.floor(args.copies || 1)))
  const width = args.paperWidth === 58 ? 384 : 512
  const printWindow = new BrowserWindow({
    show: false, width, height: 1200, useContentSize: true,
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
      socket.once('timeout',()=>finish({ok:false,message:'انتهت مهلة الاتصال بالطابعة.'}))
      socket.once('error',(error:NodeJS.ErrnoException)=>finish({ok:false,message:'فشل إرسال الفاتورة للطابعة: '+(error.code || error.message)}))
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
}

ipcMain.handle('egsoft:print-receipt', async (_event, args: ReceiptPrintArgs) => printReceiptNow(args))

type QueuedReceiptJob = {
  id: string
  args: ReceiptPrintArgs
  attempts: number
  nextAttemptAt: number
  createdAt: number
}

let printQueue: QueuedReceiptJob[] = []
let printQueueLoaded = false
let printQueueRunning = false
let printQueueRetryTimer: ReturnType<typeof setTimeout> | undefined

async function loadPrintQueue() {
  if (printQueueLoaded) return
  const { readFile } = await import('node:fs/promises')
  try {
    const raw = await readFile(join(app.getPath('userData'), 'pending-printer-jobs.json'), 'utf8')
    const parsed = JSON.parse(raw)
    printQueue = Array.isArray(parsed) ? parsed.filter((job: QueuedReceiptJob) =>
      job && typeof job.id === 'string' && job.args && typeof job.args.html === 'string'
    ) : []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    printQueue = []
  }
  printQueueLoaded = true
}

async function persistPrintQueue() {
  const { mkdir, writeFile, rename } = await import('node:fs/promises')
  const folder = app.getPath('userData')
  const file = join(folder, 'pending-printer-jobs.json')
  const temp = file + '.tmp'
  await mkdir(folder, { recursive: true })
  await writeFile(temp, JSON.stringify(printQueue), 'utf8')
  await rename(temp, file)
}

function schedulePrintQueueRetry(delay: number) {
  if (printQueueRetryTimer) clearTimeout(printQueueRetryTimer)
  printQueueRetryTimer = setTimeout(() => {
    printQueueRetryTimer = undefined
    void processPrintQueue()
  }, delay)
}

async function processPrintQueue() {
  if (printQueueRunning) return
  printQueueRunning = true
  try {
    await loadPrintQueue()
    while (printQueue.length) {
      const now = Date.now()
      // Keep FIFO order for each physical printer, while allowing other printers to work.
      const index = printQueue.findIndex((job, position) => {
        const endpoint = job.args.ipAddress + ':' + job.args.port
        const blockedByEarlierJob = printQueue.slice(0, position).some(previous =>
          previous.args.ipAddress + ':' + previous.args.port === endpoint
        )
        return !blockedByEarlierJob && job.nextAttemptAt <= now
      })
      if (index < 0) {
        const nextAttempt = Math.min(...printQueue.map(job => job.nextAttemptAt))
        schedulePrintQueueRetry(Math.max(1000, nextAttempt - now))
        return
      }
      const job = printQueue[index]
      try {
        const result = await printReceiptNow(job.args)
        if (!result.ok) throw new Error(result.message || 'Printer unavailable')
        printQueue.splice(index, 1)
        await persistPrintQueue()
      } catch {
        job.attempts += 1
        job.nextAttemptAt = Date.now() + Math.min(60000, 3000 * Math.pow(2, Math.min(job.attempts - 1, 5)))
        await persistPrintQueue()
      }
    }
  } catch {
    schedulePrintQueueRetry(10000)
  } finally {
    printQueueRunning = false
  }
}

ipcMain.handle('egsoft:enqueue-receipt-print', async (_event, job: { id: string; args: ReceiptPrintArgs }) => {
  if (!job || typeof job.id !== 'string' || !job.id.trim() || job.id.length > 500 ||
      !job.args || typeof job.args.html !== 'string' || !job.args.html.trim() ||
      isIP(job.args.ipAddress) === 0 || !Number.isInteger(job.args.port) ||
      job.args.port < 1 || job.args.port > 65535 || ![58, 80].includes(job.args.paperWidth)) {
    return { ok: false, message: 'بيانات مهمة الطباعة غير صحيحة.' }
  }
  try {
    await loadPrintQueue()
    if (!printQueue.some(item => item.id === job.id)) {
      printQueue.push({ id: job.id, args: job.args, attempts: 0, nextAttemptAt: Date.now(), createdAt: Date.now() })
      await persistPrintQueue()
    }
    void processPrintQueue()
    return { ok: true, queued: true, message: 'تمت إضافة الفاتورة لقائمة الطباعة.' }
  } catch {
    return { ok: false, message: 'تعذر حفظ مهمة الطباعة محليًا.' }
  }
})

ipcMain.handle('egsoft:print', async (_event, html: string) => {
  if (typeof html !== 'string' || !html.trim()) {
    return { ok: false, message: 'لا توجد بيانات جاهزة للطباعة.' }
  }

  const printWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    show: true,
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
          : { ok: false, message: failureReason === 'Print job canceled' ? 'تم إلغاء الطباعة.' : (failureReason || 'تعذر تنفيذ الطباعة.') })
      })
    })
  } catch (error) {
    if (!printWindow.isDestroyed()) printWindow.close()
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
})

ipcMain.handle('egsoft:export-excel', async (_event, workbook: string, suggestedName: string) => {
  if (typeof workbook !== 'string' || !workbook.trim()) return { ok: false, message: 'لا توجد بيانات جاهزة للتصدير.' }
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
  if (typeof html !== 'string' || !html.trim()) return { ok: false, message: 'لا توجد بيانات جاهزة للتصدير.' }
  const safeName = (typeof suggestedName === 'string' ? suggestedName : 'EGSOFT-Inventory').replace(/[\\/:*?"<>|]/g, '-')
  const choice = await dialog.showSaveDialog({
    title: 'حفظ تقرير المخزن PDF',
    defaultPath: join(app.getPath('documents'), safeName + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (choice.canceled || !choice.filePath) return { ok: false, canceled: true, message: 'تم إلغاء التصدير.' }

  const pdfWindow = new BrowserWindow({
    show: false,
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

type AppWindowPage = 'admin' | 'pos' | 'menu' | 'printers' | 'inventory' | 'billing' | 'employees' | 'attendance' | 'revenue' | 'users' | 'kds' | 'kds-screen'

ipcMain.handle('egsoft:set-window-title', (event, screenName: string) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed() || typeof screenName !== 'string') return { ok: false }
  const safeName = screenName.trim().slice(0, 100)
  win.setTitle(safeName ? 'EGSOFT | ' + safeName : 'EGSOFT')
  return { ok: true }
})

ipcMain.handle('egsoft:set-window-size', (event, width: number, height: number) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed()) return { ok: false, message: 'نافذة التطبيق غير متاحة.' }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 800 || width > 3000 || height < 600 || height > 2000) {
    return { ok: false, message: 'مقاس الشاشة يجب أن يكون بين 800×600 و3000×2000.' }
  }
  win.setFullScreen(false)
  win.setSize(width, height, true)
  win.center()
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
  const allowedPages: AppWindowPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'billing', 'employees', 'attendance', 'revenue', 'users', 'kds']
  if (!allowedPages.includes(requestedPage as AppWindowPage)) return { ok: false, message: 'الشاشة المطلوبة غير متاحة.' }
  createWindow(requestedPage as AppWindowPage)
  return { ok: true }
})

function createWindow(page?: AppWindowPage, stationId?: string) {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#f5f7fb',
    title: page ? 'EGSOFT | ' + ({ admin: 'الإدارة', pos: 'نقاط البيع', menu: 'إدارة المنيو', printers: 'الطابعات والطاولات', inventory: 'المخزن', billing: 'إعدادات الحسابات', employees: 'إدارة الموظفين', attendance: 'الحضور والانصراف', revenue: 'الإيراد اليومي', users: 'المستخدمون والصلاحيات', kds: 'إدارة شاشات التشغيل', 'kds-screen': 'شاشة تشغيل القسم' }[page]) : 'EGSOFT | الإدارة',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  const showMainWindow = (reason: string) => {
    if (win.isDestroyed() || win.isVisible()) return
    void writeStartupLog('window-show: ' + reason)
    win.maximize()
    win.show()
  }

  void writeStartupLog('window-created page=' + (page || 'admin') + ' preload=' + join(__dirname, '../preload/index.js'))
  void win.webContents.setVisualZoomLevelLimits(0, 0)
  win.webContents.on('did-finish-load', () => {
    void win.webContents.setZoomFactor(1)
    void writeStartupLog('did-finish-load url=' + win.webContents.getURL())
    // Do not leave the user with a running background process if ready-to-show is missed.
    showMainWindow('did-finish-load fallback')
  })
  win.webContents.on('dom-ready', () => {
    void writeStartupLog('dom-ready url=' + win.webContents.getURL())
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    void writeStartupLog('did-fail-load code=' + errorCode + ' description=' + errorDescription + ' url=' + validatedURL + ' mainFrame=' + isMainFrame)
    if (isMainFrame) showMainWindow('main-frame load failure')
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    void writeStartupLog('render-process-gone reason=' + details.reason + ' exitCode=' + details.exitCode)
  })
  win.webContents.on('unresponsive', () => {
    void writeStartupLog('renderer-unresponsive')
  })

  win.once('ready-to-show', () => {
    void writeStartupLog('ready-to-show')
    showMainWindow('ready-to-show')
  })
  win.on('closed', () => { void writeStartupLog('window-closed') })

  if (process.env.ELECTRON_RENDERER_URL) {
    const targetUrl = new URL(process.env.ELECTRON_RENDERER_URL)
    if (page) targetUrl.searchParams.set('egsoftWindow', page)
    if (stationId) targetUrl.searchParams.set('egsoftStation', stationId)
    void win.loadURL(targetUrl.toString()).catch(error => {
      void writeStartupLog('loadURL-rejected: ' + (error instanceof Error ? error.stack || error.message : String(error)))
      showMainWindow('loadURL rejected')
    })
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), page ? { query: { egsoftWindow: page, ...(stationId ? { egsoftStation: stationId } : {}) } } : undefined).catch(error => {
      void writeStartupLog('loadFile-rejected: ' + (error instanceof Error ? error.stack || error.message : String(error)))
      showMainWindow('loadFile rejected')
    })
  }
}

function getStartupWindow(): { page?: AppWindowPage; stationId?: string } {
  const windowArg = process.argv.find(arg => arg.startsWith('--egsoft-window='))
  const stationArg = process.argv.find(arg => arg.startsWith('--egsoft-station='))
  const requestedPage = windowArg?.slice('--egsoft-window='.length) as AppWindowPage | undefined
  const stationId = stationArg?.slice('--egsoft-station='.length) || ''
  const allowedPages: AppWindowPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'billing', 'employees', 'attendance', 'revenue', 'users', 'kds', 'kds-screen']

  if (!requestedPage || !allowedPages.includes(requestedPage)) return {}
  if (requestedPage === 'kds-screen') {
    return /^[0-9a-f-]{36}$/i.test(stationId) ? { page: requestedPage, stationId } : {}
  }
  return { page: requestedPage }
}

app.whenReady().then(() => {
  void processPrintQueue()
  const startupWindow = getStartupWindow()
  createWindow(startupWindow.page, startupWindow.stationId)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})