// قواعد إقفال يوم التشغيل: اللي بيمنع الإقفال أي أوردر صالة لسه مفتوح وأي أوردر دليفري
// لسه مفتوح (سواء الطيار استلمه أو لسه، لأن الدليفري بيتقفل بحساب الطيار). التيك أواي
// مابيمنعش الإقفال وبيتقفل مع اليوم كمدفوع كاش. جلسات الواي فاي وطلبات الإلغاء مابقوش
// بيمنعوا (طلبات الإلغاء لسه بتتعرض للمراجعة).
// التشغيل: npm run test:day-close

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { AUTO_CLOSE_DISPOSITION, autoClosePatch, autoClosePayment, blockingCloseOrders, closeBlockMessage, orderBlocksDayClose, strandedCloseOrders } =
  await import('../src/renderer/src/lib/dayClose.ts')

const hall = { id: 'h', order_type: 'dine_in', status: 'open', delivery_driver_received: false }
const takeaway = { id: 't', order_type: 'takeaway', status: 'open', delivery_driver_received: false }
const deliveryOut = { id: 'd1', order_type: 'delivery', status: 'open', delivery_driver_received: false }
const deliveryTaken = { id: 'd2', order_type: 'delivery', status: 'open', delivery_driver_received: true }
const paidHall = { id: 'ph', order_type: 'dine_in', status: 'paid', delivery_driver_received: false }
const cancelledDelivery = { id: 'cd', order_type: 'delivery', status: 'cancelled', delivery_driver_received: true }

test('أوردر الصالة المفتوح بيمنع الإقفال', () => {
  assert.equal(orderBlocksDayClose(hall), true)
})

test('التيك أواي المفتوح مابيمنعش الإقفال أبدًا', () => {
  assert.equal(orderBlocksDayClose(takeaway), false)
})

test('أي أوردر دليفري مفتوح بيمنع، استلمه الطيار أو لسه', () => {
  assert.equal(orderBlocksDayClose(deliveryOut), true)
  assert.equal(orderBlocksDayClose(deliveryTaken), true)
})

test('المدفوع والملغي مابيمنعوش', () => {
  assert.equal(orderBlocksDayClose(paidHall), false)
  assert.equal(orderBlocksDayClose(cancelledDelivery), false)
})

test('قائمة الواقفين في طريق الإقفال فيها الصالة والدليفري بس', () => {
  const blocking = blockingCloseOrders([hall, takeaway, deliveryOut, deliveryTaken, paidHall, cancelledDelivery])
  assert.deepEqual(blocking.map(order => order.id), ['h', 'd1', 'd2'])
})

test('الرسالة بتسمّي اللي واقف في الطريق', () => {
  assert.equal(closeBlockMessage([hall, deliveryTaken]), 'مينفعش تقفل اليوم؛ فيه 1 أوردر صالة لسه مفتوح، و1 أوردر دليفري لسه مفتوح (اتحاسب مع الطيار الأول). اقفلهم من القائمة اللي تحت.')
  assert.match(closeBlockMessage([hall]), /1 أوردر صالة لسه مفتوح/)
  assert.match(closeBlockMessage([deliveryOut]), /1 أوردر دليفري لسه مفتوح/)
})

test('اللي بيتقفل مع اليوم هو التيك أواي المفتوح بس', () => {
  const stranded = strandedCloseOrders([hall, takeaway, deliveryOut, deliveryTaken, paidHall, cancelledDelivery])
  assert.deepEqual(stranded.map(order => order.id), ['t'])
})

test('إقفال التيك أواي مع اليوم: مدفوع بقيمته، أو ملغي بعلامة واضحة', () => {
  assert.deepEqual(autoClosePatch('paid', 55), { status: 'paid', paid_amount: 55 })
  assert.deepEqual(autoClosePatch('cancelled', 55), { status: 'cancelled', cancel_reason: 'إقفال يوم التشغيل' })
  assert.equal(autoClosePatch('paid', 'غير رقم').paid_amount, 0)
})

test('المدفوع بيتسجل كاش بالباقي، والملغي مابيسجلش سداد', () => {
  assert.deepEqual(autoClosePayment('paid', 42.5, 'o-1'), { order_id: 'o-1', payment_method: 'cash', amount: 42.5, notes: 'إقفال يوم التشغيل' })
  // اتدفع جزء بطريقة تانية: الباقي بس هو اللي بيتسجل كاش، عشان المجموع يساوي قيمة الأوردر
  assert.deepEqual(autoClosePayment('paid', 42.5, 'o-1', 20), { order_id: 'o-1', payment_method: 'cash', amount: 22.5, notes: 'إقفال يوم التشغيل' })
  assert.equal(autoClosePayment('paid', 42.5, 'o-1', 42.5), null)
  assert.equal(autoClosePayment('paid', 0, 'o-1'), null)
  assert.equal(autoClosePayment('cancelled', 42.5, 'o-1'), null)
})

test('الاختيار الحالي مدفوع، والتقرير بيسجله مع العدد', () => {
  assert.equal(AUTO_CLOSE_DISPOSITION, 'paid')
  const page = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'DailyRevenuePage.tsx'), 'utf8')
  assert.match(page, /auto_closed_orders: autoClosed/)
  assert.match(page, /strandedCloseOrders\(openOrders\)/)
  assert.match(page, /autoClosePayment\(AUTO_CLOSE_DISPOSITION, Number\(order\.total \|\| 0\), order\.id, Number\(order\.paid_amount \|\| 0\)\)/)
  // المدفوع لازم ياخد إجمالي كل أوردر، مش صفر
  assert.match(page, /autoClosePatch\(AUTO_CLOSE_DISPOSITION, Number\(order\.total \|\| 0\)\)/)
})

test('قاعدة البيانات فيها نفس القاعدة: صالة أو دليفري مفتوح بيمنع، والتيك أواي لا', () => {
  for (const file of ['resources/backend/sql/02-schema.sql', 'resources/backend/sql/13-close-day-blockers.sql']) {
    const sql = readFileSync(join(root, file), 'utf8')
    const fn = sql.match(/FUNCTION "public"\."close_business_day_unchecked"[\s\S]*?\n\$\$;/)
    assert.ok(fn, 'دالة إقفال اليوم مش موجودة في ' + file)
    assert.match(fn[0], /and order_type in \('dine_in', 'delivery'\)/, 'شرط الإقفال مش مطابق في ' + file)
    assert.equal(/delivery_driver_received is true\)\)/.test(fn[0]), false, 'لسه فيه شرط الطيار في ' + file)
    assert.equal(/where business_day_id = p_business_day_id\s+and status not in \('paid', 'cancelled'\);/.test(fn[0]), false, 'لسه فيه شرط «أي أوردر مفتوح» في ' + file)
  }
})

test('الترحيل مسجل في قائمة ترحيلات البرنامج', () => {
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  const list = backend.match(/const MIGRATIONS = \[([^\]]*)\]/)
  assert.match(list[1], /'13-close-day-blockers\.sql'/)
  const repair = backend.match(/const REPAIR_MIGRATIONS = \[([^\]]*)\]/)
  assert.match(repair[1], /'13-close-day-blockers\.sql'/)
})

test('الواجهة بقت بتستخدم القاعدة ومابقتش تمنع الإقفال بجلسة واي فاي', () => {
  const page = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'DailyRevenuePage.tsx'), 'utf8')
  assert.match(page, /blockingCloseOrders\(openOrders\)/)
  assert.match(page, /closeBlockMessage\(blockingOrders\)/)
  assert.equal(page.includes('جلسة واي فاي لسه شغالة'), false, 'لسه فيه منع إقفال بسبب جلسة واي فاي')
})
