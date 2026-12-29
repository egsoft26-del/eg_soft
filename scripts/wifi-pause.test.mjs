// إيقاف جلسة الواي فاي مؤقتًا وتشغيلها تاني: الجلسة بتقف عند اللحظة اللي اتوقفت فيها،
// والوقت اللي كانت واقفة فيه مايتحسبش على العميل، ولما ترجع تشتغل بتكمّل من آخر دقيقة اتحسبت.
// التشغيل: npm run test:wifi-pause

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const {
  wifiSlices,
  wifiLines,
  wifiElapsedMinutesOf,
  wifiSessionActive,
  recalcWifiLinesForOrder,
  startWifiSession,
  pauseWifiSession,
  resumeWifiSession,
  stopWifiSession,
  closeWifiForOrder
} = await import('../src/renderer/src/lib/wifiSlices.ts')

const MINUTE = 60 * 1000
const start = new Date('2026-12-29T18:00:00.000Z').getTime()
const at = (minutes) => start + minutes * MINUTE

// ساعة كاملة بـ 60 جنيه: جنيه للدقيقة. ده اللي بيعمله «جلسة ساعة» على الطاولة.
const oneHour = [{ id: 't1', from_minute: 0, to_minute: 60, price: 60, is_free: false, sort_order: 0 }]

// قاعدة بيانات في الذاكرة بنفس شكل العميل اللي الكود بيستخدمه (select/insert/update/delete).
function makeDb(state) {
  const rowsOf = (table) => (state[table] || (state[table] = []))
  const matches = (row, filters) => filters.every(([key, value, op]) =>
    op === 'in' ? (value || []).map(String).includes(String(row[key])) : String(row[key]) === String(value))
  const notNull = (row, keys) => keys.every(key => row[key] !== null && row[key] !== undefined)
  const make = (table, mode, payload, filters, nots) => {
    const run = () => {
      const rows = rowsOf(table)
      if (mode === 'insert') {
        const row = { id: payload.id || table + '-' + (rows.length + 1), paused_ms: 0, paused_at: null, ...payload }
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
      is: (key, value) => make(table, mode, payload, [...filters, [key, value]], nots),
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

const freshState = () => ({
  orders: [{ id: 'order-1', status: 'open', wifi_amount: 0, table_id: 'table-1' }],
  wifi_sessions: [],
  order_items: []
})

const openSession = async (state) => {
  const db = makeDb(state)
  const started = await startWifiSession(db, {
    restaurantId: 'rest-1', branchId: 'branch-1', tableId: 'table-1', orderId: 'order-1',
    tiers: oneHour, chargingMode: 'paid', billingScope: 'table', devices: 1, now: start
  })
  assert.equal(started.error, undefined)
  return { db, session: started.session }
}

const wifiRows = (state) => state.order_items.filter(row => row.wifi_session_id)
const chargedMinutes = (state) => wifiRows(state).reduce((sum, row) => sum + Number(row.quantity || 0), 0)

test('جلسة اتوقفت مؤقتًا: العداد بيقف عند لحظة الإيقاف والدقايق مابتزيدش وهي واقفة', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)

  // 20 دقيقة شغل: 20 جنيه على الساعة اللي بجنيه للدقيقة.
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(20) })
  assert.equal(chargedMinutes(state), 20)
  assert.equal(state.orders[0].total, 20)

  const paused = await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(20) })
  assert.equal(paused.error, undefined)
  assert.equal(state.wifi_sessions[0].status, 'paused')
  assert.equal(new Date(state.wifi_sessions[0].paused_at).getTime(), at(20))
  // السطور بتتثبت على الدقايق اللي عدّت قبل الإيقاف.
  assert.equal(chargedMinutes(state), 20)

  // نص ساعة وهي واقفة: لا الدقايق ولا الفلوس بتزيد.
  const whilePaused = { ...state.wifi_sessions[0] }
  assert.equal(wifiElapsedMinutesOf(whilePaused, at(50)), 20)
  assert.equal(wifiElapsedMinutesOf(whilePaused, at(20)), 20)
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(50) })
  assert.equal(chargedMinutes(state), 20)
  assert.equal(state.orders[0].total, 20)
  // والجلسة لسه مفتوحة على الطاولة، مش مقفولة.
  assert.equal(wifiSessionActive(state.wifi_sessions[0]), true)
})

test('تشغيل تاني بعد وقفة: الدقايق بتكمّل من آخر دقيقة اتحسبت، مش من الأول', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(20) })
  await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(20) })

  // وقفة 30 دقيقة، وبعدها تشغيل تاني.
  const resumed = await resumeWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(50) })
  assert.equal(resumed.error, undefined)
  assert.equal(state.wifi_sessions[0].status, 'running')
  assert.equal(Number(state.wifi_sessions[0].paused_ms), 30 * MINUTE)
  assert.equal(state.wifi_sessions[0].paused_at, null)

  // بعد 10 دقايق شغل: 20 + 10 = 30 دقيقة، مش 60 ولا 40.
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(60) })
  assert.equal(wifiElapsedMinutesOf(state.wifi_sessions[0], at(60)), 30)
  assert.equal(chargedMinutes(state), 30)
  assert.equal(state.orders[0].total, 30)
  assert.equal(wifiRows(state).length, 1)

  // وقفة تانية 30 دقيقة وتشغيل: الوقت بيتجمع، والعداد بيكمّل.
  await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(60) })
  await resumeWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(90) })
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(95) })
  assert.equal(Number(state.wifi_sessions[0].paused_ms), 60 * MINUTE)
  assert.equal(wifiElapsedMinutesOf(state.wifi_sessions[0], at(95)), 35)
  assert.equal(chargedMinutes(state), 35)
  assert.equal(state.orders[0].total, 35)
})

test('قفل الجلسة وهي واقفة: بتحاسب الدقايق المحسوبة بس، والوقت الواقف مايتحسبش', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(20) })
  await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(20) })

  // قفلها بعد 60 دقيقة من الإيقاف: الفاتورة 20 دقيقة (20 جنيه) مش 80.
  const stopped = await stopWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(80) })
  assert.equal(stopped.error, undefined)
  assert.equal(state.wifi_sessions[0].status, 'stopped')
  assert.equal(new Date(state.wifi_sessions[0].ended_at).getTime(), at(20))
  assert.equal(Number(state.wifi_sessions[0].charged_amount), 20)
  assert.equal(stopped.total, 20)
  assert.equal(chargedMinutes(state), 20)
  assert.equal(state.orders[0].total, 20)
})

test('سداد الطاولة بيقفل الجلسة المتوقفة كمان، وبنفس الدقايق المحسوبة', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)
  await recalcWifiLinesForOrder(db, 'order-1', { now: at(20) })
  await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(20) })

  const closed = await closeWifiForOrder(db, 'order-1', { tiers: oneHour, chargingMode: 'paid', now: at(80) })
  assert.equal(closed.error, undefined)
  assert.equal(closed.stopped, 1)
  assert.equal(closed.total, 20)
  assert.equal(state.wifi_sessions[0].status, 'stopped')
  assert.equal(chargedMinutes(state), 20)
})

test('جلسة متوقفة على الطاولة بتمنع بدء جلسة جديدة، والرسالة تقول تشغّلها تاني', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)
  await pauseWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(20) })

  const second = await startWifiSession(db, {
    restaurantId: 'rest-1', branchId: 'branch-1', tableId: 'table-1', orderId: 'order-1',
    tiers: oneHour, chargingMode: 'paid', billingScope: 'table', devices: 1, now: at(30)
  })
  assert.match(second.error || '', /متوقفة/)
  assert.equal(state.wifi_sessions.length, 1)
})

test('تشغيل جلسة مش متوقفة بيرجع سبب واضح بدل ما يغيّر حاجة', async () => {
  const state = freshState()
  const { db, session } = await openSession(state)
  const resumed = await resumeWifiSession(db, session, { tiers: oneHour, chargingMode: 'paid', now: at(5) })
  assert.match(resumed.error || '', /مش متوقفة/)
  assert.equal(state.wifi_sessions[0].status, 'running')
  assert.equal(Number(state.wifi_sessions[0].paused_ms), 0)
})

test('السطور اللي بتتعرض في الشاشة بتقرا نفس العداد المتوقف', () => {
  const slices = wifiSlices(oneHour, 'paid')
  const pausedSession = {
    id: 'session-1', order_id: 'order-1', table_id: 'table-1',
    started_at: new Date(start).toISOString(), ended_at: null, status: 'paused',
    billing_scope: 'table', device_count: 1, price_snapshot: oneHour,
    paused_at: new Date(at(20)).toISOString(), paused_ms: 0
  }
  const lines = wifiLines(pausedSession, slices, at(90), '06:00 م')
  assert.equal(lines.length, 1)
  assert.equal(lines[0].minutes, 20)
  assert.equal(lines[0].amount, 20)
  // بعد التشغيل التاني: 20 محسوبة + 30 وقفة + 10 شغل = 30 دقيقة.
  const runningAgain = { ...pausedSession, status: 'running', paused_at: null, paused_ms: 30 * MINUTE }
  const after = wifiLines(runningAgain, slices, at(60), '06:00 م')
  assert.equal(after[0].minutes, 30)
  assert.equal(after[0].amount, 30)
})
