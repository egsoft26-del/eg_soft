// الصالات على الأجهزة: كل جهاز مسؤول عن صالات معينة، وطلب الطاولة من كود QR بيظهر
// على الجهاز المسؤول عن صالة الطاولة بس. الاختبار بيغطي:
//   • اسم الجهاز ومين مسؤول عن الصالة، وقرار «أعرضه هنا ولا حوّله».
//   • الطابور اللي الرئيسي بيسجّل فيه طلب جهاز تاني: مابيتكتبش فوق قرار اتاخد،
//     والطلب اللي وقته فات بيتشال.
//   • القرار اللي الجهاز خده، والرد اللي الرئيسي بيوصّله للوحة، وإنه مايعيدش
//     محاولة على طلب بقى مالوش لازمة.
//   • إن الترحيل متسجل في قائمة الترحيلات وفي الإصلاح الذاتي.
// التشغيل: npm run test:device-halls

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

// ---------- بديل عميل قاعدة البيانات ----------
// الجداول بتتخزن في مصفوفات، والاستعلامات اللي الكود بيستخدمها بس هي اللي متعمولة.
const tables = { device_halls: [], device_table_orders: [], device_channels: [], device_menu_orders: [] }
const queries = []

const matchRow = (row, filters) => filters.every(([op, column, value]) => {
  const cell = row[column]
  if (op === 'eq') return cell === value
  if (op === 'in') return Array.isArray(value) && value.includes(cell)
  if (op === 'is') return value === null ? cell === null || cell === undefined : cell === value
  if (op === 'lt') return String(cell) < String(value)
  if (op === 'contains') return Array.isArray(cell) && (Array.isArray(value) ? value : [value]).every(item => cell.includes(item))
  return true
})

const makeQuery = (table, action, payload, options) => {
  const filters = []
  const state = { order: null, limit: null, returnRows: false }
  const run = () => {
    const rows = tables[table] || []
    if (action === 'select') {
      let picked = rows.filter(row => matchRow(row, filters))
      if (state.order) picked = [...picked].sort((a, b) => String(a[state.order.column] || '').localeCompare(String(b[state.order.column] || '')) * (state.order.ascending === false ? -1 : 1))
      if (state.limit) picked = picked.slice(0, state.limit)
      return { data: picked.map(row => ({ ...row })), error: null }
    }
    if (action === 'upsert') {
      const existing = rows.find(row => row[options?.onConflict || 'id'] === payload[options?.onConflict || 'id'])
      if (existing) { if (!options?.ignoreDuplicates) Object.assign(existing, payload) }
      else rows.push({ ...payload })
      return { data: null, error: null }
    }
    if (action === 'update') {
      const touched = []
      for (const row of rows) if (matchRow(row, filters)) { Object.assign(row, payload); touched.push({ ...row }) }
      return { data: state.returnRows ? touched : null, error: null }
    }
    if (action === 'delete') {
      const keep = rows.filter(row => !matchRow(row, filters))
      tables[table].length = 0
      tables[table].push(...keep)
      return { data: null, error: null }
    }
    return { data: null, error: null }
  }
  const builder = {
    eq(column, value) { filters.push(['eq', column, value]); return builder },
    in(column, value) { filters.push(['in', column, value]); return builder },
    is(column, value) { filters.push(['is', column, value]); return builder },
    lt(column, value) { filters.push(['lt', column, value]); return builder },
    contains(column, value) { filters.push(['contains', column, value]); return builder },
    select() { state.returnRows = true; return builder },
    maybeSingle() { return Promise.resolve((() => { const result = run(); return { data: (result.data || [])[0] ?? null, error: result.error } })()) },
    order(column, settings) { state.order = { column, ascending: settings?.ascending !== false }; return builder },
    limit(value) { state.limit = value; return builder },
    then(resolve, reject) { try { resolve(run()) } catch (error) { reject(error) } },
  }
  return builder
}

globalThis.__supabaseFake = {
  from(table) {
    const base = { table, rows: tables[table] }
    return {
      select() { queries.push(['select', table]); return makeQuery(table, 'select') },
      upsert(payload, options) { queries.push(['upsert', table]); return makeQuery(table, 'upsert', payload, options) },
      update(payload) { queries.push(['update', table]); return makeQuery(table, 'update', payload) },
      delete() { queries.push(['delete', table]); return makeQuery(table, 'delete') },
      insert(payload) { queries.push(['insert', table]); return makeQuery(table, 'upsert', payload) },
      ...base,
    }
  },
}

const { deviceHasChannel, deviceLabel, devicesForChannel, hallOwner, hallOwnerName, hallsForDevice, routeForDevice, tablesForDevice } = await import('../src/renderer/src/lib/deviceHalls.ts')
const { cleanupDeviceOrders, decisionIsFinal, dropDeviceOrder, handOffTableOrder, markDecisionRelayed, readDecisionsToRelay, readDeviceInbox, recordDeviceDecision } = await import('../src/renderer/src/lib/tableOrderInbox.ts')
const { claimDeviceMenuOrder, dropDeviceMenuOrder, markMenuDecisionRelayed, queueMenuOrder, readDeviceMenuInbox, readMenuDecisionsToRelay, recordDeviceMenuDecision, releaseStaleMenuClaims } = await import('../src/renderer/src/lib/menuOrderInbox.ts')

const reset = () => {
  tables.device_halls.length = 0
  tables.device_table_orders.length = 0
  tables.device_channels.length = 0
  tables.device_menu_orders.length = 0
  queries.length = 0
}

const menuOrder = (id, overrides = {}) => ({
  id,
  kind: 'delivery',
  customer_name: 'عميل',
  customer_phone: '01000000000',
  customer_address: 'شارع',
  items: [{ item_id: 'p1', name: 'كشري', qty: 1, price: 60, line_total: 60, variant_id: null, variant_name: null, note: '' }],
  lines_count: 1,
  units_count: 1,
  subtotal: 60,
  total: 60,
  service_amount: 0,
  tax_amount: 0,
  currency: 'EGP',
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 8 * 60_000).toISOString(),
  note: '',
  ...overrides,
})

const boardOrder = (id, overrides = {}) => ({
  id,
  table_label: '5',
  items: [{ item_id: 'p1', name: 'كشري', qty: 1, price: 60, line_total: 60, variant_id: null, variant_name: null, note: '' }],
  total: 60,
  service_amount: 0,
  tax_amount: 0,
  currency: 'EGP',
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 4 * 60_000).toISOString(),
  note: '',
  lines_count: 1,
  units_count: 1,
  ...overrides,
})

const assignments = [
  { hall_id: 'hall-a', device_id: 'MAIN-1', device_name: 'الجهاز الرئيسي' },
  { hall_id: 'hall-b', device_id: 'SUB-2', device_name: 'جهاز فرعي 2' },
]

test('اسم الجهاز: الرئيسي باسمه، والفرعي بآخر حرفين من بصمته', () => {
  assert.equal(deviceLabel('main', 'abc'), 'الجهاز الرئيسي')
  assert.equal(deviceLabel('sub', 'ABCD-1234'), 'جهاز فرعي 1234')
  assert.equal(deviceLabel('sub', ''), 'جهاز فرعي')
})

test('مين مسؤول عن الصالة', () => {
  assert.equal(hallOwner(assignments, 'hall-b'), 'SUB-2')
  assert.equal(hallOwner(assignments, 'hall-c'), '')
  assert.equal(hallOwner(assignments, ''), '')
  assert.equal(hallOwnerName(assignments, 'hall-b'), 'جهاز فرعي 2')
  assert.equal(hallOwnerName(assignments, 'hall-c'), '')
})

test('شاشة الصالات: طاولات صالات الجهاز بس، والجهاز اللي مفيش عليه صالة بيعرض الكل', () => {
  const tables = [
    { id: 't1', hallId: 'hall-a' },
    { id: 't2', hallId: 'hall-b' },
    { id: 't3', hallId: 'hall-b' },
    { id: 't4', hallId: 'hall-c' },
  ]
  // جهاز متعلم على صالة واحدة: طاولاتها بس
  assert.deepEqual(tablesForDevice(tables, assignments, 'SUB-2').map(row => row.id), ['t2', 't3'])
  // الرئيسي متعلم على صالة تانية
  assert.deepEqual(tablesForDevice(tables, assignments, 'MAIN-1').map(row => row.id), ['t1'])
  // جهاز من غير أي صالة: كل الطاولات زي الأول (إعداد لسه ما اتعملش ما يقفلش الشاشة)
  assert.deepEqual(tablesForDevice(tables, assignments, 'SUB-9').map(row => row.id), ['t1', 't2', 't3', 't4'])
  assert.deepEqual(tablesForDevice(tables, [], 'MAIN-1').map(row => row.id), ['t1', 't2', 't3', 't4'])
  // جهاز لسه بيتقرا (مفيش رقم): كل الطاولات، مفيش شاشة فاضية في أول ثانية
  assert.deepEqual(tablesForDevice(tables, assignments, '').map(row => row.id), ['t1', 't2', 't3', 't4'])
  // صالات الجهاز نفسها
  assert.deepEqual(hallsForDevice(assignments, 'SUB-2'), ['hall-b'])
  assert.deepEqual(hallsForDevice(assignments, 'SUB-9'), [])
  assert.deepEqual(hallsForDevice(assignments, ''), [])
})

test('الطلب بيتعرض على الجهاز المسؤول بس، والصالة اللي على أي جهاز بتفضل على الرئيسي', () => {
  // صالة على الجهاز ده: يتعرض هنا
  assert.deepEqual(routeForDevice({ hallId: 'hall-b', assignments, myDeviceId: 'SUB-2' }), { route: 'show', deviceId: 'SUB-2' })
  // صالة على جهاز تاني: بيتحول للجهاز ده
  assert.deepEqual(routeForDevice({ hallId: 'hall-b', assignments, myDeviceId: 'MAIN-1' }), { route: 'handoff', deviceId: 'SUB-2' })
  // صالة مش متعلمة على أي جهاز: الرئيسي بيعرضها زي الأول
  assert.deepEqual(routeForDevice({ hallId: 'hall-z', assignments, myDeviceId: 'MAIN-1' }), { route: 'show', deviceId: 'MAIN-1' })
  // طاولة مش موجودة (مفيش صالة): تتعرض على اللي ماسك الطلب
  assert.deepEqual(routeForDevice({ hallId: '', assignments, myDeviceId: 'MAIN-1' }), { route: 'show', deviceId: 'MAIN-1' })
})

test('الطلب بيتسجل للجهاز المسؤول مرة واحدة، والقرار اللي اتاخد مايتكتبش فوقه', async () => {
  reset()
  const order = boardOrder('11111111-1111-1111-1111-111111111111')
  assert.equal((await handOffTableOrder(order, 'SUB-2')).ok, true)
  assert.equal(tables.device_table_orders.length, 1)
  assert.equal(tables.device_table_orders[0].state, 'pending')
  assert.equal(tables.device_table_orders[0].device_id, 'SUB-2')

  // الجهاز قرر، والرئيسي سأل اللوحة تاني وسجّل نفس الطلب: القرار بيفضل زي ما هو
  await recordDeviceDecision({ boardOrderId: order.id, accept: true, invoiceNumber: 42, tableOpen: false })
  assert.equal(tables.device_table_orders[0].state, 'accepted')
  await handOffTableOrder(order, 'SUB-2')
  assert.equal(tables.device_table_orders.length, 1)
  assert.equal(tables.device_table_orders[0].state, 'accepted')
  assert.equal(tables.device_table_orders[0].invoice_number, 42)
})

test('الطابور بيرجّع الطلبات المستنية بس، والطلب اللي وقته فات بيتشال', async () => {
  reset()
  await handOffTableOrder(boardOrder('22222222-2222-2222-2222-222222222222'), 'SUB-2')
  await handOffTableOrder(boardOrder('33333333-3333-3333-3333-333333333333', { expires_at: new Date(Date.now() - 60_000).toISOString() }), 'SUB-2')
  await handOffTableOrder(boardOrder('44444444-4444-4444-4444-444444444444'), 'OTHER-9')
  const rows = await readDeviceInbox('SUB-2')
  assert.deepEqual(rows.map(row => row.boardOrderId), ['22222222-2222-2222-2222-222222222222'])
  assert.equal(rows[0].order.table_label, '5')
  // الطلب اللي وقته فات اتشال من الجدول
  assert.equal(tables.device_table_orders.some(row => row.board_order_id === '33333333-3333-3333-3333-333333333333'), false)
})

test('قرار الجهاز: القبول بيروح برقم الفاتورة، والرفض بكود معروف', async () => {
  reset()
  await handOffTableOrder(boardOrder('55555555-5555-5555-5555-555555555555'), 'SUB-2')
  await recordDeviceDecision({ boardOrderId: '55555555-5555-5555-5555-555555555555', accept: false, refuseCode: 'sold_out', refuseReason: 'خلص', tableOpen: true })
  const row = tables.device_table_orders[0]
  assert.equal(row.state, 'refused')
  assert.equal(row.refuse_code, 'sold_out')
  assert.equal(row.table_open, true)
  assert.equal(row.invoice_number, null)
  const pending = await readDecisionsToRelay()
  assert.equal(pending.length, 1)
  assert.equal(pending[0].accept, false)
  assert.equal(pending[0].refuseCode, 'sold_out')
})

test('الرد اللي وصل للوحة مابيتعادش، واللي بقى مالوش لازمة بيتقفل', async () => {
  reset()
  await handOffTableOrder(boardOrder('66666666-6666-6666-6666-666666666666'), 'SUB-2')
  await recordDeviceDecision({ boardOrderId: '66666666-6666-6666-6666-666666666666', accept: true, invoiceNumber: 7 })
  assert.equal((await readDecisionsToRelay()).length, 1)
  await markDecisionRelayed('66666666-6666-6666-6666-666666666666')
  assert.equal((await readDecisionsToRelay()).length, 0)
  assert.equal(tables.device_table_orders[0].state, 'done')

  assert.equal(decisionIsFinal('الطلب ده اتقرر خلاص.'), true)
  assert.equal(decisionIsFinal('وقت الطلب فات.'), true)
  assert.equal(decisionIsFinal('الطلب مش موجود.'), true)
  assert.equal(decisionIsFinal('تعذر إرسال القرار.'), false)
})

test('«لاحقًا» بيرجّع الطلب للطابور', async () => {
  reset()
  await handOffTableOrder(boardOrder('77777777-7777-7777-7777-777777777777'), 'SUB-2')
  assert.equal((await readDeviceInbox('SUB-2')).length, 1)
  assert.equal((await dropDeviceOrder('77777777-7777-7777-7777-777777777777')).ok, true)
  assert.equal((await readDeviceInbox('SUB-2')).length, 0)
})

test('الطلبات القديمة بتتشال من الجدول', async () => {
  reset()
  tables.device_table_orders.push({ board_order_id: 'old', device_id: 'SUB-2', payload: {}, state: 'done', created_at: new Date(Date.now() - 3 * 60 * 60_000).toISOString() })
  tables.device_table_orders.push({ board_order_id: 'new', device_id: 'SUB-2', payload: {}, state: 'pending', created_at: new Date().toISOString() })
  await cleanupDeviceOrders()
  assert.deepEqual(tables.device_table_orders.map(row => row.board_order_id), ['new'])
})

test('شاشتين الطاولات بيستعملوا نفس قاعدة الصالات: الصالات والطلب الجديد', () => {
  const pos = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'PosPage.tsx'), 'utf8')
  const newOrder = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'NewOrderPage.tsx'), 'utf8')
  assert.match(pos, /tablesForDevice\(diningTables, hallAccess/)
  assert.match(newOrder, /tablesForDevice\(rows, assignments/)
  // شاشة الصالات مابتترسمش من القايمة الكاملة، والطلب الجديد بيحط في حالته الطاولات المفلترة
  assert.doesNotMatch(pos, /\{diningTables\.map\(table/)
  assert.match(newOrder, /setTables\(mine\.map\(/)
})

test('شاشة الصالات بتسأل كل ثانية على بصمة صغيرة، والتحميل الكامل لما يحصل تغيير بس', () => {
  const pos = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'PosPage.tsx'), 'utf8')
  // السؤال السريع كل ثانية
  assert.match(pos, /window\.setInterval\(\(\) => \{ void probe\(\) \}, 1000\)/)
  // التحميل الكامل الدوري شبكة أمان، مش كل ثانية
  assert.match(pos, /window\.setInterval\(\(\) => \{ if \(!document\.hidden\) void loadOrders\(\) \}, 8000\)/)
  assert.doesNotMatch(pos, /setInterval\(tick, 4000\)/)
  // البصمة بتقرا الأوردرات المفتوحة بس، مش كل حاجة الشاشة محتاجاها
  assert.match(pos, /select\('id,table_id,total,paid_amount,printed_at'\)\.eq\('business_day_id', dayId\)\.eq\('status', 'open'\)/)
  // التحميل الكامل مابيتنادىش من السؤال غير لما البصمة تتغيّر
  assert.match(pos, /if \(stamp === openOrdersStampRef\.current\) return\n\s+openOrdersStampRef\.current = stamp\n\s+void loadOrders\(\)/)
})

test('الدليفري والتيك أواي: أكتر من جهاز على نفس النوع، ومفيش علامة = الرئيسي', () => {
  const channels = [
    { device_id: 'SUB-2', channel: 'delivery', device_name: 'جهاز فرعي 2' },
    { device_id: 'SUB-3', channel: 'delivery', device_name: 'جهاز فرعي 3' },
    { device_id: 'MAIN-1', channel: 'takeaway', device_name: 'الجهاز الرئيسي' },
  ]
  // النوع اللي على جهازين: الاتنين مسؤولين عنه، والطلب بيظهر عليهم كلهم
  assert.deepEqual(devicesForChannel(channels, 'delivery'), ['SUB-2', 'SUB-3'])
  assert.deepEqual(devicesForChannel(channels, 'takeaway'), ['MAIN-1'])
  // نوع مش متعلم على أي جهاز: مفيش أجهزة مسؤولة، والرئيسي بيعرضه زي الأول
  assert.deepEqual(devicesForChannel([], 'delivery'), [])
  assert.equal(deviceHasChannel(channels, 'delivery', 'SUB-3'), true)
  assert.equal(deviceHasChannel(channels, 'delivery', 'MAIN-1'), false)
  assert.equal(deviceHasChannel(channels, 'delivery', ''), false)
})

test('طلب المنيو بيتسجل للأجهزة المسؤولة مرة واحدة، وكل الأجهزة بتشوفه', async () => {
  reset()
  const order = menuOrder('aaaaaaaa-1111-1111-1111-111111111111')
  assert.equal((await queueMenuOrder(order, ['SUB-2', 'SUB-3'])).ok, true)
  assert.equal(tables.device_menu_orders.length, 1)
  assert.deepEqual(tables.device_menu_orders[0].device_ids, ['SUB-2', 'SUB-3'])
  // الجهازين بيشوفوه، وجهاز تالت لأ
  assert.equal((await readDeviceMenuInbox('SUB-2')).length, 1)
  assert.equal((await readDeviceMenuInbox('SUB-3')).length, 1)
  assert.equal((await readDeviceMenuInbox('SUB-9')).length, 0)
  // إعادة التسجيل بعد 90 ثانية (الرئيسي بيسأل اللوحة تاني) مابتكتبش فوق قرار
  await recordDeviceMenuDecision({ boardOrderId: order.id, accept: true, deviceId: 'SUB-2', invoiceNumber: 12, readyMinutes: 25 })
  await queueMenuOrder(order, ['SUB-2', 'SUB-3'])
  assert.equal(tables.device_menu_orders[0].state, 'accepted')
  assert.equal(tables.device_menu_orders[0].invoice_number, 12)
})

test('أول جهاز يمسك الطلب بيكسب، والتاني بيتقفل عنده من غير أوردر تاني', async () => {
  reset()
  const order = menuOrder('bbbbbbbb-2222-2222-2222-222222222222')
  await queueMenuOrder(order, ['SUB-2', 'SUB-3'])
  assert.equal(await claimDeviceMenuOrder(order.id, 'SUB-2'), 'claimed')
  assert.equal(await claimDeviceMenuOrder(order.id, 'SUB-3'), 'taken')
  // نفس الجهاز يقدر يكمّل لو الحفظ فشل في المرة اللي فاتت
  assert.equal(await claimDeviceMenuOrder(order.id, 'SUB-2'), 'claimed')
  // الجهاز التاني مايشوفهوش بعد المسك
  assert.equal((await readDeviceMenuInbox('SUB-3')).length, 0)
  assert.equal((await readDeviceMenuInbox('SUB-2')).length, 1)
  // طلب مش متسجل هنا خالص: الرئيسي بيتعامل معاه من اللوحة على طول
  assert.equal(await claimDeviceMenuOrder('cccccccc-3333-3333-3333-333333333333', 'MAIN-1'), 'none')
})

test('مسك قديم محدش كمّله بيرجع للطابور، والقرار بيوصل للوحة مرة واحدة', async () => {
  reset()
  const order = menuOrder('dddddddd-4444-4444-4444-444444444444')
  await queueMenuOrder(order, ['SUB-2', 'SUB-3'])
  await claimDeviceMenuOrder(order.id, 'SUB-2')
  // مسك من 5 دقايق ومحدش كمّله: جهاز تاني يقدر ياخده
  tables.device_menu_orders[0].decided_at = new Date(Date.now() - 5 * 60_000).toISOString()
  await releaseStaleMenuClaims()
  assert.equal(tables.device_menu_orders[0].state, 'pending')
  assert.equal(await claimDeviceMenuOrder(order.id, 'SUB-3'), 'claimed')

  await recordDeviceMenuDecision({ boardOrderId: order.id, accept: true, deviceId: 'SUB-3', invoiceNumber: 44, readyMinutes: 30 })
  const pending = await readMenuDecisionsToRelay()
  assert.equal(pending.length, 1)
  assert.equal(pending[0].accept, true)
  assert.equal(pending[0].invoiceNumber, 44)
  assert.equal(pending[0].readyMinutes, 30)
  await markMenuDecisionRelayed(order.id)
  assert.equal((await readMenuDecisionsToRelay()).length, 0)
  assert.equal(tables.device_menu_orders[0].state, 'done')

  // «لاحقًا» بيرجّع الطلب للطابور
  const next = menuOrder('eeeeeeee-5555-5555-5555-555555555555')
  await queueMenuOrder(next, ['SUB-2'])
  assert.equal(await claimDeviceMenuOrder(next.id, 'SUB-2'), 'claimed')
  await dropDeviceMenuOrder(next.id)
  assert.equal((await readDeviceMenuInbox('SUB-2')).length, 0)
})

test('الرئيسي بيوصّل قرارات طلبات المنيو كمان، والترحيل الجديد متسجل', () => {
  const relay = readFileSync(join(root, 'src', 'renderer', 'src', 'components', 'DeviceOrderRelay.tsx'), 'utf8')
  assert.match(relay, /startDecisionRelay\(\)/)
  assert.match(relay, /startMenuDecisionRelay\(\)/)
  const pos = readFileSync(join(root, 'src', 'renderer', 'src', 'pages', 'PosPage.tsx'), 'utf8')
  assert.match(pos, /devicesForChannel\(channelAccessRef\.current, order\.kind\)/)
  assert.match(pos, /queueMenuOrder\(order, targets\)/)
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  assert.match(backend, /const MIGRATIONS = \[[^\]]*'19-device-channels\.sql'/)
  assert.match(backend, /const REPAIR_MIGRATIONS = \[[^\]]*'19-device-channels\.sql'/)
  const sql = readFileSync(join(root, 'resources', 'backend', 'sql', '19-device-channels.sql'), 'utf8')
  assert.match(sql, /create table if not exists public\.device_channels/i)
  assert.match(sql, /create table if not exists public\.device_menu_orders/i)
  assert.match(sql, /alter table public\.device_channels enable row level security/i)
  assert.match(sql, /alter table public\.device_menu_orders enable row level security/i)
})

test('الترحيل متسجل في الترحيلات وفي الإصلاح الذاتي، وفيه الجدولين', () => {
  const backend = readFileSync(join(root, 'src', 'main', 'backend.ts'), 'utf8')
  assert.match(backend, /const MIGRATIONS = \[[^\]]*'18-device-halls\.sql'/)
  assert.match(backend, /const REPAIR_MIGRATIONS = \[[^\]]*'18-device-halls\.sql'/)
  const sql = readFileSync(join(root, 'resources', 'backend', 'sql', '18-device-halls.sql'), 'utf8')
  assert.match(sql, /create table if not exists public\.device_halls/i)
  assert.match(sql, /create table if not exists public\.device_table_orders/i)
  // الصالة على جهاز واحد: مفتاح أساسي على الصالة
  assert.match(sql, /hall_id uuid primary key references public\.dining_halls/i)
  assert.match(sql, /alter table public\.device_halls enable row level security/i)
  assert.match(sql, /alter table public\.device_table_orders enable row level security/i)
})
