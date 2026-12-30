// إعادة ضبط المصنع: كل الصفوف بتتمسح من كل جداول القاعدة (ما عدا رخصة الجهاز)، وبعدها
// المحل بيتبني من جديد بنفس ملفات التنصيب (03-data-inserts.sql و 04-credentials.sql)
// وباسورد جديد لمدير النظام بيتعرض على الشاشة مرة واحدة.
// الاختبار بيغطي: شكل الـSQL (معاملة واحدة، مسح كل حاجة، إعادة البناء بنفس ملفات التنصيب)،
// قراءة نتيجة psql، الرسالة اللي بتظهر على الشاشة، و إن الشاشة والعملية الرئيسية مربوطين.
// التشغيل: npm run test:data-wipe

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8')

const { buildFactoryResetSql, parseWipeReport, wipeResultMessage, WIPE_KEEP_TABLES } = await import('../src/main/dataWipe.ts')

const dataInsertsSql = read('resources/backend/sql/03-data-inserts.sql')
const credentialsSql = read('resources/backend/sql/04-credentials.sql').split('__OWNER_PASSWORD__').join('ABCD-EFGH-JKLM-NPQR')
const sql = buildFactoryResetSql({ dataInsertsSql, credentialsSql })

test('الضبط بيتنفذ في معاملة واحدة وبفحص مفاتيح متوقف', () => {
  assert.match(sql, /^begin;/)
  assert.match(sql, /set local session_replication_role = replica;/)
  assert.match(sql, /commit;\s*$/)
  // ملف 04 فيه begin/commit بتاعه؛ لو فضلوا كانوا هيسيبوا القاعدة فاضية لو اللي بعدهم فشل.
  assert.equal((sql.match(/^\s*begin\s*;\s*$/gim) || []).length, 1)
  assert.equal((sql.match(/^\s*commit\s*;\s*$/gim) || []).length, 1)
})

test('رخصة الجهاز بس هي اللي بتفضل، وكل جدول تاني بيتفرّغ', () => {
  assert.deepEqual([...WIPE_KEEP_TABLES], ['app_licence'])
  assert.match(sql, /for r in select tablename from pg_tables where schemaname = 'public' and not \(tablename = any\(keep\)\) order by tablename loop/)
  assert.match(sql, /execute format\('delete from public\.%I', r\.tablename\);/)
  // حسابات الدخول كمان: مفيش مستخدم ولا باسورد قديم بيفضل.
  assert.match(sql, /delete from auth\.users;/)
  assert.match(sql, /delete from private\.app_credentials;/)
})

test('المحل بيتعمل من جديد بنفس ملفات التنصيب', () => {
  // صف المطعم والفرع ومدير النظام زي ما 03 بيكتبهم بالحرف.
  assert.match(sql, /INSERT INTO "public"\."restaurants"/)
  assert.match(sql, /INSERT INTO "public"\."branches"/)
  assert.match(sql, /'owner', 'مدير النظام'/)
  // والباسورد الجديد مكان العلامة في 04، مفيش علامة فاضلة في النص اللي بيتنفذ.
  assert.match(sql, /ABCD-EFGH-JKLM-NPQR/)
  assert.ok(!sql.includes('__OWNER_PASSWORD__'))
  assert.match(sql, /insert into private\.app_credentials/)
})

test('كل جدول في القاعدة إما بيتفرّغ أو بيفضل بصفوفه', () => {
  const files = readdirSync(join(root, 'resources/backend/sql')).filter(name => name.endsWith('.sql'))
  const tables = new Set()
  for (const file of files) {
    const text = read('resources/backend/sql', file)
    for (const match of text.matchAll(/create table (?:if not exists )?"?public"?\.?"?([a-z_]+)"?/gi)) tables.add(match[1])
  }
  assert.ok(tables.size > 40, 'لازم نلاقي جداول القاعدة، لقينا ' + tables.size)
  for (const table of WIPE_KEEP_TABLES) assert.ok(tables.has(table), table + ' مش موجود في ملفات السكيما')
  // الجداول اللي بتتبني من جديد لازم تكون من ملف التنصيب نفسه.
  for (const table of ['restaurants', 'branches', 'app_users', 'restaurant_billing_settings']) {
    assert.ok(dataInsertsSql.includes('"public"."' + table + '"'), table + ' لازم يتعمل من 03-data-inserts.sql')
  }
})

test('نتيجة psql بتتقرا من آخر سطر JSON وسط الكلام التاني', () => {
  const report = parseWipeReport('NOTICE:  truncate cascades\n{"ok":true,"tables":12,"rows":345,"names":["orders","products"]}\nCOMMIT\n')
  assert.deepEqual(report, { ok: true, tables: 12, rows: 345, names: ['orders', 'products'] })
  assert.equal(parseWipeReport('{"ok":false,"tables":0}'), null)
  assert.equal(parseWipeReport('psql: error: connection refused'), null)
  assert.equal(parseWipeReport(''), null)
})

test('الرسالة بتقول اللي اتمسح واللي اتعمل من جديد', () => {
  const installer = wipeResultMessage({ ok: true, tables: 12, rows: 345, names: [] }, { restaurantName: 'النخيل', branchName: 'الفرع الرئيسي', fromInstaller: true })
  assert.match(installer, /12 جدول \(345 صف\)/)
  assert.match(installer, /المطعم «النخيل» وفرعه «الفرع الرئيسي»/)
  assert.match(installer, /من بيانات التسطيب/)
  assert.match(installer, /رخصة الجهاز زي ما هي/)
  const defaults = wipeResultMessage({ ok: true, tables: 0, rows: 0, names: [] }, { restaurantName: 'مطعمي', branchName: 'فرع كفر الشيخ', fromInstaller: false })
  assert.match(defaults, /الجداول كانت فاضية أصلاً/)
  assert.match(defaults, /installer-device.ini/)
})

test('العملية الرئيسية والشاشة والـpreload مربوطين ببعض', () => {
  const main = read('src/main/index.ts')
  assert.match(main, /ipcMain\.handle\('egsoft:wipe-data'/)
  assert.match(main, /return factoryResetLocalData\(\)/)
  const backend = read('src/main/backend.ts')
  assert.match(backend, /export const factoryResetLocalData/)
  // الباسورد الجديد بيتولد بنفس دالة التنصيب وبيتحفظ في ملف الأسرار، ومش بيتكتب في اللوج.
  assert.match(backend, /const ownerPassword = newOwnerPassword\(\)/)
  assert.match(backend, /\.split\(SQL_OWNER_PASSWORD\)\.join\(ownerPassword\)/)
  assert.ok(!/log\([^)]*ownerPassword/.test(backend), 'الباسورد ماينفعش يتكتب في اللوج')
  assert.match(read('src/preload/index.ts'), /wipeData: \(\): Promise<WipeDataResult> => ipcRenderer\.invoke\('egsoft:wipe-data'\)/)

  const page = read('src/renderer/src/pages/BackupsPage.tsx')
  assert.match(page, /window\.egsoft\?\.wipeData\?\.\(\)/)
  assert.match(page, /إعادة ضبط المصنع/)
  // الاسترجاع بقى فيه تأكيدات برضه، فبنعدّ التأكيدات اللي جوّه خطوة المسح نفسها.
  const wipeBody = page.slice(page.indexOf('const wipeAllData'), page.indexOf('window.egsoft?.wipeData'))
  assert.equal((wipeBody.match(/await askConfirm\(/g) || []).length, 2)
  assert.match(page, /مش بترجع/)
  assert.match(page, /tone: 'danger'/)
  // الباسورد بيتعرض على الشاشة مرة واحدة، ومعاه إنه يتغير بعد الدخول.
  assert.match(page, /setNewPassword\(result\.ownerPassword/)
  assert.match(page, /غيّره من شاشة تغيير الباسورد/)
  assert.match(read('src/renderer/src/styles.css'), /\.backups-wipe\{/)
  assert.match(read('src/renderer/src/styles.css'), /\.backups-wipe-password\{/)
})
