import { BrowserWindow } from 'electron'
import { isIP, Socket } from 'node:net'

// layoutWidth: العرض اللي الورقة اترسمت بيه فعلاً (نقاط). فاتورة العميل بتترسم 512
// على كل الأجهزة، وأوراق التحضير بتترسم بعرض طابعتها. لو مش مبعوت، بنستخدم عرض الطابعة.
export type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number; layoutWidth?: number }
export type PrinterSendResult = { ok: boolean; message: string }

// إعدادات الطابعة الغلط (عنوان أو منفذ أو عرض ورق) مش بتتصلح بإعادة المحاولة،
// فبترجع خطأ على طول وما بتدخلش طابور الطباعة. اللي بيدخل الطابور هو الورقة اللي
// الطابعة كانت مقفولة أو الشبكة قطعت وهي رايحة لها.
export const receiptPrintArgsProblem = (args: ReceiptPrintArgs | null | undefined): string => {
  if (!args || typeof args.html !== 'string' || !args.html.trim() || typeof args.ipAddress !== 'string' || isIP(args.ipAddress) === 0) {
    return 'بيانات الفاتورة أو عنوان الطابعة مش صحيح.'
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535 || ![58, 80].includes(args.paperWidth)) {
    return 'إعدادات الطابعة مش صحيحة.'
  }
  return ''
}

// الورقة بتترسم في نافذة مخفية، بتتحول لصورة نقطية بمقاس الطابعة، وبعدها بتتبعت خام على
// منفذ الطابعة. الدالة دي ما بتعرفش حاجة عن الطابور: بترجع نجحت ولا لأ، واللي بينادي عليها
// هو اللي بيقرر يحفظها للطابعة لما ترجع.
export async function sendReceiptToPrinter(args: ReceiptPrintArgs, iconPath: string): Promise<PrinterSendResult> {
  const copies = Math.min(5, Math.max(1, Math.floor(args.copies || 1)))
  // عرض الرسم هو العرض اللي الورقة اتبنت بيه: فاتورة العميل بتتبني 512 نقطة على كل
  // الأجهزة، وبعد الرسم بتتصغّر لعرض الطابعة (384 لورق 58 مم) بنفس النسبة، فجهازين
  // بطابعتين مختلفتين بيطلعوا نفس الفاتورة بالظبط. أوراق التحضير بتيجي بعرض طابعتها
  // زي ما هي، فبتترسم وتتبعت بنفس المقاس من غير تصغير.
  const width = Number(args.layoutWidth) > 0 ? Number(args.layoutWidth) : (args.paperWidth === 58 ? 384 : 512)
  const targetWidth = args.paperWidth === 58 ? 384 : 512
  // الرسم بيحصل في نافذة offscreen: Electron ما بيعرضهاش على الشاشة خالص، مش نافذة مخفية
  // ممكن تظهر لحظة. مفيش تركيز ومفيش شريط مهام ومفيش فلاش.
  const makeWindow = (contentHeight: number) => new BrowserWindow({
    show: false, focusable: false, skipTaskbar: true, width, height: contentHeight, useContentSize: true, icon: iconPath,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  let printWindow = makeWindow(1200)
  const waitLayout = async () => {
    // بنستنى الخطوط والصور والرسم يخلص قبل ما نقيس الطول: القياس بدري كان بيقص آخر الفاتورة
    // (المجموع والكود والـQR).
    try {
      await printWindow.webContents.executeJavaScript(
        'document.fonts && document.fonts.ready ? document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))) : new Promise(r => setTimeout(() => r(true), 150))'
      )
    } catch { /* لو السكربت فشل نكمل بالانتظار العادي */ }
  }
  const measure = async () => {
    const value = Number(await printWindow.webContents.executeJavaScript('Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, 200)')) || 200
    return Math.min(12000, Math.ceil(value + 8))
  }
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(args.html))
    await waitLayout()
    let fullHeight = await measure()
    // نقيس تاني بعد الرسم، ونكبّر النافذة المخفية للمقاس النهائي (offscreen ما بتظهرش أبدًا).
    await new Promise(resolve => setTimeout(resolve, 200))
    fullHeight = await measure()
    printWindow.setContentSize(width, fullHeight)
    await new Promise(resolve => setTimeout(resolve, 200))
    fullHeight = await measure()
    const capturedImage = await printWindow.webContents.capturePage({ x: 0, y: 0, width, height: fullHeight })
    // Normalize the captured bitmap to the printer's exact dot width. Electron may
    // capture at a different device scale factor, which can make the right edge clip.
    const image = capturedImage.resize({ width: targetWidth, quality: 'best' })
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
    return await new Promise<PrinterSendResult>((resolve) => {
      const socket = new Socket()
      let settled = false
      const finish = (value: PrinterSendResult) => { if (settled) return; settled=true; socket.destroy(); resolve(value) }
      socket.setTimeout(10000)
      socket.once('timeout',()=>finish({ok:false,message:'الاتصال بالطابعة خد وقت طويل.'}))
      socket.once('error',(error:NodeJS.ErrnoException)=>{ console.warn('[print] send failed', error.code || error.message); finish({ok:false,message:'مش قادر أبعت الفاتورة للطابعة. اتأكد من الـIP والمنفذ إن الطابعة شغالة.'}) })
      socket.connect(args.port,args.ipAddress,()=>{
        const jobs = Buffer.concat(Array.from({length:copies},()=>job))
        socket.end(jobs,()=>finish({ok:true,message:'تم إرسال الفاتورة الحرارية للطابعة.'}))
      })
    })
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close()
  }
}
