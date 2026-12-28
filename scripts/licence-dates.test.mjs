// أيام الترخيص: بتتحسب من تاريخ النهارده الحقيقي على الجهاز (بتوقيت القاهرة)، مش من يوم
// التشغيل ولا من الفترة المالية. والترخيص مابيوقفش المحل في نص يوم التشغيل: اليوم المفتوح
// بيكمّل، وأول يوم تشغيل جديد بعد تاريخ الانتهاء هو اللي بيترفض.
// التشغيل: npm run test:licence-dates

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { licenceDaysLeft, licenceExpiredOn, licenceMessageFor, licenceStateFromRaw } =
  await import('../src/renderer/src/lib/licenceDates.ts')

const sql06 = readFileSync(join(root, 'resources', 'backend', 'sql', '06-licence.sql'), 'utf8')
const sql14 = readFileSync(join(root, 'resources', 'backend', 'sql', '14-licence-dates.sql'), 'utf8')
const sql02 = readFileSync(join(root, 'resources', 'backend', 'sql', '02-schema.sql'), 'utf8')

test('آخر يوم في الترخيص: صفر يوم باقي ومش منتهي', () => {
  assert.equal(licenceDaysLeft('2027-01-10', '2027-01-10'), 0)
  assert.equal(licenceExpiredOn('2027-01-10', '2027-01-10'), false)
})

test('اليوم اللي بعد آخر يوم: منتهي، والأيام بالسالب', () => {
  assert.equal(licenceDaysLeft('2027-01-10', '2027-01-11'), -1)
  assert.equal(licenceExpiredOn('2027-01-10', '2027-01-11'), true)
  assert.equal(licenceDaysLeft('2027-01-10', '2027-01-13'), -3)
})

test('العدّ بيمشي على التاريخ الحقيقي، وبيعدّي الشهر والسنة', () => {
  assert.equal(licenceDaysLeft('2026-12-31', '2026-12-01'), 30)
  assert.equal(licenceDaysLeft('2027-01-01', '2026-12-31'), 1)
  assert.equal(licenceDaysLeft('2026-03-01', '2026-02-25'), 4)
})

test('تاريخ مش مفهوم مابيعملش رقم غلط', () => {
  assert.ok(Number.isNaN(licenceDaysLeft('', '2027-01-10')))
  assert.equal(licenceExpiredOn('', '2027-01-10'), false)
})

test('الحالة بتتحسب من «النهارده» اللي القاعدة بترجعه، مش من رقم جاي معاها', () => {
  const state = licenceStateFromRaw({ installed_on: '2026-12-01', ends_on: '2027-01-10', today: '2027-01-05', days_left: 99, expired: true })
  assert.equal(state.known, true)
  assert.equal(state.daysLeft, 5)
  assert.equal(state.expired, false)
})

test('الترخيص المنتهي والمحل لسه في يوم تشغيل مفتوح: منتهي، بس مش بيمنع الأوردرات', () => {
  const state = licenceStateFromRaw({ installed_on: '2026-12-01', ends_on: '2027-01-10', today: '2027-01-12', blocks_orders: false })
  assert.equal(state.expired, true)
  assert.equal(state.daysLeft, -2)
  assert.equal(state.blocksOrders, false)
  assert.match(licenceMessageFor(state), /شغالة لحد ما تقفل يوم التشغيل الحالي/)
})

test('ترخيص منتهي ومفيش يوم تشغيل مفتوح: الأوردرات موقوفة', () => {
  const state = licenceStateFromRaw({ ends_on: '2027-01-10', today: '2027-01-12', blocks_orders: true })
  assert.equal(state.blocksOrders, true)
  assert.match(licenceMessageFor(state), /الأوردرات الجديدة موقوفة/)
})

test('من غير كلام من القاعدة، المنتهي معناه موقوف', () => {
  const state = licenceStateFromRaw({ ends_on: '2027-01-10', today: '2027-01-12' })
  assert.equal(state.blocksOrders, true)
})

test('ترخيص ساري: مفيش رسالة إيقاف', () => {
  const state = licenceStateFromRaw({ ends_on: '2027-01-10', today: '2027-01-05', blocks_orders: false })
  assert.equal(state.expired, false)
  assert.doesNotMatch(licenceMessageFor(state), /موقوفة|شغالة لحد/)
})

test('القاعدة: الأيام من التاريخ الحقيقي مش من current_date', () => {
  for (const sql of [sql06, sql14]) {
    assert.match(sql, /v_today\s+date := public\.current_local_date\(\)/)
    assert.match(sql, /'days_left',\s*\(v_row\.ends_on - v_today\)/)
    assert.doesNotMatch(sql, /'days_left',\s*\(v_row\.ends_on - current_date\)/)
  }
})

test('القاعدة: مفيش trigger بيرفض كل أوردر بعد تاريخ الانتهاء', () => {
  assert.doesNotMatch(sql06, /create trigger orders_enforce_licence/i)
  assert.match(sql06, /drop trigger if exists orders_enforce_licence/i)
  assert.match(sql14, /drop trigger if exists orders_enforce_licence/i)
})

test('القاعدة: الفحص بقى على يوم التشغيل اللي الأوردر بيتسجل فيه', () => {
  for (const sql of [sql02, sql14]) {
    assert.match(sql, /v_opened_on := \(v_day\.opened_at at time zone 'Africa\/Cairo'\)::date/)
    assert.match(sql, /if v_opened_on > v_ends_on then/)
  }
})
