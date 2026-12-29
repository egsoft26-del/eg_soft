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

const { publishCodes, readMainBranchCode, readMainShopCode, readSyncConfig, registerBranch, syncCodesFromMain, syncNow } = await import('../src/renderer/src/lib/branchSync.ts')
const { fetchTableQrRows, readMainQrCache } = await import('../src/renderer/src/lib/tableQr.ts')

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

const installBrowser = ({ role = 'sub', url = '', config = installedConfig, announce = null, qrCache = null, bridgeExtra = {} }) => {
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
    if (address.endsWith('/gateway/announce')) {
      if (announce === 'offline') throw new Error('EHOSTUNREACH')
      return new Response(JSON.stringify(announce || {}), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (address.endsWith('/gateway/table-qr')) {
      return new Response(JSON.stringify(qrCache || { rows: [], changed: [], missing: [], at: '' }), { status: 200, headers: { 'content-type': 'application/json' } })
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
  installBrowser({ url: MAIN_URL, announce: { shopCode: 'EE0819800E', branchCode: 'BR-MAIN0001' } })
  assert.equal(readSyncConfig().shopCode, 'WRONGSHOP1')
  assert.equal(readSyncConfig().branchCode, 'BR-TEST0001')
  const codes = await syncCodesFromMain()
  assert.equal(codes.shopCode, 'EE0819800E')
  assert.equal(codes.branchCode, 'BR-MAIN0001')
  assert.equal(readMainShopCode(), 'EE0819800E')
  assert.equal(readMainBranchCode(), 'BR-MAIN0001')
  // الفرع اتسطّب قبل التغيير: كوده القديم بيفضل محفوظ كاحتياطي، واللي بيتعرض هو كود الرئيسي.
  assert.equal(readSyncConfig().branchCode, 'BR-MAIN0001')
  assert.equal(JSON.parse(globalThis.window.localStorage.getItem(CONFIG_KEY)).branchCode, 'BR-TEST0001')
  assert.equal(readSyncConfig().shopCode, 'EE0819800E', 'الفرع لسه شايل كود المثبّت')
})

test('الفرع: الرئيسي مش سامع، بيفضل على اللي معاه من غير ما يفشل', async () => {
  installBrowser({ url: MAIN_URL, announce: 'offline' })
  const codes = await syncCodesFromMain()
  assert.equal(codes.shopCode, 'WRONGSHOP1')
  assert.equal(codes.branchCode, 'BR-TEST0001')
  assert.equal(readMainShopCode(), '')
  assert.equal(readMainBranchCode(), '')
})

test('الفرع: الرئيسي بيرد بكود مش مفهوم، ما بيتحفظش', async () => {
  installBrowser({ url: MAIN_URL, announce: { shopCode: '  ', branchCode: '  ' } })
  await syncCodesFromMain()
  assert.equal(readSyncConfig().shopCode, 'WRONGSHOP1')
  assert.equal(readSyncConfig().branchCode, 'BR-TEST0001')
})

test('الرئيسي: بيحتفظ بكوده وبينشره للفرع، وما بياخدش كود من حد', async () => {
  const published = []
  const env = installBrowser({
    role: 'main',
    url: MAIN_URL,
    config: { shopCode: 'EE0819800E', branchCode: 'BR-TEST0001', branchId: 'branch-1', ingestKey: 'ingest-1' },
    announce: { shopCode: 'SOMETHING1', branchCode: 'BR-OTHER001' },
    bridgeExtra: { publishCodes: async (codes) => { published.push(codes); return { ok: true } } },
  })
  const codes = await syncCodesFromMain()
  assert.equal(codes.shopCode, 'EE0819800E')
  assert.equal(codes.branchCode, 'BR-TEST0001')
  assert.deepEqual(env.calls, [], 'الرئيسي سأل حد عن كوده')
  publishCodes()
  assert.deepEqual(published, [{ shopCode: 'EE0819800E', branchCode: 'BR-TEST0001' }])
})

test('الفرع ما بينشرش الأكواد أبدًا', async () => {
  const published = []
  installBrowser({ url: MAIN_URL, config: { shopCode: 'EE0819800E', branchCode: 'BR-TEST0001', branchId: 'branch-1', ingestKey: 'ingest-1' }, bridgeExtra: { publishCodes: async (codes) => { published.push(codes); return { ok: true } } } })
  publishCodes()
  assert.deepEqual(published, [], 'الفرع نشر الأكواد')
})

test('البوابة بتنشر كود المحل وأكواد الطاولات، ومفيش مفتاح رفع على الشبكة', () => {
  const gateway = read('resources/backend/gateway/server.js')
  assert.match(gateway, /shop-code\.txt/, 'البوابة مش بتقرا كود المحل')
  assert.match(gateway, /branch-code\.txt/, 'البوابة مش بتقرا كود الفرع')
  assert.match(gateway, /shopCode: shopCode\(\)/, 'الهوية اللي البوابة بتقولها مالهاش كود محل')
  assert.match(gateway, /branchCode: branchCode\(\)/, 'الهوية اللي البوابة بتقولها مالهاش كود فرع')
  assert.match(gateway, /'\/gateway\/table-qr'/, 'مفيش مسار بيرجّع أكواد الطاولات للفرع')
  assert.doesNotMatch(gateway, /ingestKey|ingest_key/, 'البوابة بترجّع مفتاح رفع للفرع')
  const main = read('src/main/index.ts')
  assert.match(main, /egsoft:codes-publish/)
  assert.match(main, /egsoft:table-qr-publish/)
  assert.match(main, /role === 'sub'\) return \{ ok: false, message: 'الجهاز الفرعي ما بينشرش الأكواد/, 'الفرعي يقدر ينشر الأكواد')
  assert.doesNotMatch(read('src/renderer/src/lib/tableQr.ts'), /p_ingest_key[\s\S]{0,200}isMainDevice/, 'الفرع بيبعت مفتاح رفع للموقع')
  const backend = read('src/main/backend.ts')
  assert.match(backend, /gatewayScriptChanged/, 'البوابة القديمة مش بتقوم بالكود الجديد')
})

test('ورقة أكواد الطاولات: الفرع بيرسمها من كاش الرئيسي، ومن غير أي طلب للموقع', async () => {
  const cache = { rows: [{ label: '1', url: 'https://site/#/t/abc', active: true }, { label: '2', url: 'https://site/#/t/def', active: true }], changed: [], missing: [], at: '2026-12-28T16:00:00.000Z' }
  const env = installBrowser({ url: MAIN_URL, qrCache: cache })
  const sheet = await fetchTableQrRows(['1', '2', '3'])
  assert.equal(sheet.ok, true, sheet.message)
  assert.equal(sheet.rows.length, 2)
  assert.deepEqual(sheet.missing, ['3'], 'الطاولة اللي مش في الكاش المفروض تتقال')
  assert.equal(readMainQrCache().rows.length, 2)
  assert.deepEqual(env.calls.filter(url => url.includes('/rest/v1')), [], 'الفرع كلّم الموقع: ' + env.calls.join(', '))
})

test('ورقة أكواد الطاولات: الفرع من غير كاش بيقول إنها بتتجهّز على الرئيسي', async () => {
  installBrowser({ url: MAIN_URL, qrCache: { rows: [], changed: [], missing: [], at: '' } })
  const sheet = await fetchTableQrRows(['1'])
  assert.equal(sheet.ok, false)
  assert.match(sheet.message, /الجهاز الرئيسي/)
})

test('ورقة أكواد الطاولات: شاشة الصالات فيها طباعة وحفظ PDF من أي جهاز', () => {
  const page = read('src/renderer/src/pages/DiningManagementPage.tsx')
  assert.match(page, /اطبع QR للطاولات/, 'زرار الطباعة اتشال من الفرع')
  assert.match(page, /saveQrSheetPdf/, 'مفيش حفظ PDF للورقة')
  assert.match(page, /exportPdf\(sheet\.html, 'EGSOFT-Table-QR-/, 'الحفظ مش بيصدّر نفس الورقة')
  assert.doesNotMatch(page, /QR_MAIN_ONLY/, 'لسه فيه منع طباعة على الفرع')
})
