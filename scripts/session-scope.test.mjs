// جلسة الدخول: كل مرة البرنامج يتقفل ويتفتح تاني، المستخدم بيدخل من شاشة الدخول من الأول
// وبيطلب منه المستخدم والباسورد، مش بيرجع مسجّل دخول بنفس المستخدم اللي كان.
// النوافذ اللي بتتفتح في نفس التشغيل بتشارك نفس الجلسة، وإعدادات الجهاز مبتتمسحش.
// التشغيل: npm run test:session-scope

import { test } from 'node:test'
import assert from 'node:assert/strict'

const { SESSION_STORAGE_PREFIX, clearStaleSessions, launchScopedStorage, launchSessionPrefix } =
  await import('../src/renderer/src/lib/sessionScope.ts')

// بديل بسيط للتخزين المحلي: نفس اللي البرنامج بيستخدمه، ومفاتيحه زي ما هي.
const fakeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    get length() { return data.size },
    key: (index) => Array.from(data.keys())[index] ?? null,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
    removeItem: (key) => { data.delete(key) },
    dump: () => Object.fromEntries(data)
  }
}

const TOKEN_KEY = 'sb-192-auth-token'

test('التشغيل الجديد مابيلاقيش توكن التشغيل اللي قبله، فبيدخل من شاشة الدخول', () => {
  const storage = fakeStorage()

  const firstLaunch = launchScopedStorage(storage, 'launch-a')
  firstLaunch.setItem(TOKEN_KEY, JSON.stringify({ access_token: 'old' }))
  assert.equal(firstLaunch.getItem(TOKEN_KEY), JSON.stringify({ access_token: 'old' }))

  const nextLaunch = launchScopedStorage(storage, 'launch-b')
  assert.equal(nextLaunch.getItem(TOKEN_KEY), null)
  // التوكن القديم مايتقراش، وبيتشال من الجهاز خالص.
  assert.deepEqual(clearStaleSessions(storage, 'launch-b'), [launchSessionPrefix('launch-a') + TOKEN_KEY])
  assert.deepEqual(storage.dump(), {})
})

test('نافذتين في نفس التشغيل بيشاركوا نفس الجلسة', () => {
  const storage = fakeStorage()
  const windowOne = launchScopedStorage(storage, 'launch-c')
  const windowTwo = launchScopedStorage(storage, 'launch-c')

  windowOne.setItem(TOKEN_KEY, 'token')
  assert.equal(windowTwo.getItem(TOKEN_KEY), 'token')

  // تسجيل الخروج في نافذة بيمسح الجلسة على النوافذ كلها.
  windowTwo.removeItem(TOKEN_KEY)
  assert.equal(windowOne.getItem(TOKEN_KEY), null)
})

test('التوكنات القديمة اللي كانت على المفتاح الافتراضي بتتشال', () => {
  const storage = fakeStorage({
    'sb-localhost-auth-token': 'legacy',
    'sb-192-auth-token.0': 'legacy-chunk',
    'egsoft.server.url': 'http://192.168.1.20:8000',
    'egsoft.server.key': 'key',
    'egsoft.device.role': 'server',
    'egsoft.device.name': 'الكاشير'
  })

  const removed = clearStaleSessions(storage, 'launch-d')
  assert.deepEqual(removed.sort(), ['sb-192-auth-token.0', 'sb-localhost-auth-token'])
  // إعدادات الجهاز زي ما هي: الهوية والاتصال مالهومش علاقة بالجلسة.
  assert.deepEqual(storage.dump(), {
    'egsoft.server.url': 'http://192.168.1.20:8000',
    'egsoft.server.key': 'key',
    'egsoft.device.role': 'server',
    'egsoft.device.name': 'الكاشير'
  })
})

test('جلسة التشغيل الحالي مبتتمسحش، والمفاتيح كلها تحت نطاق التشغيل', () => {
  const storage = fakeStorage()
  const current = launchScopedStorage(storage, 'launch-e')
  current.setItem(TOKEN_KEY, 'now')

  assert.deepEqual(clearStaleSessions(storage, 'launch-e'), [])
  assert.equal(storage.getItem(launchSessionPrefix('launch-e') + TOKEN_KEY), 'now')
  assert.ok(Object.keys(storage.dump()).every(key => key.startsWith(SESSION_STORAGE_PREFIX)))
  assert.equal(storage.getItem(TOKEN_KEY), null)
})
