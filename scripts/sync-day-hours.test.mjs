// رفع ساعات يوم التشغيل للوحة: كل ساعة فيها أوردرات لازم توصل، حتى لو البرنامج كان مقفول
// وقت الساعة دي، والتاريخ اللي بيتبعت هو تاريخ يوم التشغيل مش تاريخ الساعة.
// التشغيل: npm run test:sync-day-hours

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const CONFIG_KEY = 'egsoft.sync.config'
const HOURS_KEY = 'egsoft.sync.hours'

const makeStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
    key: (index) => [...map.keys()][index] ?? null,
    get length() { return map.size },
    dump: () => Object.fromEntries(map),
  }
}

const config = {
  shopCode: 'EE0819800E',
  installCode: '',
  branchName: 'الفرع الرئيسي',
  currency: 'EGP',
  branchCode: 'BR-TEST0001',
  serverBranchCode: 'BR-TEST0001',
  branchId: '11111111-1111-1111-1111-111111111111',
  ingestKey: 'ingest-key-1',
  ownerUsername: '',
  siteBranchName: '',
  ownerAccountExists: false,
  timezone: 'Africa/Cairo',
  urlOverride: '',
  keyOverride: '',
  menuSlug: '',
  menuUrl: '',
  complaintUrl: '',
}

const hourStart = (date) => new Date(Math.floor(date.getTime() / 3600000) * 3600000)
const hourKey = (date) => date.toISOString().slice(0, 13) + ':00:00Z'

// نفس شكل اليوم اللي على جهاز صاحب المحل: يوم تشغيل مفتوح بتاريخ 27/12،
// والأوردرات النهارده (28/12) مسجلة عليه.
const seed = () => ({
  branches: [{ id: 'b1', is_active: true, created_at: '2026-12-01T00:00:00Z' }],
  business_days: [{
    id: 'd1',
    branch_id: 'b1',
    status: 'open',
    business_date: '2026-12-27',
    opened_at: '2026-12-27T08:00:00Z',
    closed_at: null,
  }],
  restaurants: [{ id: 'r1', name: 'المحل', currency_code: 'EGP', is_active: true }],
  orders: [],
  order_items: [],
  order_payments: [],
  products: [],
  menu_categories: [],
})

const fakeSupabase = (data) => ({
  from(table) {
    const filters = []
    const rows = () => data[table] ?? []
    const selected = () => rows().filter((row) => filters.every((test) => test(row)))
    const builder = {
      select: () => builder,
      eq: (column, value) => { filters.push((row) => String(row[column]) === String(value)); return builder },
      neq: (column, value) => { filters.push((row) => String(row[column]) !== String(value)); return builder },
      gte: (column, value) => { filters.push((row) => String(row[column]) >= String(value)); return builder },
      lte: (column, value) => { filters.push((row) => String(row[column]) <= String(value)); return builder },
      lt: (column, value) => { filters.push((row) => String(row[column]) < String(value)); return builder },
      in: (column, values) => { filters.push((row) => (values ?? []).map(String).includes(String(row[column]))); return builder },
      order: () => builder,
      limit: () => builder,
      single: async () => ({ data: selected()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: selected()[0] ?? null, error: null }),
      then: (resolve) => resolve({ data: selected(), error: null }),
    }
    return builder
  },
})

const install = (data) => {
  const sent = []
  globalThis.window = {
    localStorage: makeStorage({ [CONFIG_KEY]: JSON.stringify(config) }),
    setTimeout: () => 1,
    setInterval: () => 1,
    clearTimeout: () => {},
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  globalThis.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} }
  globalThis.fetch = async (url, options) => {
    sent.push({ url: String(url), body: JSON.parse(String(options?.body || '{}')) })
    return new Response(JSON.stringify({ ok: true, summary_id: 's1' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  globalThis.__supabaseFake = fakeSupabase(data)
  return sent
}

const missedHour = hourStart(new Date(Date.now() - 2 * 3600000))
const twoOrders = () => ([
  { id: 'o1', business_day_id: 'd1', status: 'paid', order_type: 'dine_in', total: 33, paid_amount: 33, created_at: new Date(missedHour.getTime() + 20 * 60000).toISOString() },
  { id: 'o2', business_day_id: 'd1', status: 'paid', order_type: 'dine_in', total: 33, paid_amount: 33, created_at: new Date(missedHour.getTime() + 40 * 60000).toISOString() },
])

const data = seed()
data.orders = twoOrders()
data.order_payments = [
  { order_id: 'o1', payment_method: 'cash', amount: 33 },
  { order_id: 'o2', payment_method: 'cash', amount: 33 },
]
const sent = install(data)

const { syncMissingDayHours, repostBusinessDay, ingestHour } = await import('../src/renderer/src/lib/branchSync.ts')

test('ساعة فيها أوردرات والبرنامج كان مقفول فيها بتترفع لوحدها، بتاريخ يوم التشغيل', async () => {
  sent.length = 0
  const result = await syncMissingDayHours()
  assert.equal(result.ok, true)
  assert.equal(result.hours, 1)
  assert.equal(sent.length, 1)
  assert.match(sent[0].url, /ingest_hourly_summary$/)
  assert.equal(sent[0].body.p_bucket_hour, missedHour.toISOString())
  assert.equal(sent[0].body.p_payload.business_date, '2026-12-27')
  assert.equal(sent[0].body.p_payload.sales_total, 66)
  assert.equal(sent[0].body.p_payload.orders_count, 2)
})

test('نفس الساعة ما بتترفعش تاني في النبضة اللي بعدها', async () => {
  sent.length = 0
  const result = await syncMissingDayHours()
  assert.equal(result.hours, 0)
  assert.equal(sent.length, 0)
  const saved = JSON.parse(globalThis.window.localStorage.getItem(HOURS_KEY) || '{}')
  assert.equal(saved.dayId, 'd1')
  assert.deepEqual(saved.hours, [hourKey(missedHour)])
})

test('طلب التحديث من اللوحة بيعيد رفع اليوم كله حتى الساعات اللي وصلت', async () => {
  sent.length = 0
  const result = await repostBusinessDay('d1')
  assert.equal(result.ok, true)
  assert.equal(result.hours, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.p_payload.sales_total, 66)
})

test('مفيش يوم تشغيل مقروء؟ مفيش رفع، ومفيش تاريخ ميلادي بديل', async () => {
  const kept = data.business_days
  data.business_days = []
  sent.length = 0
  const result = await ingestHour(missedHour)
  data.business_days = kept
  assert.equal(result.ok, false)
  assert.match(result.message, /يوم التشغيل/)
  assert.equal(sent.length, 0)
})

test('يوم تشغيل جديد بيبدأ بقايمة ساعات فاضية، فساعاته بتترفع كلها', async () => {
  const keptDays = data.business_days
  const keptOrders = data.orders
  data.business_days = [{ ...keptDays[0], id: 'd2', business_date: '2026-12-28' }]
  data.orders = twoOrders().map((order) => ({ ...order, business_day_id: 'd2' }))
  sent.length = 0
  const result = await syncMissingDayHours()
  data.business_days = keptDays
  data.orders = keptOrders
  assert.equal(result.hours, 1)
  assert.equal(sent[0].body.p_payload.business_date, '2026-12-28')
})
