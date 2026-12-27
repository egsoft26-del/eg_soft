import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

// النسخ الاحتياطية لقاعدة البيانات على الجهاز الرئيسي.
// بتشتغل بأداة pg_dump اللي جوه الحزمة، وبتتخزن في مجلد بيانات التطبيق،
// وبنسيب آخر 14 نسخة وبنمسح الأقدم.

const PG_PORT = 54329
const DB_NAME = 'egsoft'
const KEEP = 14
const TIMEOUT_MS = 120000
const FILE_PATTERN = /^egsoft-\d{4}-\d{2}-\d{2}-\d{6}\.dump$/

export type BackupStatus = {
  running: boolean
  lastBackupAt: string
  lastBackupSize: number
  count: number
  error: string
}

let running = false
let lastError = ''

const dataRoot = () => join(app.getPath('userData'), 'backend')
export const backupsDir = () => join(dataRoot(), 'backups')

const log = (line: string) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    appendFileSync(join(dataRoot(), 'backend.log'), new Date().toISOString() + ' [backup] ' + line + '\n')
  } catch (error) { console.warn('[backup] log', error) }
}

const binaryPath = (name: string) => {
  const root = app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend')
  return join(root, 'pgsql', 'bin', name + '.exe')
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
    error: lastError
  }
}

const prune = () => {
  const backups = listBackups()
  for (const old of backups.slice(KEEP)) {
    try { unlinkSync(join(backupsDir(), old.name)); log('removed old backup ' + old.name) } catch (error) { log('remove failed ' + old.name + ': ' + String(error)) }
  }
}

// نسخة واحدة كاملة. لو في نسخة شغالة بالفعل، بنرجع الحالة من غير ما نبدأ واحدة تانية.
export const runBackup = async (reason: string): Promise<BackupStatus> => {
  if (running) return backupStatus()
  const dumpTool = binaryPath('pg_dump')
  if (!existsSync(dumpTool)) {
    lastError = 'مش لاقي أداة النسخ الاحتياطي على الجهاز.'
    log('pg_dump missing at ' + dumpTool)
    return backupStatus()
  }

  mkdirSync(backupsDir(), { recursive: true })
  const name = 'egsoft-' + stamp() + '.dump'
  const target = join(backupsDir(), name)
  running = true
  lastError = ''
  log('starting backup (' + reason + ') -> ' + name)

  const result = await new Promise<{ code: number; error: string }>((resolve) => {
    let fileHandle: number | null = null
    let stderr = ''
    try {
      fileHandle = openSync(target, 'w')
    } catch (error) {
      resolve({ code: -1, error: String(error) })
      return
    }
    const child = spawn(dumpTool, [
      '-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', DB_NAME,
      '--format=custom', '--compress=6', '--no-owner', '--no-privileges'
    ], { windowsHide: true, stdio: ['ignore', fileHandle, 'pipe'] })

    const timer = setTimeout(() => {
      log('backup timed out, stopping pg_dump')
      try { child.kill() } catch (error) { log('kill failed ' + String(error)) }
    }, TIMEOUT_MS)

    child.stderr?.on('data', chunk => { stderr += String(chunk) })
    child.on('error', error => { clearTimeout(timer); resolve({ code: -1, error: String(error) }) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, error: stderr }) })
  })

  try { closeSync(openSync(target, 'a')) } catch (error) { /* الملف مقفول خلاص */ void error }

  running = false

  let size = 0
  try { size = statSync(target).size } catch { size = 0 }

  if (result.code !== 0 || size < 1024) {
    lastError = 'النسخة ما كملتش. اتأكد إن قاعدة البيانات شغالة.'
    log('backup failed (code ' + result.code + '): ' + result.error.slice(-400))
    try { unlinkSync(target) } catch { /* تجاهل */ }
    return backupStatus()
  }

  log('backup done ' + name + ' (' + Math.round(size / 1024) + ' KB)')
  prune()
  return backupStatus()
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
