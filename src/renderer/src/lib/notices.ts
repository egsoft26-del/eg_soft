// رسايل الشاشة القصيرة: اللي بتأكد أو بتفشل بعد ما الكاشير يدوس زرار.
//
// قبل كده الرسايل دي كانت بتطلع في أول الصفحة خالص (شريط ثابت فوق)، والكاشير اللي داس
// زرار في آخر الشاشة كان لازم يطلع لفوق عشان يقراها. دلوقتي الرسالة بتتعلق بالزرار اللي
// اتضغط نفسه: بتظهر تحته (أو فوقه لو مفيش مكان)، ولو مفيش زرار معروف بتبقى رسالة صغيرة
// في آخر الشاشة. الرسايل بتترسم طبقة فوق الصفحة، فمش بتاخد مساحة ومش بتزقّ الشاشة.
export type NoticeTone = 'info' | 'success' | 'error'

export type NoticeOptions = {
  tone?: NoticeTone
  // العنصر اللي الرسالة تتعلق بيه. لو مش مبعوت، بناخد العنصر اللي عليه التركيز (الزرار اللي اتضغط).
  anchor?: Element | null
  // صفر معناها الرسالة تفضل لحد ما تتقفل بإيد.
  hideAfterMs?: number
}

export type Notice = {
  id: number
  text: string
  tone: NoticeTone
  anchor: Element | null
  hideAfterMs: number
}

const DEFAULT_HIDE_MS = 6000
// أقصى عدد رسايل على الشاشة في نفس الوقت: الأقدم بتخرج بدل ما الشاشة تتغطى.
const MAX_VISIBLE = 3

let nextId = 1
let notices: Notice[] = []
const listeners = new Set<(list: Notice[]) => void>()

const publish = () => {
  for (const listener of [...listeners]) listener(notices)
}

// الزرار اللي الكاشير داس عليه لسه هو اللي عليه التركيز، فبناخده هو نقطة الارتكاز.
export const focusedAnchor = (): Element | null => {
  if (typeof document === 'undefined') return null
  const element = document.activeElement
  if (!element || element === document.body || element === document.documentElement) return null
  if (!(element instanceof Element)) return null
  return element
}

export const showNotice = (text: unknown, options: NoticeOptions = {}) => {
  const body = String(text ?? '').trim()
  if (!body) return 0
  const anchor = options.anchor === undefined ? focusedAnchor() : options.anchor
  const notice: Notice = {
    id: nextId++,
    text: body,
    tone: options.tone ?? 'info',
    anchor,
    hideAfterMs: options.hideAfterMs ?? DEFAULT_HIDE_MS
  }
  // رسالة واحدة لكل زرار: اللي جاية بتحل محل اللي قبلها على نفس العنصر.
  const kept = anchor ? notices.filter(item => item.anchor !== anchor) : notices
  notices = [...kept, notice].slice(-MAX_VISIBLE)
  publish()
  return notice.id
}

export const dismissNotice = (id: number) => {
  const next = notices.filter(notice => notice.id !== id)
  if (next.length === notices.length) return
  notices = next
  publish()
}

export const subscribeNotices = (listener: (list: Notice[]) => void) => {
  listeners.add(listener)
  listener(notices)
  return () => { listeners.delete(listener) }
}

// للاختبارات بس.
export const resetNotices = () => {
  notices = []
  nextId = 1
  publish()
}
