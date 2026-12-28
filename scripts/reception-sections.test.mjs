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

const { allOrderSections, compareReceptionOrders, normalizeOrderSections, orderAllSectionsDone, orderFinishedAt, orderHasFinishedSection, orderInSections, orderSectionLabel, orderSectionStates, sectionStateLabel, sectionsLabel, toggleOrderSection } =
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

// ---- الأوردر متعدد الأقسام: خلص في المطبخ ولسه في البار ----
const names = { 'p-kitchen': 'المطبخ', 'p-bar': 'البار' }
const item = (partition, status, readyAt = null, deliveredAt = null) => ({ kds_partition_id: partition, kds_status: status, kds_ready_at: readyAt, kds_delivered_at: deliveredAt })
const at = (seconds) => new Date(Date.UTC(2026, 11, 28, 10, 0, seconds)).toISOString()

test('كل قسم واخد حالته لوحده: المطبخ خلص والبار لسه', () => {
  const sections = orderSectionStates([
    item('p-kitchen', 'delivered', at(10), at(20)),
    item('p-bar', 'preparing'),
  ], names)
  assert.deepEqual(sections.map(section => [section.name, section.state, sectionStateLabel(section.state)]), [
    ['المطبخ', 'done', 'خلص'],
    ['البار', 'pending', 'لسه'],
  ])
  assert.equal(orderHasFinishedSection(sections), true)
  assert.equal(orderAllSectionsDone(sections), false)
})

test('البار خلص والمطبخ لسه: الأوردر بيظهر برضه', () => {
  const sections = orderSectionStates([
    item('p-kitchen', 'preparing'),
    item('p-bar', 'delivered', at(30), at(40)),
  ], names)
  assert.equal(orderHasFinishedSection(sections), true)
  assert.equal(orderAllSectionsDone(sections), false)
})

test('قسم جاهز ولسه ما سلّمش مش «خلص»: لسه بيستنى تسليمه', () => {
  const sections = orderSectionStates([item('p-kitchen', 'ready', at(50))], names)
  assert.equal(sections[0].state, 'ready')
  assert.equal(sectionStateLabel('ready'), 'جاهز')
  assert.equal(orderHasFinishedSection(sections), false)
})

test('أوردر لسه في أول قسمينه مايظهرش على الريسيبشن', () => {
  const sections = orderSectionStates([item('p-kitchen', 'pending'), item('p-bar', 'preparing')], names)
  assert.equal(orderHasFinishedSection(sections), false)
})

test('أوردر من غير أقسام (أصناف مش مربوطة) بيتعامل كأنه خلص، فمايفضلش عالق', () => {
  assert.equal(orderHasFinishedSection([]), true)
  assert.equal(orderAllSectionsDone([]), true)
})

test('وقت خلاص الأوردر = آخر قسم خلص، ولو مفيش وقت مسجل نرجع وقت الإنشاء', () => {
  const sections = orderSectionStates([
    item('p-kitchen', 'delivered', at(10), at(20)),
    item('p-bar', 'delivered', at(60), at(70)),
  ], names)
  assert.equal(orderFinishedAt(sections, at(0)), Date.parse(at(70)))
  assert.equal(orderFinishedAt(orderSectionStates([item('p-kitchen', 'delivered')], names), at(5)), Date.parse(at(5)))
})

test('الترتيب: اللي خلص في كل أقسامه فوق، الأقدم خلاصًا الأول، والباقي بترتيب وصوله', () => {
  const orders = [
    { id: 'partial-old', created_at: at(1), isFullyPrepared: false, completedAt: 0 },
    { id: 'done-late', created_at: at(2), isFullyPrepared: true, completedAt: Date.parse(at(90)) },
    { id: 'done-early', created_at: at(3), isFullyPrepared: true, completedAt: Date.parse(at(30)) },
    { id: 'partial-new', created_at: at(4), isFullyPrepared: false, completedAt: 0 },
  ]
  assert.deepEqual([...orders].sort(compareReceptionOrders).map(order => order.id),
    ['done-early', 'done-late', 'partial-old', 'partial-new'])
})

test('الشاشة بتفلتر على الأقسام اللي بتخدمها قبل الترتيب', () => {
  const sections = normalizeOrderSections(['takeaway', 'delivery'])
  const all = [
    { id: 'hall', order_type: 'dine_in', created_at: at(1), isFullyPrepared: true, completedAt: Date.parse(at(20)) },
    { id: 'takeaway', order_type: 'takeaway', created_at: at(2), isFullyPrepared: true, completedAt: Date.parse(at(40)) },
  ]
  assert.deepEqual(all.filter(order => orderInSections(order, sections)).sort(compareReceptionOrders).map(order => order.id), ['takeaway'])
})

test('حذف شاشة: بيتأكد الأول، ومحتاج صلاحية، وبيحذف الشاشة نفسها بس', () => {
  const page = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'KdsManagementPage.tsx'), 'utf8')
  // التأكيد بقى جوه البرنامج (مش صندوق من ويندوز) عشان الكتابة ما تتكسرش بعده.
  assert.match(page, /await askConfirm\(/, 'لازم تأكيد قبل الحذف')
  assert.match(page, /canOpen\('kds\.manage'\)/, 'الحذف محتاج صلاحية إدارة الشاشات')
  assert.match(page, /from\('kds_stations'\)\.delete\(\)\.eq\('id', station\.id\)/, 'الحذف بيتم على صف الشاشة نفسه')
  // مفيش أي حذف بيلمس الأوردرات أو الطابعات
  assert.equal(/\.from\('orders'\)\.delete|from\('printers'\)\.delete/.test(page), false, 'الحذف مايلمسش الأوردرات أو الطابعات')
})
