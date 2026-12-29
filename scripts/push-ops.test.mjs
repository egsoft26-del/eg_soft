// رفع الحضور والدرج والخصومات لموقع المالك:
//   • الحضور: صفوف الموظفين والحضور بالشكل اللي العقد بيقوله، والاسم هو المفتاح.
//   • الدرج: الفتح بالعهدة، والقفل بالمتوقع والمعدود، وصف واحد لكل يوم تشغيلي.
//   • الخصومات: إجمالي خصومات الساعة بيتبعت مع السومري، عشان اللوحة تعرض «إجمالي الخصومات».
//   • الاتنين بيتبعتوا مع نفس نبضة الساعة، مش نبضة تانية.
// التشغيل: npm run test:push-ops

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const CONFIG_KEY = 'egsoft.sync.config'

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

const hour = hourStart(new Date())

const seed = () => ({
  branches: [{ id: 'b1', is_active: true, created_at: '2026-12-01T00:00:00Z' }],
  business_days: [{ id: 'd1', branch_id: 'b1', status: 'open', business_date: '2026-12-30', opened_at: '2026-12-30T08:00:00Z', closed_at: null }],
  restaurants: [{ id: 'r1', name: 'المحل', currency_code: 'EGP', is_active: true }],
  orders: [
    { id: 'o1', business_day_id: 'd1', status: 'paid', order_type: 'dine_in', total: 300, paid_amount: 300, discount: 50, created_at: new Date(hour.getTime() + 10 * 60000).toISOString() },
    { id: 'o2', business_day_id: 'd1', status: 'paid', order_type: 'takeaway', total: 120, paid_amount: 120, discount: 20, created_at: new Date(hour.getTime() + 20 * 60000).toISOString() },
    // ملغي: مش مبيعات، فخصمه مش داخل في إجمالي الخصومات
    { id: 'o3', business_day_id: 'd1', status: 'cancelled', order_type: 'takeaway', total: 90, paid_amount: 0, discount: 15, created_at: new Date(hour.getTime() + 30 * 60000).toISOString() },
  ],
  order_items: [],
  order_payments: [
    { order_id: 'o1', payment_method: 'cash', amount: 300 },
    { order_id: 'o2', payment_method: 'cash', amount: 120 },
  ],
  products: [],
  menu_categories: [],
  employees: [
    { id: 'e1', name: 'أحمد', job_title: 'كاشير', employee_type: 'employee', is_active: true },
    { id: 'e2', name: 'منى', job_title: 'ويتر', employee_type: 'employee', is_active: true },
    // مشي من المحل: ما بيتبعتش، عشان ما يفضلش في قايمة الفرع على اللوحة
    { id: 'e3', name: 'سيد', job_title: 'ويتر', employee_type: 'employee', is_active: false },
  ],
  employee_attendance: [
    { employee_id: 'e1', work_date: '2026-12-30', check_in_at: '2026-12-30T08:05:00+02:00', check_out_at: null, status: 'present', late_minutes: 5 },
    { employee_id: 'e2', work_date: '2026-12-30', check_in_at: null, check_out_at: null, status: 'absent', late_minutes: 0 },
  ],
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
    return new Response(JSON.stringify({ ok: true, summary_id: 's1', rows: 2 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  globalThis.__supabaseFake = fakeSupabase(data)
  return sent
}

const data = seed()
const sent = install(data)

const { ingestHour, ingestAttendance, ingestDrawer, syncNow } = await import('../src/renderer/src/lib/branchSync.ts')
const { openDrawer, closeDrawer, expectedDrawerCash, readDrawer } = await import('../src/renderer/src/lib/cashDrawer.ts')

const calls = (name) => sent.filter((call) => call.url.endsWith('/rpc/' + name))

test('إجمالي الخصومات بيتبعت مع السومري (بدون أوردرات ملغية)', async () => {
  sent.length = 0
  const result = await ingestHour(hour)
  assert.equal(result.ok, true)
  const payload = calls('ingest_hourly_summary')[0].body.p_payload
  assert.equal(payload.sales_total, 420)
  assert.equal(payload.discounts_total, 70)
})

test('الحضور بيتبعت بالشكل اللي العقد بيقوله، والاسم هو المفتاح', async () => {
  sent.length = 0
  const result = await ingestAttendance('2026-12-30')
  assert.equal(result.ok, true)
  const call = calls('ingest_attendance')[0]
  assert.equal(call.body.p_branch_id, config.branchId)
  assert.equal(call.body.p_ingest_key, config.ingestKey)
  assert.equal(call.body.p_work_date, '2026-12-30')
  assert.deepEqual(call.body.p_staff, [
    { external_id: 'e1', name: 'أحمد', role: 'كاشير' },
    { external_id: 'e2', name: 'منى', role: 'ويتر' },
  ])
  // الاسم في الحضور هو نفسه الاسم في الموظفين بالحرف
  assert.deepEqual(call.body.p_attendance, [
    { name: 'أحمد', check_in_at: '2026-12-30T08:05:00+02:00', check_out_at: null, status: 'late', late_minutes: 5 },
    { name: 'منى', check_in_at: null, check_out_at: null, status: 'absent', late_minutes: 0 },
  ])
})

test('مفيش درج اتفتح على الجهاز؟ مفيش صف بيتعرض على اللوحة', async () => {
  sent.length = 0
  const result = await ingestDrawer('2026-12-30')
  assert.equal(result.ok, true)
  assert.equal(calls('ingest_drawer').length, 0)
})

test('فتح الدرج: العهدة والوقت واللي فتحه، ومن غير متوقع ولا معدود', async () => {
  sent.length = 0
  openDrawer('2026-12-30', { by: 'أحمد', openingFloat: 200, at: new Date('2026-12-30T08:00:00+02:00') })
  const result = await ingestDrawer('2026-12-30')
  assert.equal(result.ok, true)
  const call = calls('ingest_drawer')[0]
  assert.equal(call.body.p_business_date, '2026-12-30')
  assert.equal(call.body.p_ingest_key, config.ingestKey)
  assert.deepEqual(call.body.p_drawer, {
    opened_at: '2026-12-30T06:00:00.000Z',
    opening_float: 200,
    opened_by: 'أحمد',
  })
})

test('قفل الدرج: المتوقع والمعدود مع بعض، والفرق هو اللي اللوحة بتحسبه', async () => {
  sent.length = 0
  const opened = readDrawer('2026-12-30')
  assert.ok(opened)
  const expected = expectedDrawerCash({ openingFloat: opened.openingFloat, cashCollected: 420 })
  assert.equal(expected, 620)
  const closed = closeDrawer(opened, { by: 'أحمد', counted: 615, expected, at: new Date('2026-12-30T23:30:00+02:00') })
  const result = await ingestDrawer('2026-12-30')
  assert.equal(result.ok, true)
  assert.deepEqual(calls('ingest_drawer')[0].body.p_drawer, {
    opened_at: '2026-12-30T06:00:00.000Z',
    opening_float: 200,
    opened_by: 'أحمد',
    expected: 620,
    counted: 615,
    closed_at: '2026-12-30T21:30:00.000Z',
    closed_by: 'أحمد',
  })
  assert.equal(closed.counted - closed.expected, -5)
})

test('نبضة الساعة بترفع الساعة والحضور والدرج مع بعض', async () => {
  sent.length = 0
  const result = await syncNow('quarter')
  assert.equal(result.ok, true)
  assert.equal(calls('ingest_hourly_summary').length, 1)
  assert.equal(calls('ingest_attendance').length, 1)
  assert.equal(calls('ingest_drawer').length, 1)
  // الحضور بيتبعت لتاريخ اليوم الحقيقي، والدرج على يوم التشغيل
  assert.match(calls('ingest_attendance')[0].body.p_work_date, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(calls('ingest_drawer')[0].body.p_business_date, '2026-12-30')
})

test('جهاز فرعي ما بيرفعش درج ولا حضور على موقع المالك', async () => {
  globalThis.window.localStorage.setItem('egsoft.device.role', 'client')
  try {
    sent.length = 0
    assert.equal((await ingestDrawer('2026-12-30')).ok, true)
    assert.equal((await ingestAttendance('2026-12-30')).ok, true)
    assert.equal(sent.length, 0)
  } finally {
    globalThis.window.localStorage.removeItem('egsoft.device.role')
  }
})

test('الواي فاي في «أكثر الأصناف» سطر واحد بالدقايق: ترابيزتين ساعة + ساعة = 120 دقيقة', async () => {
  const kept = data.order_items
  data.order_items = [
    // ترابيزة 1: ساعة في الشريحة الأولى، وترابيزة 2: ساعة في نفس الشريحة (سطرين لجلسين مختلفين)
    { order_id: 'o1', product_id: null, product_name: 'واي فاي — الشريحة 1 (من 0 دقيقة)', quantity: 60, line_total: 60, wifi_slice_index: 1 },
    { order_id: 'o2', product_id: null, product_name: 'واي فاي — الشريحة 1 (من 0 دقيقة)', quantity: 60, line_total: 60, wifi_slice_index: 1 },
    { order_id: 'o1', product_id: null, product_name: 'شاي', quantity: 3, line_total: 45, wifi_slice_index: null },
  ]
  try {
    sent.length = 0
    assert.equal((await ingestHour(hour)).ok, true)
    const top = calls('ingest_hourly_summary')[0].body.p_payload.top_items
    const wifi = top.filter((row) => row.unit === 'دقيقة')
    assert.equal(wifi.length, 1)
    assert.equal(wifi[0].quantity, 120)
    assert.equal(wifi[0].revenue, 120)
    const tea = top.find((row) => row.name === 'شاي')
    assert.deepEqual(tea, { product_id: '', name: 'شاي', category: '', quantity: 3, revenue: 45, unit: 'قطعة' })
  } finally {
    data.order_items = kept
  }
})
