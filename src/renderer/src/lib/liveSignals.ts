import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * إشارات فورية بين البرنامج والموقع على نفس قناة السوكيت.
 *
 * القاعدة: الإشارة عمرها ما بتشيل بيانات. بتقول بس «فيه حاجة جديدة»، واللي
 * وصله بيسأل مصدر الحقيقة بنفسه (دالة على اللوحة). عشان كده:
 *   • لو الإشارة ضاعت (سوكيت قطع، الموقع ما كانش فاتح) مفيش حاجة بتضيع —
 *     السؤال الاحتياطي بيلقطها.
 *   • الإشارة ما تقدرش تزوّر طلب ولا قرار، أسوأ حاجة تعملها إنها تخلي البرنامج
 *     يسأل بدل ما يستنى دورته.
 *
 * القناة عامة بمفتاح المشروع المنشور، فمفيش أي تغيير مطلوب على قاعدة البيانات.
 */
export type LiveEvent = 'order' | 'decided' | 'sync' | 'synced'
type Handler = (event: LiveEvent, payload: Record<string, unknown>) => void

const CHANNEL = 'egsoft-live'
const EVENTS: LiveEvent[] = ['order', 'decided', 'sync', 'synced']
/** السوكيت اللي بيسكت كل ده بنعيد فتحه بدل ما نستنى معجزة. */
const STALE_MS = 25_000

let endpoint = ''
let key = ''
let client: SupabaseClient | null = null
let channel: ReturnType<SupabaseClient['channel']> | null = null
let healthy = false
let healthyAt = 0
let watchdog = 0
let started = false
const handlers = new Map<LiveEvent, Set<Handler>>()

/** السوكيت شغال دلوقتي؟ الشاشات بتخفف السؤال الاحتياطي وهي متطمنة. */
export const liveHealthy = () => healthy

const deliver = (event: LiveEvent, payload: unknown) => {
  const set = handlers.get(event)
  if (!set || !set.size) return
  const body = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
  for (const handler of Array.from(set)) {
    try {
      handler(event, body)
    } catch {
      // إشارة واحدة ما توقفش الباقي
    }
  }
}

const teardown = () => {
  if (channel && client) {
    try {
      void client.removeChannel(channel)
    } catch {
      // القناة اتشالت خلاص
    }
  }
  channel = null
  healthy = false
}

const connect = () => {
  if (!client) {
    if (!endpoint || !key) return
    client = createClient(endpoint, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
  }
  teardown()
  const next = client.channel(CHANNEL, { config: { broadcast: { self: false } } })
  for (const event of EVENTS) {
    next.on('broadcast', { event }, (message: { payload?: unknown }) => deliver(event, message?.payload))
  }
  channel = next
  next.subscribe((status) => {
    healthy = status === 'SUBSCRIBED'
    if (healthy) healthyAt = Date.now()
  })
}

const ensure = () => {
  if (!started || !endpoint || !key) return
  if (!channel) connect()
  if (watchdog) return
  // بيئة الاختبار مالهاش مؤقتات على النافذة: الإشارات بتشتغل من غير مراقب.
  if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return
  // سوكيت ساكت من غير سبب (النافذة في الخلفية، الشبكة اتغيرت): بنعيد الفتح.
  watchdog = window.setInterval(() => {
    if (!channel) return
    if (!healthy && Date.now() - healthyAt > STALE_MS) connect()
  }, STALE_MS)
}

/**
 * عنوان اللوحة ومفتاحها المنشور. البرنامج بيربطهم مرة عند التشغيل من إعدادات
 * الفرع، والسوكيت بيتفتح أول ما حد يطلب إشارة.
 */
export const configureLiveSignals = (url: string, publishableKey: string) => {
  const nextUrl = String(url || '').replace(/\/+$/, '')
  const nextKey = String(publishableKey || '')
  if (!nextUrl || !nextKey) return
  if (nextUrl === endpoint && nextKey === key) return
  endpoint = nextUrl
  key = nextKey
  teardown()
  client = null
  ensure()
}

/**
 * تشغيل السوكيت. بيتنادى مرة من البرنامج نفسه (App)، مش من الاختبارات:
 * الاختبارات بتسجّل مستمعين من غير ما تفتح أي اتصال.
 */
export const startLiveSignals = () => {
  started = true
  ensure()
}

/** الاشتراك في إشارة. بيرجع دالة بتلغي الاشتراك. */
export const onLiveSignal = (event: LiveEvent, handler: Handler): (() => void) => {
  let set = handlers.get(event)
  if (!set) {
    set = new Set()
    handlers.set(event, set)
  }
  set.add(handler)
  ensure()
  return () => {
    const current = handlers.get(event)
    if (!current) return
    current.delete(handler)
  }
}

/**
 * بعت إشارة. مش بنستنى رد ومش بنطالب بالتوصيل: لو السوكيت مقفول بنرجع false
 * واللي بيبعت بيعتمد على السؤال الاحتياطي عنده.
 */
export const sendLiveSignal = (event: LiveEvent, payload: Record<string, unknown> = {}): boolean => {
  if (!channel || !healthy) return false
  try {
    void channel.send({ type: 'broadcast', event, payload: { ...payload, at: Date.now() } })
    return true
  } catch {
    return false
  }
}
