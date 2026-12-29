// تنبيه استعادة كلمة سر المالك: الاختبار ده بيثبت إن الطلب اللي بيتبعت للموقع بكود الفرع
// ومفتاح الرفع بالشكل اللي الموقع مستنيه، وإن رد الموقع (مصفوفة طلبات) بيتقرا صح،
// وإن الوقت اللي بيتعرض لصاحب المحل مفهوم.
// التشغيل: npm run test:password-resets

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PASSWORD_RESETS_RPC, askedAgoText, passwordResetsRequest, readPasswordResets } from '../src/renderer/src/lib/passwordResets.ts'

test('اسم الدالة والبارامترات زي عقد الموقع', () => {
  assert.equal(PASSWORD_RESETS_RPC, 'branch_password_resets')
  assert.deepEqual(passwordResetsRequest(' branch-1 ', ' ingest-1 '), { p_branch_id: 'branch-1', p_ingest_key: 'ingest-1' })
})

test('رد فيه طلب واحد: الاسم والوقت واللي اتكتب على الموقع', () => {
  const requests = readPasswordResets([{
    id: 'reset-1',
    username: 'nader',
    asked_text: 'egsoft26@gmail.com',
    asked_at: '2026-12-28T10:55:00.000Z',
    expires_at: '2026-12-28T11:25:00.000Z'
  }])
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0], {
    id: 'reset-1',
    username: 'nader',
    askedText: 'egsoft26@gmail.com',
    askedAt: '2026-12-28T10:55:00.000Z',
    expiresAt: '2026-12-28T11:25:00.000Z'
  })
})

test('مفيش طلبات: الموقع بيرجع مصفوفة فاضية', () => {
  assert.deepEqual(readPasswordResets([]), [])
  assert.deepEqual(readPasswordResets(null), [])
})

test('أكتر من طلب: كلهم بيتقروا بالترتيب اللي الموقع رجّعهم بيه', () => {
  const requests = readPasswordResets([
    { id: 'a', username: 'nader', asked_text: 'nader', asked_at: '2026-12-28T10:00:00.000Z' },
    { id: 'b', username: 'nader', asked_text: '5133CE67DD', asked_at: '2026-12-28T10:10:00.000Z' }
  ])
  assert.deepEqual(requests.map(item => item.id), ['a', 'b'])
})

test('صفوف مش مفهومة أو من غير رقم طلب بتتخطى', () => {
  const requests = readPasswordResets([{ username: 'nader' }, null, 'junk', { id: 'ok-1', username: 'nader' }])
  assert.deepEqual(requests.map(item => item.id), ['ok-1'])
})

test('الوقت بيتعرض بالكلام المفهوم', () => {
  const now = Date.parse('2026-12-28T12:00:00.000Z')
  assert.equal(askedAgoText('2026-12-28T11:59:40.000Z', now), 'دلوقتي')
  assert.equal(askedAgoText('2026-12-28T11:55:00.000Z', now), 'من 5 دقيقة')
  assert.equal(askedAgoText('2026-12-28T09:00:00.000Z', now), 'من 3 ساعة')
  assert.equal(askedAgoText('2026-12-26T12:00:00.000Z', now), 'من 2 يوم')
  assert.equal(askedAgoText('', now), '')
  assert.equal(askedAgoText('not a date', now), '')
})
