import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// النسخ الاحتياطية لقاعدة البيانات على الجهاز الرئيسي.
// بتشتغل بأداة pg_dump اللي جوه الحزمة، وبتتخزن في مجلد بيانات التطبيق،
// وبنسيب آخر 14 نسخة وبنمسح الأقدم.

const PG_PORT = 54329
const DB_NAME = 'egsoft'
const KEEP = 14
const TIMEOUT_MS = 120000
// وقت القفل: البرنامج مش مسموح له يستنى النسخة أكتر من كده، وبعدها بيقفل ويكتب اللي حصل.
export const QUIT_BACKUP_MS = 6000
const FILE_PATTERN = /^egsoft-\d{4}-\d{2}-\d{2}-\d{6}\.dump$/

export type BackupStatus = {
  running: boolean
  lastBackupAt: string
  lastBackupSize: number
  count: number
  error: string
  errorDetail: string
  path: string
  timedOut: boolean
}

// نتيجة النسخة اللي بتتعمل وقت القفل. بتتكتب على الجهاز عشان الشاشة تقراها في الفتحة الجاية.
export type QuitBackupReport = {
  id: string
  at: string
  ok: boolean
  path: string
  error: string
  timedOut: boolean
}

let running = false
let lastError = ''
let lastErrorDetail = ''
let lastTimedOut = false

const dataRoot = () => join(app.getPath('userData'), 'backend')
export const backupsDir = () => join(dataRoot(), 'backups')
const quitReportPath = () => join(dataRoot(), 'last-quit-backup.json')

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

const stamp = (date = new Date()) => {
  const pad = (value: number) => String(value).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + '-' + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds())
}

export const listBackups = () => {
  try {
    mkdirSync(backupsDir(), { recursive: true })
    return readdirSync(backupsDir())
      .filter(name => FILE_PATTERN.test(name))
      .map(name => {
        const info = statSync(join(backupsDir(), name))
        return { name, size: info.size, time: info.mtimeMs }
      })
      .sort((a, b) => b.time - a.time)
  } catch (error) {
    log('list failed: ' + String(error))
    return []
  }
}

export const lastBackupPath = () => { try { const files = listBackups(); return files.length ? join(backupsDir(), files[0].name) : '' } catch { return '' } }

export const backupStatus = (): BackupStatus => {
  const backups = listBackups()
  const newest = backups[0]
  return {
    running,
    lastBackupAt: newest ? new Date(newest.time).toISOString() : '',
    lastBackupSize: newest ? newest.size : 0,
    count: backups.length,
    error: lastError,
    errorDetail: lastErrorDetail,
    path: newest ? join(backupsDir(), newest.name) : '',
    timedOut: lastTimedOut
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

// نسخة واحدة كاملة. لو في نسخة شغالة بالفعل، بنرجع الحالة من غير ما نبدأ واحدة تانية.
export const runBackup = async (reason: string, timeoutMs = TIMEOUT_MS): Promise<BackupStatus> => {
  if (running) return backupStatus()
  const dumpTool = binaryPath('pg_dump')
  if (!existsSync(dumpTool)) {
    lastError = 'مش لاقي أداة النسخ الاحتياطي على الجهاز.'
    lastErrorDetail = dumpTool
    lastTimedOut = false
    log('pg_dump missing at ' + dumpTool)
    return backupStatus()
  }

  mkdirSync(backupsDir(), { recursive: true })
  const name = 'egsoft-' + stamp() + '.dump'
  const target = join(backupsDir(), name)
  running = true
  lastError = ''
  lastErrorDetail = ''
  lastTimedOut = false
  log('starting backup (' + reason + ') -> ' + name)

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
      log('backup timed out after ' + timeoutMs + 'ms, stopping pg_dump')
      try { child.kill() } catch (error) { log('kill failed ' + String(error)) }
    }, timeoutMs)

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

const writeQuitReport = (report: QuitBackupReport) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    writeFileSync(quitReportPath(), JSON.stringify(report, null, 2))
  } catch (error) { log('quit report failed: ' + String(error)) }
}

export const readQuitBackupReport = (): QuitBackupReport | null => {
  try {
    const parsed = JSON.parse(readFileSync(quitReportPath(), 'utf8')) as Partial<QuitBackupReport>
    if (!parsed || typeof parsed.at !== 'string') return null
    return {
      id: String(parsed.id || parsed.at),
      at: parsed.at,
      ok: parsed.ok === true,
      path: String(parsed.path || ''),
      error: String(parsed.error || ''),
      timedOut: parsed.timedOut === true
    }
  } catch { return null }
}

export const clearQuitBackupReport = () => { try { unlinkSync(quitReportPath()) } catch { /* مفيش حاجة تتشال */ } }

// نسخة القفل: البرنامج لازم يقفل، فبنسيب للنسخة ثواني معدودة بس.
// لو فيه نسخة شغالة بنستناها في حدود المهلة بدل ما نبدأ واحدة فوقها،
// ولو ما خلصتش في الوقت بنقفل برضه وبنكتب السبب عشان يظهر في الفتحة الجاية.
export const runQuitBackup = async (budgetMs = QUIT_BACKUP_MS): Promise<QuitBackupReport> => {
  const started = Date.now()
  const at = new Date().toISOString()
  const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
  const finish = (ok: boolean, path: string, error: string, timedOut: boolean) => {
    const report: QuitBackupReport = { id: at, at, ok, path, error, timedOut }
    writeQuitReport(report)
    log('quit backup ' + (ok ? 'done ' + path : 'failed: ' + error))
    return report
  }

  while (running && Date.now() - started < budgetMs) await sleep(100)
  if (running) return finish(false, '', 'فيه نسخة احتياطية كانت لسه شغالة وقت القفل، فالبرنامج قفل قبل ما تخلص.', true)

  const budget = Math.max(1500, budgetMs - (Date.now() - started))
  const status = await Promise.race([
    runBackup('quit', budget),
    sleep(budget + 500).then((): BackupStatus => ({ ...backupStatus(), error: 'النسخة الاحتياطية خدت وقت أطول من المسموح وقت القفل.', timedOut: true }))
  ])

  // مش بنصدّق حالة النسخة وبس: لازم يكون في ملف جديد بتاريخ النهاردة عشان نعلن إنها اتعملت.
  const newest = listBackups()[0]
  const fresh = Boolean(newest && newest.time >= started - 2000)
  if (status.error || !fresh) {
    return finish(false, '', status.error || 'النسخة ما كملتش.', status.timedOut)
  }
  return finish(true, join(backupsDir(), newest!.name), '', false)
}

// نسخة يومية لو التطبيق فضل فاتح: بنتأكد كل نص ساعة، وبنعمل نسخة لو آخر واحدة بقالها أكتر من 22 ساعة.
export const startDailyBackup = () => {
  const check = () => {
    const status = backupStatus()
    if (status.running) return
    const last = status.lastBackupAt ? new Date(status.lastBackupAt).getTime() : 0
    if (Date.now() - last < 22 * 60 * 60 * 1000) return
    void runBackup('daily')
  }
  setTimeout(check, 90 * 1000)
  setInterval(check, 30 * 60 * 1000)
}
