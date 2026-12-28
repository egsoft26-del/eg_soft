// الجلسة مابتتسيبش من إيد الكاشير: عميل قاعدة البيانات بيمسح الجلسة لوحده لما تجديد التوكن
// يفشل (الشبكة قطعت لحظة، الجهاز الرئيسي كان مشغول، أو التوكن كان لسه بيتجدد). ده مش سبب
// كافٍ إن الكاشير يتطرد ويكتب الباسورد من الأول.
// بنحتفظ بآخر توكن تجديد في الذاكرة بس (مفيش حاجة بتتحفظ على الجهاز، فقفل البرنامج بيسجّل
// خروج زي ما هو)، ولما الجلسة تقع من غير ما حد يضغط خروج، بنجددها بيه مرة واحدة.
// لو السيرفر رفض التوكن (الحساب اتوقف أو اتشال) بنسيب شاشة الدخول تظهر زي ما هي.
export type SessionTokens = { accessToken: string; refreshToken: string }

export type SessionLike = { access_token?: string; refresh_token?: string } | null

export type SessionGuard = {
  remember: (session: SessionLike) => void
  forget: () => void
  recover: () => Promise<boolean>
  lastKnownRefreshToken: () => string
}

export const createSessionGuard = (options: {
  refresh: (refreshToken: string) => Promise<boolean>
}): SessionGuard => {
  let last: SessionTokens | null = null
  // بعد محاولة فاشلة بنبطّل المحاولة: التوكن نفسه هو اللي مرفوض، فمفيش فايدة من تكرارها
  // وكل تكرار معناه طلب فاشل جديد وشاشة دخول بترفرف.
  let gaveUp = false
  let running = false

  return {
    remember(session) {
      if (!session?.access_token || !session.refresh_token) return
      last = { accessToken: session.access_token, refreshToken: session.refresh_token }
      gaveUp = false
    },
    forget() {
      last = null
      gaveUp = true
    },
    async recover() {
      if (running || gaveUp || !last) return false
      running = true
      try {
        const ok = await options.refresh(last.refreshToken)
        if (!ok) gaveUp = true
        return ok
      } catch {
        return false
      } finally {
        running = false
      }
    },
    lastKnownRefreshToken: () => last?.refreshToken || ''
  }
}
