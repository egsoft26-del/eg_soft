// طابعة فاتورة العميل بتاعة الجهاز ده.
// كل جهاز في المحل بيطبع فاتورة العميل على طابعته هو، فالإعداد بيتحفظ على الجهاز نفسه (localStorage)
// ومش بيتشارك مع الأجهزة التانية. طابعات المطبخ والبار بتفضل في قاعدة البيانات ومشتركة بين كل الأجهزة.
export type LocalReceiptPrinter = {
  name: string
  ip_address: string
  port: number
  paper_width: number
  copies: number
}

const STORAGE_KEY = 'egsoft.device.receiptPrinter'

export const readLocalReceiptPrinter = (): LocalReceiptPrinter | null => {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LocalReceiptPrinter> | null
    if (!parsed || typeof parsed !== 'object') return null
    const ip = String(parsed.ip_address || '').trim()
    const port = Number(parsed.port)
    if (!ip || !Number.isInteger(port) || port < 1 || port > 65535) return null
    const copies = Number(parsed.copies)
    return {
      name: String(parsed.name || '').trim() || 'طابعة الجهاز',
      ip_address: ip,
      port,
      paper_width: Number(parsed.paper_width) === 58 ? 58 : 80,
      copies: Number.isInteger(copies) && copies >= 1 && copies <= 5 ? copies : 1,
    }
  } catch {
    return null
  }
}

export const saveLocalReceiptPrinter = (printer: LocalReceiptPrinter) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(printer))
  } catch {
    /* مساحة التخزين ممتلئة أو مقفولة: الشاشة بتعرض الخطأ للمستخدم */
  }
}

export const clearLocalReceiptPrinter = () => {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}
