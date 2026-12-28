// عنوان الجهاز الرئيسي كما بيتحفظ على الجهاز: دايماً http://اسم:منفذ.
// أي عنوان قديم اتخزن ناقص (اسم من غير منفذ، أو اسم التزق فيه المنفذ) بيتصلح هنا قبل الاستخدام،
// عشان الواجهة ما تبنيش طلبات على عنوان مش موجود.
// نفس قواعد src/main/netAddress.ts (splitHostPort) بالظبط، مكتوبة هنا عشان الواجهة
// مابتنفعش تستورد ملفات العملية الرئيسية.

export const GATEWAY_PORT = 8000

export const normalizeServerUrl = (value: string | null | undefined, port = GATEWAY_PORT): string => {
  let text = String(value || '').trim()
  if (!text) return ''
  text = text.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '')
  const cut = text.search(/[/?#]/)
  if (cut >= 0) text = text.slice(0, cut)
  let finalPort = port
  const withPort = /^(.*):(\d{1,5})$/.exec(text)
  if (withPort) {
    text = withPort[1]
    finalPort = Number(withPort[2])
  }
  const host = text.replace(/\.$/, '').replace(/[^A-Za-z0-9.-]/g, '')
  return host ? 'http://' + host + ':' + (finalPort || GATEWAY_PORT) : ''
}

// العنوان المحفوظ على الجهاز، بعد التصليح.
export const readSavedServerUrl = (): string => {
  if (typeof window === 'undefined') return ''
  try { return normalizeServerUrl(window.localStorage.getItem('egsoft.server.url')) } catch { return '' }
}

// حفظ العنوان بالشكل السليم (بترجع اللي اتحفظ فعلاً).
export const saveServerUrl = (value: string): string => {
  const clean = normalizeServerUrl(value)
  if (!clean || typeof window === 'undefined') return clean
  try { window.localStorage.setItem('egsoft.server.url', clean) } catch { /* مش قادر أحفظ: بنكمل */ }
  return clean
}
