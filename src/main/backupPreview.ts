import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { backupsDir, DB_NAME, listBackups, PG_PORT } from './backup'
import { dataRootPath } from './backend'

// ============================================================
// عرض النسخ الاحتياطية من جوه البرنامج: للقراءة بس.
//
// النسخة المختارة بترجّع في قاعدة بيانات مؤقتة اسمها بيبدأ بـ egsoft_preview_،
// وكل قراءة بتحصل عليها، وقاعدة التشغيل نفسها ما بتتفتحش ولا بتتكتب فيها أي حاجة.
// لما الشاشة تقفل، القاعدة المؤقتة بتتمسح.
// ============================================================

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREVIEW_PREFIX = 'egsoft_preview_'
const PREVIEW_TIMEOUT_MS = 10 * 60 * 1000

export type BackupFile = { name: string; date: string; size: number }

export type ClosingReport = {
  order_count?: number
  totals?: Record<string, number>
  net_sales_after_delivery_commissions?: number
  delivery_commissions_total?: number
  cancelled_payments_total?: number
}

export type BackupDay = {
  id: string
  date: string
  dayNumber: number | null
  status: string
  openedAt: string
  closedAt: string
  ordersCount: number
  total: number
  cancelledTotal: number
  closingReport: ClosingReport | null
}

export type PreviewItem = { name: string; qty: number; total: number }
export type PreviewPayment = { method: string; amount: number }

export type PreviewOrder = {
  id: string
  number: string
  type: string
  status: string
  createdAt: string
  total: number
  paid: number
  customer: string
  items: PreviewItem[]
  payments: PreviewPayment[]
}

export type PreviewOpenResult = { ok: boolean; message?: string; detail?: string; token?: string; backup?: BackupFile; days?: BackupDay[]; warnings?: string[] }
export type PreviewDayResult = { ok: boolean; message?: string; detail?: string; orders?: PreviewOrder[] }

const log = (line: string) => {
  try {
    mkdirSync(dataRootPath(), { recursive: true })
    appendFileSync(join(dataRootPath(), 'backend.log'), new Date().toISOString() + ' [backup-view] ' + line + '\n')
  } catch (error) { console.warn('[backup-view] log', error) }
}

// نفس مكان الأدوات اللي backup.ts بيستخدمه: pg_restore و psql جنب pg_dump.
const binaryPath = (name: string) => {
  const root = app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend')
  return join(root, 'pgsql', 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
}

// المخرجات العادية والتحذيرات بيتفصلوا: رد psql هو اللي بنقراه، والتحذيرات بتتسجل بس.
const runTool = (command: string, args: string[], timeoutMs: number) => new Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
  let settled = false
  let timedOut = false
  let stdout = ''
  let stderr = ''
  const finish = (code: number) => {
    if (settled) return
    settled = true
    resolve({ code, stdout, stderr, timedOut })
  }
  let child: ReturnType<typeof spawn>
  try {
    child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    resolve({ code: -1, stdout: '', stderr: String(error), timedOut: false })
    return
  }
  const timer = setTimeout(() => {
    timedOut = true
    try { child.kill() } catch (error) { log('kill failed: ' + String(error)) }
  }, timeoutMs)
  child.stdout?.on('data', (chunk: Buffer) => { stdout += String(chunk) })
  child.stderr?.on('data', (chunk: Buffer) => { stderr += String(chunk) })
  child.on('error', error => { clearTimeout(timer); stderr += String(error); finish(-1) })
  child.on('close', code => { clearTimeout(timer); finish(code ?? -1) })
})

// آخر سطر مفيد من مخرجات أداة بوستجريس، عشان الرسالة تقول السبب الحقيقي.
const reasonFrom = (text: string) => {
  const lines = text.split(/\r?\n/).map(part => part.trim()).filter(Boolean)
  const line = lines.find(part => /error|fatal|could not|failed/i.test(part)) || lines[lines.length - 1] || ''
  return line.slice(0, 240)
}

const psqlText = async (database: string, sql: string, timeoutMs = 60000) => {
  const result = await runTool(binaryPath('psql'), [
    '-X', '-q', '-t', '-A', '-h', '127.0.0.1', '-p', String(PG_PORT),
    '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-c', sql
  ], timeoutMs)
  return { ok: result.code === 0, text: result.stdout.trim(), error: reasonFrom(result.stderr || result.stdout), timedOut: result.timedOut }
}

const psqlJson = async <T,>(database: string, sql: string): Promise<{ ok: boolean; data: T | null; error: string }> => {
  const result = await psqlText(database, sql)
  if (!result.ok) return { ok: false, data: null, error: result.error || 'تعذر قراءة النسخة.' }
  const raw = result.text.split(/\r?\n/).filter(Boolean).pop() || ''
  try {
    return { ok: true, data: JSON.parse(raw) as T, error: '' }
  } catch {
    return { ok: false, data: null, error: 'رد قاعدة البيانات في النسخة مش مفهوم.' }
  }
}

const identifier = (name: string) => '"' + name.replace(/"/g, '') + '"'

const dropDatabase = async (name: string) => {
  // قاعدة مؤقتة: بنقطع أي اتصال عليها الأول، وبعدها بنمسحها.
  await psqlText('postgres', "select pg_terminate_backend(pid) from pg_stat_activity where datname = '" + name.replace(/'/g, "''") + "' and pid <> pg_backend_pid()")
  const dropped = await psqlText('postgres', 'drop database if exists ' + identifier(name))
  if (!dropped.ok) log('could not drop ' + name + ': ' + dropped.error)
  return dropped.ok
}

// نسخ قديمة ممكن تكون من إصدار أقدم من البرنامج، فبنسأل عن الأعمدة الموجودة
// بدل ما نبني استعلام يفشل على عمود لسه ما اتضافش.
const columnsOf = async (database: string, table: string): Promise<Set<string>> => {
  const result = await psqlJson<string[]>(database,
    "select coalesce(json_agg(column_name), '[]'::json) from information_schema.columns where table_schema = 'public' and table_name = '" + table + "'")
  return new Set(result.ok && Array.isArray(result.data) ? result.data : [])
}

const tableExists = async (database: string, table: string) => {
  const result = await psqlText(database, "select to_regclass('public." + table + "') is not null")
  return result.ok && result.text === 't'
}

// قائمة النسخ اللي على الجهاز، من الأحدث للأقدم. التاريخ هو تاريخ يوم التشغيل اللي في اسم الملف.
export const listBackupFiles = (): BackupFile[] => listBackups().map(file => ({ name: file.name, date: file.date, size: file.size }))

const findBackup = (name: string): BackupFile | null => listBackupFiles().find(file => file.name === name) || null

// قاعدة البيانات المؤقتة المفتوحة دلوقتي (واحدة على الأكثر).
let preview: { token: string; database: string; backup: BackupFile } | null = null

// أي قاعدة مؤقتة فاضلة من تشغيل سابق (البرنامج اتقفل في النص) بتتمسح مع الفتحة الجديدة.
export const cleanupPreviewDatabases = async () => {
  const listed = await psqlJson<string[]>('postgres', "select coalesce(json_agg(datname), '[]'::json) from pg_database where datname like '" + PREVIEW_PREFIX + "%'")
  if (!listed.ok || !Array.isArray(listed.data)) return
  for (const name of listed.data) {
    if (name === preview?.database) continue
    await dropDatabase(name)
  }
}

export const closeBackupPreview = async (token: string): Promise<{ ok: boolean }> => {
  if (!preview || preview.token !== token) return { ok: true }
  const name = preview.database
  preview = null
  const dropped = await dropDatabase(name)
  return { ok: dropped }
}

const dayFields = (columns: Set<string>) => {
  const field = (name: string, fallback = 'null') => columns.has(name) ? name : fallback
  return [
    'd.id',
    field('business_date') + ' as business_date',
    field('business_day_number') + ' as business_day_number',
    field('status', "'open'") + ' as status',
    field('opened_at') + ' as opened_at',
    field('closed_at') + ' as closed_at',
    field('closing_report') + ' as closing_report'
  ].join(', ')
}

const dayOrder = (columns: Set<string>) => {
  const parts: string[] = []
  if (columns.has('business_date')) parts.push('d.business_date desc nulls last')
  if (columns.has('business_day_number')) parts.push('d.business_day_number desc nulls last')
  if (columns.has('opened_at')) parts.push('d.opened_at desc nulls last')
  return parts.length ? parts.join(', ') : 'd.id desc'
}

type RawDay = {
  id: string
  business_date?: string | null
  business_day_number?: number | null
  status?: string | null
  opened_at?: string | null
  closed_at?: string | null
  closing_report?: unknown
  orders_count?: number | string | null
  total?: number | string | null
  cancelled_total?: number | string | null
}

const toNumber = (value: unknown) => {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

const toIso = (value: unknown) => {
  const text = String(value ?? '')
  if (!text) return ''
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString()
}

const mapDay = (row: RawDay): BackupDay => ({
  id: String(row.id),
  date: String(row.business_date ?? ''),
  dayNumber: row.business_day_number === null || row.business_day_number === undefined ? null : Number(row.business_day_number),
  status: String(row.status ?? 'open'),
  openedAt: toIso(row.opened_at),
  closedAt: toIso(row.closed_at),
  ordersCount: toNumber(row.orders_count),
  total: toNumber(row.total),
  cancelledTotal: toNumber(row.cancelled_total),
  closingReport: (row.closing_report && typeof row.closing_report === 'object' ? row.closing_report as ClosingReport : null)
})

const readDays = async (database: string): Promise<{ ok: boolean; days: BackupDay[]; error: string; warnings: string[] }> => {
  if (!await tableExists(database, 'business_days')) {
    return { ok: false, days: [], error: 'النسخة دي مفيهاش أيام تشغيل.', warnings: [] }
  }
  const columns = await columnsOf(database, 'business_days')
  const orderColumns = await columnsOf(database, 'orders')
  const warnings: string[] = []
  // حساب عدد الأوردرات وإجماليها لكل يوم بيحتاج جدول الأوردرات؛ لو مش موجود بنعرض الأيام بس.
  const counts = orderColumns.size
    ? [
        "(select count(*) from orders o where o.business_day_id = d.id and coalesce(o.status, '') <> 'cancelled') as orders_count",
        "(select coalesce(sum(o.total), 0) from orders o where o.business_day_id = d.id and coalesce(o.status, '') <> 'cancelled') as total",
        "(select coalesce(sum(o.total), 0) from orders o where o.business_day_id = d.id and coalesce(o.status, '') = 'cancelled') as cancelled_total"
      ].join(', ')
    : '0 as orders_count, 0 as total, 0 as cancelled_total'
  if (!orderColumns.size) warnings.push('النسخة دي مفيهاش جدول أوردرات، فالأرقام هنا أصفار.')

  const sql = 'select coalesce(json_agg(row_to_json(t)), \'[]\'::json) from ('
    + 'select ' + dayFields(columns) + ', ' + counts + ' from business_days d order by ' + dayOrder(columns) + ' limit 400'
    + ') t'
  const result = await psqlJson<RawDay[]>(database, sql)
  if (!result.ok) return { ok: false, days: [], error: result.error, warnings }
  return { ok: true, days: (result.data || []).map(mapDay), error: '', warnings }
}

const readDayOrders = async (database: string, dayId: string): Promise<{ ok: boolean; orders: PreviewOrder[]; error: string }> => {
  if (!UUID_PATTERN.test(dayId)) return { ok: false, orders: [], error: 'اليوم المطلوب مش صحيح.' }
  if (!await tableExists(database, 'orders')) return { ok: true, orders: [], error: '' }
  const columns = await columnsOf(database, 'orders')
  const itemColumns = await columnsOf(database, 'order_items')
  const paymentColumns = await columnsOf(database, 'order_payments')
  const field = (name: string, fallback = 'null') => columns.has(name) ? name : fallback

  const items = itemColumns.size
    ? "coalesce((select json_agg(json_build_object('name', coalesce(i.product_name, ''), 'qty', i.quantity, 'total', i.line_total) order by i.created_at) from order_items i where i.order_id = o.id), '[]'::json) as items"
    : "'[]'::json as items"
  const payments = paymentColumns.size
    ? "coalesce((select json_agg(json_build_object('method', p.payment_method, 'amount', p.amount) order by p.created_at) from order_payments p where p.order_id = o.id), '[]'::json) as payments"
    : "'[]'::json as payments"

  const sql = 'select coalesce(json_agg(row_to_json(x) order by x.created_at), \'[]\'::json) from ('
    + 'select o.id, '
    + field('invoice_number') + ' as invoice_number, '
    + field('order_number') + ' as order_number, '
    + field('order_type', "'unknown'") + ' as order_type, '
    + field('status', "'unknown'") + ' as status, '
    + field('created_at') + ' as created_at, '
    + field('total', '0') + ' as total, '
    + field('paid_amount', '0') + ' as paid_amount, '
    + field('customer_name', "''") + ' as customer_name, '
    + items + ', ' + payments
    + ' from orders o where o.business_day_id = ' + "'" + dayId + "'"
    + ' order by o.created_at limit 500'
    + ') x'
  const result = await psqlJson<Array<{
    id: string; invoice_number?: number | null; order_number?: number | null; order_type?: string | null; status?: string | null
    created_at?: string | null; total?: unknown; paid_amount?: unknown; customer_name?: string | null
    items?: PreviewItem[] | null; payments?: PreviewPayment[] | null
  }>>(database, sql)
  if (!result.ok) return { ok: false, orders: [], error: result.error }
  const orders = (result.data || []).map(row => ({
    id: String(row.id),
    number: row.invoice_number !== null && row.invoice_number !== undefined ? String(row.invoice_number) : row.order_number !== null && row.order_number !== undefined ? String(row.order_number) : '',
    type: String(row.order_type ?? ''),
    status: String(row.status ?? ''),
    createdAt: toIso(row.created_at),
    total: toNumber(row.total),
    paid: toNumber(row.paid_amount),
    customer: String(row.customer_name ?? ''),
    items: (row.items || []).map(item => ({ name: String(item.name ?? ''), qty: toNumber(item.qty), total: toNumber(item.total) })),
    payments: (row.payments || []).map(payment => ({ method: String(payment.method ?? ''), amount: toNumber(payment.amount) }))
  }))
  return { ok: true, orders, error: '' }
}

// فتح نسخة للعرض: قاعدة مؤقتة اسمها بيبدأ بـ egsoft_preview_، والنسخة بترجّع فيها.
// مفيش أي أمر كتابة على النسخة، وقاعدة التشغيل ما بتتلمسش.
export const openBackupPreview = async (name: string): Promise<PreviewOpenResult> => {
  const backup = findBackup(name)
  if (!backup) return { ok: false, message: 'النسخة دي مش موجودة في مجلد النسخ.' }
  const file = join(backupsDir(), backup.name)
  if (!existsSync(file)) return { ok: false, message: 'ملف النسخة مش موجود على الجهاز.' }
  const restoreTool = binaryPath('pg_restore')
  if (!existsSync(restoreTool)) return { ok: false, message: 'مش لاقي أداة فتح النسخ على الجهاز.' }

  if (preview) await closeBackupPreview(preview.token)

  const database = PREVIEW_PREFIX + randomBytes(4).toString('hex')
  const created = await psqlText('postgres', 'create database ' + identifier(database))
  if (!created.ok) return { ok: false, message: 'تعذر تجهيز قاعدة مؤقتة للعرض.', detail: created.error }

  log('opening ' + backup.name + ' in ' + database)
  const restored = await runTool(restoreTool, [
    '-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', database,
    '--no-owner', '--no-privileges', '--exit-on-error', file
  ], PREVIEW_TIMEOUT_MS)

  if (restored.code !== 0) {
    log('preview restore failed (' + restored.code + '): ' + (restored.stderr || restored.stdout).slice(-600))
    await dropDatabase(database)
    return {
      ok: false,
      message: restored.timedOut ? 'فتح النسخة خد وقت أطول من المسموح.' : 'النسخة دي ما فتحتش. يمكن الملف ناقص أو مش نسخة سليمة.',
      detail: reasonFrom(restored.stderr || restored.stdout)
    }
  }

  const days = await readDays(database)
  if (!days.ok) {
    await dropDatabase(database)
    return { ok: false, message: days.error, detail: days.error }
  }

  const token = randomBytes(12).toString('hex')
  preview = { token, database, backup }
  return { ok: true, token, backup, days: days.days, warnings: days.warnings }
}

export const readBackupPreviewDay = async (token: string, dayId: string): Promise<PreviewDayResult> => {
  if (!preview || preview.token !== token) return { ok: false, message: 'العرض ده اتقفل. افتح النسخة تاني.' }
  const orders = await readDayOrders(preview.database, dayId)
  if (!orders.ok) return { ok: false, message: 'تعذر قراءة أوردرات اليوم من النسخة.', detail: orders.error }
  return { ok: true, orders: orders.orders }
}
