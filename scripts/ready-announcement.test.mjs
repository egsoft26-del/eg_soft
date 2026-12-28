// الإعلان الصوتي على شاشة الريسيبشن: نص الإعلان في اللغتين، اختيار اللغة،
// والسلوك لما الجهاز ماعندهوش صوت للغة المطلوبة (جرس بدل الكلام، مش سكوت).
// التشغيل: npm run test:ready-announcement

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { announceOrderReady, canSpeak, deviceLanguage, readyAnnouncementText, resolveAnnouncementLanguage, voiceFor, warmUpVoices } =
  await import('../src/renderer/src/lib/readyAnnouncement.ts')

// نافذة مصغّرة: أصوات الجهاز والكلام بيتسجلوا بدل ما يطلعوا على سماعة حقيقية.
// navigator في نود بيبقى getter، فبنستبدله بتعريف خاص بكل اختبار.
const setNavigator = (locale) => Object.defineProperty(globalThis, 'navigator', { value: { language: locale }, configurable: true, writable: true })

const installWindow = ({ voices = [], locale = 'ar-EG', audioContext = true } = {}) => {
  const spoken = []
  const listeners = new Map()
  const chimes = []
  setNavigator(locale)
  globalThis.window = {
    setTimeout: (fn) => { fn(); return 1 },
    speechSynthesis: {
      getVoices: () => voices,
      speak: (utterance) => spoken.push(utterance),
      addEventListener: (name, handler) => listeners.set(name, handler),
      removeEventListener: (name) => listeners.delete(name),
    },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; this.lang = ''; this.voice = null; this.rate = 1 } },
    ...(audioContext ? {
      AudioContext: class {
        constructor() { this.currentTime = 0; this.destination = {}; chimes.push('context') }
        createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
        close() {}
      },
    } : {}),
  }
  return { spoken, listeners, chimes }
}

const arabicVoices = [{ lang: 'ar-EG', name: 'Microsoft Hoda' }]
const englishVoices = [{ lang: 'en-US', name: 'Microsoft Zira' }]

test('نص الإعلان: رقم الأوردر بس، وبالترابيزة لأوردرات الصالة', () => {
  assert.equal(readyAnnouncementText({ order_number: 105 }, { language: 'ar' }), 'أوردر رقم 105 جاهز')
  assert.equal(readyAnnouncementText({ order_number: 105, table_number: 5 }, { language: 'ar', withTable: true }), 'أوردر رقم 105، ترابيزة 5، جاهز')
  assert.equal(readyAnnouncementText({ order_number: 105 }, { language: 'en' }), 'Order 105 is ready')
  assert.equal(readyAnnouncementText({ order_number: 105, table_number: 5 }, { language: 'en', withTable: true }), 'Order 105, table 5, is ready')
})

test('الترابيزة مش بتتنطق لو مفيش ترابيزة، حتى لو الطلب من الصالة', () => {
  assert.equal(readyAnnouncementText({ order_number: 7, table_number: null }, { language: 'ar', withTable: true }), 'أوردر رقم 7 جاهز')
})

test('لغة الجهاز: عربي لو الويندوز عربي، وإنجليزي لو مش عربي', () => {
  installWindow({ locale: 'ar-EG' })
  assert.equal(deviceLanguage(), 'ar')
  installWindow({ locale: 'en-US' })
  assert.equal(deviceLanguage(), 'en')
  installWindow({ locale: 'de-DE' })
  assert.equal(deviceLanguage(), 'en')
})

test('«تلقائي» بيمشي على لغة الجهاز، والاختيار الصريح بيكسب', () => {
  installWindow({ locale: 'ar-EG' })
  assert.equal(resolveAnnouncementLanguage('auto'), 'ar')
  assert.equal(resolveAnnouncementLanguage('en'), 'en')
  assert.equal(resolveAnnouncementLanguage(null), 'ar')
  installWindow({ locale: 'en-GB' })
  assert.equal(resolveAnnouncementLanguage('auto'), 'en')
  assert.equal(resolveAnnouncementLanguage('ar'), 'ar')
  assert.equal(resolveAnnouncementLanguage('تركي'), 'en')
})

test('الصوت بيتختار حسب اللغة المطلوبة، والجهاز اللي مالوش صوت عربي بيتعرف', () => {
  installWindow({ voices: englishVoices })
  assert.equal(canSpeak('ar'), false)
  assert.equal(canSpeak('en'), true)
  assert.equal(voiceFor('en')?.name, 'Microsoft Zira')
  installWindow({ voices: [...arabicVoices, ...englishVoices] })
  assert.equal(voiceFor('ar')?.name, 'Microsoft Hoda')
})

test('الإعلان بينطق النص بالصوت العربي لما الصوت موجود', () => {
  const { spoken } = installWindow({ voices: arabicVoices, locale: 'ar-EG' })
  const result = announceOrderReady({ order_number: 105, table_number: 5 }, { withTable: true, language: 'auto' })
  assert.deepEqual({ spoken: result.spoken, chime: result.chime, language: result.language }, { spoken: true, chime: false, language: 'ar' })
  assert.equal(spoken.length, 1)
  assert.equal(spoken[0].text, 'أوردر رقم 105، ترابيزة 5، جاهز')
  assert.equal(spoken[0].voice.name, 'Microsoft Hoda')
})

test('إنجليزي على جهاز إنجليزي بينطق إنجليزي', () => {
  const { spoken } = installWindow({ voices: englishVoices, locale: 'en-US' })
  const result = announceOrderReady({ order_number: 12 }, { language: 'auto' })
  assert.equal(result.spoken, true)
  assert.equal(spoken[0].text, 'Order 12 is ready')
})

test('جهاز من غير صوت عربي: جرس بدل الكلام، والسبب واضح', () => {
  const { spoken, chimes } = installWindow({ voices: englishVoices, locale: 'en-US' })
  const result = announceOrderReady({ order_number: 105 }, { language: 'ar' })
  assert.deepEqual({ spoken: result.spoken, chime: result.chime, reason: result.reason }, { spoken: false, chime: true, reason: 'no-voice' })
  assert.equal(spoken.length, 0)
  assert.equal(chimes.length, 1)
})

test('جهاز من غير أي دعم للنطق: بيتحاول الجرس ومابيرميش خطأ', () => {
  setNavigator('en-US')
  globalThis.window = {}
  const result = announceOrderReady({ order_number: 105 })
  assert.equal(result.spoken, false)
  assert.equal(result.reason, 'unsupported')
})

test('تسخين الأصوات بيسمع حدث voiceschanged وبعدها بيتشال', () => {
  const { listeners } = installWindow({ voices: [] })
  let changed = 0
  const stop = warmUpVoices(() => { changed += 1 })
  assert.equal(typeof listeners.get('voiceschanged'), 'function')
  listeners.get('voiceschanged')()
  assert.equal(changed, 1)
  stop()
  assert.equal(listeners.has('voiceschanged'), false)
})

test('العمود والترحيل موجودين في مكانهم اللي البرنامج بيقرا منه', () => {
  const schema = readFileSync(join(root, 'resources', 'backend', 'sql', '02-schema.sql'), 'utf8')
  const table = schema.match(/CREATE TABLE IF NOT EXISTS "public"\."kds_stations" \(([\s\S]*?)\n\);/)
  assert.ok(table)
  assert.match(table[1], /"announce_ready" boolean DEFAULT false NOT NULL/)
  assert.match(table[1], /"announce_language" "text" DEFAULT 'auto'::"text" NOT NULL/)
  const migration = readFileSync(join(root, 'resources', 'backend', 'sql', '12-ready-announcement.sql'), 'utf8')
  assert.match(migration, /add column if not exists announce_ready boolean not null default false/)
  assert.match(migration, /add column if not exists announce_language text not null default 'auto'/)
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  const list = backend.match(/const MIGRATIONS = \[([^\]]*)\]/)
  assert.match(list[1], /'12-ready-announcement\.sql'/)
  const repair = backend.match(/const REPAIR_MIGRATIONS = \[([^\]]*)\]/)
  assert.match(repair[1], /'12-ready-announcement\.sql'/)
})
