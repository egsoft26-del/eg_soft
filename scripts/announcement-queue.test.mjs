// طابور الإعلان الصوتي: لما أكتر من أوردر يخلصوا في نفس اللحظة، الإعلانات لازم تتقال
// واحد ورا التاني بفاصل 5 ثواني وبنفس ترتيب ما الأوردرات خلصت، مفيش إعلانين فوق بعض.
// التشغيل: npm run test:announcement-queue

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { ANNOUNCEMENT_GAP_MS, createAnnouncementQueue } = await import('../src/renderer/src/lib/announcementQueue.ts')
const { announceOrderReady } = await import('../src/renderer/src/lib/readyAnnouncement.ts')
const { clipTexts } = await import('../src/renderer/src/lib/announcerClips.ts')

const request = (order_number) => ({ order: { order_number }, options: { files: {}, language: 'ar' } })

// بنستنى دورة ماكرو واحدة عشان الشغل غير المتزامن جوه الطابور يخلص.
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('الفاصل بين إعلان وإعلان 5 ثواني', () => {
  assert.equal(ANNOUNCEMENT_GAP_MS, 5000)
})

test('تلات أوردرات خلصوا مع بعض: بيتقالوا ورا بعض بالترتيب، ومفيش صوتين مع بعض', async () => {
  const events = []
  const waits = []
  let playing = 0
  let maxPlaying = 0
  const announce = async (order) => {
    playing += 1
    maxPlaying = Math.max(maxPlaying, playing)
    events.push('start:' + order.order_number)
    await flush()
    playing -= 1
    events.push('end:' + order.order_number)
    return { spoken: true, chime: true, language: 'ar' }
  }
  const queue = createAnnouncementQueue({ announce, wait: async ms => { waits.push(ms) } })

  queue.enqueue(request(105))
  queue.enqueue(request(7))
  queue.enqueue(request(12))
  await queue.whenIdle()

  assert.deepEqual(events, ['start:105', 'end:105', 'start:7', 'end:7', 'start:12', 'end:12'])
  assert.equal(maxPlaying, 1, 'مفيش إعلانين شغالين في نفس الوقت')
  assert.deepEqual(waits, [5000, 5000, 5000], 'فاصل 5 ثواني بعد كل إعلان')
  assert.equal(queue.pending(), 0)
})

test('أوردر جديد جه وإحنا بنعلن: بيستنى اللي شغال يخلص والفاصل، ومابيتخطاش دوره', async () => {
  const events = []
  const waits = []
  const announceGates = []
  const waitGates = []
  const announce = (order) => {
    events.push('start:' + order.order_number)
    return new Promise(resolve => {
      announceGates.push(() => { events.push('end:' + order.order_number); resolve({ spoken: true, chime: true, language: 'ar' }) })
    })
  }
  const wait = (ms) => { waits.push(ms); return new Promise(resolve => waitGates.push(resolve)) }
  const queue = createAnnouncementQueue({ announce, wait })

  queue.enqueue(request(105))
  await flush()
  assert.deepEqual(events, ['start:105'], 'الأول بدأ على طول')

  // الأوردر التاني خلص في نص إعلان الأول.
  queue.enqueue(request(7))
  await flush()
  assert.deepEqual(events, ['start:105'], 'التاني ماينفعش يبدأ وإحنا لسه بنعلن الأول')
  assert.equal(queue.pending(), 1)

  announceGates.shift()()
  await flush()
  assert.deepEqual(events, ['start:105', 'end:105'], 'الأول خلص')
  assert.deepEqual(waits, [5000], 'وبعد فاصل 5 ثواني')
  assert.deepEqual(events, ['start:105', 'end:105'], 'لسه فاضل الفاصل، التاني مابيبدأش')

  waitGates.shift()()
  await flush()
  assert.deepEqual(events, ['start:105', 'end:105', 'start:7'], 'وبعد الفاصل التاني بيبدأ')

  announceGates.shift()()
  await flush()
  assert.deepEqual(events, ['start:105', 'end:105', 'start:7', 'end:7'])
  waitGates.shift()()
  await queue.whenIdle()
  assert.deepEqual(events, ['start:105', 'end:105', 'start:7', 'end:7'])
})

test('إعلان فشل مابيوقفش اللي بعده', async () => {
  const events = []
  const announce = async (order) => {
    events.push(order.order_number)
    if (order.order_number === 105) throw new Error('الجهاز مابيدعمش الصوت')
    return { spoken: true, chime: true, language: 'ar' }
  }
  const queue = createAnnouncementQueue({ announce, wait: async () => {} })
  queue.enqueue(request(105))
  queue.enqueue(request(7))
  await queue.whenIdle()
  assert.deepEqual(events, [105, 7])
})

test('الإعلان مابيرجعش غير بعد ما صوته يخلص فعلاً', async () => {
  // سياق صوت بيرجّع 0.4 ثانية لكل مقطع، وsetTimeout بيتسجل بدل ما يستنى حقيقي.
  const delays = []
  globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(16) })
  globalThis.window = {
    setTimeout: (fn, ms) => { delays.push(ms); fn(); return 1 },
    AudioContext: class {
      constructor() { this.currentTime = 0; this.destination = {} }
      createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
      createBufferSource() { return { buffer: null, connect() {}, start() {} } }
      async decodeAudioData() { return { duration: 0.4 } }
      close() {}
    }
  }
  const files = Object.fromEntries(
    Object.keys(clipTexts('ar')).map(key => ['../assets/announcer/ar/' + key + '.ogg', '/assets/ar-' + key + '.ogg'])
  )
  const result = await announceOrderReady({ order_number: 7 }, { files, language: 'ar' })
  assert.equal(result.spoken, true)
  // جرس 0.7 ثانية + 3 مقاطع × 0.4 = 1.9 ثانية، و300 مللي أمان.
  assert.equal(result.durationMs, 1900)
  assert.ok(delays.some(ms => ms >= 1900), 'استنى مدة الصوت قبل ما يرجع: ' + JSON.stringify(delays))
})

test('جرس بدل الكلام (مقاطع ناقصة) ليه مدة برضه', async () => {
  const delays = []
  globalThis.window = {
    setTimeout: (fn, ms) => { delays.push(ms); fn(); return 1 },
    AudioContext: class {
      constructor() { this.currentTime = 0; this.destination = {} }
      createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
    }
  }
  const result = await announceOrderReady({ order_number: 7 }, { files: {}, language: 'ar' })
  assert.deepEqual({ spoken: result.spoken, chime: result.chime, reason: result.reason }, { spoken: false, chime: true, reason: 'clips-missing' })
  assert.ok(delays.some(ms => ms >= 800), 'الجرس ليه مدة: ' + JSON.stringify(delays))
})

test('شاشة الريسيبشن بتحط الإعلانات في الطابور، مش بتشغّلهم كلهم مرة واحدة', () => {
  const page = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'KdsScreenPage.tsx'), 'utf8')
  assert.match(page, /readyAnnouncementQueue\.enqueue\(/)
  assert.doesNotMatch(page, /void announceOrderReady\(/, 'مفيش إعلان بيتشغّل لوحده بره الطابور')
  // الترتيب بوقت ما الأوردر خلص، مش بترتيب وصوله.
  assert.match(page, /\.sort\(\(a, b\) => a\.completedAt - b\.completedAt\)/)
})

test('الطابور بيستنى الإعلان والفاصل قبل اللي بعده', () => {
  const source = readFileSync(join(root, 'src', 'renderer', 'src', 'lib', 'announcementQueue.ts'), 'utf8')
  assert.match(source, /ANNOUNCEMENT_GAP_MS = 5000/)
  assert.match(source, /await deps\.announce\(item\.order, item\.options\)/)
  assert.match(source, /await wait\(gapMs\)/)
})
