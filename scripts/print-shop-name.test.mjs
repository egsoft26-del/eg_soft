// اسم المطعم على الأوراق اللي بتتطبع: كل ورقة بتطلع باسم المطعم المسجل في الأبلكيشن،
// مش باسم البرنامج. مصدر الاسم واحد (صف المطعم في قاعدة البيانات)، زي الفاتورة بالظبط.
// التشغيل: npm run test:print-shop-name

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8')

const { printHeaderName } = await import('../src/renderer/src/lib/restaurantName.ts')

const inventoryPage = read('src/renderer/src/pages/InventoryManagementPage.tsx')
const revenuePage = read('src/renderer/src/pages/DailyRevenuePage.tsx')
const employeesPage = read('src/renderer/src/pages/EmployeesManagementPage.tsx')
const receiptPrinter = read('src/renderer/src/pages/receiptPrinter.ts')
const styles = read('src/renderer/src/styles.css')

test('اسم المطعم المسجل هو اللي بيتكتب في الهيدر', () => {
  assert.equal(printHeaderName('مطعم الأصيل'), 'مطعم الأصيل')
  assert.equal(printHeaderName('  مطعم الأصيل  '), 'مطعم الأصيل')
})

test('لو الاسم لسه مش متسجل بنرجع اسم البرنامج بدل هيدر فاضي', () => {
  for (const value of ['', '   ', null, undefined]) assert.equal(printHeaderName(value), 'EG SOFT')
})

test('كشوف المخزن كلها (أصناف، طلبيات، نواقص، حركة، هالك، جرد) باسم المطعم', () => {
  assert.match(inventoryPage, /import \{ printHeaderName \} from '\.\.\/lib\/restaurantName'/)
  assert.match(inventoryPage, /<h1>\{printHeaderName\(restaurantName\)\} - إدارة المخزن<\/h1>/)
  assert.match(inventoryPage, /<title>\$\{printHeaderName\(restaurantName\)\} - إدارة المخزن<\/title>/)
  assert.ok(!/EG SOFT - إدارة المخزن/.test(inventoryPage), 'اسم البرنامج لسه مكتوب في كشف المخزن')
})

test('اسم المطعم في كشف المخزن بييجي من نفس صف المطعم اللي الفاتورة بتقراه', () => {
  assert.match(inventoryPage, /from\('restaurants'\)\.select\('id,name'\)/)
  assert.match(inventoryPage, /setRestaurantName\(String\(restaurant\.data\.name \|\| ''\)\)/)
})

test('ورقة تحضير المطبخ باسم المطعم مش باسم البرنامج', () => {
  assert.match(receiptPrinter, /const shopName = printHeaderName\(/)
  assert.match(receiptPrinter, /<strong>\$\{esc\(shopName\)\}<\/strong>/)
  assert.ok(!/<strong>EGSOFT<\/strong>/.test(receiptPrinter), 'اسم البرنامج لسه في ورقة التحضير')
})

test('تقرير الأوردرات اللي بيتطبع من الشاشة بيطلع باسم المطعم', () => {
  assert.match(revenuePage, /<h1 className="print-shop-name">\{printHeaderName\(restaurantName\)\}<\/h1>/)
  assert.match(styles, /\.history-print-area \.print-shop-name\{display:block/)
})

test('سجل حضور الموظف لما بيتطبع بيطلع باسم المطعم', () => {
  assert.match(employeesPage, /<h1 className="print-shop-name">\{printHeaderName\(restaurantName\)\}<\/h1>/)
  assert.match(styles, /\.employee-attendance-month-report \.print-shop-name\{display:block/)
})

test('اسم المطعم مخفي على الشاشة وبيظهر في الطباعة بس', () => {
  assert.match(styles, /\.print-shop-name\{display:none\}/)
})

test('تقرير إقفال اليوم لسه زي ما هو (صاحب المحل قال إنه تمام)', () => {
  assert.match(revenuePage, /escapeHtml\(restaurantName \|\| 'EG SOFT'\) \+ ' \| EG SOFT<\/h1><h2 style="text-align:center">تقرير إقفال يوم التشغيل '/)
})
