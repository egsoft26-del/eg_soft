// حساب دفعة التحضير قبل أي كتابة على القاعدة.
// التشغيل: npm run test:prepared-items

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const { stockQuantity, previewBatch, describeRecipe, roundQuantity } =
  await import('../src/renderer/src/lib/preparedItems.ts')

const items = [
  { id: 'milk', name: 'لبن', base_unit: 'كيلو', quantity: 10 },
  { id: 'cream', name: 'كريمة', base_unit: 'كيلو', quantity: 0.5 },
  { id: 'sauce', name: 'صوص أبيض', base_unit: 'كيلو', quantity: 0 },
  { id: 'flour', name: 'دقيق', base_unit: 'جرام', quantity: 2000 },
]

const sauceRecipe = { output_quantity: 6 }
const sauceLines = [
  { inventory_item_id: 'milk', quantity: 3, unit: 'كيلو' },
  { inventory_item_id: 'cream', quantity: 1, unit: 'كيلو' },
]

test('تحويل الوحدات زي ما الدالة على القاعدة بتحوّل', () => {
  assert.equal(stockQuantity(3000, 'جرام', 'كيلو'), 3)
  assert.equal(stockQuantity(2, 'كيلو', 'جرام'), 2000)
  assert.equal(stockQuantity(500, 'مل', 'لتر'), 0.5)
  assert.equal(stockQuantity(1.5, 'لتر', 'مل'), 1500)
  assert.equal(stockQuantity(4, 'كيلو', 'كيلو'), 4)
  assert.equal(stockQuantity(4, 'قطعة', 'كيلو'), null)
})

test('الوصفة 3 كيلو لبن + 1 كيلو كريمة = 6 كيلو صوص', () => {
  const preview = previewBatch(sauceRecipe, sauceLines, 1, items)
  assert.equal(preview.outputQuantity, 6)
  assert.deepEqual(preview.inputs.map(line => [line.name, line.required]), [['لبن', 3], ['كريمة', 1]])
  assert.deepEqual(preview.problems, [])
  // الكريمة رصيدها نص كيلو، فالدفعة مش جاهزة.
  assert.equal(preview.canPrepare, false)
  assert.equal(preview.inputs.find(line => line.name === 'كريمة')?.short, true)
})

test('الخامة بالجرام بتتحول لوحدة المخزن قبل المقارنة بالرصيد', () => {
  const recipe = { output_quantity: 1 }
  const lines = [{ inventory_item_id: 'flour', quantity: 500, unit: 'جرام' }]
  const preview = previewBatch(recipe, lines, 2, items)
  assert.equal(preview.inputs[0].required, 1000)
  assert.equal(preview.inputs[0].unit, 'جرام')
  assert.equal(preview.canPrepare, true)
})

test('الدفعتين بيضاعفوا الخامات والناتج', () => {
  const stock = items.map(item => item.id === 'cream' ? { ...item, quantity: 4 } : item)
  const preview = previewBatch(sauceRecipe, sauceLines, 2, stock)
  assert.equal(preview.outputQuantity, 12)
  assert.deepEqual(preview.inputs.map(line => line.required), [6, 2])
  assert.equal(preview.canPrepare, true)
})

test('عدد دفعات صفر أو وحدة مش متوافقة بيمنعوا التحضير', () => {
  const zero = previewBatch(sauceRecipe, sauceLines, 0, items)
  assert.equal(zero.canPrepare, false)
  assert.match(zero.problems.join(' '), /أكبر من صفر/)

  const wrongUnit = previewBatch(sauceRecipe, [{ inventory_item_id: 'milk', quantity: 3, unit: 'قطعة' }], 1, items)
  assert.equal(wrongUnit.canPrepare, false)
  assert.match(wrongUnit.problems.join(' '), /مش متوافقة/)
})

test('ملخص الوصفة بيتقرأ بالكلام', () => {
  assert.equal(describeRecipe(sauceLines, items, 6, 'كيلو'), '3 كيلو لبن + 1 كيلو كريمة = 6 كيلو')
})

test('تقريب الكميات لـ3 خانات زي عمود المخزن', () => {
  assert.equal(roundQuantity(0.3333333), 0.333)
  assert.equal(roundQuantity(2.0005), 2.001)
})
