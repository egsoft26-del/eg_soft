// نسب الخدمة والضريبة: القاعدة الأعلى أولوية هي اللي بتحكم، والقاعدة المقفولة معناها صفر
// ومابننزلش لقاعدة أقل أولوية. نفس الحساب بيستخدمه رفع المنيو (النسبة اللي الموقع بيشوفها)
// وحفظ طلب الطاولة في الكاشير، فأي فرق بينهم معناه العميل شاف رقم والكاشير حاسب رقم تاني.
// التشغيل: npm run test:charge-rates

import { test } from 'node:test'
import assert from 'node:assert/strict'

const { lineCharge, resolveChargeRate } = await import('../src/renderer/src/lib/chargeRates.ts')

const target = { productId: 'p1', categoryId: 'c1', partitionId: 'k1', orderType: 'dine_in' }
const rule = (over) => ({ charge_type: 'service', scope_type: 'all', scope_id: null, order_type: null, is_enabled: true, rate: 0, ...over })

test('قاعدة الصنف بتغلب قاعدة القسم والبارتشن والكل', () => {
  const rules = [
    rule({ scope_type: 'all', rate: 5 }),
    rule({ scope_type: 'partition', scope_id: 'k1', rate: 7 }),
    rule({ scope_type: 'category', scope_id: 'c1', rate: 8 }),
    rule({ scope_type: 'product', scope_id: 'p1', rate: 10 }),
  ]
  assert.equal(resolveChargeRate(rules, target, 'service'), 10)
})

test('القسم بيغلب البارتشن لما مفيش قاعدة على الصنف', () => {
  const rules = [
    rule({ scope_type: 'partition', scope_id: 'k1', rate: 7 }),
    rule({ scope_type: 'category', scope_id: 'c1', rate: 8 }),
  ]
  assert.equal(resolveChargeRate(rules, target, 'service'), 8)
})

test('قاعدة نوع الطلب بتتطبق على الصالة بس', () => {
  const rules = [rule({ scope_type: 'order_type', order_type: 'dine_in', rate: 12 })]
  assert.equal(resolveChargeRate(rules, target, 'service'), 12)
  assert.equal(resolveChargeRate(rules, { ...target, orderType: 'takeaway' }, 'service'), 0)
})

test('قاعدة مقفولة معناها صفر، مش إننا ننزل لقاعدة أقل أولوية', () => {
  const rules = [
    rule({ scope_type: 'all', rate: 5 }),
    rule({ scope_type: 'product', scope_id: 'p1', rate: 10, is_enabled: false }),
  ]
  assert.equal(resolveChargeRate(rules, target, 'service'), 0)
})

test('قاعدة الضريبة مش بتتحسب على الخدمة، ومفيش قواعد معناها صفر', () => {
  const rules = [rule({ charge_type: 'tax', scope_type: 'all', rate: 14 })]
  assert.equal(resolveChargeRate(rules, target, 'service'), 0)
  assert.equal(resolveChargeRate(rules, target, 'tax'), 14)
  assert.equal(resolveChargeRate([], target, 'tax'), 0)
})

test('مبلغ الخدمة بيتقرب لكل سطر زي السيرفر', () => {
  assert.equal(lineCharge(60, 14), 8.4)
  assert.equal(lineCharge(33.33, 10), 3.33)
  assert.equal(lineCharge(25, 0), 0)
})
