// رسائل البرنامج وتأكيداته، جوه الشاشة نفسها مش في صندوق من ويندوز.
//
// كان فيه window.alert وwindow.confirm في تسع شاشات. الاتنين دول على ويندوز بيكسروا الكتابة
// في البرنامج كله: بعد ما صندوق النظام يتقفل، الخانات بتفضل بتاخد كليك وبتوريك المؤشر،
// بس مفيش حرف بيتكتب — وكل حاجة تانية شغالة (الزرار، التنقل، تحديد النص بالأزرق).
// وفتح أدوات المطور (DevTools) مرة واحدة بيرجّع الكتابة، وده اللي بيخلي الباج يبان كأنه
// «مش ثابت». السبب إن صندوق النظام بيسيب تركيز النافذة معلّق، والبرنامج ما كانش بيرجّعه.
//
// عشان كده مفيش أي صندوق من النظام في البرنامج خلاص: الرسالة والتأكيد بقوا عنصر في الواجهة،
// وبيتحلّوا من غير ما التركيز يسيب النافذة. أي رسالة أو تأكيد جديد يتكتب هنا.

export type AppDialogTone = 'info' | 'danger'

export type AppDialogOptions = {
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: AppDialogTone
}

export type AppDialogRequest = {
  id: number
  kind: 'message' | 'confirm'
  message: string
  title: string
  confirmLabel: string
  cancelLabel: string
  tone: AppDialogTone
  resolve: (confirmed: boolean) => void
}

let nextId = 1
let current: AppDialogRequest | null = null
const waiting: AppDialogRequest[] = []
const listeners = new Set<(request: AppDialogRequest | null) => void>()

const publish = () => {
  for (const listener of [...listeners]) listener(current)
}

const enqueue = (request: AppDialogRequest) => {
  // رسالة ورا رسالة: اللي جاي بيستنى دوره بدل ما يغطي على اللي مفتوح.
  if (current) waiting.push(request)
  else { current = request; publish() }
}

export const subscribeDialogs = (listener: (request: AppDialogRequest | null) => void) => {
  listeners.add(listener)
  listener(current)
  return () => { listeners.delete(listener) }
}

export const currentDialog = () => current

// رسالة فيها زرار واحد: بترجع بعد ما المستخدم يقفلها.
export const showMessage = (message: unknown, options: AppDialogOptions = {}): Promise<void> =>
  new Promise<void>(resolve => {
    enqueue({
      id: nextId++,
      kind: 'message',
      message: String(message ?? ''),
      title: options.title ?? 'تم',
      confirmLabel: options.confirmLabel ?? 'تم',
      cancelLabel: '',
      tone: options.tone ?? 'info',
      resolve: () => resolve()
    })
  })

// سؤال قبل حاجة مش بترجع: true يعني المستخدم أكّد.
export const askConfirm = (message: unknown, options: AppDialogOptions = {}): Promise<boolean> =>
  new Promise<boolean>(resolve => {
    enqueue({
      id: nextId++,
      kind: 'confirm',
      message: String(message ?? ''),
      title: options.title ?? 'تأكيد',
      confirmLabel: options.confirmLabel ?? 'تأكيد',
      cancelLabel: options.cancelLabel ?? 'إلغاء',
      tone: options.tone ?? 'danger',
      resolve
    })
  })

// المستخدم ضغط زرار (أو Esc / Enter): بنقفل اللي مفتوح وبنعرض اللي مستني.
export const settleDialog = (confirmed: boolean) => {
  const finished = current
  if (!finished) return
  current = waiting.shift() ?? null
  finished.resolve(confirmed)
  publish()
}

// للاختبارات بس.
export const resetDialogs = () => {
  waiting.length = 0
  current = null
  nextId = 1
}
