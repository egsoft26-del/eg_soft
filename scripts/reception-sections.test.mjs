// شاشة الريسيبشن بقت تخدم أقسام محددة: صالة، تيك أواي، دليفري، أو أي تركيبة منهم.
// الاختبار بيغطي: تنضيف الاختيار الجاي من القاعدة، الاختيار في الشاشة، الفلتر اللي
// بيحدد الأوردرات اللي تظهر، والعمود والترحيل اللي بيخلّي الاختيار يتخزن.
// التشغيل: npm run test:reception-sections

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { allOrderSections, normalizeOrderSections, orderInSections, orderSectionLabel, sectionsLabel, toggleOrderSection } =
  await import('../src/renderer/src/lib/kdsSections.ts')

const orders = [
  { id: 'a', order_type: 'dine_in' },
  { id: 'b', order_type: 'takeaway' },
  { id: 'c', order_type: 'delivery' },
  { id: 'd', order_type: 'dine_in' },
]
const visibleIds = (sections) => orders.filter(order => orderInSections(order, sections)).map(order => order.id)

test('شاشة قديمة أو عمود فاضي = التلاتة أقسام، فمفيش محل بيتغير عليه لوحده', () => {
  assert.deepEqual(normalizeOrderSections(null), allOrderSections)
  assert.deepEqual(normalizeOrderSections(undefined), allOrderSections)
  assert.deepEqual(normalizeOrderSections([]), allOrderSections)
  assert.deepEqual(normalizeOrderSections(''), allOrderSections)
})

test('الاختيار بيتنضف: أقسام معروفة بس، من غير تكرار، وبترتيب ثابت', () => {
  assert.deepEqual(normalizeOrderSections(['delivery', 'dine_in']), ['dine_in', 'delivery'])
  assert.deepEqual(normalizeOrderSections(['takeaway', 'takeaway']), ['takeaway'])
  assert.deepEqual(normalizeOrderSections(['dine_in', 'vip', 7, null]), ['dine_in'])
  assert.deepEqual(normalizeOrderSections('delivery'), ['delivery'])
  assert.deepEqual(normalizeOrderSections(['vip']), allOrderSections)
})

test('الاختيار في الشاشة بيضيف ويشيل، ومابيرجعش قسم غريب', () => {
  assert.deepEqual(toggleOrderSection(['dine_in', 'takeaway', 'delivery'], 'takeaway'), ['dine_in', 'delivery'])
  assert.deepEqual(toggleOrderSection(['dine_in'], 'delivery'), ['dine_in', 'delivery'])
  assert.deepEqual(toggleOrderSection(['dine_in'], 'dine_in'), [])
})

test('شاشة الصالة لوحدها مابتشوفش تيك أواي ولا دليفري', () => {
  assert.deepEqual(visibleIds(normalizeOrderSections(['dine_in'])), ['a', 'd'])
})

test('شاشة التيك أواي والدليفري مابتشوفش الصالة', () => {
  assert.deepEqual(visibleIds(normalizeOrderSections(['takeaway', 'delivery'])), ['b', 'c'])
})

test('شاشة التلاتة بتشوف كل الأوردرات، وأوردر من غير نوع مابيظهرش لو الشاشة مش محددة', () => {
  assert.deepEqual(visibleIds(normalizeOrderSections(null)), ['a', 'b', 'c', 'd'])
  assert.equal(orderInSections({ order_type: null }, normalizeOrderSections(['dine_in'])), false)
  assert.equal(orderInSections({}, normalizeOrderSections(['dine_in'])), false)
})

test('أسماء الأقسام اللي بتظهر في الإدارة وفي عنوان الشاشة', () => {
  assert.equal(orderSectionLabel('dine_in'), 'صالة')
  assert.equal(orderSectionLabel('takeaway'), 'تيك أواي')
  assert.equal(orderSectionLabel('delivery'), 'دليفري')
  assert.equal(sectionsLabel(['dine_in', 'delivery']), 'صالة، دليفري')
})

test('العمود موجود في السكيما اللي الإصلاح الذاتي بيقرا منها، والتلاتة هي الافتراضي', () => {
  const schema = readFileSync(join(root, 'resources', 'backend', 'sql', '02-schema.sql'), 'utf8')
  const table = schema.match(/CREATE TABLE IF NOT EXISTS "public"\."kds_stations" \(([\s\S]*?)\n\);/)
  assert.ok(table, 'جدول kds_stations مش موجود في السكيما')
  assert.match(table[1], /"order_types" "text"\[\] DEFAULT ARRAY\['dine_in'::"text", 'takeaway'::"text", 'delivery'::"text"\] NOT NULL/)
  assert.match(table[1], /kds_stations_order_types_check/)
})

test('الترحيل موجود، آمن التكرار، ومسجل في قائمة ترحيلات البرنامج', () => {
  const migration = readFileSync(join(root, 'resources', 'backend', 'sql', '11-reception-sections.sql'), 'utf8')
  assert.match(migration, /add column if not exists order_types text\[\] not null/)
  assert.match(migration, /kds_stations_order_types_check/)
  assert.match(migration, /coalesce\(array_length\(order_types, 1\), 0\) >= 1/)
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  const list = backend.match(/const MIGRATIONS = \[([^\]]*)\]/)
  assert.ok(list, 'قائمة الترحيلات مش موجودة')
  assert.match(list[1], /'11-reception-sections\.sql'/)
  const repair = backend.match(/const REPAIR_MIGRATIONS = \[([^\]]*)\]/)
  assert.match(repair[1], /'11-reception-sections\.sql'/)
})
