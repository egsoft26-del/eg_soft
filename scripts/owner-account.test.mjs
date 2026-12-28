// حساب المالك على الموقع: اسم المستخدم بيتحفظ مع كود الفرع على الجهاز، وبيتبعت مع تسجيل
// الفرع ومع كل رفع عشان الموقع يربط الفرع بالحساب الصح، والفرع اللي من غير اسم بيتسجل زي الأول.
// كلمة السر مالهاش أي نسخة هنا: الاختبار بيتأكد إن اللي بيتحفظ هو الاسم بس.
// التشغيل: npm run test:owner-account

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

// بديل لعميل قاعدة البيانات المحلية: بيرد من الجدول اللي في db، وأي جدول فاضي بيرد فاضي.
// لازم يتحط قبل أول استيراد لكود الواجهة، لأن موديول قاعدة البيانات بيتحمّل مرة واحدة،
// فبنخليه قابل للتغيير من الاختبار بدل ما نستورد الموديول تاني.
const db = { business_days: [] }
const fakeSupabase = () => ({
  from(table) {
    const rows = () => db[table] ?? []
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      eq: () => builder,
      gte: () => builder,
      lt: () => builder,
      in: () => builder,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve) => resolve({ data: rows(), error: null }),
    }
    return builder
  }
})
globalThis.__supabaseFake = fakeSupabase()

const CONFIG_KEY = 'egsoft.sync.config'
const STATE_KEY = 'egsoft.sync.state'

const makeStorage = (entries) => {
  const map = new Map(Object.entries(entries))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    key: index => [...map.keys()][index] ?? null,
    get length() { return map.size },
    dump: () => Object.fromEntries(map),
  }
}

// بيئة نافذة مصغّرة: المؤقتات وهمية (مفيش انتظار حقيقي)، وfetch بيتسجل كل نداء بيروح للوحة.
const installBrowser = ({ config = {}, identity = true } = {}) => {
  const timers = new Map()
  let nextId = 1
  const calls = []
  const storage = makeStorage({ [CONFIG_KEY]: JSON.stringify(config) })
  globalThis.window = {
    localStorage: storage,
    setTimeout: (fn) => { const id = nextId++; timers.set(id, fn); return id },
    clearTimeout: (id) => { timers.delete(id) },
    egsoft: identity
      ? {
          identityRead: async () => ({ ok: true, machineId: 'MACHINE-1', identity: { deviceId: 'dev-1', branchCode: 'BR-AAAA1111', createdAt: '' } }),
          identityWrite: async () => ({ ok: true }),
        }
      : undefined,
  }
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) })
    return { ok: true, status: 200, text: async () => '[{"branch_id":"branch-9","ingest_key":"ingest-9","branch_code":"BR-AAAA1111"}]' }
  }
  return { calls, storage, pendingTimers: () => timers.size }
}


const baseConfig = { shopCode: 'EE0819800E', branchCode: 'BR-AAAA1111', timezone: 'Africa/Cairo' }

test('اسم المستخدم لازم يبقى اسم واحد مفهوم', async () => {
  const env = installBrowser({ config: baseConfig })
  const { ownerUsernameProblem } = await import('../src/renderer/src/lib/branchSync.ts')
  assert.match(ownerUsernameProblem(''), /اسم المستخدم/)
  assert.match(ownerUsernameProblem('   '), /اسم المستخدم/)
  assert.match(ownerUsernameProblem('owner name'), /مسافات/)
  assert.match(ownerUsernameProblem('ab'), /قصير/)
  assert.equal(ownerUsernameProblem('owner@nakheel.com'), '')
  assert.equal(env.calls.length, 0)
})

test('تسجيل الفرع بياخد اسم المستخدم واسم الفرع معاه', async () => {
  const env = installBrowser({ config: { ...baseConfig, ownerUsername: '  owner@nakheel.com  ', siteBranchName: 'فرع المعادي' } })
  const { registerBranch, readSyncConfig, readSyncState } = await import('../src/renderer/src/lib/branchSync.ts')
  const result = await registerBranch()
  assert.equal(result.ok, true)
  const register = env.calls.find(call => call.url.includes('/rpc/register_branch'))
  assert.ok(register, 'التسجيل ما اتبعتش')
  assert.equal(register.body.p_owner_username, 'owner@nakheel.com')
  assert.equal(register.body.p_branch_code, 'BR-AAAA1111')
  // اسم الفرع اللي اتكتب في الشاشة هو اللي بيتسجل، مش اسم المثبّت.
  assert.equal(register.body.p_branch_name, 'فرع المعادي')
  // الاسم بيتحفظ من غير مسافات، وكود الفرع بيتحفظ زي ما هو.
  assert.equal(readSyncConfig().ownerUsername, 'owner@nakheel.com')
  // الموقع قبل الاسم مع التسجيل: الحالة بتسجله عشان الشاشة تقول «متسجل» وهي متأكدة.
  assert.equal(readSyncState().ownerUsernameSent, 'owner@nakheel.com')
})

test('الفرع اللي من غير اسم مستخدم بيتسجل زي الأول بالظبط', async () => {
  const env = installBrowser({ config: baseConfig })
  const { registerBranch, readSyncState } = await import('../src/renderer/src/lib/branchSync.ts')
  const result = await registerBranch()
  assert.equal(result.ok, true)
  const register = env.calls.find(call => call.url.includes('/rpc/register_branch'))
  assert.ok(register, 'التسجيل ما اتبعتش')
  // البارامتر مش موجود خالص: العقد القديم يفضل شغال.
  assert.equal('p_owner_username' in register.body, false)
  assert.equal(readSyncState().ownerUsernameSent, '')
})

// يوم التشغيل اللي الحمولة بتتبني عليه. من غيره مفيش حمولة خالص: التطبيق مش بيخترع تاريخ.
const openDay = () => {
  db.branches = [{ id: 'branch-1', is_active: true, name: 'الفرع الرئيسي' }]
  db.business_days = [{ id: 'day-1', branch_id: 'branch-1', status: 'open', business_date: '2026-12-27', opened_at: '2026-12-27T08:00:00Z', closed_at: null }]
}

test('كل رفع ساعة بيشيل اسم المستخدم عشان الموقع يربط الفرع بالحساب', async () => {
  openDay()
  installBrowser({ config: { ...baseConfig, ownerUsername: 'owner@nakheel.com' } })
  const { buildHourPayload, toContractPayload } = await import('../src/renderer/src/lib/branchSync.ts')
  const payload = await buildHourPayload(new Date('2026-12-27T10:00:00Z'))
  assert.ok(payload, 'الحمولة ما اتعملتش')
  assert.equal(payload.owner_username, 'owner@nakheel.com')
  // الحمولة اللي بتتبعت فعلًا في p_payload هي نفسها اللي بتتحسب هنا.
  assert.equal(toContractPayload(payload).owner_username, 'owner@nakheel.com')
})

test('علامة «إضافة فرع» بتوصل للوحة مع التسجيل ومع كل رفع', async () => {
  openDay()
  const { registerBranch, buildHourPayload } = await import('../src/renderer/src/lib/branchSync.ts')
  // فرع تاني على جهاز رئيسي تاني: نفس اسم المستخدم، وعلامة «إضافة فرع» معلّمة.
  const second = installBrowser({ config: { ...baseConfig, ownerUsername: 'owner@nakheel.com', ownerAccountExists: true } })
  assert.equal((await registerBranch()).ok, true)
  const secondRegister = second.calls.find(call => call.url.includes('/rpc/register_branch'))
  assert.equal(secondRegister.body.p_owner_new_account, false, 'الفرع التاني اتبعت كأنه حساب جديد')
  assert.equal((await buildHourPayload(new Date('2026-12-27T10:00:00Z'))).owner_new_account, false)
  // أول فرع: الحساب بيتعمل.
  const first = installBrowser({ config: { ...baseConfig, ownerUsername: 'owner@nakheel.com' } })
  assert.equal((await registerBranch()).ok, true)
  const firstRegister = first.calls.find(call => call.url.includes('/rpc/register_branch'))
  assert.equal(firstRegister.body.p_owner_new_account, true)
  assert.equal((await buildHourPayload(new Date('2026-12-27T10:00:00Z'))).owner_new_account, true)
})

test('كلمة السر مالهاش أي نسخة على الجهاز', async () => {
  const env = installBrowser({ config: { ...baseConfig, ownerUsername: 'owner@nakheel.com', branchId: 'branch-9', ingestKey: 'ingest-9' } })
  const { setBranchPassword, readSyncState } = await import('../src/renderer/src/lib/branchSync.ts')
  const { setOwnerAccountSignedIn } = await import('../src/renderer/src/lib/ownerAccount.ts')
  // اللي بيعمل ده صاحب المحل: هو الحساب الوحيد اللي بيشوف حساب المالك على الموقع.
  setOwnerAccountSignedIn(true)
  const result = await setBranchPassword('Nakheel2026')
  assert.equal(result.ok, true)
  assert.ok(readSyncState().passwordSetAt, 'وقت تغيير كلمة السر ما اتسجلش')
  // اللي اتحفظ في إعدادات الجهاز: الكود والاسم بس. مفيش أي مفتاح فيه كلمة السر.
  const saved = JSON.stringify(env.storage.dump())
  assert.equal(/Nakheel2026/.test(saved), false, 'كلمة السر اتخزنت على الجهاز')
  const config = JSON.parse(env.storage.getItem(CONFIG_KEY))
  assert.equal('password' in config, false, 'فيه خانة كلمة سر في إعدادات الجهاز')
})

// حساب المالك على الموقع لصاحب المحل بس. مستخدم تاني — حتى لو معاه كل الصلاحيات — مالوش
// دعوة بيه: مايشوفش الخانات، والكتابة نفسها بتترفض لو اتنادات من مكان تاني.
test('مستخدم مش صاحب المحل ما يقدرش يغيّر كلمة سر الموقع حتى لو الشاشة اتنادات', async () => {
  const env = installBrowser({ config: { ...baseConfig, ownerUsername: 'owner@nakheel.com', branchId: 'branch-9', ingestKey: 'ingest-9' } })
  const { setBranchPassword, readSyncState } = await import('../src/renderer/src/lib/branchSync.ts')
  const { setOwnerAccountSignedIn, isOwnerAccountSignedIn } = await import('../src/renderer/src/lib/ownerAccount.ts')
  // الحالة الافتراضية: مفيش صاحب محل داخل.
  setOwnerAccountSignedIn(false)
  assert.equal(isOwnerAccountSignedIn(), false)
  const refused = await setBranchPassword('Nakheel2026')
  assert.equal(refused.ok, false, 'كلمة السر اتبعتت من حساب مش صاحب المحل')
  assert.match(refused.message, /صاحب المحل/)
  // ولا طلب واحد خرج للوحة، ومفيش وقت تغيير اتسجل على الجهاز.
  assert.equal(env.calls.length, 0, 'خرج طلب للوحة من غير صاحب المحل')
  assert.equal(readSyncState().passwordSetAt || '', '', 'اتسجل تغيير كلمة سر من غير صاحب المحل')
})
