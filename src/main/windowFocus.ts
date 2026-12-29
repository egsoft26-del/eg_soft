// تركيز النافذة: الحاجة اللي كانت بتخلي الكتابة تقف في البرنامج كله.
//
// على ويندوز، أي صندوق حوار من النظام (alert / confirm / صندوق الطباعة / صندوق الحفظ)
// بيسيب تركيز النافذة معلّق: النافذة شغالة، الكليك شغال، الخانة بتفتح وبتوريك المؤشر،
// بس مفيش حرف بيتكتب — لحد ما النافذة تفقد التركيز وترجّعه (أو أدوات المطور تتفتح).
// الحل المعروف: blur + focus للنافذة نفسها، وده اللي بيصلّح التركيز فورًا من غير ما نقفل البرنامج.
//
// الملف ده مافيهوش أي حاجة من Electron عشان يتختبر لوحده.

export type FocusableContents = {
  focus: () => void
  isDestroyed?: () => boolean
}

export type FocusableWindow = {
  isDestroyed: () => boolean
  isMinimized?: () => boolean
  restore?: () => void
  blur: () => void
  focus: () => void
  webContents: FocusableContents
}

export type FocusStep = 'blur' | 'restore' | 'focus' | 'web-contents-focus'

const contentsAlive = (win: FocusableWindow) => {
  try { return win.webContents.isDestroyed ? !win.webContents.isDestroyed() : true } catch { return false }
}

// التركيز العادي لما نافذة تتفتح: النافذة للقدام وبعدين صفحتها هي اللي بتاخد الكتابة.
export const focusWindow = (win: FocusableWindow | null | undefined): FocusStep[] => {
  if (!win) return []
  try { if (win.isDestroyed()) return [] } catch { return [] }
  const steps: FocusStep[] = []
  try {
    if (win.isMinimized?.()) { win.restore?.(); steps.push('restore') }
    win.focus()
    steps.push('focus')
    if (contentsAlive(win)) { win.webContents.focus(); steps.push('web-contents-focus') }
  } catch { /* النافذة اتقفلت في النص: مفيش حاجة نعملها */ }
  return steps
}

// إصلاح التركيز بعد أي صندوق من النظام: بنشيل التركيز ونرجّعه، فالصفحة بترجع تاخد الكتابة.
// على غير ويندوز المشكلة مش موجودة، فبنكتفي بالتركيز العادي.
export const repairWindowFocus = (win: FocusableWindow | null | undefined, platform: string = process.platform): FocusStep[] => {
  if (!win) return []
  try { if (win.isDestroyed()) return [] } catch { return [] }
  const steps: FocusStep[] = []
  try {
    if (platform === 'win32') { win.blur(); steps.push('blur') }
  } catch { /* مش قادر يشيل التركيز: بنكمل بالتركيز العادي */ }
  const focused = focusWindow(win)
  return [...steps, ...focused]
}
