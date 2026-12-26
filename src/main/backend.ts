import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// مشرف قاعدة البيانات: بيشغّل Postgres و PostgREST جوه التطبيق نفسه، من غير Docker ومن غير تيرمنال.
// الملفات بتتقرا من مجلد backend في موارد التطبيق، والبيانات بتتخزن في مجلد بيانات المستخدم.

export type BackendPhase = 'idle' | 'starting' | 'ready' | 'failed'
export type BackendState = { phase: BackendPhase; step: string; progress: number; message: string; apiUrl: string; detail?: string }

const DEFAULT_API_PORT = 8000
const DEFAULT_PG_PORT = 54329

const state: BackendState = { phase: 'idle', step: '', progress: 0, message: '', apiUrl: '' }
const children: ChildProcess[] = []

const resourcesRoot = () => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend'))
const dataRoot = () => join(app.getPath('userData'), 'backend')
const logFile = () => join(dataRoot(), 'backend.log')
const exe = (name: string) => join(resourcesRoot(), 'bin', process.platform === 'win32' ? name + '.exe' : name)
const isWindows = process.platform === 'win32'

const setState = (patch: Partial<BackendState>) => {
  Object.assign(state, patch)
  for (const win of require('electron').BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('egsoft:backend-progress', { ...state })
  }
}

const log = (line: string) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    writeFileSync(logFile(), new Date().toISOString() + ' ' + line + '\n', { flag: 'a' })
  } catch (error) { console.warn('[backend] log', error) }
}

const waitForPort = async (port: number, timeoutMs: number) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      await fetch('http://127.0.0.1:' + port + '/', { method: 'GET' })
      return true
    } catch { await new Promise(resolve => setTimeout(resolve, 400)) }
  }
  return false
}

const runToEnd = (command: string, args: string[], onLine?: (line: string) => void) => new Promise<{ code: number; output: string }>((resolve) => {
  const child = spawn(command, args, { windowsHide: true })
  let output = ''
  child.stdout?.on('data', chunk => { output += String(chunk); onLine?.(String(chunk)) })
  child.stderr?.on('data', chunk => { output += String(chunk); onLine?.(String(chunk)) })
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output }))
})

const startDaemon = (command: string, args: string[]) => {
  const child = spawn(command, args, { windowsHide: true, stdio: 'ignore' })
  child.on('error', error => log('spawn error ' + command + ': ' + String(error)))
  children.push(child)
  return child
}

// أول تشغيل: بنعمل مجلد البيانات ونشغّل سكربتات الـ SQL بالترتيب، وكل سكربت بيتسجل إنه اتنفذ.
const prepareDatabase = async (pgPort: number) => {
  const dataDir = join(dataRoot(), 'pgdata')
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    setState({ step: 'تهيئة قاعدة البيانات', progress: 35, message: 'بنجهّز قاعدة البيانات لأول مرة...' })
    mkdirSync(dataDir, { recursive: true })
    const init = await runToEnd(exe('initdb'), ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C'])
    if (init.code !== 0) throw new Error('initdb failed: ' + init.output.slice(-400))
  }
  setState({ step: 'تشغيل قاعدة البيانات', progress: 50, message: 'بنشغّل قاعدة البيانات...' })
  startDaemon(exe('postgres'), ['-D', dataDir, '-p', String(pgPort), '-c', 'listen_addresses=127.0.0.1'])
  if (!await waitForPort(pgPort, 30000)) throw new Error('postgres did not open port ' + pgPort)

  const sqlDir = join(resourcesRoot(), 'sql')
  const marker = join(dataRoot(), 'schema-version.txt')
  const applied = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
  const files = existsSync(sqlDir) ? readdirSync(sqlDir).filter(name => name.endsWith('.sql')).sort() : []
  for (const file of files) {
    if (applied && file <= applied) continue
    setState({ step: 'تجهيز الجداول', progress: 60, message: 'بنجهّز جداول قاعدة البيانات...' })
    const result = await runToEnd(exe('psql'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', join(sqlDir, file)])
    if (result.code !== 0) throw new Error('migration ' + file + ' failed: ' + result.output.slice(-400))
    writeFileSync(marker, file)
    log('applied ' + file)
  }
}

const startApi = async (pgPort: number, apiPort: number) => {
  setState({ step: 'تشغيل خدمة الاتصال', progress: 80, message: 'بنشغّل خدمة الاتصال...' })
  const configPath = join(dataRoot(), 'postgrest.conf')
  const jwtSecret = process.env.EGSOFT_JWT_SECRET || 'egsoft-local-secret'
  writeFileSync(configPath, [
    'db-uri = "postgres://postgres@127.0.0.1:' + pgPort + '/postgres"',
    'db-schemas = "public"',
    'db-anon-role = "anon"',
    'server-port = ' + apiPort,
    'server-host = "127.0.0.1"',
    'jwt-secret = "' + jwtSecret + '"'
  ].join('\n'))
  startDaemon(exe('postgrest'), [configPath])
  const ready = await waitForPort(apiPort, 30000)
  if (!ready) throw new Error('postgrest did not open port ' + apiPort)
}

export const backendState = () => ({ ...state })

export const startBackend = async (): Promise<BackendState> => {
  if (state.phase === 'starting' || state.phase === 'ready') return backendState()
  const apiPort = Number(process.env.EGSOFT_API_PORT || DEFAULT_API_PORT)
  const pgPort = Number(process.env.EGSOFT_PG_PORT || DEFAULT_PG_PORT)
  setState({ phase: 'starting', step: 'البداية', progress: 10, message: 'بنبدأ تشغيل قاعدة البيانات...', apiUrl: 'http://127.0.0.1:' + apiPort, detail: '' })
  try {
    if (!existsSync(exe('postgres'))) throw new Error('missing bundled binaries at ' + resourcesRoot())
    await prepareDatabase(pgPort)
    await startApi(pgPort, apiPort)
    setState({ phase: 'ready', step: 'تم', progress: 100, message: 'قاعدة البيانات جاهزة.', apiUrl: 'http://127.0.0.1:' + apiPort })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    log('start failed: ' + detail)
    setState({ phase: 'failed', step: 'فشل', progress: 0, message: 'مش قادر أشغّل قاعدة البيانات على الجهاز ده.', detail })
  }
  return backendState()
}

export const stopBackend = () => {
  for (const child of children) { try { child.kill() } catch (error) { console.warn('[backend] kill', error) } }
  children.length = 0
  // Postgres على ويندوز بيحتاج إغلاق منظم، وإلا الملفات تفضل مقفولة في التشغيل اللي بعده.
  if (isWindows) {
    try { spawn(exe('pg_ctl'), ['-D', join(dataRoot(), 'pgdata'), '-m', 'fast', 'stop'], { windowsHide: true, stdio: 'ignore' }) } catch (error) { console.warn('[backend] stop', error) }
  }
}
