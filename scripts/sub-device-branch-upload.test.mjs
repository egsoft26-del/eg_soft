// الجهاز الفرعي ورفع الفرع: الفرع مالوش أي دعوة بالرفع على موقع المالك.
// 1) شاشة الأجهزة ما بتعرضش كارت «رفع بيانات الفرع للوحة المالك» على الفرع خالص.
// 2) ولا مسار رفع أو تسجيل بيعمل أي طلب على الموقع من الفرع، حتى لو حد نادى الدالة بنفسه.
// 3) كود المحل اللي مع الفرع هو اللي الجهاز الرئيسي نشره، مش كود من خانة المثبّت.
// التشغيل: npm run test:sub-branch

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const CONFIG_KEY = 'egsoft.sync.config'
const MAIN_URL = 'http://desk-main:8000'

const { publishBranchLink, readMainBranch, readMainShopCode, readSyncConfig, registerBranch, syncBranchFromMain, syncNow } = await import('../src/renderer/src/lib/branchSync.ts')
const { fetchTableQrRows } = await import('../src/renderer/src/lib/tableQr.ts')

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

// الفرع اللي اتسطّب بكود من المثبّت: الكود ده هو اللي الموقع رفضه («كود المتجر غلط»).
const mainBranch = { shopCode: 'EE0819800E', branchId: 'branch-1', ingestKey: 'ingest-1', machineId: 'machine-main' }

const installedConfig = { shopCode: 'WRONGSHOP1', branchCode: 'BR-TEST0001', branchName: 'فرع الصالة' }

const installBrowser = ({ role = 'sub', url = '', config = installedConfig, announce = null, bridgeExtra = {} }) => {
  const calls = []
  globalThis.window = {
    localStorage: makeStorage(config ? { [CONFIG_KEY]: JSON.stringify(config) } : {}),
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    egsoft: {
      installerDevice: { role, url, key: 'key-1', link: '', branchName: '', currency: '', restaurantName: '', branchCode: '', restaurantCode: '', setupMode: role === 'sub' ? 'branch' : 'new', problem: '', source: '' },
      ...bridgeExtra,
    },
  }
  globalThis.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} }
  globalThis.fetch = async (input) => {
    const address = String(input)
    calls.push(address)
    if (address.endsWith('/gateway/branch')) {
      if (announce === 'offline') throw new Error('EHOSTUNREACH')
      return new Response(JSON.stringify(announce || {}), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (address.includes('/rest/v1/rpc/sync_dining_tables')) {
      return new Response(JSON.stringify({ ok: true, created: 0, tables: [{ label: '1', url: 'https://site/#/t/abc', active: true }, { label: '2', url: 'https://site/#/t/def', active: true }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { calls }
}

test('شاشة الأجهزة: كارت رفع بيانات الفرع جوه شرط الجهاز الرئيسي', () => {
  const page = read('src/renderer/src/pages/DevicesSettingsPage.tsx')
  assert.match(page, /\{role === 'server' && <section className="panel devices-card devices-sync-card">/, 'الكارت مش متقفّل على الرئيسي')
  assert.match(page, /ارفع دلوقتي[\s\S]{0,200}?<\/section>\}/, 'الكارت مش مقفول بعد أزراره')
})

test('الفرع: ولا رفع ولا تسجيل، ومفيش أي طلب على الموقع', async () => {
  const env = installBrowser({})
  const sync = await syncNow('manual')
  assert.equal(sync.status, 'skipped')
  assert.match(sync.message, /الجهاز الرئيسي/)
  const registration = await registerBranch()
  assert.equal(registration.ok, false)
  assert.match(registration.message, /الجهاز الرئيسي/)
  assert.deepEqual(env.calls, [], 'الفرع عمل طلب على الموقع: ' + env.calls.join(', '))
})

test('الفرع: كود المحل بييجي من الرئيسي، مش من المثبّت', async () => {
  installBrowser({ url: MAIN_URL, announce: mainBranch })
  assert.equal(readSyncConfig().shopCode, 'WRONGSHOP1')
  const link = await syncBranchFromMain()
  assert.equal(link.shopCode, 'EE0819800E')
  assert.equal(readMainShopCode(), 'EE0819800E')
  assert.equal(readMainBranch().branchId, 'branch-1')
  assert.equal(readSyncConfig().shopCode, 'EE0819800E', 'الفرع لسه شايل كود المثبّت')
})

test('الفرع: الرئيسي مش سامع، بيفضل على اللي معاه من غير ما يفشل', async () => {
  installBrowser({ url: MAIN_URL, announce: 'offline' })
  const link = await syncBranchFromMain()
  assert.equal(link, null)
  assert.equal(readSyncConfig().shopCode, 'WRONGSHOP1')
  assert.equal(readMainShopCode(), '')
})

test('الفرع: الرئيسي بيرد بكود مش مفهوم، ما بيتحفظش', async () => {
  installBrowser({ url: MAIN_URL, announce: { shopCode: '  ', branchId: '', ingestKey: '' } })
  const link = await syncBranchFromMain()
  assert.equal(link.branchId, '')
  assert.equal(readSyncConfig().shopCode, 'WRONGSHOP1')
})

test('الرئيسي: بيحتفظ بكوده وبينشره للفرع، وما بياخدش كود من حد', async () => {
  const published = []
  const env = installBrowser({
    role: 'main',
    url: MAIN_URL,
    config: { shopCode: 'EE0819800E', branchCode: 'BR-TEST0001', branchId: 'branch-1', ingestKey: 'ingest-1' },
    announce: mainBranch,
    bridgeExtra: { publishBranchLink: async (link) => { published.push(link); return { ok: true } } },
  })
  const link = await syncBranchFromMain()
  assert.equal(link, null)
  assert.equal(readSyncConfig().shopCode, 'EE0819800E')
  assert.deepEqual(env.calls, [], 'الرئيسي سأل حد عن كوده')
  await publishBranchLink()
  assert.deepEqual(published, [{ shopCode: 'EE0819800E', branchId: 'branch-1', ingestKey: 'ingest-1', machineId: '' }])
})

test('الرئيسي قبل التسجيل ما بينشرش ربط ناقص، والفرع ما بينشرش أبدًا', async () => {
  const published = []
  installBrowser({ role: 'main', url: MAIN_URL, config: { shopCode: 'EE0819800E', branchCode: 'BR-TEST0001' }, bridgeExtra: { publishBranchLink: async (link) => { published.push(link); return { ok: true } } } })
  await publishBranchLink()
  assert.deepEqual(published, [], 'الرئيسي نشر ربط قبل ما الفرع يتسجل')
  installBrowser({ url: MAIN_URL, config: { shopCode: 'EE0819800E', branchCode: 'BR-TEST0001', branchId: 'branch-1', ingestKey: 'ingest-1' }, bridgeExtra: { publishBranchLink: async (link) => { published.push(link); return { ok: true } } } })
  await publishBranchLink()
  assert.deepEqual(published, [], 'الفرع نشر ربط')
})

test('البوابة بتقول ربط الفرع للأجهزة الفرعية، والبرنامج الرئيسي هو اللي بيكتبه', () => {
  const gateway = read('resources/backend/gateway/server.js')
  assert.match(gateway, /branch-link\.json/, 'البوابة مش بتقرا ربط الفرع')
  assert.match(gateway, /'\/gateway\/branch'/, 'مفيش مسار بيرجّع ربط الفرع')
  assert.match(gateway, /shopCode: shopCode\(\)/, 'الهوية اللي البوابة بتقولها مالهاش كود محل')
  const main = read('src/main/index.ts')
  assert.match(main, /egsoft:branch-publish/)
  assert.match(main, /role === 'sub'\) return \{ ok: false, message: 'الجهاز الفرعي ما بينشرش ربط الفرع/, 'الفرعي يقدر ينشر ربط الفرع')
  const backend = read('src/main/backend.ts')
  assert.match(backend, /gatewayScriptChanged/, 'البوابة القديمة مش بتقوم بالكود الجديد')
})

test('ورقة أكواد الطاولات: بتتطبع من الفرع بربط الرئيسي، مش مرفوضة', async () => {
  const env = installBrowser({ url: MAIN_URL, announce: mainBranch })
  const sheet = await fetchTableQrRows(['1', '2'])
  assert.equal(sheet.ok, true, sheet.message)
  assert.equal(sheet.rows.length, 2)
  const call = env.calls.find(url => url.includes('/rest/v1/rpc/sync_dining_tables'))
  assert.ok(call, 'الفرع ما طلبش الأكواد من الموقع: ' + env.calls.join(', '))
})

test('ورقة أكواد الطاولات: شاشة الصالات فيها طباعة وحفظ PDF من أي جهاز', () => {
  const page = read('src/renderer/src/pages/DiningManagementPage.tsx')
  assert.match(page, /اطبع QR للطاولات/, 'زرار الطباعة اتشال من الفرع')
  assert.match(page, /saveQrSheetPdf/, 'مفيش حفظ PDF للورقة')
  assert.match(page, /exportPdf\(sheet\.html, 'EGSOFT-Table-QR-/, 'الحفظ مش بيصدّر نفس الورقة')
  assert.doesNotMatch(page, /QR_MAIN_ONLY/, 'لسه فيه منع طباعة على الفرع')
})
