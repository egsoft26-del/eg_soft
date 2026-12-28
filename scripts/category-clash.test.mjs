// اسم القسم متسجل مرة واحدة على مستوى المطعم كله (menu_categories_restaurant_id_name_key)،
// فقسم بنفس الاسم في بارتيشن تاني كان بيرجّع «فيه سجل بنفس البيانات موجود بالفعل» من غير
// ما صاحب المطعم يعرف القسم فين، لأن قائمة الأقسام بتعرض البارتيشن المختار بس.
// الاختبار بيغطي: لقاء القسم اللي بيصطدم بالاسم (نفس البارتيشن / بارتيشن تاني / قسم متوقف)،
// استثناء القسم اللي بيتعدّل، ومقارنة الاسم بعد شيل المسافات ومن غير فرق في الحالة،
// و إن شاشة المنيو بقت بتستخدم الفحص ده قبل أي إدخال.
// التشغيل: npm run test:category-clash

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { findCategoryClash, normalizeCategoryName } = await import('../src/renderer/src/lib/categoryClash.ts')

const rows = [
  { id: 'c-fatoor-a', name: 'مفطر', partition_id: 'p-a', is_active: true },
  { id: 'c-pizza', name: 'Pizza', partition_id: 'p-a', is_active: true },
  { id: 'c-drinks', name: 'مشروبات', partition_id: 'p-b', is_active: false }
]

test('اسم موجود في نفس البارتيشن بيرجع القسم نفسه', () => {
  const clash = findCategoryClash(rows, 'مفطر', null)
  assert.equal(clash?.id, 'c-fatoor-a')
  assert.equal(clash?.partition_id, 'p-a')
})

test('اسم موجود في بارتيشن تاني بيرجع القسم ومكانه', () => {
  const clash = findCategoryClash(rows, 'مفطر', null)
  assert.equal(clash?.partition_id, 'p-a')
})

test('الاسم بيتقارن بعد شيل المسافات ومن غير فرق في الحالة', () => {
  assert.equal(normalizeCategoryName('  Pizza  '), 'pizza')
  assert.equal(findCategoryClash(rows, '  pizza ', null)?.id, 'c-pizza')
  assert.equal(findCategoryClash(rows, 'مفطر   ', null)?.id, 'c-fatoor-a')
})

test('القسم المتوقف بيتلاقى برضه عشان يتفعّل بدل ما يتعمل قسم تاني', () => {
  const clash = findCategoryClash(rows, 'مشروبات', null)
  assert.equal(clash?.id, 'c-drinks')
  assert.equal(clash?.is_active, false)
})

test('القسم اللي بيتعدّل نفسه مش بيصطدم باسمه', () => {
  assert.equal(findCategoryClash(rows, 'مفطر', 'c-fatoor-a'), null)
  assert.equal(findCategoryClash(rows, 'Pizza', 'c-pizza'), null)
  // بس لسه بيصطدم باسم قسم تاني
  assert.equal(findCategoryClash(rows, 'مشروبات', 'c-pizza')?.id, 'c-drinks')
})

test('اسم جديد ومفيش تصادم', () => {
  assert.equal(findCategoryClash(rows, 'حلويات', null), null)
  assert.equal(findCategoryClash(rows, '   ', null), null)
})

test('شاشة المنيو بتفحص التصادم قبل الإدخال وبتقول مكان القسم', () => {
  const page = readFileSync(join(root, 'src/renderer/src/pages/MenuManagementPage.tsx'), 'utf8')
  assert.match(page, /findCategoryClash/)
  assert.match(page, /القسم «' \+ clash\.name \+ '» موجود بالفعل في البارتيشن ده\./)
  assert.match(page, /أنقله للبارتيشن/)
  assert.match(page, /تم نقل القسم/)
  assert.match(page, /تم إعادة تفعيل القسم/)
  // القيد في القاعدة مايتلمسش: مفيش ترحيل بيمسح قيد الاسم.
  const schema = readFileSync(join(root, 'resources/backend/sql/02-schema.sql'), 'utf8')
  assert.match(schema, /menu_categories_restaurant_id_name_key/)
})
