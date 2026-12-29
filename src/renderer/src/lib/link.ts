import { syncEndpoint, syncKey, syncRegistered } from './branchSync'
import { isMainDevice } from './deviceRole'

// حالة الوصلة للوحة: النت ممكن يكون شغال والوصلة للمشروع مقطوعة، والعكس.
// عشان كده بنقيس الوصول للمشروع نفسه بطلب رخيص، مش بنسأل الجهاز لو فيه كابل.
// قاعدة مهمة: طلب واحد فاشل مش انقطاع. لازم محاولتين ورا بعض، والكاشير بيشوف الخط
// بس لما نبقى متأكدين — عشان ما يقلقش من غير سبب ولا يفوّت انقطاع حقيقي.

export type LinkKind = 'unknown' | 'ok' | 'down' | 'refused'
export type LinkSnapshot = { kind: LinkKind; since: number; recoveredAt: number; failures: number }

const PROBE_TIMEOUT = 8000
const DEFAULT_INTERVAL = 20000
const FAILURES_FOR_DOWN = 2

let snapshot: LinkSnapshot = { kind: 'unknown', since: Date.now(), recoveredAt: 0, failures: 0 }
const listeners = new Set<(value: LinkSnapshot) => void>()

const publish = (next: LinkSnapshot) => {
  snapshot = next
  for (const listener of listeners) { try { listener(next) } catch { /* مستمع وقع: مش مشكلة */ } }
}

export const readLink = () => snapshot
export const subscribeLink = (listener: (value: LinkSnapshot) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

const intervalMs = () => {
  try { const saved = Number(window.localStorage.getItem('egsoft.link.interval')); return Number.isFinite(saved) && saved > 0 ? saved : DEFAULT_INTERVAL } catch { return DEFAULT_INTERVAL }
}

// نوع الفشل: الشبكة نفسها (مفيش وصول)، ولا المشروع ردّ برفض.
// 401/403 معناها المشروع وصلناه لكن المفتاح مش مقبول، وده مش «النت واقف».
const classify = (status: number): 'ok' | 'refused' | 'network' => {
  if (!status) return 'network'
  if (status >= 500) return 'refused'
  if (status === 401 || status === 403) return 'refused'
  return 'ok'
}

export const probeLink = async (): Promise<LinkKind> => {
  // الجهاز الفرعي مالوش أي طلب على موقع المالك: الوصلة اللي بنقيسها دي بتاعة الرئيسي.
  if (!isMainDevice()) return snapshot.kind
  // الفرع اللي ما اتسجلش على اللوحة أصلًا مالوش وصلة نقيسها.
  if (!syncRegistered()) return snapshot.kind
  const url = syncEndpoint()
  const key = syncKey()
  if (!url) return snapshot.kind
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT)
  let outcome: 'ok' | 'refused' | 'network' = 'network'
  try {
    // طلب رخيص على إعدادات الدخول: بيرجع 200 من غير ما يقرا ولا يكتب أي بيانات.
    // (جذر rest/v1 بقى بيرفض المفتاح المنشور بـ401 «Secret API key required»، فكان
    // بيخلّي البرنامج يقول «الوصلة مقطوعة» والمشروع شغال.)
    const response = await fetch(url + '/auth/v1/settings', { method: 'GET', headers: { apikey: key, authorization: 'Bearer ' + key }, signal: controller.signal })
    outcome = classify(response.status)
  } catch { outcome = 'network' } finally { window.clearTimeout(timer) }

  if (outcome === 'ok') {
    const wasDown = snapshot.kind === 'down' || snapshot.kind === 'refused'
    publish({ kind: 'ok', since: wasDown ? Date.now() : snapshot.since, recoveredAt: wasDown ? Date.now() : snapshot.recoveredAt, failures: 0 })
    return 'ok'
  }
  const failures = snapshot.failures + 1
  const kind = outcome === 'refused' ? 'refused' : 'down'
  // أول فشل بس: بنحتفظ بالحالة اللي كانت وبنسجّل المحاولة. الخط بيظهر من تاني فشل.
  if (failures < FAILURES_FOR_DOWN) {
    publish({ ...snapshot, failures })
    return snapshot.kind === 'ok' ? 'ok' : kind
  }
  if (snapshot.kind !== kind) publish({ kind, since: Date.now(), recoveredAt: snapshot.recoveredAt, failures })
  else publish({ ...snapshot, failures })
  return kind
}

// نبض دوري: بيفحص الوصلة كل ٢٠ ثانية (أو أقل في الاختبار)، وبيسكت لما الشاشة مش ظاهرة،
// وبيفحص على طول لما الجهاز يقول إن النت رجع أو قطع. الفرعي ما بيشغّلش النبض ده أصلاً.
export const startLinkWatch = () => {
  if (!isMainDevice()) return () => {}
  let stopped = false
  const tick = () => { if (!stopped && document.visibilityState !== 'hidden') void probeLink().catch(() => { /* الحالة اتسجلت */ }) }
  const timer = window.setInterval(tick, intervalMs())
  const onVisible = () => { if (document.visibilityState === 'visible') tick() }
  const onOnline = () => { void probeLink().catch(() => {}) }
  const onOffline = () => { void probeLink().catch(() => {}) }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  window.setTimeout(tick, 1500)
  return () => {
    stopped = true
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
  }
}
