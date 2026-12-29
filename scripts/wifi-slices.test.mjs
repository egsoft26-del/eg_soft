// حساب خدمة الواي فاي: الشرائح بتيجي من إعدادات المنيو، والسعر بيتحسب على الدقايق
// المستخدمة جوه كل شريحة، والسطور بتتسجل كأصناف عادية في الأوردر.
// التشغيل: npm run test:wifi-slices

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const {
  wifiSlices,
  wifiLines,
  wifiElapsedMinutes,
  recalcWifiLinesForOrder,
  startWifiSession,
  closeWifiForOrder
} = await import('../src/renderer/src/lib/wifiSlices.ts')

const MINUTE = 60 * 1000
const start = new Date('2026-12-28T20:00:00.000Z').getTime()
const at = (minutes) => start + minutes * MINUTE

// شريحة أولى مجانية 0–60، وشريحة تانية 60–120 بـ 60 جنيه (يعني جنيه للدقيقة).
const twoSlices = [
  { id: 't1', from_minute: 0, to_minute: 60, price: 0, is_free: true, sort_order: 0 },
  { id: 't2', from_minute: 60, to_minute: 120, price: 60, is_free: false, sort_order: 1 }
]

const session = (overrides = {}) => ({
  id: 'session-1',
  order_id: 'order-1',
  table_id: 'table-1',
  started_at: new Date(start).toISOString(),
  ended_at: null,
  status: 'running',
  billing_scope: 'table',
  device_count: 1,
  price_snapshot: twoSlices,
  ...overrides
})

test('الشرائح بتتقرا من إعدادات المنيو، وسعر الدقيقة = سعر الشريحة ÷ دقايقها', () => {
  const slices = wifiSlices(twoSlices, 'paid')
  assert.equal(slices.length, 2)
  assert.equal(slices[0].fromMinute, 0)
  assert.equal(slices[0].toMinute, 60)
  assert.equal(slices[0].perMinute, 0)
  assert.equal(slices[1].fromMinute, 60)
  assert.equal(slices[1].perMinute, 1)
})

test('سعر الشريحة بيتوزع على دقايقها: 60 جنيه على 60 دقيقة = 2 دقيقة بـ 2 جنيه و30 دقيقة بـ 30', () => {
  const slices = wifiSlices([{ from_minute: 0, to_minute: 60, price: 60, is_free: false }], 'paid')
  assert.equal(slices[0].perMinute, 1)
  const two = wifiLines(session({ price_snapshot: null }), slices, at(2), '08:00 م')
  assert.equal(two[0].minutes, 2)
  assert.equal(two[0].amount, 2)
  const thirty = wifiLines(session({ price_snapshot: null }), slices, at(30), '08:00 م')
  assert.equal(thirty[0].amount, 30)
})

test('الشريحة التانية بتظهر بس لما وقتها يبدأ، وبتحمل سعرها على دقايقها', () => {
  const slices = wifiSlices(twoSlices, 'paid')
  const beforeSecond = wifiLines(session(), slices, at(30), '08:00 م')
  assert.equal(beforeSecond.length, 1)
  assert.equal(beforeSecond[0].minutes, 30)
  assert.equal(beforeSecond[0].amount, 0)

  const afterSecond = wifiLines(session(), slices, at(61), '08:00 م')
  assert.equal(afterSecond.length, 2)
  // الشريحة الأولى مجانية لكل مدتها: 60 دقيقة بصفر جنيه.
  assert.equal(afterSecond[0].minutes, 60)
  assert.equal(afterSecond[0].amount, 0)
  // الشريحة التانية: دقيقة واحدة × جنيه.
  assert.equal(afterSecond[1].minutes, 1)
  assert.equal(afterSecond[1].amount, 1)
  assert.match(afterSecond[1].name, /الشريحة 2/)
})

test('جلسة لسه مابدأتش بتطلع سطر بصفر دقيقة وصفر جنيه (بتتطبع زي أي صنف)', () => {
  const slices = wifiSlices(twoSlices, 'paid')
  const lines = wifiLines(session(), slices, at(0), '08:00 م')
  assert.equal(lines.length, 1)
  assert.equal(lines[0].minutes, 0)
  assert.equal(lines[0].amount, 0)
  assert.equal(lines[0].quantity, 1)
})

test('الساعة بتبدأ من بداية الجلسة مش من بداية الأوردر', () => {
  // جلسة بدأت الساعة 8:30 والأوردر اتفتح 8:00: الدقايق المحسوبة هي 30 بس.
  const lateStart = new Date(at(30)).toISOString()
  assert.equal(wifiElapsedMinutes(lateStart, null, at(60)), 30)
})

test('الخدمة المجانية كلها شريحة واحدة بصفر، والجلسة المتوقفة بتوقف العد', () => {
  const free = wifiSlices([], 'free')
  assert.equal(free.length, 1)
  assert.equal(free[0].perMinute, 0)
  const stopped = session({ status: 'stopped', ended_at: new Date(at(10)).toISOString() })
  const lines = wifiLines(stopped, free, at(90), '08:00 م')
  assert.equal(lines[0].minutes, 10)
  assert.equal(lines[0].amount, 0)
})

test('الشريحة المفتوحة بتتقاس على مدة الشريحة اللي قبلها', () => {
  const slices = wifiSlices([
    { from_minute: 0, to_minute: 60, price: 30, is_free: false },
    { from_minute: 60, to_minute: null, price: 20, is_free: false }
  ], 'paid')
  assert.ok(Math.abs(slices[1].perMinute - 20 / 60) < 1e-9)
  const lines = wifiLines(session({ price_snapshot: null }), slices, at(90), '08:00 م')
  assert.equal(lines[1].minutes, 30)
  assert.equal(lines[1].amount, 10)
})

test('حساب الأجهزة بيضرب السعر، والدقايق بتفضل هي هي', () => {
  const slices = wifiSlices([{ from_minute: 0, to_minute: 60, price: 60, is_free: false }], 'paid')
  const lines = wifiLines(session({ billing_scope: 'device', device_count: 3, price_snapshot: null }), slices, at(5), '08:00 م')
  assert.equal(lines[0].minutes, 5)
  assert.equal(lines[0].amount, 15)
  assert.equal(lines[0].quantity, 5)
})

// قاعدة بيانات في الذاكرة: نفس الشكل اللي الكود بيستخدمه (select/insert/update/delete).
function makeDb(state) {
  const rowsOf = (table) => (state[table] || (state[table] = []))
  const matches = (row, filters) => filters.every(([key, value, op]) => op === 'in' ? (value || []).map(String).includes(String(row[key])) : String(row[key]) === String(value))
  const notNull = (row, keys) => keys.every(key => row[key] !== null && row[key] !== undefined)
  const make = (table, mode, payload, filters, nots) => {
    const run = () => {
      const rows = rowsOf(table)
      if (mode === 'insert') {
        const row = { id: payload.id || table + '-' + (rows.length + 1), ...payload }
        rows.push(row)
        return { data: row, error: null }
      }
      const picked = rows.filter(row => matches(row, filters) && notNull(row, nots))
      if (mode === 'select') return { data: picked, error: null }
      if (mode === 'update') {
        for (const row of picked) {
          Object.assign(row, payload)
          // نفس تريجر القاعدة: أي تحديث على الأوردر بيجمع أصنافه من جديد.
          if (table === 'orders') {
            const lines = rowsOf('order_items').filter(item => item.order_id === row.id)
            const subtotal = lines.reduce((sum, item) => sum + Number(item.line_total || 0), 0)
            const service = lines.reduce((sum, item) => sum + Number(item.service_amount || 0), 0)
            const tax = lines.reduce((sum, item) => sum + Number(item.tax_amount || 0), 0)
            row.subtotal = subtotal
            row.service_amount = service
            row.tax_amount = tax
            row.total = Number((subtotal + Number(row.delivery_fee || 0) + Number(row.wifi_amount || 0) + service + tax - Number(row.discount || 0)).toFixed(2))
          }
        }
        return { data: picked, error: null }
      }
      if (mode === 'delete') {
        state[table] = rows.filter(row => !picked.includes(row))
        return { data: picked, error: null }
      }
      return { data: null, error: null }
    }
    const api = {
      select: () => api,
      eq: (key, value) => make(table, mode, payload, [...filters, [key, value]], nots),
      in: (key, values) => make(table, mode, payload, [...filters, [key, values, 'in']], nots),
      not: (key) => make(table, mode, payload, filters, [...nots, key]),
      limit: () => api,
      order: () => api,
      insert: (row) => make(table, 'insert', row, [], []),
      update: (patch) => make(table, 'update', patch, [], []),
      delete: () => make(table, 'delete', null, [], []),
      maybeSingle: () => { const result = run(); return { data: Array.isArray(result.data) ? (result.data[0] || null) : result.data, error: null } },
      single: () => { const result = run(); return { data: Array.isArray(result.data) ? (result.data[0] || null) : result.data, error: null } },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject)
    }
    return api
  }
  return { from: (table) => make(table, 'select', null, [], []) }
}

test('من غير جلسة مفيش أي سطر واي فاي في الأوردر', async () => {
  const state = {
    orders: [{ id: 'order-1', status: 'open', wifi_amount: 0 }],
    wifi_sessions: [],
    order_items: []
  }
  const result = await recalcWifiLinesForOrder(makeDb(state), 'order-1', { now: at(90) })
  assert.equal(result.error, undefined)
  assert.equal(result.sessions, 0)
  assert.equal(state.order_items.length, 0)
})

test('بدء الجلسة بيسجل الشريحة الأولى كسطر، والحساب بعد كده بيضيف الشريحة التانية', async () => {
  const state = {
    orders: [{ id: 'order-1', status: 'open', wifi_amount: 0 }],
    wifi_sessions: [],
    order_items: []
  }
  const db = makeDb(state)
  const started = await startWifiSession(db, {
    restaurantId: 'rest-1', branchId: 'branch-1', tableId: 'table-1', orderId: 'order-1',
    tiers: twoSlices, chargingMode: 'paid', billingScope: 'table', devices: 1, now: start
  })
  assert.equal(started.error, undefined)
  assert.equal(state.order_items.length, 1)
  assert.equal(state.order_items[0].wifi_slice_index, 1)
  assert.equal(state.order_items[0].line_total, 0)
  assert.match(state.order_items[0].product_name, /الشريحة 1/)

  // بعد 61 دقيقة: الشريحة التانية بتتضاف، والشريحة الأولى بتفضل بصفر.
  const recalc = await recalcWifiLinesForOrder(db, 'order-1', { now: at(61) })
  assert.equal(recalc.error, undefined)
  assert.equal(state.order_items.length, 2)
  const second = state.order_items.find(row => row.wifi_slice_index === 2)
  assert.equal(second.line_total, 1)
  assert.equal(second.quantity, 1)
  const first = state.order_items.find(row => row.wifi_slice_index === 1)
  assert.equal(first.line_total, 0)
  assert.equal(first.quantity, 60)
  // إجمالي الأوردر نفسه بيتحدّث مع السطور (زي تريجر القاعدة).
  assert.equal(state.orders[0].total, 1)

  // الحساب تاني في نفس اللحظة مش بيكرر السطور.
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(61) })
  assert.equal(state.order_items.length, 2)
})

test('قفل الجلسة بيثبت الدقايق ومابيزودش سطور بعد كده', async () => {
  const state = {
    orders: [{ id: 'order-1', status: 'open', wifi_amount: 0 }],
    wifi_sessions: [],
    order_items: []
  }
  const db = makeDb(state)
  await startWifiSession(db, {
    restaurantId: 'rest-1', branchId: 'branch-1', tableId: 'table-1', orderId: 'order-1',
    tiers: twoSlices, chargingMode: 'paid', billingScope: 'table', devices: 1, now: start
  })
  const closed = await closeWifiForOrder(db, 'order-1', { now: at(20) })
  assert.equal(closed.error, undefined)
  assert.equal(state.wifi_sessions[0].status, 'stopped')
  assert.equal(state.order_items.length, 1)
  assert.equal(state.order_items[0].quantity, 20)
  // بعد القفل بساعة: مفيش شريحة تانية اتضافت ولا الدقايق زادت.
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(120) })
  assert.equal(state.order_items.length, 1)
  assert.equal(state.order_items[0].quantity, 20)
})
