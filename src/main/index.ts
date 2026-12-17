import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { isIP, Socket } from 'node:net'
import { join } from 'node:path'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }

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

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#f5f7fb',
    title: 'مطعم النخيل | EG SOFT POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => {
    win.maximize()
    win.show()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})