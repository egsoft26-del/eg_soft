// طلبات الطاولات على الجهازين: الفرعي مالوش أي سؤال للموقع ومفيش عنده أي رسالة،
// والرئيسي بيسأل وبيقف عند حالة الإعداد لو الفرع لسه مش مربوط، وبيقول «مش واصلة» لو الموقع مش راد.
// التشغيل: npm run test:table-orders

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const CONFIG_KEY = 'egsoft.sync.config'

const { startTableOrderPoll } = await import('../src/renderer/src/lib/tableOrders.ts')
const { tableOrderNotice } = await import('../src/renderer/src/lib/tableOrderNotice.ts')

// فرع متسجل على اللوحة: فيه branch_id و ingest_key.
const linkedConfig = { shopCode: 'EE0819800E', branchId: 'branch-1', ingestKey: 'key-1', branchCode: 'BR-TEST0001' }

const makeStorage = (entries) => {
  const map = new Map(Object.entries(entries))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    key: index => [...map.keys()][index] ?? null,
    get length() { return map.size },
  }
}

// بيئة نافذة مصغّرة: المؤقتات بتتجمع في طابور بنشغّله بإيدينا، وfetch بيتسجل كل نداء.
const installBrowser = ({ role = 'main', installerFile = true, config = null, savedRole = '', reachable = true }) => {
  const timers = []
  let nextId = 1
  const calls = []
  const storage = makeStorage({
    ...(config ? { [CONFIG_KEY]: JSON.stringify(config) } : {}),
    ...(savedRole ? { 'egsoft.device.role': savedRole } : {}),
  })
  globalThis.window = {
    localStorage: storage,
    setTimeout: (fn) => { const id = nextId++; timers.push({ id, fn }); return id },
    clearTimeout: (id) => { const at = timers.findIndex(timer => timer.id === id); if (at >= 0) timers.splice(at, 1) },
    egsoft: installerFile
      ? { installerDevice: { role, url: '', key: '', link: '', branchName: '', currency: '', problem: '', source: '' } }
      : undefined,
  }
  globalThis.document = { visibilityState: 'visible' }
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (!reachable) throw new TypeError('fetch failed')
    return new Response(JSON.stringify({ order: null, pending_count: 0 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return {
    calls,
    pendingTimers: () => timers.length,
    // بنشغّل المؤقتات اللي اتجدولت زي ما كانت هتشتغل في الوقت الحقيقي.
    drain: async (steps = 20) => {
      for (let step = 0; step < steps && timers.length; step += 1) {
        const timer = timers.shift()
        await timer.fn()
      }
    },
  }
}

const startPoll = () => {
  const state = { unreachable: false, reachableCalls: [], links: [], orders: [] }
  const stop = startTableOrderPoll(
    (order, pending) => state.orders.push({ order, pending }),
    (reason) => state.links.push('blocked:' + reason),
    (reachable) => { state.unreachable = !reachable; state.reachableCalls.push(reachable) },
    (link) => state.links.push(link),
  )
  return { stop, state }
}

test('الجهاز الفرعي: مفيش أي طلب للموقع ومفيش مؤقت ومفيش رسالة', async () => {
  // أصعب حالة: الفرعي عنده إعدادات فرع متسجل كمان — برضه ما بيسألش.
  const env = installBrowser({ role: 'sub', config: linkedConfig, reachable: true })
  const { stop, state } = startPoll()
  await env.drain()
  assert.equal(env.calls.length, 0, 'الفرعي عمل طلب للموقع')
  assert.equal(env.pendingTimers(), 0, 'الفرعي جدول سؤال')
  assert.deepEqual(state.reachableCalls, [])
  assert.deepEqual(state.links, [])
  // والرسالة ما تظهرش على الفرعي في أي تركيبة.
  for (const linked of [true, false]) {
    for (const unreachable of [true, false]) {
      assert.equal(tableOrderNotice({ mainDevice: false, linked, unreachable }), '')
    }
  }
  stop()
})

test('جهاز فرعي قديم من غير ملف مثبّت: الدور المحفوظ client بيمنع السؤال', async () => {
  const env = installBrowser({ installerFile: false, savedRole: 'client', config: linkedConfig, reachable: true })
  const { stop } = startPoll()
  await env.drain()
  assert.equal(env.calls.length, 0)
  assert.equal(env.pendingTimers(), 0)
  stop()
})

test('الرئيسي والفرع مش مربوط: مفيش طلب، مفيش «مش واصلة»، ورسالة الإعداد بس', async () => {
  const env = installBrowser({ role: 'main', config: { shopCode: 'EE0819800E' }, reachable: false })
  const { stop, state } = startPoll()
  await env.drain()
  assert.equal(env.calls.length, 0, 'الرئيسي سأل الموقع والفرع لسه مش مربوط')
  assert.equal(state.unreachable, false)
  assert.deepEqual([...new Set(state.links)], ['unlinked'])
  assert.equal(tableOrderNotice({ mainDevice: true, linked: false, unreachable: state.unreachable }), 'setup')
  stop()
})

test('الرئيسي والفرع مربوط والموقع مش راد: السؤال بيتم والرسالة بتظهر', async () => {
  const env = installBrowser({ role: 'main', config: linkedConfig, reachable: false })
  const { stop, state } = startPoll()
  await env.drain()
  assert.ok(env.calls.length >= 2, 'الرئيسي ما سألش الموقع')
  assert.ok(env.calls.every(url => url.includes('/rpc/claim_next_table_order')), 'طلب غير متوقع: ' + env.calls.join(', '))
  assert.equal(state.unreachable, true)
  assert.equal(tableOrderNotice({ mainDevice: true, linked: true, unreachable: state.unreachable }), 'unreachable')
  stop()
})

test('الرئيسي والفرع مربوط والموقع شغال: سؤال عادي من غير أي رسالة', async () => {
  const env = installBrowser({ role: 'main', config: linkedConfig, reachable: true })
  const { stop, state } = startPoll()
  await env.drain(5)
  assert.ok(env.calls.length >= 1)
  assert.equal(state.unreachable, false)
  assert.deepEqual([...new Set(state.links)], ['linked'])
  assert.equal(tableOrderNotice({ mainDevice: true, linked: true, unreachable: state.unreachable }), '')
  stop()
})


test('النافذة في الخلفية: طلب الطاولة بيتاخد برضه', async () => {
  const env = installBrowser({ role: 'main', config: linkedConfig, reachable: true })
  // نفس اللحظة اللي بيفتح فيها الكاشير المتصفح: النافذة بقت مش ظاهرة
  globalThis.document = { visibilityState: 'hidden' }
  const { stop } = startPoll()
  await env.drain(2)
  assert.ok(env.calls.length > 0, 'السؤال وقف لما النافذة اختفت')
  stop()
})

test('مفيش سؤال بطلبات العملاء بيقف على ظهور النافذة', async () => {
  const { readFileSync } = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const { dirname, join } = await import('node:path')
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  for (const file of ['tableOrders.ts', 'menuOrders.ts', 'tableOrderInbox.ts', 'orderDetails.ts']) {
    const source = readFileSync(join(root, 'src/renderer/src/lib', file), 'utf8')
    assert.doesNotMatch(source, /document\.visibilityState === 'hidden'/, file + ' لسه بيقف لما النافذة تختفي')
  }
})
