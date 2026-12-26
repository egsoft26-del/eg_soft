import { app, BrowserWindow } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { copyFileSync } from 'node:fs'
import crypto from 'node:crypto'
import Module from 'node:module'
import { randomBytes } from 'node:crypto'
import net from 'node:net'

// مشرف الحزمة المحلية: بيشغّل Postgres و PostgREST والبوابة جوه التطبيق، من غير Docker ولا تيرمنال.
// أول تشغيل بيعمل مجلد البيانات ويشغّل ملفات الـSQL بالترتيب، وبعدها بيشغّل الخدمات
// ويستنى لحد ما البوابة ترد قبل شاشة الدخول.

export type BackendPhase = 'idle' | 'starting' | 'ready' | 'failed'
export type BackendState = { phase: BackendPhase; step: string; progress: number; message: string; apiUrl: string; apiKey: string; detail?: string }

const PORTS = { pg: 54329, postgrest: 3001, gateway: 8000 }
const DB = { name: 'egsoft' }
// الباسوردات دي اللي جوه ملفات الـSQL، وبتتبدل على أول تشغيل بقيم خاصة بكل جهاز.
const SQL_AUTHENTICATOR_PASSWORD = 'T7Gsz-RgPQa9cqlfWjCae0O9'
const SQL_API_PASSWORD = 'HQpeklt1BivuyPNnx2OTOzhF'
const MIGRATIONS = ['01-shim.sql', '02-schema.sql', '03-data-inserts.sql', '04-credentials.sql']

type Secrets = { jwtSecret: string; authenticatorPassword: string; apiPassword: string }

const state: BackendState = { phase: 'idle', step: '', progress: 0, message: '', apiUrl: '', apiKey: '' }
const children: ChildProcess[] = []

const backendRoot = () => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend'))
const dataRoot = () => join(app.getPath('userData'), 'backend')
const logFile = () => join(dataRoot(), 'backend.log')
const winExe = (name: string) => join(backendRoot(), 'pgsql', 'bin', name + '.exe')
const isWindows = process.platform === 'win32'

const broadcast = () => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('egsoft:backend-progress', { ...state })
  }
}

const setState = (patch: Partial<BackendState>) => {
  Object.assign(state, patch)
  broadcast()
}

const log = (line: string) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    appendFileSync(logFile(), new Date().toISOString() + ' ' + line + '\n')
  } catch (error) { console.warn('[backend] log', error) }
}

const b64url = (input: string) => Buffer.from(input, 'utf8').toString('base64url')

const signToken = (payload: Record<string, unknown>, secret: string) => {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify(payload))
  const data = header + '.' + body
  const signature = crypto.createHmac('sha256', secret).update(data).digest('base64url')
  return data + '.' + signature
}

// سر كل جهاز لوحده: مفتاح التوقيع وباسوردات أدوار قاعدة البيانات بتتولد أول تشغيل وبتتخزن في مجلد بيانات التطبيق.
const loadSecrets = (): Secrets => {
  const file = join(dataRoot(), 'secrets.json')
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<Secrets>
    if (saved.jwtSecret && saved.authenticatorPassword && saved.apiPassword) return saved as Secrets
  }
  mkdirSync(dataRoot(), { recursive: true })
  const fresh: Secrets = {
    jwtSecret: randomBytes(32).toString('hex'),
    authenticatorPassword: randomBytes(18).toString('base64url'),
    apiPassword: randomBytes(18).toString('base64url')
  }
  writeFileSync(file, JSON.stringify(fresh, null, 2))
  try { chmodSync(file, 0o600) } catch (error) { console.warn('[backend] chmod', error) }
  return fresh
}

// المفتاح اللي التطبيق بيبعت بيه للـAPI قبل تسجيل الدخول: توكن anon موقّع بنفس سر الجهاز.
const anonKeyFor = (secrets: Secrets) => signToken({
  role: 'anon',
  iss: 'egsoft-local',
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 3650
}, secrets.jwtSecret)

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const portOpen = async (port: number) => {
  try {
    await fetch('http://127.0.0.1:' + port + '/', { method: 'GET' })
    return true
  } catch { return false }
}

// قاعدة البيانات مش HTTP، فبنختبر البورت باتصال TCP عادي.
const tcpOpen = (port: number) => new Promise<boolean>((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port })
  const done = (value: boolean) => { socket.removeAllListeners(); socket.destroy(); resolve(value) }
  socket.setTimeout(1500)
  socket.once('connect', () => done(true))
  socket.once('timeout', () => done(false))
  socket.once('error', () => done(false))
})

const waitForTcp = async (port: number, timeoutMs: number) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await tcpOpen(port)) return true
    await sleep(400)
  }
  return false
}

const waitForPort = async (port: number, timeoutMs: number) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await portOpen(port)) return true
    await sleep(400)
  }
  return false
}

const runToEnd = (command: string, args: string[], extraEnv?: NodeJS.ProcessEnv) => new Promise<{ code: number; output: string }>((resolve) => {
  const child = spawn(command, args, { windowsHide: true, env: { ...process.env, ...extraEnv } })
  let output = ''
  child.stdout?.on('data', chunk => { output += String(chunk) })
  child.stderr?.on('data', chunk => { output += String(chunk) })
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output }))
})

const startDaemon = (label: string, command: string, args: string[], extraEnv?: NodeJS.ProcessEnv) => {
  const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, ...extraEnv } })
  child.on('error', error => log('spawn error ' + label + ': ' + String(error)))
  child.on('exit', code => log(label + ' exited with ' + code))
  children.push(child)
  return child
}

const psql = (sql: string, file?: string, database = DB.name) => runToEnd(winExe('psql'), [
  '-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', database,
  '-v', 'ON_ERROR_STOP=1', ...(file ? ['-f', file] : ['-c', sql])
])

const ensureDatabase = async () => {
  const exists = await psql('select 1 from pg_database where datname = \'' + DB.name + '\'', undefined, 'postgres')
  if (!exists.output.includes('1 row')) {
    const created = await psql('create database ' + DB.name, undefined, 'postgres')
    if (created.code !== 0) throw new Error('create database failed: ' + created.output.slice(-300))
  }
}

const prepareDatabase = async () => {
  const dataDir = join(dataRoot(), 'pgdata')
  mkdirSync(dataRoot(), { recursive: true })
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    setState({ step: 'تهيئة قاعدة البيانات', progress: 20, message: 'بنجهّز قاعدة البيانات لأول مرة...' })
    const init = await runToEnd(winExe('initdb'), ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C'])
    if (init.code !== 0) throw new Error('initdb failed: ' + init.output.slice(-400))
  }
  setState({ step: 'تشغيل قاعدة البيانات', progress: 30, message: 'بنشغّل قاعدة البيانات...' })
  if (!await tcpOpen(PORTS.pg)) {
    startDaemon('postgres', winExe('postgres'), ['-D', dataDir, '-p', String(PORTS.pg), '-c', 'listen_addresses=127.0.0.1'])
    if (!await waitForTcp(PORTS.pg, 45000)) throw new Error('postgres did not open port ' + PORTS.pg)
  }
  await ensureDatabase()

  const marker = join(dataRoot(), 'schema-version.txt')
  const applied = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
  const secrets = loadSecrets()
  for (const file of MIGRATIONS) {
    if (applied && file <= applied) continue
    const source = join(backendRoot(), 'sql', file)
    if (!existsSync(source)) throw new Error('missing sql file ' + file)
    // بنستبدل باسوردات الأدوار بباسوردات الجهاز قبل التنفيذ.
    const sqlDir = join(dataRoot(), 'sql')
    mkdirSync(sqlDir, { recursive: true })
    const path = join(sqlDir, file)
    const text = readFileSync(source, 'utf8')
      .split(SQL_AUTHENTICATOR_PASSWORD).join(secrets.authenticatorPassword)
      .split(SQL_API_PASSWORD).join(secrets.apiPassword)
    writeFileSync(path, text)
    const progress = file.startsWith('01') ? 40 : file.startsWith('02') ? 55 : file.startsWith('03') ? 68 : 78
    setState({ step: file.startsWith('02') ? 'تجهيز الجداول' : file.startsWith('03') ? 'تحميل البيانات' : 'تجهيز الصلاحيات', progress, message: 'بنجهّز قاعدة البيانات...' })
    const result = await psql('', path)
    if (result.code !== 0) throw new Error('migration ' + file + ' failed: ' + result.output.slice(-400))
    writeFileSync(marker, file)
    log('applied ' + file)
  }
}

const writeConfigs = (secrets: Secrets) => {
  const postgrestConf = join(dataRoot(), 'postgrest.conf')
  writeFileSync(postgrestConf, [
    'db-uri = "postgres://authenticator:' + secrets.authenticatorPassword + '@127.0.0.1:' + PORTS.pg + '/' + DB.name + '"',
    'db-schemas = "public"',
    'db-anon-role = "anon"',
    'jwt-secret = "' + secrets.jwtSecret + '"',
    'server-host = "127.0.0.1"',
    'server-port = ' + PORTS.postgrest,
    'db-pool = 10'
  ].join('\n'))

  const gatewayDir = join(dataRoot(), 'gateway')
  mkdirSync(gatewayDir, { recursive: true })
  copyFileSync(join(backendRoot(), 'gateway', 'server.js'), join(gatewayDir, 'server.js'))
  const gatewayConfig = join(gatewayDir, 'config.json')
  const template = readFileSync(join(backendRoot(), 'gateway', 'config.template.json'), 'utf8')
  const parsed = JSON.parse(template)
  writeFileSync(gatewayConfig, JSON.stringify({
    ...parsed,
    port: PORTS.gateway,
    bind: '0.0.0.0',
    postgrestUrl: 'http://127.0.0.1:' + PORTS.postgrest,
    jwtSecret: secrets.jwtSecret,
    db: { ...parsed.db, port: PORTS.pg, database: DB.name, user: 'egsoft_api', password: secrets.apiPassword }
  }, null, 2))
  return postgrestConf
}

const startServices = async (secrets: Secrets) => {
  const postgrestConf = writeConfigs(secrets)
  setState({ step: 'تشغيل خدمة الاتصال', progress: 85, message: 'بنشغّل خدمة الاتصال...' })
  if (!await portOpen(PORTS.postgrest)) {
    startDaemon('postgrest', join(backendRoot(), 'bin', 'postgrest.exe'), [postgrestConf])
    if (!await waitForPort(PORTS.postgrest, 30000)) throw new Error('postgrest did not open port ' + PORTS.postgrest)
  }
  setState({ step: 'تشغيل البوابة', progress: 92, message: 'بنشغّل بوابة التطبيق...' })
  if (!await portOpen(PORTS.gateway)) {
    // البوابة ملف Node صغير، فبنشغّله جوه التطبيق نفسه بدل ما ننزّل Node لوحده.
    const gatewayFile = join(dataRoot(), 'gateway', 'server.js')
    process.env.NODE_PATH = join(app.getAppPath(), 'node_modules')
    try { (Module as unknown as { _initPaths?: () => void })._initPaths?.() } catch (error) { log('node path init ' + String(error)) }
    require(gatewayFile)
    if (!await waitForPort(PORTS.gateway, 30000)) throw new Error('gateway did not open port ' + PORTS.gateway)
  }
}

export const backendState = () => ({ ...state })

export const startBackend = async (): Promise<BackendState> => {
  if (state.phase === 'starting' || state.phase === 'ready') return backendState()
  setState({ phase: 'starting', step: 'البداية', progress: 10, message: 'بنبدأ تشغيل قاعدة البيانات...', apiUrl: 'http://127.0.0.1:' + PORTS.gateway, apiKey: '', detail: '' })
  try {
    if (!isWindows) throw new Error('local stack is Windows only')
    if (!existsSync(winExe('postgres'))) throw new Error('missing Postgres at ' + join(backendRoot(), 'pgsql', 'bin'))
    const secrets = loadSecrets()
    await prepareDatabase()
    await startServices(secrets)
    setState({ phase: 'ready', step: 'تم', progress: 100, message: 'قاعدة البيانات جاهزة.', apiUrl: 'http://127.0.0.1:' + PORTS.gateway, apiKey: anonKeyFor(secrets) })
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
  if (isWindows) {
    try { spawn(winExe('pg_ctl'), ['-D', join(dataRoot(), 'pgdata'), '-m', 'fast', 'stop'], { windowsHide: true, stdio: 'ignore' }) } catch (error) { console.warn('[backend] stop', error) }
  }
}
