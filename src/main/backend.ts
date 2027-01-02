import { app, BrowserWindow } from 'electron'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, chmodSync, rmSync, renameSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { randomBytes } from 'node:crypto'
import net from 'node:net'
import {
  bringUpDatabase,
  clearStalePidFile,
  errorMessage,
  looksLikeOurInstall,
  runWithRetries,
  sleep,
  StartupError,
  stopListenerOnPort,
  waitForHttpReady,
  type RetryInfo
} from './startup'
import { registerDatabaseAutostart } from './autostart-db'
import { ensureGatewayRunning, GATEWAY_SERVING_REVISION, registerGatewayAutostart, startGatewayWatchdog, stopGateway, GATEWAY_PORT } from './gateway-daemon'
import { readFirewallStatus } from './firewall'
import { machineName, preferredLanAddress, probeGateway, urlForHost } from './netAddress'
import { publishAddress, type PublishedAddress } from './mainAddress'
import { verifyLicencePassword } from './licence-password'
import { readInstallerDevice, installerIdentityStatements } from './installerDevice'
import { finishStartupGate, startupGateDone } from './launchGate'
import { buildFactoryResetSql, parseWipeReport, wipeResultMessage } from './dataWipe'
import {
  checkOwnerPassword,
  newOwnerPassword as generateOwnerPassword,
  resetOwnerPasswordFile
} from './ownerPasswordRecovery'

// مشرف الحزمة المحلية: بيشغّل Postgres و PostgREST والبوابة جوه التطبيق، من غير Docker ولا تيرمنال.
// أول تشغيل بيعمل مجلد البيانات ويشغّل ملفات الـSQL بالترتيب، وبعدها بيشغّل الخدمات
// ويستنى لحد ما البوابة ترد قبل شاشة الدخول.
//
// قاعدة البيانات بتفضل شغالة بعد ما البرنامج يقفل، وبتقوم مع الويندوز نفسه (autostart-db.ts)،
// فالبرنامج بيلاقيها جاهزة في الفتحة اللي بعدها. ولو مش شغالة لأي سبب، البرنامج بيعيد المحاولة
// لوحده قبل ما يعرض أي شاشة فشل.

export type BackendPhase = 'idle' | 'starting' | 'ready' | 'failed'
export type BackendState = { phase: BackendPhase; step: string; progress: number; message: string; apiUrl: string; apiKey: string; detail?: string; dataRoot?: string; reason?: string; ownerPassword?: string; attempt?: number; attempts?: number
  // صاحب المحل عنده باسورد بتاعه في القاعدة، واللي في ملف الأسرار مختلف عنه: شاشة الدخول بتقول
  // بصراحة إن أداة egsoft-tools.bat موجودة جنب البرنامج، بدل ما تسيب المحل واقف من غير كلام.
  ownerPasswordResetHint?: boolean
  // شاشة التشغيل خلصت في التشغيل ده: أول نافذة بتخلصها بتعلّم التشغيل كله، فالنوافذ اللي
  // تتفتح بعدها ما بتعيدش خطوات التشغيل ولا تطلب كلمة سر المالك تاني (launchGate.ts).
  startupGateDone?: boolean
  // حالة حارس خدمة الاتصال: شغالة ولا وقعت وبتتصلح
  postgrestWatch?: string
  // عنوان الشبكة اللي الأجهزة الفرعية بتوصل منه، وحالته: بيتحسب بعد كل تشغيل وعشان شاشة الجهاز تعرضه.
  lanUrl?: string; lanReachable?: boolean; firewall?: string; firewallAllowed?: boolean; gatewayMode?: string; hostname?: string; shopId?: string; addressUrl?: string; addressFallback?: string }

const PORTS = { pg: 54329, postgrest: 3001, gateway: GATEWAY_PORT }
const DB = { name: 'egsoft' }
// الباسوردات دي اللي جوه ملفات الـSQL، وبتتبدل على أول تشغيل بقيم خاصة بكل جهاز.
// علامات مكان باسوردات الأدوار في ملفات الترحيل؛ بتتبدل بباسوردات الجهاز قبل التنفيذ.
// مفيش باسورد حقيقي مكتوب في المستودع.
const SQL_AUTHENTICATOR_PASSWORD = '__AUTHENTICATOR_PASSWORD__'
// علامة مكان باسورد المالك في ملف الترحيل؛ بتتبدل بباسورد الجهاز قبل التنفيذ.
const SQL_OWNER_PASSWORD = '__OWNER_PASSWORD__'
const SQL_API_PASSWORD = '__API_PASSWORD__'
// ترحيلات آمنة التكرار (IF NOT EXISTS) بنعيد تنفيذها لو كانت متسجلة قبل كده، عشان أي جهاز
// عدّاها بالغلط في نسخة قديمة يتصلح لوحده. مفيش هنا أي ملف بيمسح بيانات أو بيعيد كتابة باسورد.
const REPAIR_MIGRATIONS = ['06-licence.sql', '07-business-day-date.sql', '08-shop-screens.sql', '11-reception-sections.sql', '12-ready-announcement.sql', '13-close-day-blockers.sql', '14-licence-dates.sql', '15-release-order-item-stock.sql', '16-menu-order-contacts.sql', '17-order-cancel-actor.sql', '17-prepared-items.sql', '18-device-halls.sql', '19-device-channels.sql', '20-wifi-slices.sql', '21-one-material-list.sql', '22-wifi-pause.sql', '23-attendance-real-date.sql', '24-purchases-kind.sql', '25-employee-deductions.sql', '26-product-sku.sql', '27-permission-defaults.sql', '28-employee-adjustments.sql', '30-supply-vs-purchases.sql', '31-employee-month-ensure.sql', '32-attendance-window.sql', '33-device-sales.sql', '34-device-close-stamp.sql', '61-loyalty.sql']
// الملفات اللي من غيرها البرنامج ما بيشتغلش أصلًا: لو واحد فيهم فشل، الوقوف أصدق من شاشة فاضية.
const CORE_MIGRATIONS = ['01-shim.sql', '02-schema.sql', '03-data-inserts.sql']
// ترحيلات فشلت في التشغيل ده: بتتسجل، والبرنامج بيكمّل من غيرها.
const failedMigrations: string[] = []
const MIGRATIONS = ['01-shim.sql', '02-schema.sql', '03-data-inserts.sql', '04-credentials.sql', '05-owner-password.sql', '06-demo-cleanup.sql', '06-licence.sql', '07-business-day-date.sql', '08-shop-screens.sql', '09-owner-recovery.sql', '10-security.sql', '11-reception-sections.sql', '12-ready-announcement.sql', '13-close-day-blockers.sql', '14-licence-dates.sql', '15-release-order-item-stock.sql', '16-menu-order-contacts.sql', '17-order-cancel-actor.sql', '17-prepared-items.sql', '18-device-halls.sql', '19-device-channels.sql', '20-wifi-slices.sql', '21-one-material-list.sql', '22-wifi-pause.sql', '23-attendance-real-date.sql', '24-purchases-kind.sql', '25-employee-deductions.sql', '26-product-sku.sql', '27-permission-defaults.sql', '28-employee-adjustments.sql', '30-supply-vs-purchases.sql', '31-employee-month-ensure.sql', '32-attendance-window.sql', '33-device-sales.sql', '34-device-close-stamp.sql', '35-shared-links.sql', '36-product-printers.sql',
  '37-cashier-names.sql',
  '38-pos-all-orders.sql',
  '39-delivery-reassign.sql',
  '40-delivery-handover.sql',
  '41-handover-discount.sql',
  '42-cash-settle-discount.sql',
  '43-handover-without-kds.sql',
  '44-handover-anytime.sql',
  '45-driver-settlement-instapay.sql',
  '46-clear-discount.sql',
  '47-discount-final.sql',
  '48-settlement-device.sql',
  '49-move-attribution.sql',
  '50-no-partial-payment.sql',
  '51-settlement-all-or-nothing.sql',
  '52-discount-cap.sql',
  '53-purchases-business-day.sql',
  '54-no-cancel-with-money.sql',
  '55-cancel-waste-definer.sql',
  '56-move-permissions.sql',
  '57-handover-no-kds-lock.sql',
  '58-driver-settlement-change.sql',
  '60-recipe-unit-compat.sql']

// 5 محاولات بفواصل متزايدة في حدود دقيقة وربع: الشاشة بتفضل على «بنشغّل قاعدة البيانات»
// لحد ما كل المحاولات تخلص، ومفيش أي ضغطة من الكاشير في النص.
const START_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000]
const START_DEADLINE_MS = 75000
// أقصى استنى لمحاولة واحدة: بعد كده بنعيد المحاولة بدل ما نعلّق.
const POSTGRES_READY_TIMEOUT_MS = 25000

type Secrets = { jwtSecret: string; authenticatorPassword: string; apiPassword: string; ownerPassword?: string }

const state: BackendState = { phase: 'idle', step: '', progress: 0, message: '', apiUrl: '', apiKey: '' }
const children: ChildProcess[] = []
// الخدمات اللي شغّلناها إحنا في التشغيلة دي: بنعرف منها إن الدايمون شغال فعلاً قبل ما نشغّله تاني.
const daemons = new Map<string, { child: ChildProcess; running: boolean }>()

const backendRoot = () => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend'))
const dataRoot = () => join(app.getPath('userData'), 'backend')
// مسار مجلد بيانات المحل (قاعدة البيانات والنسخ الاحتياطية).
export const dataRootPath = () => dataRoot()
const logFile = () => join(dataRoot(), 'backend.log')
const winExe = (name: string) => join(backendRoot(), 'pgsql', 'bin', name + '.exe')
const isWindows = process.platform === 'win32'

// الحالة اللي بتتبعت للنوافذ: نفس حالة التشغيل + هل شاشة التشغيل خلصت في التشغيل ده.
const stateSnapshot = (): BackendState => ({ ...state, startupGateDone: startupGateDone() })

const broadcast = () => {
  const snapshot = stateSnapshot()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('egsoft:backend-progress', snapshot)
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

// مخرجات بوستجريس بتيجي بترميز كونسول ويندوز مش UTF-8، فكانت الحروف العربية بتطلع علامات استفهام.
// بنجرّب UTF-8 الأول، ولو فيه بايتات مش صالحة بنقراها بترميز الكونسول.
const decodeOutput = (buffer: Buffer) => {
  const utf8 = buffer.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  for (const encoding of ['windows-1256', 'ibm437', 'windows-1252']) {
    try { return new TextDecoder(encoding).decode(buffer) } catch { /* الترميز مش متاح في النسخة دي */ }
  }
  return utf8
}

// آخر مخرجات كل خدمة: بتتكتب في اللوج، وبتتحط في التفاصيل لما الخدمة تفشل تفتح المنفذ.
const daemonOutput = new Map<string, string>()
const daemonTail = (label: string, limit = 1200) => {
  const text = daemonOutput.get(label) || ''
  return text.slice(-limit).trim()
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
    if (saved.jwtSecret && saved.authenticatorPassword && saved.apiPassword) {
      // الأجهزة اللي اتنصبت قبل التغيير ده مفيهاش باسورد مالك متولد، وباسوردها القديم شغال زي ما هو.
      // بنضيف واحد للملف من غير ما نلمس قاعدة البيانات، وبيستخدم بس لو قاعدة البيانات جديدة.
      if (!saved.ownerPassword) {
        const patched: Secrets = { ...(saved as Secrets), ownerPassword: newOwnerPassword() }
        writeFileSync(file, JSON.stringify(patched, null, 2))
        try { chmodSync(file, 0o600) } catch (error) { console.warn('[backend] chmod', error) }
        return patched
      }
      return saved as Secrets
    }
  }
  mkdirSync(dataRoot(), { recursive: true })
  const fresh: Secrets = {
    jwtSecret: randomBytes(32).toString('hex'),
    authenticatorPassword: randomBytes(18).toString('base64url'),
    apiPassword: randomBytes(18).toString('base64url'),
    // باسورد المالك بيتولد هنا لكل جهاز، وبينزل قاعدة البيانات مشفّر مرة واحدة أول تنصيب.
    // مفيش باسورد ثابت في المستودع، وكل محل بياخد باسورد مختلف.
    ownerPassword: newOwnerPassword()
  }
  writeFileSync(file, JSON.stringify(fresh, null, 2))
  try { chmodSync(file, 0o600) } catch (error) { console.warn('[backend] chmod', error) }
  return fresh
}

// باسورد أول مرة: 4 مجموعات سهلة القراءة من غير حروف بتتلخبط (0/O و 1/I/l).
// الشكل نفسه اللي أداة egsoft-tools.bat بتولّده، فالمحل بيشوف باسورد بشكل واحد في الحالتين.
const newOwnerPassword = () => generateOwnerPassword(randomBytes(16))

// المفتاح اللي التطبيق بيبعت بيه للـAPI قبل تسجيل الدخول: توكن anon موقّع بنفس سر الجهاز.
const anonKeyFor = (secrets: Secrets) => signToken({
  role: 'anon',
  iss: 'egsoft-local',
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 3650
}, secrets.jwtSecret)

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

const waitForPort = async (port: number, timeoutMs: number) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await portOpen(port)) return true
    await sleep(400)
  }
  return false
}

const waitForPortClosed = async (port: number, timeoutMs: number) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (!await tcpOpen(port)) return true
    await sleep(300)
  }
  return false
}

const runToEnd = (command: string, args: string[], extraEnv?: NodeJS.ProcessEnv) => new Promise<{ code: number; output: string }>((resolve) => {
  const child = spawn(command, args, { windowsHide: true, env: { ...process.env, ...extraEnv } })
  const chunks: Buffer[] = []
  child.stdout?.on('data', (chunk: Buffer) => { chunks.push(Buffer.from(chunk)) })
  child.stderr?.on('data', (chunk: Buffer) => { chunks.push(Buffer.from(chunk)) })
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output: decodeOutput(Buffer.concat(chunks)) }))
})

// نفس المشغّل، بشكل بسيط تستخدمه أدوات الشبكة (netstat / taskkill).
const runCommand = (command: string, args: string[]) => runToEnd(command, args)

const startDaemon = (label: string, command: string, args: string[], extraEnv?: NodeJS.ProcessEnv) => {
  // بنقرا مخرجات الخدمة بدل ما نرميها: من غيرها السبب الحقيقي للفشل ماكانش بيوصل لا للشاشة ولا للوج.
  const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } })
  const entry = { child, running: true }
  daemons.set(label, entry)
  const collect = (chunk: Buffer) => {
    const text = decodeOutput(Buffer.from(chunk))
    daemonOutput.set(label, ((daemonOutput.get(label) || '') + text).slice(-4000))
    for (const line of text.split(/\r?\n/)) if (line.trim()) log(label + ': ' + line.trim())
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.on('error', error => {
    entry.running = false
    log('spawn error ' + label + ': ' + String(error))
    daemonOutput.set(label, (daemonOutput.get(label) || '') + '\nspawn error: ' + String(error))
  })
  child.on('exit', code => {
    entry.running = false
    log(label + ' exited with ' + code)
    daemonOutput.set(label, (daemonOutput.get(label) || '') + '\n' + label + ' exited with ' + code)
  })
  children.push(child)
  return child
}

const isDaemonRunning = (label: string) => Boolean(daemons.get(label)?.running)

// وقف خدمة شغّلناها إحنا في التشغيل ده (مش خدمة قديمة من تنصيب تاني: دي بتتقفل بالمنفذ).
const stopDaemon = (label: string) => {
  const entry = daemons.get(label)
  if (!entry) return
  try { entry.child.kill() } catch (error) { log('could not stop ' + label + ': ' + errorMessage(error)) }
  entry.running = false
}

// اسم المطعم واسم الفرع والعملة اللي بيتكتبوا في المثبّت: المثبّت هو مصدرهم، والبرنامج
// بيسجلهم في القاعدة مرة واحدة (ملف installer-identity-applied.txt بيمنع التكرار).
// القاعدة الجديدة بتتنسخ باسم مطعم وفرع افتراضيين، واللي اتكتب في التسطيب بيغلبهم.
const installerIdentityMarker = () => join(dataRoot(), 'installer-identity-applied.txt')

const applyInstallerIdentity = async () => {
  const device = readInstallerDevice(dataRoot())
  if (!device) return
  const restaurantName = String(device.restaurantName || '').trim()
  const branchName = String(device.branchName || '').trim()
  const currency = String(device.currency || '').trim().toUpperCase()
  if (!restaurantName && !branchName && !currency) return
  const marker = installerIdentityMarker()
  if (existsSync(marker)) return

  const statements = installerIdentityStatements(device)
  if (!statements.length) return

  setState({ step: 'بيانات المطعم والفرع', progress: 82, message: 'بنسجّل اسم المطعم والفرع اللي اتكتبوا وقت التسطيب...' })
  const result = await psqlScript(statements.join('\n'))
  if (result.code !== 0) {
    log('installer identity not applied: ' + result.output.slice(-300))
    return
  }
  try { writeFileSync(marker, new Date().toISOString()) } catch (error) { log('could not write installer identity marker: ' + errorMessage(error)) }
  log('installer identity applied: restaurant=' + (restaurantName || '-') + ', branch=' + (branchName || '-') + ', currency=' + (currency || '-'))
}

const psql = (sql: string, file?: string, database = DB.name, flags: string[] = []) => runToEnd(winExe('psql'), [
  '-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', database,
  '-v', 'ON_ERROR_STOP=1', ...flags, ...(file ? ['-f', file] : ['-c', sql])
])

// قيمة واحدة بس من psql، من غير عناوين ولا «(1 row)».
const psqlValue = async (sql: string) => {
  const result = await psql(sql, undefined, 'postgres', ['-t', '-A'])
  if (result.code !== 0) return ''
  return result.output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)[0] || ''
}

// اسم المحل للنسخ الاحتياطية: بيتقرأ من قاعدة التشغيل نفسها.
export const shopNameFromDatabase = async (): Promise<string> => {
  try {
    const result = await psqlScript("select coalesce((select name from public.restaurants order by is_active desc limit 1), '');")
    if (result.code !== 0) return ''
    return result.output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)[0] || ''
  } catch { return '' }
}

// نفس psql، بس الاستعلام بيتبعت على الـstdin بدل سطر الأوامر.
// باسورد المالك بيمشي في المسار ده، فمفيش أي وقت بيبان فيه في قائمة العمليات على الجهاز.
const psqlScript = (script: string) => new Promise<{ code: number; output: string }>((resolve) => {
  const child = spawn(winExe('psql'), [
    '-X', '-q', '-t', '-A',
    '-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', DB.name,
    '-v', 'ON_ERROR_STOP=1'
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const chunks: Buffer[] = []
  const collect = (chunk: Buffer) => chunks.push(Buffer.from(chunk))
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output: decodeOutput(Buffer.concat(chunks)) }))
  try {
    child.stdin?.write(script)
    child.stdin?.end()
  } catch (error) {
    resolve({ code: -1, output: String(error) })
  }
})

// مكان بيانات السيرفر اللي سامع على المنفذ. فاضي لو مردّش (لسه بيقوم أو مش بوستجريس).
const serverDataDir = async () => (await psqlValue('show data_directory')) || null

// بوستجريس بيفتح المنفذ قبل ما يبقى جاهز للاستعلامات، فأول محاولة كانت بتفشل بـ«النظام بيقوم».
// pg_isready بيرجع صفر بس لما السيرفر يقبل اتصال فعلي.
const postgresReady = async () => {
  const ready = winExe('pg_isready')
  if (existsSync(ready)) {
    const result = await runToEnd(ready, ['-h', '127.0.0.1', '-p', String(PORTS.pg), '-q', '-t', '2'])
    return result.code === 0
  }
  return (await psql('select 1')).code === 0
}

// اسم برنامج صاحب رقم العملية. فاضي يعني الرقم مش مستخدم.
const processImageName = (pid: number) => {
  if (!isWindows) return ''
  try {
    const output = execFileSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
    const match = /^"([^"]+)"/.exec(output.trim())
    return match ? match[1].toLowerCase() : ''
  } catch { return '' }
}

const pidAlive = (pid: number) => {
  if (!isWindows) {
    try { process.kill(pid, 0); return true } catch { return false }
  }
  return processImageName(pid) !== ''
}

// على غير ويندوز مابنقدرش نتأكد من اسم البرنامج، فبنفترض إنه هو أحسن من إننا نمسح ملف pid صح.
const pidIsPostgres = (pid: number) => (isWindows ? processImageName(pid) === 'postgres.exe' : true)

// قاعدة قديمة من تنصيب سابق ماسكة المنفذ: بنقفلها إغلاق نظيف (fast shutdown بيرجع أي معاملة مفتوحة)
// وبعدها بنستنى المنفذ يفضى. مفيش أي ملف بيانات بيتمسح.
const stopPreviousInstall = async (foreignDataDir: string) => {
  if (!existsSync(join(foreignDataDir, 'postmaster.pid'))) {
    throw new StartupError('تشغيل قاعدة البيانات', 'the database at ' + foreignDataDir + ' has no pid file to stop it with', {
      retryable: false,
      code: 'previous-install-stuck'
    })
  }
  log('stopping a database left running by an earlier install at ' + foreignDataDir)
  const stop = await runToEnd(winExe('pg_ctl'), ['-D', foreignDataDir, '-m', 'fast', '-w', '-t', '30', 'stop'])
  log('earlier install stop: code ' + stop.code + ' ' + stop.output.slice(-300))
}

// إعدادات المنفذ في ملف الإعدادات بتاع القاعدة، عشان تشغيلها من الويندوز (Task Scheduler)
// يبقى بنفس الإعدادات من غير أي وسيط.
const CONF_MARKER = '# EG SOFT: إعدادات البرنامج (ما تمسحهاش)'
const ensurePostgresConf = (dataDir: string) => {
  const file = join(dataDir, 'postgresql.conf')
  try {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (current.includes(CONF_MARKER)) return
    const block = [
      '',
      CONF_MARKER,
      'port = ' + PORTS.pg,
      "listen_addresses = '127.0.0.1'",
      'logging_collector = on',
      "log_directory = 'log'",
      "log_filename = 'postgres-%Y-%m-%d.log'",
      "log_rotation_age = '1d'",
      ''
    ].join('\n')
    appendFileSync(file, block)
    log('wrote the local port settings into postgresql.conf')
  } catch (error) { log('could not write postgresql.conf: ' + errorMessage(error)) }
}

// انحراف السكيما: قاعدة بيانات اتعملت بنسخة قديمة من البرنامج بتفضل ناقصة أي عمود اتضاف بعد كده،
// والواجهة كانت بتاخد 400 على عمود مش موجود بدل ما الشاشة تشتغل. هنا بنقرا السكيما الحالية
// وبنضيف أي عمود ناقص (إضافة عمود بس، من غير أي مساس بالبيانات الموجودة).
const buildSchemaRepairSql = (schemaPath: string): string => {
  const source = readFileSync(schemaPath, 'utf8')
  const statements: string[] = []
  const tablePattern = /CREATE TABLE IF NOT EXISTS "public"\."([a-z_0-9]+)" \(\n([\s\S]*?)\n\);/g
  let match: RegExpExecArray | null
  while ((match = tablePattern.exec(source))) {
    const table = match[1]
    for (const rawLine of match[2].split('\n')) {
      const line = rawLine.trim().replace(/,$/, '')
      if (!line.startsWith('"')) continue
      // العمود الإجباري من غير قيمة افتراضية بيتضاف اختياري، عشان الإضافة تنجح على قاعدة فيها صفوف.
      const definition = line.includes('DEFAULT') ? line : line.replace(/\s+NOT NULL$/, '')
      statements.push('ALTER TABLE IF EXISTS "public"."' + table + '" ADD COLUMN IF NOT EXISTS ' + definition + ';')
    }
  }
  if (!statements.length) return ''
  // PostgREST بيقرا الأعمدة مرة واحدة عند التشغيل، فبنقوله يقراها تاني بعد الإضافة.
  statements.push("NOTIFY pgrst, 'reload schema';")
  return statements.join('\n')
}

const ensureDatabase = async () => {
  const sql = 'select 1 from pg_database where datname = \'' + DB.name + '\''
  let exists = await psql(sql, undefined, 'postgres')
  // الاستعلام بيتم بعد ما السيرفر قال إنه جاهز، وبرضه بنعيد المحاولة: أول اتصال ممكن يتلاقى
  // السيرفر لسه بيقفل آخر خطوة من التشغيل.
  for (let attempt = 0; exists.code !== 0 && attempt < 3; attempt++) {
    log('first database connection failed, retrying: ' + exists.output.slice(-200))
    await sleep(700 * (attempt + 1))
    exists = await psql(sql, undefined, 'postgres')
  }
  if (exists.code !== 0) {
    // المنفذ مفتوح بس مش قاعدة بياناتنا: يا إما برنامج تاني واخد المنفذ، يا إما القاعدة مقفولة علينا.
    throw new StartupError('الاتصال بقاعدة البيانات', 'could not reach the database on port ' + PORTS.pg + '\n' + exists.output.slice(-300), {
      retryable: true
    })
  }
  if (!exists.output.includes('1 row')) {
    const created = await psql('create database ' + DB.name, undefined, 'postgres')
    if (created.code !== 0) throw new StartupError('إنشاء قاعدة البيانات', 'create database failed: ' + created.output.slice(-300))
  }
}

// أول تشغيل: بنعمل القاعدة في مجلد مؤقت وبعد النجاح بنسميه pgdata.
// قبل كده كانت بتتعمل في pgdata على طول، وأول محاولة تفشل كانت بتسيب نص مجلد،
// وinitdb بيرفض بعدها أي مجلد مش فاضي، فكل «إعادة المحاولة» كانت بتفشل للأبد.
const initCluster = async (dataDir: string) => {
  if (existsSync(dataDir) && !existsSync(join(dataDir, 'PG_VERSION'))) {
    log('cleaning a half-created data directory before retry')
    try { rmSync(dataDir, { recursive: true, force: true }) } catch (error) { log('clean failed: ' + String(error)) }
  }
  const staging = dataDir + '.init-' + randomBytes(4).toString('hex')
  try {
    const init = await runToEnd(winExe('initdb'), ['-D', staging, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C'])
    if (init.code !== 0) throw new StartupError('تهيئة قاعدة البيانات (initdb)', init.output.slice(-400))
    renameSync(staging, dataDir)
  } catch (error) {
    // مفيش نص قاعدة بيانات بيفضل ورا المحاولة الفاشلة.
    try { rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
    if (error instanceof StartupError) throw error
    throw new StartupError('تهيئة قاعدة البيانات', 'could not prepare the data folder at ' + dataDir + '\n' + String(error))
  }
}

const prepareDatabase = async (remainingMs: number) => {
  const dataDir = join(dataRoot(), 'pgdata')
  mkdirSync(dataRoot(), { recursive: true })
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    setState({ step: 'تهيئة قاعدة البيانات', progress: 20, message: 'بنجهّز قاعدة البيانات لأول مرة...' })
    await initCluster(dataDir)
  }
  ensurePostgresConf(dataDir)
  setState({ step: 'تشغيل قاعدة البيانات', progress: 30, message: 'بنستنى قاعدة البيانات تقوم...' })
  // لو الدايمون اللي شغّلناه إحنا وقع، مفيش فايدة من الاستنى: بنفشل بسرعة ونعيد المحاولة.
  let startedHere = false
  const up = await bringUpDatabase({
    dataDir,
    isListening: () => tcpOpen(PORTS.pg),
    readServerDataDir: serverDataDir,
    stopPreviousInstall,
    clearStalePidFile: () => {
      clearStalePidFile({ dataDir, isAlive: pidAlive, isPostgresProcess: pidIsPostgres, log })
    },
    startDaemon: () => {
      log('starting the database on port ' + PORTS.pg)
      startedHere = true
      startDaemon('postgres', winExe('postgres'), ['-D', dataDir, '-p', String(PORTS.pg), '-c', 'listen_addresses=127.0.0.1'])
    },
    isDaemonRunning: () => isDaemonRunning('postgres'),
    stopDaemon: () => {
      const entry = daemons.get('postgres')
      if (!entry) return
      try { entry.child.kill() } catch (error) { log('could not stop the database process: ' + errorMessage(error)) }
      entry.running = false
    },
    abortWait: () => startedHere && !isDaemonRunning('postgres'),
    isReady: postgresReady,
    waitForPortClosed: (timeoutMs: number) => waitForPortClosed(PORTS.pg, timeoutMs),
    log,
    looksLikeOurInstall,
    readyTimeoutMs: Math.max(5000, Math.min(POSTGRES_READY_TIMEOUT_MS, remainingMs)),
    onWaiting: elapsedMs => {
      // الشاشة بتفضل حية أثناء الانتظار بدل ما تتجمد على رقم واحد.
      const progress = Math.min(38, 30 + Math.floor(elapsedMs / 1000))
      if (progress !== state.progress) setState({ progress })
    }
  })
  log('database accepted connections after ' + up.waitedMs + 'ms (stopped an earlier install: ' + up.stoppedPreviousInstall + ', started here: ' + up.startedDaemon + ')')

  setState({ step: 'تجهيز قاعدة البيانات', progress: 38, message: 'بنوصّل قاعدة البيانات بالبرنامج...' })
  await ensureDatabase()

  const marker = join(dataRoot(), 'schema-version.txt')
  // الملف ده كان بيخزن آخر ترحيل اشتغل كاسم واحد، والمقارنة كانت نصية: أي ملف جديد اسمه
  // أصغر من اللي اتسجل كان بيتخطى للأبد (06-licence.sql اتحط بعد 07-business-day-date.sql
  // فمااشتغلش على أجهزة نزلت النسخة اللي قبلها). دلوقتي بنسجل كل ملف باسمه.
  const markerRaw = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
  const appliedFiles = new Set<string>()
  if (markerRaw) {
    let parsed: unknown = null
    try { parsed = JSON.parse(markerRaw) } catch { parsed = null }
    if (Array.isArray(parsed)) {
      for (const name of parsed) if (typeof name === 'string' && name) appliedFiles.add(name)
    } else {
      // شكل قديم: الاسم ده وكل اللي قبله في القائمة بيتعتبروا شغالين.
      const upTo = MIGRATIONS.indexOf(markerRaw)
      for (const name of MIGRATIONS.slice(0, upTo + 1)) appliedFiles.add(name)
    }
  }
  const saveMarker = () => { try { writeFileSync(marker, JSON.stringify([...appliedFiles])) } catch (error) { log('could not write schema marker: ' + errorMessage(error)) } }
  const secrets = loadSecrets()
  for (const file of MIGRATIONS) {
    // الترحيلات اللي بتضيف حاجات جديدة وآمنة التكرار بتتنفذ كمان لو القاعدة عدّتها بالغلط.
    if (appliedFiles.has(file) && !REPAIR_MIGRATIONS.includes(file)) continue
    const source = join(backendRoot(), 'sql', file)
    if (!existsSync(source)) throw new StartupError('تجهيز قاعدة البيانات', 'missing sql file ' + file, { retryable: false })
    // بنستبدل باسوردات الأدوار بباسوردات الجهاز قبل التنفيذ.
    const sqlDir = join(dataRoot(), 'sql')
    mkdirSync(sqlDir, { recursive: true })
    const path = join(sqlDir, file)
    const text = readFileSync(source, 'utf8')
      .split(SQL_AUTHENTICATOR_PASSWORD).join(secrets.authenticatorPassword)
      .split(SQL_API_PASSWORD).join(secrets.apiPassword)
      // باسورد المالك بيتحط هنا وقت التنفيذ: مفيش باسورد ثابت في المستودع.
      .split(SQL_OWNER_PASSWORD).join(secrets.ownerPassword || '')
    writeFileSync(path, text)
    const progress = file.startsWith('01') ? 40 : file.startsWith('02') ? 55 : file.startsWith('03') ? 68 : 78
    setState({ step: file.startsWith('02') ? 'تجهيز الجداول' : file.startsWith('03') ? 'تحميل البيانات' : 'تجهيز الصلاحيات', progress, message: 'بنجهّز قاعدة البيانات...' })
    const result = await psql('', path)
    if (result.code !== 0) {
      const detail = 'migration ' + file + ' failed: ' + result.output.slice(-400)
      // ملفات الأساس اللي من غيرها مفيش برنامج أصلًا: لو واحد فيهم فشل بنوقف ونقول السبب.
      if (CORE_MIGRATIONS.includes(file)) throw new StartupError('تجهيز قاعدة البيانات (' + file + ')', detail, { retryable: false })
      // أي ترحيل تاني فشل ما بيقفلش البرنامج: بنسجله، وما بنعلّمش عليه إنه اتنفذ، فبيتحاول تاني
      // مع التشغيل اللي بعده. المحل بيفضل شغال على اللي موجود بدل ما الشاشة تقف على الخطأ.
      failedMigrations.push(file)
      log('FAILED ' + detail)
      continue
    }
    appliedFiles.add(file)
    saveMarker()
    log('applied ' + file)
  }

  if (failedMigrations.length) {
    log('migrations failed this start: ' + failedMigrations.join(', '))
    // فشل ترحيل لازم يبان: بيتسجل في الحالة كمان عشان يظهر في الشاشة مش في السجل بس.
    setState({ detail: 'ترحيلات فشلت: ' + failedMigrations.join(', ') })
  }

  // ملف SQL موجود في المجلد ومش في القائمة = جدول أو عمود مش هيتعمل أبدًا. ده اللي
  // خلّى جدول الروابط المشتركة (35) ما يوصلش لجهاز صاحب المحل، فبنقوله في السجل.
  try {
    const listed = new Set(MIGRATIONS)
    const unlisted = readdirSync(join(backendRoot(), 'sql')).filter(name => name.endsWith('.sql') && !listed.has(name))
    if (unlisted.length) log('SQL files not in MIGRATIONS (will never run): ' + unlisted.join(', '))
  } catch { /* قراءة المجلد مش شرط */ }

  // بعد الترحيل: بنطابق قاعدة الجهاز مع السكيما الحالية عمود بعمود.
  // الإصلاح مش إجباري: لو فشل بنسجله ونكمّل، والشاشات بتقول إن العمود ناقص بدل ما البرنامج يقف.
  const repairSql = buildSchemaRepairSql(join(backendRoot(), 'sql', '02-schema.sql'))
  if (repairSql) {
    setState({ step: 'مطابقة الأعمدة', progress: 80, message: 'بنتأكد إن كل الأعمدة اللي البرنامج بيقراها موجودة...' })
    const repairPath = join(dataRoot(), 'sql', 'schema-repair.sql')
    writeFileSync(repairPath, repairSql)
    const repair = await psql('', repairPath, DB.name, [])
    log('schema repair ' + (repair.code === 0 ? 'ok' : 'with errors: ' + repair.output.slice(-400)))
  }

  // بيانات المطعم والفرع اللي اتكتبت في المثبّت وقت التسطيب: بتتطبق مرة واحدة على القاعدة،
  // وبعدها أي تعديل من جوه البرنامج هو اللي ماشي (مفيش كتابة كل تشغيل).
  await applyInstallerIdentity()

  // بعد ما السكيما بقت محدّثة: باسورد المالك في القاعدة هو اللي بيحدد تعرض إيه الشاشات.
  await reconcileOwnerPassword(secrets)
}

// باسورد المالك: قاعدة البيانات هي الحقيقة، مش ملف جانبي.
// الملف القديم owner-password-changed.txt كان بيمنع عرض الباسورد، وده اللي كان بيقفل المحل:
// مجلد بيانات قديم معاه العلامة دي + قاعدة بيانات اتعملت من جديد = باسورد متولّد محدش شافه.
// دلوقتي بنسأل القاعدة نفسها في كل تشغيل، وبنقرر من حالتها هي.
const ownerPasswordChangedMarker = () => {
  try { return existsSync(join(dataRoot(), 'owner-password-changed.txt')) } catch { return false }
}

// اللي بيتعرض على شاشة التشغيل، وهل شاشة الدخول تقول إن فيه ملف إعادة ضبط.
let ownerPasswordOnScreen = ''
let ownerPasswordResetHint = false

const reconcileOwnerPassword = async (secrets: Secrets) => {
  ownerPasswordOnScreen = ''
  ownerPasswordResetHint = false
  const password = secrets.ownerPassword || ''
  if (!password) return
  const check = await checkOwnerPassword(password, psqlScript)
  if (check.state === 'unavailable') {
    // الاستعلام نفسه فشل (نسخة قديمة من غير الدالة، أو القاعدة مش جاهزة): بنكمّل عادي،
    // واللوج فيه السبب. ما بنعرضش ولا بنمسح أي باسورد على الشك.
    log('could not check the owner password against the database')
    return
  }
  log('owner password check: ' + check.state)
  // صاحب المحل بقى عنده باسورده هو (اختاره بنفسه أو غيّره من شاشة التغيير): الباسورد
  // المؤقت مش في اللعب خلاص. بنثبّت العلامة على الجهاز، ومالوش لازمة يتعرض تاني ولا
  // يظهر تنبيه إعادة الضبط — ولا في التشغيل ده ولا في اللي بعده.
  if (check.ownerHasOwnPassword) {
    if (!ownerPasswordChangedMarker()) markOwnerPasswordChanged()
    return
  }
  if (check.showPassword) {
    ownerPasswordOnScreen = password
    return
  }
  // صاحب المحل عنده باسورده هو، واللي في ملف الأسرار مختلف عنه، ومفيش على الجهاز علامة إنه
  // هو اللي غيّره: بنقولها على شاشة الدخول بدل ما نسيبه يدوّر على حل.
  if (check.state === 'changed' && !ownerPasswordChangedMarker()) ownerPasswordResetHint = true
  if (check.state === 'pending-chosen') ownerPasswordResetHint = true
}

// شاشة التشغيل خلصت في التشغيل ده: بنعلّم التشغيل كله ونشيل كلمة السر الأولى من الحالة
// اللي بتتبعت للنوافذ، فأي نافذة تتفتح بعد كده بتفتح على الشاشة نفسها من غير خطوات
// ومن غير كلمة سر. القاعدة لسه هي اللي بتقرر لو الباسورد لسه أول مرة، فقفل البرنامج
// وفتحه تاني بيرجّع العرض لو كان صاحب المحل ما كتبهاش.
export const finishLaunchStartup = (): BackendState => {
  finishStartupGate()
  ownerPasswordOnScreen = ''
  setState({ ownerPassword: '', ownerPasswordResetHint })
  return stateSnapshot()
}

// صاحب المحل غيّر باسورده: بنسأل قاعدة البيانات من جديد بدل ما نفضل شايلين الباسورد المؤقت
// في الذاكرة. من غير كده كل نافذة كانت بتتفتح بعد التغيير وتلاقي الباسورد الأول لسه معروض.
export const refreshOwnerPasswordState = async (): Promise<void> => {
  try {
    await reconcileOwnerPassword(loadSecrets())
  } catch (error) {
    log('could not re-check the owner password after the change: ' + errorMessage(error))
    return
  }
  if (startupGateDone()) ownerPasswordOnScreen = ''
  setState({ ownerPassword: ownerPasswordOnScreen, ownerPasswordResetHint })
}

// إعادة ضبط باسورد المالك من أداة egsoft-tools.bat. باسورد الترخيص بيتأكد جوه البرنامج
// (نفس الهاش اللي licence.bat بيستخدمه)، فمفيش أي مسار إعادة ضبط بيفتح من غيره.
export const resetOwnerPasswordFromFile = async (
  licencePassword: string,
  newPassword: string,
  setByOwner: boolean
): Promise<number> => resetOwnerPasswordFile(licencePassword, newPassword, setByOwner, {
  verifyLicence: verifyLicencePassword,
  run: psqlScript,
  readOwnerPassword: () => loadSecrets().ownerPassword || '',
  // باسورد مولّد بيتحفظ في ملف الأسرار عشان شاشة التشغيل تقدر تعرضه تاني لو المحل قفل البرنامج.
  // باسورد كتبه صاحب المحل بنفسه ما بيتبعتش هنا خالص: مفيش باسورد بتاعه نص صريح على الجهاز.
  writeOwnerPassword: (password: string) => {
    const secrets = loadSecrets()
    const next: Secrets = { ...secrets, ownerPassword: password }
    const file = join(dataRoot(), 'secrets.json')
    writeFileSync(file, JSON.stringify(next, null, 2))
    try { chmodSync(file, 0o600) } catch (error) { console.warn('[backend] chmod', error) }
  },
  clearChangedMarker: () => { try { rmSync(join(dataRoot(), 'owner-password-changed.txt'), { force: true }) } catch { /* مفيش ملف */ } },
  log
})

export const markOwnerPasswordChanged = () => {
  try { writeFileSync(join(dataRoot(), 'owner-password-changed.txt'), new Date().toISOString()) } catch (error) { console.warn('[backend] owner marker', error) }
}

const writeConfigs = (secrets: Secrets) => {
  const postgrestConf = join(dataRoot(), 'postgrest.conf')
  const nextPostgrestConf = [
    'db-uri = "postgres://authenticator:' + secrets.authenticatorPassword + '@127.0.0.1:' + PORTS.pg + '/' + DB.name + '"',
    'db-schemas = "public"',
    'db-anon-role = "anon"',
    'jwt-secret = "' + secrets.jwtSecret + '"',
    'server-host = "127.0.0.1"',
    'server-port = ' + PORTS.postgrest,
    'db-pool = 10'
  ].join('\n')
  // إعداد خدمة الاتصال اتغير (تنصيب جديد بعد مسح، أو أسرار جديدة): الخدمة الشغالة من قبل
  // مش بتاعة التنصيب ده، ومفتاحها وباسورد قاعدتها قديمين، فلازم تتقفل وتقوم من جديد.
  const previousPostgrestConf = existsSync(postgrestConf) ? readFileSync(postgrestConf, 'utf8') : ''
  const postgrestConfChanged = previousPostgrestConf !== nextPostgrestConf
  writeFileSync(postgrestConf, nextPostgrestConf)

  const gatewayDir = join(dataRoot(), 'gateway')
  mkdirSync(gatewayDir, { recursive: true })
  // نسخة البوابة الجديدة: لو اختلفت عن اللي على الجهاز، البوابة الشغالة من تنصيب قديم لازم
  // تقوم من جديد عشان تاخد الكود الجديد (زي كود المحل اللي بتقوله للأجهزة الفرعية).
  const nextGatewayScript = readFileSync(join(backendRoot(), 'gateway', 'server.js'))
  const installedGatewayScript = join(gatewayDir, 'server.js')
  // اللي ماسك المنفذ 8000 ممكن يكون من نسخة قديمة: بوابة اشتغلت جوه عملية البرنامج في تشغيل
  // سابق، أو نسخة من تنصيب قبل الترقية. بصمة نسخة البرنامج + كود البوابة بتتكتب مع كل تشغيل،
  // وأي اختلاف معناه إن اللي شغال ده مش اللي النسخة دي عايزاه، فلازم يقوم من جديد.
  const gatewayBuildFile = join(gatewayDir, 'gateway-build.txt')
  const gatewayBuild = app.getVersion() + ':' + GATEWAY_SERVING_REVISION + ':' + crypto.createHash('sha256').update(nextGatewayScript).digest('hex').slice(0, 12) + ':standalone'
  const previousGatewayBuild = existsSync(gatewayBuildFile) ? readFileSync(gatewayBuildFile, 'utf8').trim() : ''
  const gatewayScriptChanged = previousGatewayBuild !== gatewayBuild || !existsSync(installedGatewayScript) || !readFileSync(installedGatewayScript).equals(nextGatewayScript)
  writeFileSync(installedGatewayScript, nextGatewayScript)
  try { writeFileSync(gatewayBuildFile, gatewayBuild) } catch (error) { log('could not save the gateway build marker: ' + errorMessage(error)) }
  const gatewayConfig = join(gatewayDir, 'config.json')
  const template = readFileSync(join(backendRoot(), 'gateway', 'config.template.json'), 'utf8')
  const parsed = JSON.parse(template)
  // رقم المحل: بيتولّد مرة واحدة على الجهاز ده وبيفضل ثابت. كود الاتصال بيشيله،
  // فالفرع بيتأكد إنه وصل لمحله هو مش لمحل تاني على نفس الشبكة.
  const shop = shopId()
  writeFileSync(gatewayConfig, JSON.stringify({
    ...parsed,
    port: PORTS.gateway,
    // البوابة بتسمع على كل واجهات الشبكة: الفرع بيكلم الجهاز الرئيسي بعنوانه على الشبكة،
    // مش على اللوكال هوست.
    bind: '0.0.0.0',
    shopId: shop,
    hostname: machineName(),
    postgrestUrl: 'http://127.0.0.1:' + PORTS.postgrest,
    jwtSecret: secrets.jwtSecret,
    db: { ...parsed.db, port: PORTS.pg, database: DB.name, user: 'egsoft_api', password: secrets.apiPassword }
  }, null, 2))
  setState({ shopId: shop, hostname: machineName() })
  return { postgrestConf, postgrestConfChanged, gatewayScriptChanged }
}

// رقم المحل بيتحفظ في ملف جانب البوابة، فبيفضل نفسه بعد أي إعادة تشغيل أو ترقية.
const shopId = () => {
  const file = join(dataRoot(), 'gateway', 'gateway-id.txt')
  try {
    if (existsSync(file)) {
      const saved = readFileSync(file, 'utf8').trim()
      if (/^[A-Za-z0-9]{6,32}$/.test(saved)) return saved
    }
    mkdirSync(join(dataRoot(), 'gateway'), { recursive: true })
    const fresh = randomBytes(6).toString('hex')
    writeFileSync(file, fresh)
    return fresh
  } catch (error) {
    log('could not read the shop id: ' + errorMessage(error))
    return ''
  }
}

// بعد ما البوابة تقوم: بنتأكد إنها مسموعة على عنوان الشبكة (مش اللوكال هوست بس)،
// وبننشر العنوان الحالي، وبنعرف حالة جدار الحماية، وبنشغّل مهمة الويندوز والمراقبة.
const refreshGatewayStatus = async (secrets: Secrets) => {
  const published: { changed: boolean; address: PublishedAddress } = publishAddress(shopId())
  setState({ addressUrl: published.address.url, addressFallback: published.address.fallbackUrl })
  if (published.changed) log('published the main address ' + (published.address.url || published.address.fallbackUrl))

  const lanAddress = preferredLanAddress()
  const lanUrl = lanAddress ? urlForHost(lanAddress, PORTS.gateway) : ''
  if (lanUrl) {
    const probe = await probeGateway(lanUrl, { apikey: anonKeyFor(secrets), timeoutMs: 3000 })
    setState({ lanUrl, lanReachable: probe.reachable })
    log('lan ' + lanUrl + ' -> ' + (probe.reachable ? 'reachable' : 'not reachable (' + (probe.error || 'no answer') + ')'))
  }

  // حالة جدار الحماية بتيجي من نفس الوحدة اللي بتضيف القاعدة (firewall.ts)،
  // فالشاشة والاختبار بيقروا نفس الحقيقة.
  const firewall = await readFirewallStatus(true)
  setState({ firewall: firewall.state, firewallAllowed: firewall.allowed })
  if (firewall.applies && !firewall.allowed) log('the Windows firewall still blocks port ' + PORTS.gateway + ': branch devices cannot reach this machine until it is allowed')
}

// مراقبة عنوان الشبكة: لو الراوتر غيّر عنوان الجهاز، العنوان المنشور وكود الاتصال بيتحدّثوا لوحدهم
// والفرع بيلاقي الرئيسي بالاسم أو بالمسح.
let addressWatch: ReturnType<typeof setInterval> | null = null
const startAddressWatch = (secrets: Secrets) => {
  if (addressWatch) return
  addressWatch = setInterval(() => {
    void (async () => {
      const published = publishAddress(shopId())
      if (!published.changed) return
      log('the network address changed: ' + (published.address.url || '') + ' / ' + (published.address.fallbackUrl || ''))
      setState({ addressUrl: published.address.url, addressFallback: published.address.fallbackUrl })
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('egsoft:main-address', published.address)
      }
      await refreshGatewayStatus(secrets)
    })()
  }, 20000)
  addressWatch.unref?.()
}

// خدمة الاتصال (PostgREST) بتفتح المنفذ وبترد 200 على الجذر حتى لو اشتغلت بمفتاح تنصيب قديم،
// وبعدها بترفض كل طلب حقيقي بـ401: الفحص بتاع الجاهزية بيعدّي، وكل شاشات البرنامج بتبقى
// فاضية من غير رسالة تقول السبب. بنبعت مفتاح موقّع بسر التنصيب ده على جدول حقيقي: رد 401
// معناه إن الخدمة اللي ماسكة المنفذ مش بتاعت التنصيب ده، فلازم تقوم من جديد بإعداداته.
const postgrestAcceptsInstallKey = async (secrets: Secrets) => {
  const now = Math.floor(Date.now() / 1000)
  const key = signToken({ role: 'service_role', iss: 'egsoft-local', iat: now, exp: now + 60 }, secrets.jwtSecret)
  try {
    const response = await fetch('http://127.0.0.1:' + PORTS.postgrest + '/app_users?select=username&limit=1', {
      headers: { apikey: key, authorization: 'Bearer ' + key }
    })
    return response.status !== 401
  } catch (error) {
    // الخدمة مش موجودة خالص: الحالة دي مش شغلنا هنا، والفحص اللي بعد كده هو اللي بيحكم.
    log('could not check the connection service key: ' + errorMessage(error))
    return true
  }
}

const startServices = async (secrets: Secrets) => {
  const { postgrestConf, postgrestConfChanged, gatewayScriptChanged } = writeConfigs(secrets)
  setState({ step: 'تشغيل خدمة الاتصال', progress: 85, message: 'بنشغّل خدمة الاتصال...' })
  if (postgrestConfChanged && await portOpen(PORTS.postgrest)) {
    // خدمة الاتصال بتفضل شغالة بعد ما البرنامج يقفل، فتنصيب جديد بيلاقي اللي قبله شغال.
    // خدمة قديمة = مفتاح قديم وباسورد قاعدة قديم = 401 و503 على كل طلب، فبنقفلها الأول.
    const stopped = await stopListenerOnPort(PORTS.postgrest, runCommand)
    log('the connection service was started by an earlier install (' + stopped.pids.join(',') + '), restarting it with this install\'s settings')
    await waitForPortClosed(PORTS.postgrest, 8000)
  }
  if (!await portOpen(PORTS.postgrest)) {
    // خدمة الاتصال بتفضل شغالة بعد ما البرنامج يقفل، فبنشغّلها بس لو مش موجودة.
    if (!isDaemonRunning('postgrest')) startDaemon('postgrest', join(backendRoot(), 'bin', 'postgrest.exe'), [postgrestConf])
    if (!await waitForPort(PORTS.postgrest, 30000)) throw new StartupError('تشغيل خدمة الاتصال', 'postgrest did not open port ' + PORTS.postgrest + '\n' + daemonTail('postgrest'))
  }
  // المنفذ مفتوح مش معناه إنها بترد: PostgREST بيحمّل كاش السكيما بعد ما بيفتح المنفذ،
  // وطول الوقت ده بيرد 503. لو دخلنا الشاشات على الحالة دي، أول طلب في كل شاشة بيفشل.
  const ready = await waitForHttpReady('http://127.0.0.1:' + PORTS.postgrest + '/', {
    timeoutMs: 45000,
    intervalMs: 300,
    shouldAbort: () => isDaemonRunning('postgrest') === false && daemonTail('postgrest').length > 0
  })
  if (!ready.ok) {
    throw new StartupError('تشغيل خدمة الاتصال', 'postgrest did not answer 200 after ' + ready.waitedMs + 'ms (last HTTP ' + ready.status + ' ' + ready.message + ')\n' + daemonTail('postgrest'))
  }
  log('the connection service is ready after ' + ready.waitedMs + 'ms')
  if (!await postgrestAcceptsInstallKey(secrets)) {
    log('the connection service on port ' + PORTS.postgrest + ' rejects this install\'s key, restarting it with this install\'s settings')
    stopDaemon('postgrest')
    await stopListenerOnPort(PORTS.postgrest, runCommand)
    await waitForPortClosed(PORTS.postgrest, 8000)
    startDaemon('postgrest', join(backendRoot(), 'bin', 'postgrest.exe'), [postgrestConf])
    if (!await waitForPort(PORTS.postgrest, 30000)) {
      throw new StartupError('تشغيل خدمة الاتصال', 'postgrest did not open port ' + PORTS.postgrest + ' after a restart\n' + daemonTail('postgrest'))
    }
    const afterRestart = await waitForHttpReady('http://127.0.0.1:' + PORTS.postgrest + '/', { timeoutMs: 45000, intervalMs: 300 })
    if (!afterRestart.ok) {
      throw new StartupError('تشغيل خدمة الاتصال', 'postgrest did not answer 200 after a restart (last HTTP ' + afterRestart.status + ' ' + afterRestart.message + ')\n' + daemonTail('postgrest'))
    }
    log(await postgrestAcceptsInstallKey(secrets)
      ? 'the connection service restarted and accepts this install\'s key'
      : 'the connection service still rejects this install\'s key after a restart')
  }
  setState({ step: 'تشغيل البوابة', progress: 92, message: 'بنشغّل بوابة التطبيق...' })
  // البوابة بقت عملية مستقلة: بتفضل شغالة بعد ما البرنامج يقفل، والفرع بيفضل قادر يدخل
  // وحدش فاتح البرنامج على الجهاز الرئيسي.
  // بوابة من تنصيب قديم بتبقى شغالة بالكود القديم، فلو ملف البوابة اتغيّر بنقفلها مرة واحدة
  // عشان تقوم بالكود الجديد، زي ما بنعمل مع إعدادات خدمة الاتصال فوق.
  if (gatewayScriptChanged && await portOpen(GATEWAY_PORT)) {
    const stopped = await stopListenerOnPort(GATEWAY_PORT, runCommand)
    log('the gateway is from an earlier build (' + stopped.pids.join(',') + '), restarting it with this build\'s files')
    await waitForPortClosed(GATEWAY_PORT, 8000)
  }
  const gateway = await ensureGatewayRunning(anonKeyFor(secrets))
  if (!gateway.ok) throw new StartupError('تشغيل البوابة', gateway.message || 'the gateway did not open port ' + PORTS.gateway)
  setState({ gatewayMode: gateway.mode })
  log('gateway ready (' + gateway.mode + ')')

  // البوابة لازم تكون سامعة على واجهة الشبكة مش على اللوكال هوست بس. بوابة من تنصيب قديم
  // (أو بإعداد قديم) ممكن تكون ماسكة المنفذ على 127.0.0.1، وساعتها الأجهزة الفرعية عمرها
  // ما هتوصل، والاختبار الذاتي على الرئيسي بيفضل أخضر لأنه بيختبر نفسه. بنقيس ونصلّح.
  const bind = await gatewayBindAddress()
  if (bind && isLoopbackBind(bind)) {
    log('the gateway is listening on ' + bind + ' only, restarting it on the network interface')
    stopGateway()
    await stopListenerOnPort(GATEWAY_PORT, runCommand)
    await waitForPortClosed(GATEWAY_PORT, 8000)
    const restarted = await ensureGatewayRunning(anonKeyFor(secrets))
    const after = await gatewayBindAddress()
    log('gateway bind after restart: ' + (after || 'unknown') + ' (ok: ' + restarted.ok + ')')
    setState({ gatewayMode: restarted.mode })
  }
}

// الواجهة اللي البوابة سامعة عليها، من /health.
const gatewayBindAddress = async (): Promise<string> => {
  const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { timeoutMs: 3000 })
  return probe.bind || ''
}

const isLoopbackBind = (bind: string) => /^(127\.|localhost$|::1$)/i.test(String(bind || '').trim())

// اقتراح للمسؤول، بيتحط في «تفاصيل للمسؤول» بس.
const hintFor = (step: string) => {
  if (/initdb|تهيئة/.test(step)) return 'الاقتراح: اتأكد إن البرنامج مسموح له يكتب في مجلد البيانات (ممكن antivirus يمنع).'
  if (/تشغيل قاعدة البيانات/.test(step)) return 'الاقتراح: اتأكد إن مفيش نسخة تانية من البرنامج بتحاول تشغّل القاعدة، وإن المنفذ 54329 مش واخده برنامج تاني.'
  if (/الاتصال|إنشاء/.test(step)) return 'الاقتراح: فيه برنامج تاني ممكن يكون واخد منفذ قاعدة البيانات (54329).'
  if (/خدمة الاتصال|البوابة/.test(step)) return 'الاقتراح: اقفل البرنامج وافتحه تاني، ولو كررت ابعت اللوج للمطور.'
  return 'الاقتراح: ابعت اللوج للمطور.'
}

// اللي الكاشير بيشوفه لما كل المحاولات تخلص: جملة واحدة بلغة عادية، من غير أسماء خطوات ولا منافذ.
const failureReasonFor = (error: unknown) => {
  const code = error instanceof StartupError ? error.code : 'not-ready'
  if (code === 'port-in-use') return 'في برنامج تاني على الجهاز ده واخد مكان قاعدة البيانات. اقفله (أو اقفل أي نسخة تانية من البرنامج) واضغط «إعادة المحاولة».'
  if (code === 'previous-install-stuck') return 'قاعدة بيانات قديمة من نسخة سابقة لسه شغالة. اقفل البرنامج كله وافتحه تاني، ولو حصل تاني ابعت التفاصيل للمسؤول.'
  return 'قاعدة البيانات ماقامتش في الوقت المتوقع. البرنامج جرّب لوحده كذا مرة. اضغط «إعادة المحاولة»، ولو حصل تاني ابعت التفاصيل للمسؤول.'
}

export const backendState = () => stateSnapshot()

export const startBackend = async (): Promise<BackendState> => {
  if (state.phase === 'starting' || state.phase === 'ready') return backendState()
  setState({
    phase: 'starting', step: 'البداية', progress: 10, message: 'بنبدأ تشغيل قاعدة البيانات...',
    apiUrl: 'http://127.0.0.1:' + PORTS.gateway, apiKey: '', detail: '', reason: '', dataRoot: dataRoot(),
    attempt: 1, attempts: START_RETRY_DELAYS_MS.length + 1
  })
  try {
    if (!isWindows) throw new StartupError('تشغيل قاعدة البيانات', 'local stack is Windows only', { retryable: false })
    if (!existsSync(winExe('postgres'))) throw new StartupError('تشغيل قاعدة البيانات', 'missing Postgres at ' + join(backendRoot(), 'pgsql', 'bin'), { retryable: false })
    const secrets = loadSecrets()
    // المحاولات كلها بتحصل هنا قبل أي شاشة فشل: الكاشير مش بيدوس حاجة.
    await runWithRetries({
      delaysMs: START_RETRY_DELAYS_MS,
      deadlineMs: START_DEADLINE_MS,
      isRetryable: error => !(error instanceof StartupError) || error.retryable,
      onRetry: ({ attempt, attempts, error, waitMs }: RetryInfo & { error: unknown; waitMs: number }) => {
        log('start attempt ' + attempt + ' of ' + attempts + ' failed: ' + errorMessage(error) + ' - next attempt in ' + waitMs + 'ms')
        setState({
          message: 'قاعدة البيانات لسه بتقوم، بنحاول تاني...',
          step: 'تشغيل قاعدة البيانات',
          progress: Math.min(25, 10 + attempt * 3),
          attempt: Math.min(attempts, attempt + 1),
          attempts
        })
      },
      task: async ({ attempt, attempts, remainingMs }: RetryInfo) => {
        setState({ attempt, attempts })
        await prepareDatabase(remainingMs)
        await startServices(secrets)
      }
    })
    setState({
      phase: 'ready', step: 'تم', progress: 100, message: 'قاعدة البيانات جاهزة.',
      apiUrl: 'http://127.0.0.1:' + PORTS.gateway, apiKey: anonKeyFor(secrets),
      attempt: undefined, attempts: undefined,
      // باسورد المالك الأول بيتعرض في شاشة التشغيل لحد ما صاحب المحل يدخل ويغيّره،
      // عشان لو قفل البرنامج قبل ما يكتبه ما يقفلش نفسه برّه محله.
      // القرار جاي من حالة قاعدة البيانات نفسها (reconcileOwnerPassword)، مش من ملف جانبي.
      ownerPassword: ownerPasswordOnScreen,
      ownerPasswordResetHint
    })
    // القاعدة بقت شغالة ومظبوطة: بنسجّلها مع الويندوز عشان تبقى قايمة قبل البرنامج في الفتحة الجاية.
    void registerDatabaseAutostart()
    // نفس الحاجة للبوابة: مهمة بتشغّلها وقت الدخول، عشان الفرع يشتغل والبرنامج مقفول.
    void registerGatewayAutostart()
    // بنقيس الوصول من عنوان الشبكة (اللي الفرع بيشوفه) مش من اللوكال هوست بس.
    await refreshGatewayStatus(secrets)
    startGatewayWatchdog(anonKeyFor(secrets), () => { void refreshGatewayStatus(secrets) })
    startAddressWatch(secrets)
  } catch (error) {
    const message = errorMessage(error)
    const step = error instanceof StartupError ? error.step : ''
    log('start failed at ' + (step || 'unknown step') + ': ' + message)
    setState({
      phase: 'failed',
      // الشاشة بتاعة الفشل مافيهاش أسماء خطوات ولا منافذ: التفاصيل التقنية كلها تحت زر «تفاصيل للمسؤول».
      step: '',
      progress: 0,
      message: 'مش قادر أشغّل قاعدة البيانات على الجهاز ده.',
      reason: failureReasonFor(error),
      detail: [
        step ? 'الخطوة: ' + step : '',
        'مجلد البيانات: ' + dataRoot(),
        'السبب: ' + message,
        hintFor(step),
        'اللوج الكامل: ' + logFile(),
      ].filter(Boolean).join('\n')
    })
  }
  return backendState()
}

// البرنامج مابقاش يقفل قاعدة البيانات لما يقفل هو: postgres و postgrest بيفضلوا شغالين في الخلفية،
// فأول ما البرنامج يتفتح تاني القاعدة تكون جاهزة ومفيش استنى ولا إعادة محاولة.
// بنفصل الأبناء بس من غير ما نقتلهم.
export const detachBackend = () => {
  children.length = 0
  daemons.clear()
}

// إعادة ضبط المصنع: كل الصفوف بتتمسح من كل الجداول (ما عدا رخصة الجهاز)، وبعدها المحل
// بيتبني من جديد بنفس ملفات التنصيب: 03-data-inserts.sql للمطعم والفرع ومدير النظام،
// و04-credentials.sql لباسورد مدير النظام الجديد. كله في معاملة واحدة، والباسورد الجديد
// بيرجع للشاشة عشان يتعرض مرة واحدة زي أول تشغيل، ومش بيتكتب في اللوج.
export type FactoryResetResult = {
  ok: boolean
  message: string
  tables?: number
  rows?: number
  ownerPassword?: string
  restaurantName?: string
  branchName?: string
  currency?: string
  fromInstaller?: boolean
}

export const factoryResetLocalData = async (): Promise<FactoryResetResult> => {
  const secrets = loadSecrets()
  const ownerPassword = newOwnerPassword()
  const dataInsertsSql = readFileSync(join(backendRoot(), 'sql', '03-data-inserts.sql'), 'utf8')
  const credentialsSql = readFileSync(join(backendRoot(), 'sql', '04-credentials.sql'), 'utf8')
    .split(SQL_OWNER_PASSWORD).join(ownerPassword)
  const result = await psqlScript(buildFactoryResetSql({ dataInsertsSql, credentialsSql }))
  if (result.code !== 0) {
    // الباسورد الجديد بيتبعت جوه نص الـSQL، فأي رسالة خطأ بتتعرض أو بتتسجل بتتشال منها.
    const detail = result.output.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(-3).join(' · ').split(ownerPassword).join('***')
    log('factory reset failed: ' + detail)
    return { ok: false, message: 'التصفير ما تمش، ومفيش أي حاجة اتغيرت: ' + (detail || 'قاعدة البيانات مش بترد') }
  }
  const report = parseWipeReport(result.output)
  if (!report) {
    log('factory reset report unreadable: ' + result.output.slice(-400))
    return { ok: false, message: 'التصفير ما تمش، ومفيش أي حاجة اتغيرت: نتيجة قاعدة البيانات مش مفهومة.' }
  }

  // الباسورد الجديد بيتحفظ في ملف أسرار الجهاز زي التنصيب بالظبط، عشان لو البرنامج اتقفل
  // واتفتح تاني يتعرض على شاشة التشغيل الأولى. مش بيتكتب في اللوج ولا في أي ملف تاني.
  const nextSecrets: Secrets = { ...secrets, ownerPassword }
  try {
    writeFileSync(join(dataRoot(), 'secrets.json'), JSON.stringify(nextSecrets, null, 2))
    chmodSync(join(dataRoot(), 'secrets.json'), 0o600)
  } catch (error) { log('could not save the new owner password: ' + errorMessage(error)) }

  // اسم المطعم والفرع والعملة من ملف التسطيب، بنفس دالة التنصيب (والعلامة بتتشال عشان تتطبق تاني).
  const device = readInstallerDevice(dataRoot())
  const fromInstaller = Boolean(device && (device.restaurantName || device.branchName || device.currency))
  if (fromInstaller) {
    try { rmSync(installerIdentityMarker(), { force: true }) } catch (error) { log('could not clear the installer identity marker: ' + errorMessage(error)) }
    await applyInstallerIdentity()
  }
  const restaurantName = await psqlValue('select name from public.restaurants order by created_at limit 1')
  const branchName = await psqlValue('select name from public.branches order by created_at limit 1')
  const currency = await psqlValue('select currency_code from public.restaurants order by created_at limit 1')

  await reconcileOwnerPassword(nextSecrets)
  log('factory reset done: ' + report.tables + ' tables, ' + report.rows + ' rows, shop=' + restaurantName + '/' + branchName + (fromInstaller ? ' (installer)' : ' (defaults)'))
  return {
    ok: true,
    message: wipeResultMessage(report, { restaurantName, branchName, fromInstaller }),
    tables: report.tables,
    rows: report.rows,
    ownerPassword,
    restaurantName,
    branchName,
    currency,
    fromInstaller
  }
}

// ---------------------------------------------------------------------------
// استرجاع نسخة احتياطية على قاعدة التشغيل.
// القاعدة نفسها بتفضل شغالة (السيرفر)، اللي بيقف هو اللي بيقرا منها، وبعدين
// القاعدة بتتمسح وتتعمل من جديد من الملف، وبعدها البرنامج بيتشغّل تاني.
// ---------------------------------------------------------------------------
export const stopClientsForRestore = () => {
  stopGateway()
  detachBackend()
}

const psqlCommand = (database: string, sql: string) => runToEnd(winExe('psql'), [
  '-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', database,
  '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql
])

export const replaceDatabaseFromDump = async (file: string): Promise<{ ok: boolean; message: string }> => {
  if (!existsSync(file)) return { ok: false, message: 'ملف النسخة مش موجود على الجهاز.' }
  const restoreTool = winExe('pg_restore')
  if (!existsSync(restoreTool)) return { ok: false, message: 'مش لاقي أداة استرجاع النسخ على الجهاز.' }
  // أي اتصال سايب على القاعدة بيمنع المسح: بنقفله من السيرفر نفسه.
  await psqlCommand('postgres', "select pg_terminate_backend(pid) from pg_stat_activity where datname = '" + DB.name + "' and pid <> pg_backend_pid()")
  const dropped = await psqlCommand('postgres', 'drop database if exists "' + DB.name + '"')
  if (dropped.code !== 0) return { ok: false, message: 'تعذر تجهيز القاعدة للاسترجاع: ' + dropped.output.slice(-200) }
  const created = await psqlCommand('postgres', 'create database "' + DB.name + '"')
  if (created.code !== 0) return { ok: false, message: 'تعذر إنشاء القاعدة بعد المسح: ' + created.output.slice(-200) }
  const restored = await runToEnd(restoreTool, [
    '-h', '127.0.0.1', '-p', String(PORTS.pg), '-U', 'postgres', '-d', DB.name,
    '--no-owner', '--no-privileges', '--exit-on-error', file
  ])
  if (restored.code !== 0) return { ok: false, message: 'النسخة ما اترجعتش: ' + restored.output.slice(-300) }
  return { ok: true, message: '' }
}

// زر «إصلاح» في تاب كارت الولاء: بيعيد تشغيل ملف إصلاح جداول الولاء على قاعدة الجهاز.
export const repairLoyaltyTables = async (): Promise<{ ok: boolean; message: string }> => {
  try {
    // لو خدمة الاتصال وقعت، بنشغّلها الأول قبل الإصلاح.
    if (!await portOpen(PORTS.postgrest)) {
      startDaemon('postgrest', join(backendRoot(), 'bin', 'postgrest.exe'), [join(dataRoot(), 'postgrest.conf')])
      await waitForPort(PORTS.postgrest, 20000)
    }
    const source = join(backendRoot(), 'sql', '61-loyalty.sql')
    if (!existsSync(source)) return { ok: false, message: 'ملف إصلاح الولاء مش موجود في النسخة دي.' }
    const result = await psql('', source, DB.name, [])
    // سجل الإصلاح بيتكتب جانب بيانات المحل، عشان نعرف بالظبط إيه اللي اتنفذ وإيه اللي فشل.
    const logLine = new Date().toISOString() + ' exit=' + result.code + '\n' + result.output.slice(-4000) + '\n\n'
    try { appendFileSync(join(dataRoot(), 'loyalty-repair.log'), logLine) } catch { /* السجل مش شرط */ }
    if (result.code !== 0) {
      const errorLine = result.output.split(/\r?\n/).find(line => /ERROR|FATAL|خطأ/i.test(line)) || result.output.slice(-300)
      return { ok: false, message: String(errorLine || 'الإصلاح ماحصلش.').trim() }
    }
    return { ok: true, message: 'اتعمل الإصلاح.' }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

// حارس خدمة الاتصال (PostgREST): لو الخدمة وقعت بعد التشغيل، البوابة بترجع خطأ «تعذر الوصول
// لخدمة قاعدة البيانات». الحارس بيشوف المنفذ كل نص دقيقة ويشغّلها تاني لو وقعت.
let postgrestWatch: ReturnType<typeof setInterval> | null = null
export const startPostgrestWatchdog = () => {
  if (postgrestWatch) return
  postgrestWatch = setInterval(() => {
    void (async () => {
      if (state.phase !== 'ready') return
      if (await portOpen(PORTS.postgrest)) return
      log('postgrest stopped answering, starting it again')
      try {
        startDaemon('postgrest', join(backendRoot(), 'bin', 'postgrest.exe'), [join(dataRoot(), 'postgrest.conf')])
        const back = await waitForPort(PORTS.postgrest, 20000)
        log(back ? 'postgrest is back on ' + PORTS.postgrest : 'postgrest did not come back: ' + daemonTail('postgrest'))
        setState({ postgrestWatch: back ? 'back' : 'down' })
      } catch (error) {
        log('postgrest watchdog failed: ' + errorMessage(error))
      }
    })()
  }, 30000)
  postgrestWatch.unref?.()
}

export const verifyDatabaseReady = async (): Promise<{ ok: boolean; message: string }> => {
  const result = await psqlCommand(DB.name, 'select count(*) from public.restaurants')
  if (result.code !== 0) return { ok: false, message: result.output.slice(-200) }
  return { ok: true, message: '' }
}

// إيقاف حقيقي للخدمات. بيتنادى بس لما يكون مطلوب صراحة (إلغاء التثبيت مثلاً)،
// مش وقت إقفال البرنامج العادي.
export const stopBackend = () => {
  stopGateway()
  for (const child of children) { try { child.kill() } catch (error) { console.warn('[backend] kill', error) } }
  children.length = 0
  daemons.clear()
  if (isWindows) {
    try {
      spawn(winExe('pg_ctl'), ['-D', join(dataRoot(), 'pgdata'), '-m', 'fast', 'stop'], { windowsHide: true, stdio: 'ignore' })
    } catch (error) { console.warn('[backend] stop', error) }
  }
}
