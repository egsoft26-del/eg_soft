// أي طلب بيروح لقاعدة البيانات وبيقف من غير رد بيتقفل بعد مدة محددة ويرجع خطأ اتصال،
// بدل ما الشاشة تفضل مستنية للأبد والزرار يفضل مقفول. الطلب اللي بياخد وقته ويرد عادي مابيتأثرش.
export const DEFAULT_REQUEST_TIMEOUT_MS = 20000

export function createFetchWithTimeout(timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const controller = new AbortController()
    const external = init?.signal
    const abortFromOutside = () => controller.abort(external && 'reason' in external ? external.reason : undefined)
    if (external) {
      if (external.aborted) abortFromOutside()
      else external.addEventListener('abort', abortFromOutside, { once: true })
    }
    const timer = setTimeout(() => {
      controller.abort(new DOMException('انتهت مدة انتظار رد قاعدة البيانات', 'TimeoutError'))
    }, timeoutMs)
    return fetch(input, { ...init, signal: controller.signal }).finally(() => {
      clearTimeout(timer)
      external?.removeEventListener('abort', abortFromOutside)
    })
  }
}
