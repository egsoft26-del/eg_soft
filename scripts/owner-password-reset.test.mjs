// إعادة ضبط باسورد المالك: الاختبار ده بيشغّل قاعدة بيانات بوستجريس حقيقية على الجهاز،
// وبيطبّق ملفات الترحيل بنفس ترتيب البرنامج، وبعدين بيعمل اللي أداة egsoft-tools.bat بتعمله بالظبط:
// يحط باسورد، يجرب المسار كله، ويتأكد إن الباسورد الجديد بيدخل والقديم ما بقاش بيدخل.
//
// اللي بيتأكد منه:
//   - تنصيب جديد: الباسورد اللي في ملف الأسرار هو اللي القاعدة بتقبله.
//   - ملف أسرار باسورده مختلف عن قاعدة لسه ما اتغيّرش فيها الباسورد: البرنامج بيصلّح الفرق
//     وبيسيب must_change_password مرفوع (الحالة اللي قفلت المحل).
//   - باسورد صاحب المحل نفسه: مفيش أي كتابة عليه.
//   - باسورد الترخيص الغلط: مفيش أي تغيير.
//   - الباسورد المولّد والمكتوب: الاتنين بيدخلوا بيهم، والقديم ما بقاش بيدخل.
//   - باسورد صاحب المحل المكتوب ما بيتخزنش في ملف الأسرار.
//   - مفيش أي بيانات تانية بتتلمس.
//
// التشغيل: npm run test:owner-reset  (محتاج بوستجريس على الجهاز: initdb و pg_ctl و psql)

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkOwnerPassword,
  OWNER_RESET_FAILED,
  OWNER_RESET_OK,
  OWNER_RESET_WRONG_LICENCE,
  resetOwnerPasswordFile,
  verifyOwnerPassword
} from '../src/main/ownerPasswordRecovery.ts'

const here = resolve(fileURLToPath(import.meta.url), '..')
const repoRoot = resolve(here, '..')
const sqlDir = join(repoRoot, 'resources', 'backend', 'sql')

// ملفات الترحيل بنفس ترتيب البرنامج، عشان الاختبار يمشي على نفس الطريق اللي الجهاز بيمشي فيه.
const MIGRATIONS = [
  '01-shim.sql',
  '02-schema.sql',
  '03-data-inserts.sql',
  '04-credentials.sql',
  '05-owner-password.sql',
  '06-demo-cleanup.sql',
  '06-licence.sql',
  '07-business-day-date.sql',
  '08-shop-screens.sql',
  '09-owner-recovery.sql'
]

// أدوات السيرفر (initdb و pg_ctl و postgres). لو مش على الجهاز، الاختبار بيتخطى نفسه
// بدل ما يفشل: المكتب مش بيبني قاعدة بيانات.
const pgBin = () => {
  const candidates = []
  if (process.env.PG_BIN) candidates.push(process.env.PG_BIN)
  for (const version of ['18', '17', '16', '15', '14', '13']) candidates.push('/usr/lib/postgresql/' + version + '/bin')
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'initdb')) && existsSync(join(candidate, 'pg_ctl'))) return candidate
  }
  return ''
}

// عميل psql: مع أدوات السيرفر لو موجود، وإلا اللي على المسار.
const psqlPath = () => {
  if (process.env.PG_PSQL) return process.env.PG_PSQL
  if (bin && existsSync(join(bin, 'psql'))) return join(bin, 'psql')
  return 'psql'
}

const bin = pgBin()
const work = bin ? mkdtempSync(join(tmpdir(), 'egsoft-owner-reset-')) : ''
const dataDir = join(work, 'data')
const socketDir = join(work, 'sock')
const port = String(5400 + Math.floor(Math.random() * 300))

let socketReady = false

const runBin = (name, args, options = {}) => spawnSync(join(bin, name), args, { encoding: 'utf8', ...options })
const runPsql = (args, options = {}) => spawnSync(psqlPath(), args, { encoding: 'utf8', ...options })

// كل استعلام بيعدي من هنا، زي ما البرنامج بيعمل بالظبط: النص على الـstdin، والنتيجة سطر واحد.
const psql = (script) => {
  const result = runPsql([
    '-X', '-q', '-t', '-A',
    '-h', socketDir, '-p', port, '-U', 'postgres', '-d', 'egsoft',
    '-v', 'ON_ERROR_STOP=1'
  ], { input: script, encoding: 'utf8' })
  return { code: result.status ?? -1, output: (result.stdout || '') + (result.stderr || '') }
}

const sql = (statement) => psql(statement + '\n').output.trim()

const asText = (value) => "convert_from(decode('" + Buffer.from(value, 'utf8').toString('base64') + "', 'base64'), 'UTF8')"

const passwordRow = () => sql("select coalesce(must_change_password::text, '-') || '|' || coalesce(password_set_by_owner::text, '-') || '|' || coalesce(length(password_hash)::text, '-') from private.app_credentials where user_id = private.owner_user_id();")

// باسورد الترخيص في الاختبار: التحقق الحقيقي متحفظ في البرنامج (licence-password.ts) وبيتأكد
// منه licence.bat من سنين. اللي بنختبره هنا إن البوابة دي بتوقف كل حاجة قبلها.
const licence = { value: 'right' }
const store = { password: '' }
const calls = { cleared: 0, logs: [] }

const deps = () => ({
  verifyLicence: password => password === licence.value,
  run: psql,
  readOwnerPassword: () => store.password,
  writeOwnerPassword: password => { store.password = password },
  clearChangedMarker: () => { calls.cleared += 1 },
  log: line => { calls.logs.push(line) }
})

before(async () => {
  if (!bin) return
  const init = runBin('initdb', ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C', '--no-sync'])
  assert.equal(init.status, 0, 'initdb: ' + (init.stderr || init.stdout))
  mkdirSync(socketDir, { recursive: true })
  // سوكيت محلي بس: مفيش منفذ TCP بيتفتح، فالاختبار ما بيزاحمش أي قاعدة تانية على الجهاز.
  const start = runBin('pg_ctl', ['-D', dataDir, '-o', "-p " + port + " -k " + socketDir + " -c listen_addresses=''", '-l', join(work, 'pg.log'), '-w', 'start'])
  assert.equal(start.status, 0, 'pg_ctl: ' + (start.stderr || start.stdout))
  socketReady = true
  const created = runPsql(['-X', '-q', '-h', socketDir, '-p', port, '-U', 'postgres', '-d', 'postgres', '-c', 'create database egsoft'])
  assert.equal(created.status, 0, 'create database: ' + (created.stderr || created.stdout))

  // الباسوردات اللي الملفات بتستبدلها وقت التنفيذ على الجهاز.
  store.password = 'INIT-AAAA-BBBB-CCCC'
  const replacements = {
    '__AUTHENTICATOR_PASSWORD__': 'authenticator-test-password',
    '__API_PASSWORD__': 'api-test-password',
    '__OWNER_PASSWORD__': store.password
  }
  for (const file of MIGRATIONS) {
    const source = readFileSync(join(sqlDir, file), 'utf8')
    let text = source
    for (const [placeholder, value] of Object.entries(replacements)) text = text.split(placeholder).join(value)
    const target = join(work, file)
    writeFileSync(target, text)
    const applied = runPsql(['-X', '-q', '-h', socketDir, '-p', port, '-U', 'postgres', '-d', 'egsoft', '-v', 'ON_ERROR_STOP=1', '-f', target])
    assert.equal(applied.status, 0, file + ': ' + (applied.stderr || applied.stdout))
  }
})

after(() => {
  if (socketReady) runBin('pg_ctl', ['-D', dataDir, '-m', 'immediate', 'stop'])
  if (work) rmSync(work, { recursive: true, force: true })
})

const skip = bin ? false : 'Postgres is not installed on this machine (set PG_BIN)'

test('a fresh install accepts the password the program generated', { skip }, async () => {
  assert.equal(await verifyOwnerPassword(store.password, psql), true)
  const check = await checkOwnerPassword(store.password, psql)
  assert.equal(check.state, 'pending')
  assert.equal(check.showPassword, true)
  assert.equal(passwordRow().split('|')[0], 'true')
})

test('a secrets file with another password repairs an unclaimed first-run password', { skip }, async () => {
  // الحالة اللي قفلت المحل: القاعدة فيها باسورد متولّد من تنصيب قديم، وملف الأسرار فيه باسورد تاني،
  // والباسورد اللي صاحب المحل فاكره مش شغال. المحل ما اختارش باسورد بنفسه، فمفيش حاجة بتتضيع.
  const generated = 'SECOND-DDDD-EEEE-FFFF'
  const check = await checkOwnerPassword(generated, psql)
  assert.equal(check.state, 'pending-adopted')
  assert.equal(check.showPassword, true)
  // اللي في ملف الأسرار بقى هو اللي بيدخل، والقديم ما بقاش بيدخل.
  assert.equal(await verifyOwnerPassword(generated, psql), true)
  assert.equal(await verifyOwnerPassword(store.password, psql), false)
  // ولسه مطلوب منه يغيّره أول ما يدخل.
  assert.equal(passwordRow().split('|')[0], 'true')
  store.password = generated
})

test('a password the owner changed himself is never overwritten', { skip }, async () => {
  const own = 'OWNER-1111-2222-3333'
  assert.equal(sql("select private.reset_owner_password(" + asText(own) + ", true)::text;").includes('"ok": true'), true)
  sql("update private.app_credentials set must_change_password = false where user_id = private.owner_user_id();")
  // ملف الأسرار فيه باسورد تاني خالص (زي ما بيحصل في أي تنصيب بعد ما صاحب المحل يغيّر باسورده).
  const check = await checkOwnerPassword('SECOND-DDDD-EEEE-FFFF', psql)
  assert.equal(check.state, 'changed')
  assert.equal(check.showPassword, false)
  assert.equal(check.ownerHasOwnPassword, true)
  assert.equal(await verifyOwnerPassword(own, psql), true)
  assert.equal(await verifyOwnerPassword('SECOND-DDDD-EEEE-FFFF', psql), false)
})

test('the reset file does nothing without the licence password', { skip }, async () => {
  const before = passwordRow()
  const secretsBefore = store.password
  // باسورد الترخيص الصح هو 'right'، واللي بيتبعت هنا غلط.
  const code = await resetOwnerPasswordFile('wrong', 'NEVER-USED-4444', false, deps())
  assert.equal(code, OWNER_RESET_WRONG_LICENCE)
  // القاعدة وملف الأسرار زي ما كانوا بالحرف.
  assert.equal(passwordRow(), before)
  assert.equal(store.password, secretsBefore)
  assert.equal(await verifyOwnerPassword('NEVER-USED-4444', psql), false)
})

test('a generated reset password works and the old one stops working', { skip }, async () => {
  const previous = store.password
  const fresh = 'RESET-5555-6666-7777'
  calls.cleared = 0
  const code = await resetOwnerPasswordFile(licence.value, fresh, false, deps())
  assert.equal(code, OWNER_RESET_OK)
  assert.equal(await verifyOwnerPassword(fresh, psql), true)
  assert.equal(await verifyOwnerPassword('OWNER-1111-2222-3333', psql), false)
  // لازم يتغيّر أول ما يدخل.
  assert.equal(passwordRow().split('|')[0], 'true')
  // الباسورد المولّد بيتحفظ في ملف الأسرار عشان شاشة التشغيل تعرضه تاني، والعلامة القديمة بتتشال.
  assert.equal(store.password, fresh)
  assert.equal(calls.cleared, 1)
  assert.notEqual(previous, store.password)
})

test('a password the owner types is used and never written to the secrets file', { skip }, async () => {
  const generated = store.password
  const typed = 'My-Own-Pass-2027'
  const code = await resetOwnerPasswordFile(licence.value, typed, true, deps())
  assert.equal(code, OWNER_RESET_OK)
  assert.equal(await verifyOwnerPassword(typed, psql), true)
  assert.equal(await verifyOwnerPassword(generated, psql), false)
  // مفيش باسورد بتاعه نص صريح على الجهاز: ملف الأسرار زي ما هو.
  assert.equal(store.password, generated)
  // والبرنامج بيعرف إن الباسورد ده اختيار صاحب المحل، فما بيعملش مطابقة تلقائية عليه.
  const check = await checkOwnerPassword(generated, psql)
  assert.equal(check.state, 'pending-chosen')
  assert.equal(check.showPassword, false)
  assert.equal(await verifyOwnerPassword(typed, psql), true)
})

test('a typed password shorter than eight characters is refused', { skip }, async () => {
  const before = passwordRow()
  const code = await resetOwnerPasswordFile(licence.value, 'short', true, deps())
  assert.equal(code, OWNER_RESET_FAILED)
  assert.equal(passwordRow(), before)
})

test('an account with no usable password gets one from the secrets file', { skip }, async () => {
  // قيمة مش هاش bcrypt: الحساب مالوش باسورد بيشتغل (زي ما كان بيحصل بعد ترحيل قديم).
  sql("update private.app_credentials set password_hash = 'not-a-hash' where user_id = private.owner_user_id();")
  const fresh = 'FILL-8888-9999-AAAA'
  const check = await checkOwnerPassword(fresh, psql)
  assert.equal(check.state, 'no-password')
  assert.equal(check.showPassword, true)
  assert.equal(await verifyOwnerPassword(fresh, psql), true)
})

test('nothing but the password row is touched', { skip }, async () => {
  // نفس الجداول اللي المحل بيعتمد عليها: مفيش صف واحد اتمسح ولا اتغيّر.
  const counts = sql("select (select count(*) from public.app_users) || ',' || (select count(*) from public.restaurants) || ',' || (select count(*) from public.products) || ',' || (select count(*) from public.orders) || ',' || (select count(*) from public.app_users where is_owner and is_active);")
  assert.equal(counts, '1,1,0,0,1')
  assert.equal(sql("select username from public.app_users where is_owner;"), 'owner')
})
