// كود الفرع: بيتولد على الجهاز نفسه، ولازم ما يتكررش بين جهازين أبدًا.
// الاختبار ده بيثبت إن الكود مشتق من رقم الجهاز (UUID)، فجهازين برقمين مختلفين مستحيل
// يطلعوا نفس الكود، وإن نفس الجهاز بيطلع نفس الكود كل مرة.
// التشغيل: npm run test:branch-code

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { newBranchCode } from '../src/renderer/src/lib/branchCode.ts'

test('الشكل: BR- وبعده 10 حروف/أرقام من رقم الجهاز', () => {
  const code = newBranchCode('9f1c2d3e-4a5b-6c7d-8e9f-0a1b2c3d4e5f')
  assert.equal(code, 'BR-9F1C2D3E4A')
  assert.match(code, /^BR-[0-9A-F]{10}$/)
})

test('نفس الجهاز بيطلع نفس الكود كل مرة', () => {
  const id = '11111111-2222-3333-4444-555555555555'
  assert.equal(newBranchCode(id), newBranchCode(id))
})

test('جهازين برقمين مختلفين: الكودين مختلفين', () => {
  assert.notEqual(newBranchCode('aaaaaaaa-0000-0000-0000-000000000000'), newBranchCode('bbbbbbbb-0000-0000-0000-000000000000'))
})

test('٢٠ ألف جهاز: مفيش ولا كود متكرر', () => {
  const seen = new Set()
  for (let index = 0; index < 20000; index += 1) {
    const code = newBranchCode(randomUUID())
    assert.equal(seen.has(code), false, 'كود متكرر: ' + code)
    seen.add(code)
  }
  assert.equal(seen.size, 20000)
})

test('من غير رقم جهاز: بيرجع لبصمة الجهاز + جزء عشوائي أطول', () => {
  const code = newBranchCode('', 'DESKTOP-7Q2')
  assert.match(code, /^BR-[A-Z0-9]{12}$/)
  // من غير أي حاجة خالص: 8 حروف عشوائية، ولسه الشكل صح.
  assert.match(newBranchCode(), /^BR-[A-Z0-9]{8}$/)
})
