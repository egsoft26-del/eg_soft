// متابعة الاتصال بجهاز الكاشير الرئيسي.
// أي طلب بيرجع بخطأ شبكة بيعرّفنا إن السيرفر مش موجود، وبعدها بنجرب نوصل تاني لوحدنا
// كل شوية لحد ما يرجع، وبعد ما يرجع بنقول للشاشات تحمّل تاني من غير ما المستخدم يقفل البرنامج.
export const CONNECTION_LOST_EVENT = 'egsoft:connection-lost'
export const CONNECTION_RESTORED_EVENT = 'egsoft:connection-restored'
export const REQUEST_FAILED_EVENT = 'egsoft:request-failed'
// الكاشير داس على مؤشر الحالة عشان يجرب يوصل تاني على طول (من غير ما يستنى المحاولة الجاية).
export const CONNECTION_RETRY_EVENT = 'egsoft:retry-connection'

let lost = false

export const isConnectionLost = () => lost

export const reportConnectionLost = () => {
  if (lost) return
  lost = true
  window.dispatchEvent(new CustomEvent(CONNECTION_LOST_EVENT))
}

export const reportConnectionRestored = () => {
  if (!lost) return
  lost = false
  window.dispatchEvent(new CustomEvent(CONNECTION_RESTORED_EVENT))
}

export const requestConnectionRetry = () => {
  window.dispatchEvent(new CustomEvent(CONNECTION_RETRY_EVENT))
}

// خطأ الشبكة الحقيقي بييجي كـ TypeError من fetch، أو كرسالة من البوابة.
export const looksLikeNetworkError = (value: unknown) => {
  const text = typeof value === 'string' ? value : String((value as { message?: string } | null)?.message || '')
  return /failed to fetch|networkerror|network error|load failed|econnrefused|econnreset|etimedout|timeout|fetch failed|aborterror/i.test(text)
}
