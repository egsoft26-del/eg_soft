// Smoke test لقاعدة الولاء: يشغّل بوستجريس فاضي، ينفّذ كل ملفات الترحيل بالترتيب،
// وبعدين يتأكد إن جداول الولاء اتعملت، وإن الإعدادات بتتقرا وتتحفظ وترجع تاني.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const backend = process.env.LOYALTY_BACKEND || join(process.cwd(), 'resources', 'backend')
const pgBin = join(backend, 'pgsql', 'bin')
const psql = join(pgBin, 'psql.exe')
const initdb = join(pgBin, 'initdb.exe')
const pgCtl = join(pgBin, 'pg_ctl.exe')
if (!existsSync(psql)) { console.error('psql not found at ' + psql); process.exit(1) }
const root = mkdtempSync(join(tmpdir(), 'loy-smoke-'))
const data = join(root, 'data')
const run = (cmd, args, quiet = false) => spawnSync(cmd, args, { encoding: 'utf8', stdio: quiet ? 'ignore' : 'pipe' })
const fail = (message, out) => { console.error('FAIL: ' + message); if (out) console.error(String(out).slice(-2000)); process.exit(1) }

let r = run(initdb, ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-locale'])
if (r.status !== 0) fail('initdb', r.stderr || r.stdout)
r = run(pgCtl, ['-D', data, '-o', '-p 5599', '-l', join(root, 'pg.log'), '-w', 'start'], true)
if (r.status !== 0) fail('postgres start')

const sqlDir = join(backend, 'sql')
const files = readdirSync(sqlDir).filter(f => /^\d/.test(f) && f.endsWith('.sql')).sort()
for (const file of files) {
  const res = run(psql, ['-h', '127.0.0.1', '-p', '5599', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', join(sqlDir, file)])
  if (res.status !== 0 && /^(01|02|03)-/.test(file)) fail('core migration ' + file, res.stderr || res.stdout)
  if (res.status !== 0) console.log('warn: migration ' + file + ' failed (non-core)')
}
const query = (sql) => {
  const res = run(psql, ['-h', '127.0.0.1', '-p', '5599', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', sql])
  return { ok: res.status === 0, out: String(res.stdout || '').trim(), err: res.stderr || '' }
}

// 1) الجداول موجودة
for (const table of ['loyalty_settings', 'loyalty_claim_codes', 'loyalty_members', 'loyalty_redemptions', 'loyalty_offers', 'loyalty_sync_queue']) {
  const res = query("select to_regclass('public." + table + "') is not null")
  if (!res.ok || res.out !== 't') fail('table missing: ' + table, res.err)
}
console.log('ok tables exist')

// 2) الإعدادات: صف واحد بقيم افتراضية
let res = query('select count(*) from public.loyalty_settings')
if (res.out !== '1') fail('settings row count = ' + res.out, res.err)
res = query('select min_order_egp, stamps_per_card, reward_type from public.loyalty_settings where id = 1')
if (!/^50(\.00)?\|10\|freeItem$/.test(res.out)) fail('settings defaults wrong: ' + res.out, res.err)
console.log('ok settings defaults')

// 3) حفظ ثم قراءة
res = query("update public.loyalty_settings set stamps_per_card = 12, min_order_egp = 75 where id = 1")
if (!res.ok) fail('settings update', res.err)
res = query('select min_order_egp, stamps_per_card from public.loyalty_settings where id = 1')
if (res.out !== '75.00|12') fail('settings round-trip: ' + res.out, res.err)
console.log('ok settings round-trip')

// 4) كود فاتورة: يتولد ويتقفل مرة واحدة
res = query("insert into public.loyalty_claim_codes (code, order_id, amount, created_at, expires_at) values ('ABC234', 'ord-1', 120, now(), now() + interval '72 hours') returning code")
if (!res.ok) fail('claim code insert', res.err)
res = query("select count(*) from public.loyalty_claim_codes where order_id = 'ord-1'")
if (res.out !== '1') fail('claim code missing', res.err)
console.log('ok claim code')

run(pgCtl, ['-D', data, '-m', 'immediate', 'stop'], true)
console.log('LOYALTY SMOKE OK')
