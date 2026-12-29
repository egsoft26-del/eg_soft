// الجهاز الفرعي واجهته ما تقفش على رسالة عامة عن قاعدة البيانات.
//
// اللي حصل عند صاحب المحل: الجهاز الرئيسي شغال وقاعدته شغالة، والفرع بيقول
// «تعذر تحميل قائمة المستخدمين. تأكد من الاتصال بقاعدة البيانات.» — رسالة مالهاش معنى
// للكاشير ومابتقولش أي خطوة. الاختبار ده بيشغّل البوابة الحقيقية (resources/backend/gateway/server.js)
// على منفذ محلي، وبيشغّل نفس كود التشخيص اللي شاشة الدخول بتستخدمه، وبيتأكد إن:
//   1. الاسم اللي مابيتحلش بيتخطى والعنوان الرقمي اللي بعده بيتوصل فعلاً،
//   2. كل حالة فشل ليها خطوة بالاسم بالعربي (المفتاح، المحل، الباب، الاسم)،
//   3. شاشة الدخول مابقاش فيها الرسالة العامة دي كاحتياطي.
// التشغيل: npm run test:sub-connection

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const GENERIC = 'تعذر تحميل قائمة المستخدمين. تأكد من الاتصال بقاعدة البيانات.'

const root = mkdtempSync(join(tmpdir(), 'egsoft-sub-connection-'))
process.env.EGSOFT_MAIN_TEST_ROOT = root

let diagnoseMainConnection = null
let gateway = null
let port = 0

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const found = server.address().port
    server.close(() => resolve(found))
  })
})

const SECRET = 'sub-connection-secret'

// مفتاح البوابة: نفس التوكن اللي بيدخل في كود الاتصال (anon موقّع بسر التنصيب).
const anonKey = (secret = SECRET) => {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const data = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ role: 'anon', iss: 'egsoft-local', exp: Math.floor(Date.now() / 1000) + 86400 })
  return data + '.' + crypto.createHmac('sha256', secret).update(data).digest('base64url')
}

// قاعدة بيانات بديلة: البوابة بتقرا منها أسماء المستخدمين، والاختبار مش محتاج بوستجريس حقيقي.
const writeDatabaseStub = (dir) => {
  const pkg = join(dir, 'node_modules', 'pg')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'pg', version: '0.0.0', main: 'index.js' }))
  writeFileSync(join(pkg, 'index.js'), [
    'class Pool {',
    '  on() {}',
    '  query() {',
    "    return Promise.resolve({ rows: [{ id: 'u1', username: 'owner', display_name: 'Owner', is_owner: true, is_active: true, ok: true }] })",
    '  }',
    '  end() { return Promise.resolve() }',
    '}',
    'module.exports = { Pool }'
  ].join('\n'))
}

const startGateway = async () => {
  const dir = join(root, 'gateway')
  mkdirSync(dir, { recursive: true })
  copyFileSync(join(repo, 'resources/backend/gateway/server.js'), join(dir, 'server.js'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    port,
    bind: '0.0.0.0',
    shopId: '26eba8b6b78d',
    hostname: 'skyserver',
    postgrestUrl: 'http://127.0.0.1:1',
    jwtSecret: SECRET,
    jwtExpirySeconds: 3600,
    db: { host: '127.0.0.1', port: 1, database: 'egsoft', user: 'egsoft_api', password: 'x' }
  }))
  writeDatabaseStub(dir)
  const child = spawn(process.execPath, [join(dir, 'server.js')], { cwd: dir, stdio: 'ignore' })
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const ok = await new Promise(resolve => {
      const socket = net.connect({ host: '127.0.0.1', port }, () => { socket.destroy(); resolve(true) })
      socket.once('error', () => resolve(false))
      socket.setTimeout(500, () => { socket.destroy(); resolve(false) })
    })
    if (ok) return child
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  child.kill()
  throw new Error('the gateway did not open port ' + port)
}

// كل اختبار بيبدأ من غير كاش: الكاش من اختبار سابق (عنوان اشتغل) بيفضّل هو الأول،
// وده سلوك صح في البرنامج بس مش اللي بنختبره هنا.
const clearCache = () => rmSync(join(root, 'server-address.json'), { force: true })

const device = (overrides = {}) => ({
  role: 'sub',
  url: 'http://egsoft-main-not-on-this-network.invalid:' + port,
  fallbackUrl: 'http://127.0.0.1:' + port,
  key: anonKey(),
  link: '',
  shopId: '26eba8b6b78d',
  branchName: 'nader1',
  currency: 'EGP',
  restaurantName: '',
  branchCode: '',
  restaurantCode: '',
  setupMode: 'branch',
  problem: '',
  source: 'test',
  ...overrides
})

before(async () => {
  port = await freePort()
  gateway = await startGateway()
  ;({ diagnoseMainConnection } = await import('../src/main/mainAddress.ts'))
})

after(() => {
  if (gateway) gateway.kill()
})

test('الاسم اللي مابيتحلش بيتخطى والعنوان الرقمي اللي بعده بيتوصل', async () => {
  const result = await diagnoseMainConnection(device(), { allowScan: false, timeoutMs: 1500 })
  assert.equal(result.ok, true, 'الفرع المفروض يوصل للبوابة الشغالة على العنوان الرقمي: ' + result.detail)
  assert.equal(result.url, 'http://127.0.0.1:' + port)
  assert.equal(result.source, 'fallback')
  assert.equal(result.tried[0].hostOk, false, 'اسم الجهاز مش موجود في الشبكة دي')
  assert.equal(result.tried[1].tcp, 'open')
})

test('مفتاح غلط: الشاشة بتقول المفتاح مش مقبول', async () => {
  clearCache()
  const result = await diagnoseMainConnection(device({ key: anonKey('another-secret') }), { allowScan: false, timeoutMs: 1500 })
  assert.equal(result.ok, false)
  assert.equal(result.step, 'key')
  assert.equal(result.title, 'مفتاح الاتصال مش مقبول')
})

test('كود محل تاني: الشاشة بتقول الكود بتاع محل تاني', async () => {
  clearCache()
  const result = await diagnoseMainConnection(device({ shopId: 'deadbeefcafe' }), { allowScan: false, timeoutMs: 1500 })
  assert.equal(result.ok, false)
  assert.equal(result.step, 'shop')
  assert.equal(result.title, 'الكود اللي على الجهاز ده بتاع محل تاني')
})

test('مفيش حاجة على المنفذ: الشاشة بتقول باب الاتصال مقفول', async () => {
  clearCache()
  const closed = await freePort()
  const result = await diagnoseMainConnection(device({ url: 'http://127.0.0.1:' + closed, fallbackUrl: '' }), { allowScan: false, timeoutMs: 1500 })
  assert.equal(result.ok, false)
  assert.equal(result.step, 'port')
  assert.equal(result.title, 'الجهاز الرئيسي موجود بس باب الاتصال مقفول')
})

test('اسم مش موجود ومفيش عنوان احتياطي: الشاشة بتقول مش لاقي الجهاز', async () => {
  clearCache()
  const result = await diagnoseMainConnection(device({ url: 'http://egsoft-main-not-on-this-network.invalid:' + port, fallbackUrl: '' }), { allowScan: false, timeoutMs: 1500 })
  assert.equal(result.ok, false)
  assert.equal(result.step, 'host')
  assert.equal(result.title, 'مش لاقي الجهاز الرئيسي على الشبكة')
})

test('كل نتيجة تشخيص ليها عنوان بالعربي، ومفيش رسالة قاعدة بيانات عامة', async () => {
  const cases = [
    device(),
    device({ key: anonKey('another-secret') }),
    device({ shopId: 'deadbeefcafe' }),
    device({ url: 'http://127.0.0.1:1', fallbackUrl: '' }),
    device({ url: 'http://egsoft-main-not-on-this-network.invalid:' + port, fallbackUrl: '' })
  ]
  for (const item of cases) {
    const result = await diagnoseMainConnection(item, { allowScan: false, timeoutMs: 1200 })
    assert.ok(result.title && result.title.trim().length > 3, 'كل حالة لازم يكون ليها عنوان: ' + result.detail)
    assert.notEqual(result.title, GENERIC)
  }
})

test('شاشة الدخول مابقاش فيها الرسالة العامة كاحتياطي', () => {
  const page = readFileSync(join(repo, 'src/renderer/src/pages/AuthPage.tsx'), 'utf8')
  assert.equal(page.includes(GENERIC), false, 'الرسالة العامة عن قاعدة البيانات لسه في شاشة الدخول')
  assert.ok(page.includes('مش قادر أوصل للجهاز الرئيسي من الشبكة'), 'لازم يكون فيه احتياطي بيقول إن المشكلة في الاتصال بالرئيسي')
})
