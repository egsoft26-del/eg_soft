// طابور الإعلان الصوتي على شاشة الريسيبشن.
//
// المشكلة اللي الملف ده بيحلها: لما أكتر من أوردر يخلصوا في نفس اللحظة، الشاشة كانت
// بتشغّل إعلان كل واحد فيهم على طول، فكل إعلان بيفتح سياق صوت لوحده وبيتكلموا كلهم
// فوق بعض في نفس الثانية. اللي واقف على الاستلام بيسمع خليط مش رقم.
//
// الحل: طابور واحد. الإعلانات بتتقال ورا بعضها بنفس ترتيب ما الأوردرات خلصت:
// إعلان، فاصل 5 ثواني، الإعلان اللي بعده، فاصل، وهكذا. ولأن الإعلان نفسه مابيرجعش
// غير لما صوته يخلص فعلاً (readyAnnouncement.ts)، مفيش إعلان بيبدأ وإحنا لسه بنعلن.
// ولو أوردر جديد خلص وإحنا بنعلن، بيتحط في آخر الطابور: بيستنى اللي شغال يخلص
// والفاصل، وبعدها بيتقال.

import { announceOrderReady, type AnnounceResult, type AnnouncementLanguagePreference, type AnnouncementOrder, type ClipFileMap } from './readyAnnouncement'

// الفاصل بين إعلان وإعلان. «حوالي 5 ثواني» اللي المحل طلبه.
export const ANNOUNCEMENT_GAP_MS = 5000

export type ReadyAnnouncementRequest = {
  order: AnnouncementOrder
  options: { files: ClipFileMap; withTable?: boolean; language?: AnnouncementLanguagePreference }
}

export type AnnouncementQueue = {
  enqueue: (request: ReadyAnnouncementRequest) => void
  // كام إعلان مستني دوره (مش بيحسب اللي بيتقال دلوقتي).
  pending: () => number
  // بيتحل لما الطابور يخلص خالص. بيتستخدم في الاختبارات، ومش بيأثر على الشاشة.
  whenIdle: () => Promise<void>
}

const waitMs = (ms: number) => new Promise<void>(resolve => {
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') { window.setTimeout(() => resolve(), ms); return }
  setTimeout(() => resolve(), ms)
})

// الطابور نفسه. الإعلان والفاصل بيتاخدوا كمعاملات عشان الاختبار يشغّله من غير صوت
// حقيقي ومن غير ما يستنى 5 ثواني فعلاً.
export const createAnnouncementQueue = (deps: {
  announce: (order: AnnouncementOrder, options: ReadyAnnouncementRequest['options']) => Promise<AnnounceResult>
  wait?: (ms: number) => Promise<void>
  gapMs?: number
}): AnnouncementQueue => {
  const gapMs = deps.gapMs ?? ANNOUNCEMENT_GAP_MS
  const wait = deps.wait || waitMs
  const items: ReadyAnnouncementRequest[] = []
  let running = false
  let idleResolvers: Array<() => void> = []

  const settleIfIdle = () => {
    if (running || items.length) return
    const resolvers = idleResolvers
    idleResolvers = []
    for (const resolve of resolvers) resolve()
  }

  const run = async () => {
    if (running) return
    running = true
    try {
      while (items.length) {
        const item = items.shift() as ReadyAnnouncementRequest
        // إعلان فشل أو اتقفل مابيوقفش اللي بعده: الطابور بيكمل.
        try { await deps.announce(item.order, item.options) } catch { /* الإعلان اللي بعده ليه حقه */ }
        // الفاصل بعد الصوت، مش قبله: كل إعلان بياخد مساحته كاملة لوحده.
        await wait(gapMs)
      }
    } finally {
      running = false
      settleIfIdle()
    }
  }

  return {
    enqueue: request => { items.push(request); void run() },
    pending: () => items.length,
    whenIdle: () => (running || items.length)
      ? new Promise<void>(resolve => { idleResolvers.push(resolve) })
      : Promise.resolve()
  }
}

// الطابور اللي شاشة الريسيبشن بتستخدمه: الإعلان الحقيقي والفاصل الحقيقي.
export const readyAnnouncementQueue = createAnnouncementQueue({ announce: announceOrderReady })
