import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deviceRunsLocalDatabase, readInstallerDevice } from './installerDevice'

// النسخ الاحتياطية اليومية لقاعدة البيانات على الجهاز الرئيسي.
// نسخة واحدة لكل يوم تشغيل، بتتاخد لما اليوم يتقفل، واسمها تاريخ اليوم نفسه
// (egsoft-2026-12-27.dump) عشان تتعرف من غير ما تفتحها. لو اليوم ده ليه نسخة
// موجودة، مفيش نسخة تانية بتتاخد. بنحتفظ بآخر 30 نسخة وبنمسح الأقدم.
// النسخ القديمة اللي كانت بالثانية في اسمها (egsoft-...-HHMMSS.dump) لسه بتتعرض عادي.

export const PG_PORT = 54329
export const DB_NAME = 'egsoft'
const KEEP = 30
const TIMEOUT_MS = 120000
// أسماء النسخ: egsoft-<التاريخ> (النسخ القديمة)، final-<التاريخ>-<رقم اليوم> (إقفال اليوم)،
// و<اسم المحل>-<التاريخ>-<الساعة> (نسخة الخروج). كلها .dump
const FILE_PATTERN = /^(?:egsoft|final)-\d{4}-\d{2}-\d{2}(?:-\d{1,6})?\.dump$|^.+-\d{4}-\d{2}-\d{2}-\d{4}\.dump$/
// اسم آمن للوندوز: ممنوع \ / : * ? " < > | والمسافات الزايدة.
const safeFilePart = (raw: string) => String(raw || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 40) || 'EGSOFT'

export type BackupStatus = {
  running: boolean
  lastBackupAt: string
  lastBackupDate: string
  lastBackupSize: number
  count: number
  error: string
  errorDetail: string
  path: string
  timedOut: boolean
  // اليوم ده ليه نسخة بالفعل، فمافيش نسخة جديدة اتاخدت.
  skipped: boolean
}

export type BackupFile = { name: string; date: string; size: number; time: number }

let running = false
let lastError = ''
let lastErrorDetail = ''
let lastTimedOut = false
let lastSkipped = false

const dataRoot = () => join(app.getPath('userData'), 'backend')
// النسخة الاحتياطية لقاعدة البيانات، والقاعدة نفسها على الجهاز الرئيسي بس.
// الجهاز الفرعي مالوش قاعدة محلية، فمحاولة النسخ عنده بتفشل وبتطلع رسالة مخيفة
// كل مرة يقفل فيها البرنامج. بنسيبها له بهدوء.
const holdsTheDatabase = (): boolean => {
  try { return deviceRunsLocalDatabase(readInstallerDevice(dataRoot())) } catch { return true }
}

// مجلد النسخ: افتراضي جوه بيانات البرنامج، وصاحب المحل يقدر يغيّره من شاشة النسخ
// الاحتياطية (مثلًا على فلاشة أو مجلد على الشبكة). الإعداد بيتحفظ في ملف صغير.
const BACKUP_FOLDER_FILE = () => join(dataRoot(), 'backup-folder.json')
export const defaultBackupsDir = () => join(dataRoot(), 'backups')
export const readBackupFolder = (): string => {
  try {
    const raw = readFileSync(BACKUP_FOLDER_FILE(), 'utf8')
    const parsed = JSON.parse(raw) as { folder?: string } | null
    const folder = String(parsed?.folder || '').trim()
    return folder || ''
  } catch { return '' }
}
export const setBackupFolder = (folder: string): { ok: boolean; message: string; folder: string } => {
  const clean = String(folder || '').trim()
  if (!clean) return { ok: false, message: 'اختار مجلد الأول.', folder: readBackupFolder() || defaultBackupsDir() }
  try {
    mkdirSync(clean, { recursive: true })
    mkdirSync(dataRoot(), { recursive: true })
    writeFileSync(BACKUP_FOLDER_FILE(), JSON.stringify({ folder: clean, at: new Date().toISOString() }), 'utf8')
    return { ok: true, message: '', folder: clean }
  } catch (error) {
    return { ok: false, message: 'مش قادر أكتب في المجلد ده: ' + (error instanceof Error ? error.message : String(error)), folder: readBackupFolder() || defaultBackupsDir() }
  }
}
export const backupsDir = () => readBackupFolder() || defaultBackupsDir()

const log = (line: string) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    appendFileSync(join(dataRoot(), 'backend.log'), new Date().toISOString() + ' [backup] ' + line + '\n')
  } catch (error) { console.warn('[backup] log', error) }
}

const binaryPath = (name: string) => {
  const root = app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend')
  return join(root, 'pgsql', 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
}

// تاريخ يوم التشغيل اللي في اسم النسخة.
const dateFromName = (name: string) => {
  const match = /(\d{4}-\d{2}-\d{2})/.exec(name)
  return match ? match[1] : ''
}

// وقت النسخة بحسب اسمها (وقت محلي). النسخة اليومية تاريخها من غير ساعة، فبتبقى منتصف اليوم.
const timeFromName = (name: string) => {
  const day = /(\d{4})-(\d{2})-(\d{2})/.exec(name)
  if (!day) return 0
  // آخر 4 أرقام قبل .dump في نسخة الخروج هي الساعة والدقيقة
  const clock = /-(\d{2})(\d{2})\.dump$/.exec(name)
  const [, year, month, dayOfMonth] = day
  return new Date(Number(year), Number(month) - 1, Number(dayOfMonth), Number(clock?.[1] ?? 0), Number(clock?.[2] ?? 0)).getTime()
}

export const listBackups = (): BackupFile[] => {
  try {
    mkdirSync(backupsDir(), { recursive: true })
    return readdirSync(backupsDir())
      .filter(name => FILE_PATTERN.test(name))
      .map(name => {
        const info = statSync(join(backupsDir(), name))
        return { name, date: dateFromName(name), size: info.size, time: info.mtimeMs }
      })
      .sort((a, b) => (timeFromName(b.name) || b.time) - (timeFromName(a.name) || a.time))
  } catch (error) {
    log('list failed: ' + String(error))
    return []
  }
}

// نسخة إقفال اليوم: «final» + تاريخ يوم التشغيل + رقم اليوم. مفيش نسخة يوم من غير اسم واضح.
export const backupFileName = (businessDate: string, dayNumber?: number | string | null) =>
  'final-' + businessDate + '-' + String(dayNumber ?? '0') + '.dump'
// اليوم ليه نسخة لو فيه ملف final لنفس التاريخ (أو النسخة القديمة egsoft-<التاريخ>).
export const backupForDate = (businessDate: string) => {
  try {
    return readdirSync(backupsDir()).some(name => FILE_PATTERN.test(name) && dateFromName(name) === businessDate && (name.startsWith('final-') || name.startsWith('egsoft-')))
  } catch { return false }
}
export const lastBackupPath = () => { try { const files = listBackups(); return files.length ? join(backupsDir(), files[0].name) : '' } catch { return '' } }

// بيحفظ نسخة جاية من الرئيسي على قرص الجهاز ده (الفرعي): ملف .dump زي أي نسخة محلية.
export const saveRemoteBackup = (name: string, bytes: Uint8Array): { ok: boolean; path: string; message: string } => {
  if (!FILE_PATTERN.test(String(name || ''))) return { ok: false, path: '', message: 'اسم نسخة غير صالح.' }
  try {
    mkdirSync(backupsDir(), { recursive: true })
    const target = join(backupsDir(), name)
    writeFileSync(target, Buffer.from(bytes))
    log('saved a copy of the main backup on this device: ' + name + ' (' + bytes.length + ' bytes)')
    return { ok: true, path: target, message: '' }
  } catch (error) { return { ok: false, path: '', message: String(error) } }
}

export const backupStatus = (): BackupStatus => {
  const backups = listBackups()
  const newest = backups[0]
  return {
    running,
    lastBackupAt: newest ? new Date(timeFromName(newest.name) || newest.time).toISOString() : '',
    lastBackupDate: newest ? newest.date : '',
    lastBackupSize: newest ? newest.size : 0,
    count: backups.length,
    error: lastError,
    errorDetail: lastErrorDetail,
    path: newest ? join(backupsDir(), newest.name) : '',
    timedOut: lastTimedOut,
    skipped: lastSkipped
  }
}

const prune = () => {
  const backups = listBackups()
  for (const old of backups.slice(KEEP)) {
    try { unlinkSync(join(backupsDir(), old.name)); log('removed old backup ' + old.name) } catch (error) { log('remove failed ' + old.name + ': ' + String(error)) }
  }
}

// أهم سطر من كلام الأداة، عشان الشاشة تقول السبب الحقيقي بدل رسالة عامة.
const reasonFrom = (text: string) => {
  const lines = text.split(/\r?\n/).map(part => part.trim()).filter(Boolean)
  const line = lines.find(part => /error/i.test(part)) || lines[lines.length - 1] || ''
  return line.slice(0, 220)
}

// نسخة يوم التشغيل: بتتاخد بعد الإقفال، باسم تاريخ اليوم، ومرة واحدة بس لكل يوم.
// لو فيه نسخة شغالة بالفعل، بنرجع الحالة من غير ما نبدأ واحدة تانية.
export const runDailyBackup = async (businessDate: string, dayNumber?: number | string | null): Promise<BackupStatus> => {
  lastSkipped = false
  if (!holdsTheDatabase()) {
    lastSkipped = true
    lastError = ''
    lastErrorDetail = ''
    lastTimedOut = false
    log('daily backup skipped: this device has no local database (secondary)')
    return backupStatus()
  }
  if (running) return backupStatus()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    lastError = 'تاريخ يوم التشغيل مش صحيح.'
    lastErrorDetail = String(businessDate)
    lastTimedOut = false
    log('backup asked for an invalid business date: ' + String(businessDate))
    return backupStatus()
  }
  const dumpTool = binaryPath('pg_dump')
  if (!existsSync(dumpTool)) {
    lastError = 'مش لاقي أداة النسخ الاحتياطي على الجهاز.'
    lastErrorDetail = dumpTool
    lastTimedOut = false
    log('pg_dump missing at ' + dumpTool)
    return backupStatus()
  }

  mkdirSync(backupsDir(), { recursive: true })
  const name = backupFileName(businessDate, dayNumber)
  const target = join(backupsDir(), name)
  // نسخة واحدة لكل يوم تشغيل: لو اليوم ده ليه نسخة، مفيش نسخة تانية.
  if (existsSync(target)) {
    lastSkipped = true
    lastError = ''
    lastErrorDetail = ''
    lastTimedOut = false
    log('a backup for ' + businessDate + ' already exists, not taking another one')
    return backupStatus()
  }

  running = true
  lastError = ''
  lastErrorDetail = ''
  lastTimedOut = false
  log('starting the daily backup for ' + businessDate + ' -> ' + name)

  const result = await new Promise<{ code: number; error: string; timedOut: boolean }>((resolve) => {
    let fileHandle: number | null = null
    let stderr = ''
    let timedOut = false
    try {
      fileHandle = openSync(target, 'w')
    } catch (error) {
      resolve({ code: -1, error: String(error), timedOut: false })
      return
    }
    const child = spawn(dumpTool, [
      '-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', DB_NAME,
      '--format=custom', '--compress=6', '--no-owner', '--no-privileges'
    ], { windowsHide: true, stdio: ['ignore', fileHandle, 'pipe'] })

    const timer = setTimeout(() => {
      timedOut = true
      log('backup timed out after ' + TIMEOUT_MS + 'ms, stopping pg_dump')
      try { child.kill() } catch (error) { log('kill failed ' + String(error)) }
    }, TIMEOUT_MS)

    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', error => { clearTimeout(timer); resolve({ code: -1, error: String(error), timedOut }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, error: stderr, timedOut }) })
  })

  try { closeSync(openSync(target, 'a')) } catch (error) { /* الملف مقفول خلاص */ void error }

  running = false
  lastTimedOut = result.timedOut

  let size = 0
  try { size = statSync(target).size } catch { size = 0 }

  if (result.code !== 0 || size < 1024) {
    lastError = result.timedOut ? 'النسخة الاحتياطية خدت وقت أطول من المسموح.' : 'النسخة ما كملتش. اتأكد إن قاعدة البيانات شغالة.'
    lastErrorDetail = reasonFrom(result.error)
    log('backup failed (code ' + result.code + '): ' + result.error.slice(-400))
    try { unlinkSync(target) } catch { /* تجاهل */ }
    return backupStatus()
  }

  log('backup done ' + name + ' (' + Math.round(size / 1024) + ' KB)')
  prune()
  return backupStatus()
}

// نسخة الخروج: بتتاخد كل مرة البرنامج بيتقفل، باسم فيه التاريخ والوقت
// (egsoft-exit-2026-12-30-1218.dump) في نفس مجلد النسخ اللي اختاره صاحب المحل.
// مابتستخدمش قاعدة «نسخة واحدة في اليوم»: كل قفلة ليها نسختها.
// نسخة الخروج: اسم المحل + تاريخ ووقت الجهاز، عشان تتفرّق عن نسخة إقفال اليوم من الاسم.
export const exitBackupFileName = (shopName: string, now: Date) => {
  const date = now.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
  const time = now.toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).replace(':', '')
  return safeFilePart(shopName) + '-' + date + '-' + time + '.dump'
}

export const runExitBackup = async (now = new Date(), shopName = ''): Promise<{ ok: boolean; path: string; message: string }> => {
  if (!holdsTheDatabase()) {
    log('exit backup skipped: this device has no local database (secondary)')
    return { ok: true, path: '', message: '' }
  }
  const dumpTool = binaryPath('pg_dump')
  if (!existsSync(dumpTool)) {
    log('exit backup: pg_dump missing at ' + dumpTool)
    return { ok: false, path: '', message: 'مش لاقي أداة النسخ الاحتياطي على الجهاز.' }
  }
  const target = join(backupsDir(), exitBackupFileName(shopName, now))
  try { mkdirSync(backupsDir(), { recursive: true }) } catch (error) { return { ok: false, path: '', message: String(error) } }
  let fileHandle: number | null = null
  try { fileHandle = openSync(target, 'w') } catch (error) { return { ok: false, path: '', message: String(error) } }
  const result = await new Promise<{ code: number; error: string }>((resolve) => {
    let stderr = ''
    const child = spawn(dumpTool, [
      '-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', DB_NAME,
      '--format=custom', '--compress=6', '--no-owner', '--no-privileges'
    ], { windowsHide: true, stdio: ['ignore', fileHandle as number, 'pipe'] })
    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', error => resolve({ code: -1, error: String(error) }))
    child.on('close', code => resolve({ code: code ?? -1, error: stderr }))
  })
  try { closeSync(fileHandle as number) } catch { /* مقفول */ }
  let size = 0
  try { size = statSync(target).size } catch { size = 0 }
  if (result.code !== 0 || size < 1024) {
    try { unlinkSync(target) } catch { /* تجاهل */ }
    log('exit backup failed (code ' + result.code + '): ' + result.error.slice(-300))
    return { ok: false, path: '', message: reasonFrom(result.error) || 'النسخة ما كملتش.' }
  }
  log('exit backup written to ' + target + ' (' + size + ' bytes)')
  return { ok: true, path: target, message: '' }
}
