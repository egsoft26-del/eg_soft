// الجلسة مابتتسيبش من إيد الكاشير: لو قاعدة البيانات شالت الجلسة لوحدها (تجديد التوكن فشل
// مرة واحدة)، البرنامج بيرجّعها بنفس توكن التجديد بدل ما يطلب من الكاشير يكتب الباسورد تاني.
// الخروج اللي بيعمله هو بنفسه، والحساب اللي اتوقف فعلاً، بيفضلوا خارجين.
// التشغيل: npm run test:session-guard

import { test } from 'node:test'
import assert from 'node:assert/strict'

const { createSessionGuard } = await import('../src/renderer/src/lib/sessionGuard.ts')

const session = (tag) => ({ access_token: 'access-' + tag, refresh_token: 'refresh-' + tag })

const guardWith = (answers) => {
  const calls = []
  const guard = createSessionGuard({
    refresh: async (refreshToken) => {
      calls.push(refreshToken)
      return answers.shift() === true
    }
  })
  return { guard, calls }
}

test('الجلسة اللي بتقع لوحدها بترجع بتوكن التجديد من غير ما الكاشير يكتب باسورد', async () => {
  const { guard, calls } = guardWith([true])
  guard.remember(session('one'))

  assert.equal(await guard.recover(), true)
  assert.deepEqual(calls, ['refresh-one'])
})

test('الحساب اللي السيرفر رفضه مابيرجعش، والمحاولة مابتتكررش', async () => {
  const { guard, calls } = guardWith([false, true])
  guard.remember(session('two'))

  assert.equal(await guard.recover(), false)
  // تاني محاولة مابتتطلبش: التوكن نفسه مرفوض، والتكرار معناه شاشة دخول بترفرف.
  assert.equal(await guard.recover(), false)
  assert.deepEqual(calls, ['refresh-two'])
})

test('اللي الكاشير عمله خروج بنفسه مابيرجعش تلقائي', async () => {
  const { guard, calls } = guardWith([true])
  guard.remember(session('three'))
  guard.forget()

  assert.equal(await guard.recover(), false)
  assert.deepEqual(calls, [])
})

test('دخول جديد بيفتح باب المحاولة تاني', async () => {
  const { guard, calls } = guardWith([false, true])
  guard.remember(session('four'))
  assert.equal(await guard.recover(), false)

  guard.remember(session('five'))
  assert.equal(await guard.recover(), true)
  assert.deepEqual(calls, ['refresh-four', 'refresh-five'])
})

test('مفيش جلسة معروفة، مفيش محاولة', async () => {
  const { guard, calls } = guardWith([true])
  assert.equal(await guard.recover(), false)
  assert.deepEqual(calls, [])
})
