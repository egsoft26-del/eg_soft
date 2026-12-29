import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// النسخ الاحتياطية اليومية لقاعدة البيانات على الجهاز الرئيسي.
// نسخة واحدة لكل يوم تشغيل، بتتاخد لما اليوم يتقفل، واسمها تاريخ اليوم نفسه
// (egsoft-2026-12-27.dump) عشان تتعرف من غير ما تفتحها. لو اليوم ده ليه نسخة
// موجودة، مفيش نسخة تانية بتتاخد. بنحتفظ بآخر 30 نسخة وبنمسح الأقدم.
// النسخ القديمة اللي كانت بالثانية في اسمها (egsoft-...-HHMMSS.dump) لسه بتتعرض عادي.

export const PG_PORT = 54329
export const DB_NAME = 'egsoft'
const KEEP = 30
const TIMEOUT_MS = 120000
const FILE_PATTERN = /^egsoft-\d{4}-\d{2}-\d{2}(?:-\d{6})?\.dump$/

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
  const match = /^egsoft-(\d{4}-\d{2}-\d{2})/.exec(name)
  return match ? match[1] : ''
}

// وقت النسخة بحسب اسمها (وقت محلي). النسخة اليومية تاريخها من غير ساعة، فبتبقى منتصف اليوم.
const timeFromName = (name: string) => {
  const match = /^egsoft-(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2})(\d{2}))?\.dump$/.exec(name)
  if (!match) return 0
  const [, year, month, day, hour, minute, second] = match
  return new Date(Number(year), Number(month) - 1, Number(day), Number(hour ?? 0), Number(minute ?? 0), Number(second ?? 0)).getTime()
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

export const backupFileName = (businessDate: string) => 'egsoft-' + businessDate + '.dump'
export const backupForDate = (businessDate: string) => existsSync(join(backupsDir(), backupFileName(businessDate)))
export const lastBackupPath = () => { try { const files = listBackups(); return files.length ? join(backupsDir(), files[0].name) : '' } catch { return '' } }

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
export const runDailyBackup = async (businessDate: string): Promise<BackupStatus> => {
  lastSkipped = false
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
  const name = backupFileName(businessDate)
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
export const runExitBackup = async (now = new Date()): Promise<{ ok: boolean; path: string; message: string }> => {
  const dumpTool = binaryPath('pg_dump')
  if (!existsSync(dumpTool)) {
    log('exit backup: pg_dump missing at ' + dumpTool)
    return { ok: false, path: '', message: 'مش لاقي أداة النسخ الاحتياطي على الجهاز.' }
  }
  const stamp = now.toISOString().slice(0, 10) + '-' + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0')
  const target = join(backupsDir(), 'egsoft-exit-' + stamp + '.dump')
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
