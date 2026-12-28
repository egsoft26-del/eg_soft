// تفاصيل الأوردر الملغي: الجهاز الرئيسي بياخد الطلب من اللوحة، بيقرا الأوردر من
// قاعدته، وبيرد بالتفاصيل. الجهاز الفرعي مالوش دعوة. والأوردر اللي مش في القاعدة
// (فترة اتقفلت وداتاها اتمسحت) بيرجع «مش موجود» صريح بدل رد فاضي.
// التشغيل: npm run test:order-detail

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const CONFIG_KEY = 'egsoft.sync.config'

const makeStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: (key) => { map.delete(key) },
    key: (index) => [...map.keys()][index] ?? null,
    get length() { return map.size },
  }
}

const config = {
  shopCode: 'EE0819800E',
  branchCode: 'BR-TEST0001',
  branchId: '11111111-1111-1111-1111-111111111111',
  ingestKey: 'ingest-key-1',
  urlOverride: 'https://project.example',
  keyOverride: 'publishable-key',
}

const order = {
  id: '22222222-2222-2222-2222-222222222222',
  invoice_number: 1042,
  order_number: 88,
  order_type: 'delivery',
  status: 'cancelled',
  table_id: null,
  customer_name: 'محمد',
  customer_phone: '01000000000',
  customer_secondary_phone: null,
  customer_address: 'شارع الجيش',
  subtotal: 100,
  discount: 0,
  service_amount: 12,
  tax_amount: 14,
  delivery_fee: 15,
  wifi_amount: 0,
  total: 141,
  paid_amount: 0,
  created_by_user_id: '33333333-3333-3333-3333-333333333333',
  cancelled_by_user_id: '44444444-4444-4444-4444-444444444444',
  cancel_reviewed_by: null,
  cancel_reason: 'العميل لغى الأوردر',
  created_at: '2026-12-27T18:00:00Z',
  cancelled_at: '2026-12-27T18:20:00Z',
  updated_at: '2026-12-27T18:20:00Z',
  business_day_id: 'd1',
}

const seed = () => ({
  business_days: [{ id: 'd1', business_date: '2026-12-27', opened_at: '2026-12-27T08:00:00Z' }],
  orders: [order],
  order_items: [
    { order_id: order.id, product_name: 'شاورما', variant_name: 'كبير', quantity: 2, unit_price: 50, line_total: 100, notes: 'من غير بصل', created_at: '2026-12-27T18:01:00Z' },
  ],
  order_payments: [],
  app_users: [
    { id: order.created_by_user_id, display_name: 'أحمد الكاشير', username: 'ahmed' },
    { id: order.cancelled_by_user_id, display_name: 'سارة', username: 'sara' },
  ],
  restaurants: [{ id: 'r1', currency_code: 'EGP', is_active: true }],
  dining_tables: [],
})

// الحالة اللي الاختبارات بتغيّرها: بيانات الجهاز، والرد اللي اللوحة بترجعه.
const state = {
  data: seed(),
  role: 'main',
  claim: { request: { id: 'req-1', invoice_ref: '1042', business_date: '2026-12-27' } },
  answer: { ok: true, status: 'answered' },
  sent: [],
}

const fakeSupabase = () => ({
  from(table) {
    const filters = []
    // بترجع بيانات الحالة الحالية، عشان كل اختبار يغير البيانات من غير ما يعيد التحميل.
    const rows = () => state.data[table] ?? []
    const selected = () => rows().filter((row) => filters.every((test) => test(row)))
    const builder = {
      select: () => builder,
      eq: (column, value) => { filters.push((row) => String(row[column]) === String(value)); return builder },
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

// كل حاجة بتتظبط قبل الاستيراد: موديول قاعدة البيانات بياخد البديل مرة واحدة وقت التحميل.
const install = () => {
  globalThis.window = {
    localStorage: makeStorage({ [CONFIG_KEY]: JSON.stringify(config) }),
    setTimeout: () => 1,
    clearTimeout: () => {},
    egsoft: {
      installerDevice: { role: state.role, url: '', key: '', link: '', branchName: '', currency: '', problem: '', source: '' },
      identityRead: async () => ({ ok: true, machineId: 'machine-1', storedMachineId: 'machine-1', foreign: false }),
    },
  }
  globalThis.document = { visibilityState: 'visible' }
  globalThis.fetch = async (url, options) => {
    const name = String(url).split('/rpc/')[1] || ''
    state.sent.push({ name, body: JSON.parse(String(options?.body || '{}')) })
    const payload = name === 'claim_order_detail_request'
      ? { ok: true, pending_count: 0, request: state.claim.request }
      : state.answer
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  globalThis.__supabaseFake = fakeSupabase()
}

install()
const { answerNextOrderDetail, buildOrderDetail, parseOrderDetailRequest, startOrderDetailPoll } = await import('../src/renderer/src/lib/orderDetails.ts')

const reset = () => {
  state.data = seed()
  state.role = 'main'
  state.claim = { request: { id: 'req-1', invoice_ref: '1042', business_date: '2026-12-27' } }
  state.answer = { ok: true, status: 'answered' }
  state.sent = []
  globalThis.window.egsoft.installerDevice.role = 'main'
}

test('الجهاز الرئيسي بيرد بتفاصيل الأوردر كاملة من قاعدته', async () => {
  reset()
  const result = await answerNextOrderDetail()
  assert.equal(result.ok, true)
  assert.equal(state.sent.length, 2)
  assert.equal(state.sent[0].name, 'claim_order_detail_request')
  assert.equal(state.sent[0].body.p_branch_id, config.branchId)
  assert.equal(state.sent[0].body.p_machine_id, 'machine-1')
  assert.equal(state.sent[1].name, 'answer_order_detail')
  assert.equal(state.sent[1].body.p_request_id, 'req-1')
  assert.equal(state.sent[1].body.p_found, true)
  const detail = state.sent[1].body.p_detail
  assert.equal(detail.order.invoice_number, 1042)
  assert.equal(detail.order.customer.name, 'محمد')
  assert.equal(detail.order.customer.address, 'شارع الجيش')
  assert.equal(detail.order.cashier, 'أحمد الكاشير')
  assert.equal(detail.order.cancelled_by, 'سارة')
  assert.equal(detail.order.cancelled_at, '2026-12-27T18:20:00Z')
  assert.equal(detail.order.cancel_reason, 'العميل لغى الأوردر')
  assert.equal(detail.order.items.length, 1)
  assert.equal(detail.order.items[0].note, 'من غير بصل')
  assert.equal(detail.order.totals.total, 141)
  assert.equal(detail.order.currency, 'EGP')
})

test('الأوردر اللي مش في القاعدة بيرجع «مش موجود» بالسبب، مش رد فاضي', async () => {
  reset()
  state.data.orders = []
  const result = await answerNextOrderDetail()
  assert.equal(result.ok, true)
  assert.equal(state.sent[1].name, 'answer_order_detail')
  assert.equal(state.sent[1].body.p_found, false)
  assert.equal(state.sent[1].body.p_detail, null)
  assert.match(state.sent[1].body.p_note, /مش في قاعدة الجهاز/)
})

test('مفيش طلب مستني: مفيش رد خالص', async () => {
  reset()
  state.claim = { request: null }
  const result = await answerNextOrderDetail()
  assert.equal(result.ok, true)
  assert.equal(result.answered, false)
  assert.deepEqual(state.sent.map((call) => call.name), ['claim_order_detail_request'])
})

test('الجهاز الفرعي ما بيسألش اللوحة أصلاً', async () => {
  reset()
  globalThis.window.egsoft.installerDevice.role = 'sub'
  const stop = startOrderDetailPoll()
  assert.equal(state.sent.length, 0)
  assert.equal(typeof stop, 'function')
  stop()
})

test('الطلب بيتقرا بحقول اللوحة زي ما هي', () => {
  const parsed = parseOrderDetailRequest({ id: 'req-1', invoice_ref: '1042', business_date: '2026-12-27T00:00:00', requested_at: 'x', expires_at: 'y' })
  assert.deepEqual(parsed, { id: 'req-1', invoice_ref: '1042', business_date: '2026-12-27', requested_at: 'x', expires_at: 'y' })
  assert.equal(parseOrderDetailRequest(null), null)
})

test('الاسم مش بيتخمّن: أوردر قديم من غير مسجل إلغاء بيرجع فاضي', async () => {
  reset()
  state.data.orders = [{ ...order, cancelled_by_user_id: null, cancel_reviewed_by: null, cancelled_at: null }]
  const detail = await buildOrderDetail('2026-12-27', '1042')
  assert.equal(detail.order.cancelled_by, '')
  // وقت الإلغاء لسه معروف من آخر تعديل على أوردر ملغي
  assert.equal(detail.order.cancelled_at, '2026-12-27T18:20:00Z')
  // والكاشير اللي عمل الأوردر مش بديل للي ألغاه
  assert.equal(detail.order.cashier, 'أحمد الكاشير')
})


test('النافذة في الخلفية: السؤال ما بيقفش والجهاز بيرد', async () => {
  reset()
  const timers = []
  const realSetTimeout = globalThis.window.setTimeout
  const realDocument = globalThis.document
  globalThis.window.setTimeout = (fn) => { timers.push(fn); return timers.length }
  globalThis.document = { visibilityState: 'hidden' }
  try {
    const stop = startOrderDetailPoll()
    // أول جدولة بعد 4 ثواني
    assert.equal(timers.length, 1)
    await timers[0]()
    // النافذة مخفية وبرضه الطلب اتاخد والرد اتبعت
    assert.deepEqual(state.sent.map((call) => call.name), ['claim_order_detail_request', 'answer_order_detail'])
    // وبيرجع يسأل تاني بعد كل رد
    assert.ok(timers.length >= 2)
    stop()
  } finally {
    globalThis.window.setTimeout = realSetTimeout
    globalThis.document = realDocument
  }
})

test('البرنامج بيقول لويندوز إن النافذة تفضل شغالة وهي في الخلفية', () => {
  const main = readFileSync(join(root, 'src/main/index.ts'), 'utf8')
  assert.match(main, /backgroundThrottling:\s*false/)
  // والسؤال نفسه مش مربوط بظهور النافذة
  const responder = readFileSync(join(root, 'src/renderer/src/lib/orderDetails.ts'), 'utf8')
  assert.doesNotMatch(responder, /document\.visibilityState === 'hidden'/)
})
