// قسم الصنف بيتعرف من المنيو (المنتج ← القسم ← البارتشن) عشان شاشة القسم تشتغل لوحدها
// من غير أي طابعة، وتشوف أصنافها حتى لو القسم المسجل عليها وقت الأوردر فاضي أو قديم
// (شاشة قديمة، أوردر اتفتح قبل ما القسم يتظبط، أصناف اتنقلت لقسم تاني، أو جهاز فرعي).
// التشغيل: npm run test:sections-from-menu

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { buildProductSections, countItemsInSection, countItemsPerSection, itemsForSection, resolveItemSection } =
  await import('../src/renderer/src/lib/kdsSections.ts')

const categories = [
  { id: 'c-food', partition_id: 'p-kitchen' },
  { id: 'c-drinks', partition_id: 'p-bar' },
  { id: 'c-empty', partition_id: null },
]
const products = [
  { id: 'pr-burger', category_id: 'c-food' },
  { id: 'pr-cola', category_id: 'c-drinks' },
  { id: 'pr-juice', category_id: 'c-drinks' },
  { id: 'pr-lost', category_id: 'c-gone' },
  { id: 'pr-nocat', category_id: null },
]

const sections = buildProductSections(products, categories)

test('قسم الصنف من المنيو: المنتج ← القسم ← البارتشن', () => {
  assert.equal(sections.get('pr-burger'), 'p-kitchen')
  assert.equal(sections.get('pr-cola'), 'p-bar')
  // صنف قسمه مش موجود أو من غير قسم مالوش قسم من المنيو
  assert.equal(sections.get('pr-lost'), undefined)
  assert.equal(sections.get('pr-nocat'), undefined)
})

test('صنف من غير قسم مسجل بياخد قسمه من المنيو: ده اللي بيخلي شاشة البار تعرض أصنافها', () => {
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: null, kds_status: 'pending' }, sections), 'p-bar')
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: null, kds_status: 'preparing' }, sections), 'p-bar')
  assert.equal(resolveItemSection({ product_id: 'pr-cola' }, sections), 'p-bar')
})

test('قسم مسجل صح بيفضل زي ما هو', () => {
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-bar', kds_status: 'preparing' }, sections), 'p-bar')
})

test('الصنف اللي لسه ما بدأش بيتحرك مع المنيو لو قسمه اتغيّر', () => {
  // اتنقل في المنيو من المطبخ للبار ولسه ما بدأش: يمشي مع المنيو
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-kitchen', kds_status: 'pending' }, sections), 'p-bar')
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-kitchen' }, sections), 'p-bar')
})

test('الصنف اللي بدأ تحضير بيفضل على قسمه عشان مايتنقلش وهو بيتعمل', () => {
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-kitchen', kds_status: 'preparing' }, sections), 'p-kitchen')
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-kitchen', kds_status: 'ready' }, sections), 'p-kitchen')
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-kitchen', kds_status: 'delivered' }, sections), 'p-kitchen')
})

test('المنيو مش مقروء أو الصنف اتشال: بنرجع للقسم المسجل، والشاشة مش بتقف', () => {
  const empty = buildProductSections([], [])
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: 'p-bar' }, empty), 'p-bar')
  assert.equal(resolveItemSection({ product_id: 'pr-cola', kds_partition_id: null }, empty), null)
  assert.equal(resolveItemSection({ product_id: 'pr-lost', kds_partition_id: 'p-bar' }, sections), 'p-bar')
  assert.equal(resolveItemSection({ product_id: 'pr-lost', kds_partition_id: null }, sections), null)
  assert.equal(resolveItemSection({}, sections), null)
})

test('أصناف الشاشة: قسمها هو قسم الشاشة ولسه ما اتسلمتش', () => {
  const items = [
    { id: 'i1', product_id: 'pr-cola', kds_partition_id: null, kds_status: 'pending' },
    { id: 'i2', product_id: 'pr-juice', kds_partition_id: 'p-bar', kds_status: 'preparing' },
    { id: 'i3', product_id: 'pr-cola', kds_partition_id: 'p-bar', kds_status: 'delivered' },
    { id: 'i4', product_id: 'pr-burger', kds_partition_id: 'p-kitchen', kds_status: 'pending' },
  ]
  assert.deepEqual(itemsForSection(items, 'p-bar', sections).map(item => item.id), ['i1', 'i2'])
  assert.deepEqual(itemsForSection(items, 'p-kitchen', sections).map(item => item.id), ['i4'])
  // شاشة من غير قسم مابتاخدش أصناف خالص
  assert.deepEqual(itemsForSection(items, '', sections), [])
})

test('عدد أصناف المنيو على القسم: بيتقال على الشاشة الفاضية وجنب القسم في الإدارة', () => {
  assert.equal(countItemsInSection(sections, 'p-bar'), 2)
  assert.equal(countItemsInSection(sections, 'p-kitchen'), 1)
  assert.equal(countItemsInSection(sections, 'p-none'), 0)
  assert.equal(countItemsInSection(sections, ''), 0)
  assert.deepEqual(countItemsPerSection(sections), { 'p-kitchen': 1, 'p-bar': 2 })
})

// ---- الشاشة نفسها: من غير طابعة، وبتصلّح القسم المسجل على الأصناف اللي لسه ما بدأتش ----
const screen = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'KdsScreenPage.tsx'), 'utf8')
const management = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'KdsManagementPage.tsx'), 'utf8')

test('شاشة القسم بتقرا المنيو عشان تعرف أصنافها، ومابتقراش الطابعات خالص', () => {
  assert.match(screen, /buildProductSections/)
  assert.match(screen, /itemsForSection/)
  assert.match(screen, /from\('products'\)\.select\('id,category_id'\)/)
  assert.match(screen, /from\('menu_categories'\)\.select\('id,partition_id'\)/)
  assert.equal(/from\('printers'\)/.test(screen), false, 'شاشة القسم مالهاش دعوة بالطابعات')
})

test('الصنف اللي قسمه في المنيو غير المسجل بيتصلح في القاعدة قبل ما يبدأ، والتسليم بالمعرفات', () => {
  assert.match(screen, /update\(\{ kds_partition_id: currentStation\.partition_id \}\)/)
  assert.match(screen, /\.eq\('kds_status', 'pending'\)/)
  assert.match(screen, /const itemIds = items\.filter\(item => item\.order_id === orderId/)
  assert.match(screen, /\.in\('id', itemIds\)/)
})

test('الشاشة الفاضية بتقول سببها: القسم فيه كام صنف، أو مفيش يوم تشغيل', () => {
  assert.match(screen, /مفيش أصناف في المنيو على القسم ده/)
  assert.match(screen, /sectionItemCount/)
  assert.match(screen, /مفيش يوم تشغيل مفتوح/)
})

test('الشاشة القديمة ينفع يتغير قسمها من غير ما تتمسح وتتعمل تاني', () => {
  assert.match(management, /stationPartitionDrafts/)
  assert.match(management, /partition_id: chosenPartition/)
  assert.match(management, /القسم ده مفيهوش أصناف في المنيو/)
})
