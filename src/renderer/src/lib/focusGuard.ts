// حارس التركيز: لو النافذة مش هي اللي ماسكة التركيز، أول كليك جوه البرنامج بيرجّعه.
//
// على ويندوز، بعد أي صندوق حوار من النظام، النافذة بتفضل شغالة بس مش بتاخد كتابة،
// والخانة اللي بتفتحها بتبان مفتوحة من غير ما تكتب فيها. الإصلاح نفسه في العملية الرئيسية
// (blur + focus)؛ هنا بنطلبه في الوقت اللي يهم: أول ما حد يلمس الشاشة، وبعد ما الشاشة تفتح.

type FocusBridge = { focusFix?: () => void }

const bridge = (): FocusBridge => (window as unknown as { egsoft?: FocusBridge }).egsoft ?? {}

const askMainToRepairFocus = () => {
  try { bridge().focusFix?.() } catch { /* الجسر مش موجود: مفيش حاجة نعملها */ }
}

export const startWindowFocusGuard = () => {
  const onPointerDown = () => {
    if (document.hasFocus()) return
    // بعد ما الكليك يخلص (ويفتح الخانة)، لو النافذة لسه مش ماسكة التركيز بنرجّعه.
    window.setTimeout(() => { if (!document.hasFocus()) askMainToRepairFocus() }, 0)
  }
  document.addEventListener('pointerdown', onPointerDown, true)
  // أول ثانية ونص: لو الشاشة فتحت والنافذة مش ماسكة التركيز، بنرجّعه من غير ما نستنى كليك.
  const startupTimer = window.setTimeout(() => { if (!document.hasFocus()) askMainToRepairFocus() }, 1500)
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true)
    window.clearTimeout(startupTimer)
  }
}
