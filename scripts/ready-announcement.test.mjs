// الإعلان الصوتي الاحترافي: تجميع الرقم من المقاطع، ترتيب الجملة، اللغة،
// والسلوك لما المقاطع تكون ناقصة (جرس بدل الكلام، مش سكوت).
// التشغيل: npm run test:ready-announcement

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { announcementClips, clipCount, clipTexts, clipUrl, clipsAvailable, numberClips } =
  await import('../src/renderer/src/lib/announcerClips.ts')
const { announceOrderReady, canAnnounce, deviceLanguage, readyAnnouncementText, resolveAnnouncementLanguage } =
  await import('../src/renderer/src/lib/readyAnnouncement.ts')

// خريطة ملفات وهمية: كل مقطع موجود، عشان نختبر التجميع والتشغيل من غير ملفات صوت حقيقية.
const fakeFiles = (language) => Object.fromEntries(
  Object.keys(clipTexts(language)).map(key => ['../assets/announcer/' + language + '/' + key + '.ogg', '/assets/' + language + '-' + key + '.ogg'])
)

const setNavigator = (locale) => Object.defineProperty(globalThis, 'navigator', { value: { language: locale }, configurable: true, writable: true })

// نافذة مصغّرة فيها AudioContext بيسجل المقاطع اللي اتشغلت بدل ما يطلع صوت حقيقي.
const installAudio = ({ audioContext = true } = {}) => {
  const started = []
  globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(16) })
  globalThis.window = {
    setTimeout: (fn) => { fn(); return 1 },
    ...(audioContext ? {
      AudioContext: class {
        constructor() { this.currentTime = 0; this.destination = {} }
        createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
        createBufferSource() { const node = { buffer: null, connect() {}, start: (at) => started.push({ at, url: node.buffer }) }; return node }
        async decodeAudioData() { return { duration: 0.4, url: 'clip' } }
        close() {}
      },
    } : {}),
  }
  return { started }
}

test('أرقام عربي: الوحدات والعشرات والميات بتتجمّع صح', () => {
  assert.deepEqual(numberClips(0, 'ar'), ['n00'])
  assert.deepEqual(numberClips(7, 'ar'), ['n07'])
  assert.deepEqual(numberClips(20, 'ar'), ['t20'])
  assert.deepEqual(numberClips(25, 'ar'), ['n05', 'and', 't20'])
  assert.deepEqual(numberClips(100, 'ar'), ['h1'])
  assert.deepEqual(numberClips(105, 'ar'), ['h1', 'and', 'n05'])
  assert.deepEqual(numberClips(125, 'ar'), ['h1', 'and', 'n05', 'and', 't20'])
  assert.deepEqual(numberClips(200, 'ar'), ['h2'])
  assert.deepEqual(numberClips(999, 'ar'), ['h9', 'and', 'n09', 'and', 't90'])
})

test('أرقام إنجليزي: من غير «and»', () => {
  assert.deepEqual(numberClips(105, 'en'), ['h1', 'n05'])
  assert.deepEqual(numberClips(25, 'en'), ['t20', 'n05'])
  assert.deepEqual(numberClips(200, 'en'), ['h2'])
  assert.deepEqual(numberClips(999, 'en'), ['h9', 't90', 'n09'])
})

test('أي رقم بره المدى بيتحشر جوه 0..999 بدل ما يطلع مقطع مش موجود', () => {
  assert.deepEqual(numberClips(1500, 'ar'), numberClips(999, 'ar'))
  assert.deepEqual(numberClips(-4, 'ar'), ['n00'])
  assert.deepEqual(numberClips(Number.NaN, 'ar'), ['n00'])
})

test('الجملة كاملة: أوردر رقم + الرقم + ترابيزة + رقمها + جاهز', () => {
  assert.deepEqual(announcementClips({ order_number: 105 }, { language: 'ar' }), ['phrase-order', 'h1', 'and', 'n05', 'phrase-ready'])
  assert.deepEqual(announcementClips({ order_number: 105, table_number: 12 }, { language: 'ar', withTable: true }),
    ['phrase-order', 'h1', 'and', 'n05', 'phrase-table', 'n12', 'phrase-ready'])
  assert.deepEqual(announcementClips({ order_number: 7, table_number: null }, { language: 'en', withTable: true }),
    ['phrase-order', 'n07', 'phrase-ready'])
})

test('عدد المقاطع اللي محتاجينها: 41 عربي و40 إنجليزي', () => {
  assert.equal(clipCount('ar'), 41)
  assert.equal(clipCount('en'), 40)
  assert.equal(clipTexts('ar')['h1'], 'مية')
  assert.equal(clipTexts('ar')['t20'], 'عشرين')
  assert.equal(clipTexts('en')['phrase-order'], 'Order number')
})

test('المقاطع بتتلاقي من خريطة الملفات، والناقص بيتعرف', () => {
  const files = fakeFiles('ar')
  assert.equal(clipUrl(files, 'ar', 'n05'), '/assets/ar-n05.ogg')
  assert.equal(clipUrl(files, 'ar', 'nope'), null)
  assert.equal(clipsAvailable(files, 'ar'), true)
  assert.equal(clipsAvailable(files, 'en'), false)
  assert.equal(clipsAvailable({}, 'ar'), false)
})

test('لغة الجهاز والاختيار الصريح', () => {
  setNavigator('ar-EG')
  assert.equal(deviceLanguage(), 'ar')
  assert.equal(resolveAnnouncementLanguage('auto'), 'ar')
  assert.equal(resolveAnnouncementLanguage('en'), 'en')
  setNavigator('en-GB')
  assert.equal(resolveAnnouncementLanguage(null), 'en')
  assert.equal(resolveAnnouncementLanguage('ar'), 'ar')
  assert.equal(resolveAnnouncementLanguage('تركي'), 'en')
})

test('الجملة المكتوبة مطابقة للي بيتسمع', () => {
  assert.equal(readyAnnouncementText({ order_number: 105, table_number: 5 }, { language: 'ar', withTable: true }), 'أوردر رقم 105، ترابيزة 5، جاهز')
  assert.equal(readyAnnouncementText({ order_number: 105 }, { language: 'en' }), 'Order 105 is ready')
})

test('الإعلان بيشغّل المقاطع بالترتيب لما تكون كلها موجودة', async () => {
  const { started } = installAudio()
  setNavigator('ar-EG')
  const result = await announceOrderReady({ order_number: 105, table_number: 5 }, { files: fakeFiles('ar'), withTable: true, language: 'ar' })
  assert.deepEqual({ spoken: result.spoken, chime: result.chime, language: result.language }, { spoken: true, chime: true, language: 'ar' })
  assert.equal(started.length, 7)
  // الجرس الأول (أقل من 0.65 ثانية من البداية)، وبعده المقاطع ورا بعضها.
  assert.ok(started[0].at >= 0.6 && started[0].at < 1)
  for (let index = 1; index < started.length; index += 1) assert.ok(started[index].at > started[index - 1].at)
})

test('مقاطع ناقصة: جرس بدل الكلام وسبب واضح', async () => {
  installAudio()
  setNavigator('ar-EG')
  const result = await announceOrderReady({ order_number: 105 }, { files: {}, language: 'ar' })
  assert.deepEqual({ spoken: result.spoken, chime: result.chime, reason: result.reason }, { spoken: false, chime: true, reason: 'clips-missing' })
})

test('جهاز من غير دعم صوت: مابيرميش خطأ', async () => {
  installAudio({ audioContext: false })
  setNavigator('ar-EG')
  const result = await announceOrderReady({ order_number: 105 }, { files: fakeFiles('ar'), language: 'ar' })
  assert.equal(result.spoken, false)
  assert.equal(result.chime, false)
  assert.equal(result.reason, 'unsupported')
})

test('التوفر بيتحسب من خريطة الملفات', () => {
  assert.equal(canAnnounce(fakeFiles('en'), 'en'), true)
  assert.equal(canAnnounce(fakeFiles('en'), 'ar'), false)
})

test('العمود والترحيل بتاع الإعلان موجودين', () => {
  const schema = readFileSync(join(root, 'resources', 'backend', 'sql', '02-schema.sql'), 'utf8')
  const table = schema.match(/CREATE TABLE IF NOT EXISTS "public"\."kds_stations" \(([\s\S]*?)\n\);/)
  assert.match(table[1], /"announce_ready" boolean DEFAULT false NOT NULL/)
  assert.match(table[1], /"announce_language" "text" DEFAULT 'auto'::"text" NOT NULL/)
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  assert.match(backend.match(/const MIGRATIONS = \[([^\]]*)\]/)[1], /'12-ready-announcement\.sql'/)
})

test('المقاطع المتسطّبة في البرنامج كاملة للغتين', () => {
  const dir = join(root, 'src', 'renderer', 'src', 'assets', 'announcer')
  for (const language of ['ar', 'en']) {
    const files = readdirSync(join(dir, language)).map(name => name.replace(/\.[a-z0-9]+$/i, ''))
    const keys = Object.keys(clipTexts(language))
    const missing = keys.filter(key => !files.includes(key))
    const extra = files.filter(name => !keys.includes(name))
    assert.deepEqual(missing, [], language + ': مقاطع ناقصة')
    assert.deepEqual(extra, [], language + ': ملفات بأسماء مش معروفة')
    assert.equal(files.length, clipCount(language))
  }
})
