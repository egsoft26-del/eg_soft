// قواعد إقفال يوم التشغيل: اللي بيمنع الإقفال أوردر صالة لسه مفتوح، أو أوردر دليفري
// استلمه الطيار ولسه مفتوح. التيك أواي وأي حاجة تانية مابتوقفش الإقفال، وجلسات
// الواي فاي وطلبات الإلغاء مابقوش يمنعوا (طلبات الإلغاء لسه بتتعرض للمراجعة).
// التشغيل: npm run test:day-close

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { AUTO_CLOSE_DISPOSITION, autoClosePatch, autoClosePayment, blockingCloseOrders, closeBlockMessage, orderBlocksDayClose, strandedCloseOrders } = await import('../src/renderer/src/lib/dayClose.ts')

const hall = { id: 'h', order_type: 'dine_in', status: 'open', delivery_driver_received: false }
const takeaway = { id: 't', order_type: 'takeaway', status: 'open', delivery_driver_received: false }
const deliveryOut = { id: 'd1', order_type: 'delivery', status: 'open', delivery_driver_received: false }
const deliveryTaken = { id: 'd2', order_type: 'delivery', status: 'open', delivery_driver_received: true }
const paidHall = { id: 'ph', order_type: 'dine_in', status: 'paid', delivery_driver_received: false }
const cancelledTaken = { id: 'cd', order_type: 'delivery', status: 'cancelled', delivery_driver_received: true }

test('أوردر الصالة المفتوح بيمنع الإقفال', () => {
  assert.equal(orderBlocksDayClose(hall), true)
})

test('التيك أواي المفتوح مابيمنعش الإقفال أبدًا', () => {
  assert.equal(orderBlocksDayClose(takeaway), false)
})

test('الدليفري بيمنع بس لو الطيار استلمه', () => {
  assert.equal(orderBlocksDayClose(deliveryOut), false)
  assert.equal(orderBlocksDayClose(deliveryTaken), true)
})

test('المدفوع والملغي مابيمنعوش حتى لو صالة أو دليفري مستلم', () => {
  assert.equal(orderBlocksDayClose(paidHall), false)
  assert.equal(orderBlocksDayClose(cancelledTaken), false)
})

test('قائمة الواقفين في طريق الإقفال فيها الصالة والدليفري المستلم بس', () => {
  const blocking = blockingCloseOrders([hall, takeaway, deliveryOut, deliveryTaken, paidHall, cancelledTaken])
  assert.deepEqual(blocking.map(order => order.id), ['h', 'd2'])
})

test('الرسالة بتسمّي اللي واقف في الطريق', () => {
  assert.equal(closeBlockMessage([hall, deliveryTaken]), 'مينفعش تقفل اليوم؛ فيه 1 أوردر صالة لسه مفتوح، و1 أوردر دليفري استلمه الطيار ولسه مفتوح. اقفلهم من القائمة اللي تحت.')
  assert.deepEqual(blockingCloseOrders([takeaway]), [])
  assert.match(closeBlockMessage([hall]), /1 أوردر صالة لسه مفتوح/)
})

test('قاعدة البيانات فيها نفس القاعدة: صالة أو دليفري مستلم بس', () => {
  for (const file of ['resources/backend/sql/02-schema.sql', 'resources/backend/sql/13-close-day-blockers.sql']) {
    const sql = readFileSync(join(root, file), 'utf8')
    const fn = sql.match(/FUNCTION "public"\."close_business_day_unchecked"[\s\S]*?\n\$\$;/)
    assert.ok(fn, 'دالة إقفال اليوم مش موجودة في ' + file)
    assert.match(fn[0], /and \(order_type = 'dine_in' or \(order_type = 'delivery' and delivery_driver_received is true\)\)/, 'شرط الإقفال مش مطابق في ' + file)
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

test('الأوردرات اللي بتتقفل مع اليوم هي بالظبط اللي القاعدة بتسيبها مفتوحة', () => {
  const stranded = strandedCloseOrders([hall, takeaway, deliveryOut, deliveryTaken, paidHall, cancelledTaken])
  assert.deepEqual(stranded.map(order => order.id), ['t', 'd1'])
})

test('الإقفال مع اليوم: ملغي بعلامة واضحة، أو مدفوع بقيمته', () => {
  assert.deepEqual(autoClosePatch('cancelled', 55), { status: 'cancelled', cancel_reason: 'إقفال يوم التشغيل' })
  assert.deepEqual(autoClosePatch('paid', 55), { status: 'paid', paid_amount: 55 })
  assert.equal(autoClosePatch('paid', 'غير رقم').paid_amount, 0)
})

test('المدفوع بياخد سداد مسجل، والملغي والفاضي مابياخدوش', () => {
  assert.deepEqual(autoClosePayment('paid', 42.5, 'o-1'), { order_id: 'o-1', payment_method: 'cash', amount: 42.5, notes: 'إقفال يوم التشغيل' })
  assert.equal(autoClosePayment('paid', 0, 'o-1'), null)
  assert.equal(autoClosePayment('cancelled', 42.5, 'o-1'), null)
})

test('الاختيار الحالي واحد من الاتنين، والتقرير بيسجله مع العدد', () => {
  assert.ok(AUTO_CLOSE_DISPOSITION === 'paid' || AUTO_CLOSE_DISPOSITION === 'cancelled')
  const page = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'DailyRevenuePage.tsx'), 'utf8')
  assert.match(page, /auto_closed_orders: autoClosed/)
  assert.match(page, /strandedCloseOrders\(openOrders\)/)
  assert.match(page, /autoClosePayment\(AUTO_CLOSE_DISPOSITION/)
  // المدفوع لازم ياخد إجمالي كل أوردر، مش صفر
  assert.match(page, /autoClosePatch\(AUTO_CLOSE_DISPOSITION, Number\(order\.total \|\| 0\)\)/)
})
