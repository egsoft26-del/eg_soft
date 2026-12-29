// كل نداء للقاعدة المحلية لازم يكون له دالة متسجلة في ملفات SQL اللي بتتنفذ على أجهزة العملاء.
// السبب: sync_dining_tables وpush_menu كانوا بيتنادوا على قاعدة الجهاز ومش موجودين فيها،
// فكل نداء كان بيرجع 404 والزر كان بيبان كأنه مبيعملش حاجة.
// نداءات لوحة الموقع (syncRpc) مش داخلة هنا: دوالها عند اللوحة مش عند الجهاز.
// التشغيل: npm run test:local-rpc

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8')

const walk = (dir) => {
  const files = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files.push(...walk(path))
    else if (/\.(ts|tsx)$/.test(name)) files.push(path)
  }
  return files
}

// أسماء الدوال المتسجلة في ملفات الترحيل والسكيما (بالشكلين: بـquotes ومن غيرها).
const sqlFiles = readdirSync(join(root, 'resources', 'backend', 'sql')).filter(name => name.endsWith('.sql'))
const defined = new Set()
for (const file of sqlFiles) {
  const sql = read('resources', 'backend', 'sql', file)
  for (const match of sql.matchAll(/function\s+(?:"?public"?\.)?"?([a-z_0-9]+)"?\s*\(/gi)) defined.add(match[1].toLowerCase())
}

// النداءات على قاعدة الجهاز نفسها: supabase.rpc(...) و db.rpc(...) و db2.rpc(...).
const called = new Map()
for (const file of walk(join(root, 'src', 'renderer', 'src'))) {
  const code = readFileSync(file, 'utf8')
  for (const match of code.matchAll(/\b(?:supabase|db|db2)\s*\.\s*rpc\(\s*'([a-z_0-9]+)'/gi)) {
    const name = match[1].toLowerCase()
    if (!called.has(name)) called.set(name, file.replace(root + '/', ''))
  }
}

test('كل دالة بيناديها البرنامج على القاعدة المحلية موجودة في ملفات SQL', () => {
  const missing = [...called.entries()].filter(([name]) => !defined.has(name)).map(([name, file]) => name + ' (' + file + ')')
  assert.deepEqual(missing, [], 'دوال متسجلة في الكود ومش موجودة في SQL: ' + missing.join(', '))
})

test('إرجاع خامات الصنف متسجل في قائمة الترحيلات وفي الإصلاح الذاتي', () => {
  const backend = read('src', 'main', 'backend.ts')
  assert.match(backend, /const MIGRATIONS = \[[^\]]*'15-release-order-item-stock\.sql'/)
  assert.match(backend, /const REPAIR_MIGRATIONS = \[[^\]]*'15-release-order-item-stock\.sql'/)
})

test('دالة إرجاع الخامات بنفس الأسماء اللي الكود بيناديها بيها', () => {
  const sql = read('resources', 'backend', 'sql', '15-release-order-item-stock.sql')
  assert.match(sql, /function public\.release_order_item_stock\(\s*p_order_item_id uuid,\s*p_removed_qty numeric,\s*p_original_qty numeric\s*\)/i)
  // الإرجاع حركة مخزون، مش رقم في عمود رصيد.
  assert.match(sql, /movement_type, quantity_delta, reference_type, reference_id/i)
  assert.match(sql, /'return'/)
  // الخصم بيتقري من الحركات اللي على سطر الصنف نفسه.
  assert.match(sql, /reference_type in \('order_item_recipe', 'order_item_return'\)/i)
})
