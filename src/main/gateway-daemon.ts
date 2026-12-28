import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { DEFAULT_GATEWAY_PORT, probeGateway, urlForHost } from './netAddress'
import { stopListenerOnPort } from './startup'

// بوابة الاتصال (البورت اللي الأجهزة الفرعية بتتكلم معاه) كانت بتشتغل جوه البرنامج نفسه،
// فكانت بتموت أول ما البرنامج يقفل على الجهاز الرئيسي — والفرع يبقى مش لاقي حاجة يشتغل عليها
// حتى لو قاعدة البيانات لسه شغالة. هنا البوابة بقت عملية مستقلة بتفضل شغالة بعد قفل البرنامج،
// وبتقوم مع الويندوز زي قاعدة البيانات بالظبط، والبرنامج بيراقبها ويشغّلها تاني لو وقعت.

export const GATEWAY_PORT = DEFAULT_GATEWAY_PORT
// رقم طريقة تشغيل البوابة. بيتغير لما طريقة التشغيل نفسها تتغيّر (زي ما البوابة بقت عملية
// مستقلة بدل ما تخدم جوه البرنامج)، عشان أي بوابة شغالة من نسخة قديمة تقوم من جديد بعد
// الترقية بدل ما تفضل ماسكة المنفذ بالسلوك القديم.
export const GATEWAY_SERVING_REVISION = 2
const AUTOSTART_TASK = 'EGSOFT Gateway'
const AUTOSTART_MARKER = 'gateway-autostart.json'

const backendRoot = () => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend'))
export const backendDataRoot = () => join(app.getPath('userData'), 'backend')
export const gatewayDir = () => join(backendDataRoot(), 'gateway')
export const gatewayScript = () => join(gatewayDir(), 'server.js')
export const gatewayConfig = () => join(gatewayDir(), 'config.json')
export const gatewayLog = () => join(backendDataRoot(), 'gateway.log')
export const sourceGatewayScript = () => join(backendRoot(), 'gateway', 'server.js')

const log = (line: string) => {
  try {
    mkdirSync(backendDataRoot(), { recursive: true })
    appendFileSync(join(backendDataRoot(), 'backend.log'), new Date().toISOString() + ' [gateway] ' + line + '\n')
  } catch (error) { console.warn('[gateway] log', error) }
}

// مجلدات الموديولات اللي البوابة المستقلة بتقرا منها: جوّه حزمة البرنامج، ومعاها النسخة
// المفكوكة (app.asar.unpacked) لو كانت موجودة، عشان تشتغل في النسخة المسطّبة والنسخة المطوّرة.
const gatewayModulePaths = () => [
  join(app.getAppPath(), 'node_modules'),
  join(process.resourcesPath || app.getAppPath(), 'app.asar.unpacked', 'node_modules')
].filter(existsSync).join(delimiter)

// متغيرات العملية اللي بتخلّي ملف البرنامج التنفيذي نفسه يشتغل كـNode عادي:
// مفيش Node تاني بننزّله، ومفيش نافذة بتفتح. العملية دي مالهاش أي علاقة بنافذة البرنامج،
// فمفيش حاجة في ويندوز بتوقفها لما النافذة تتصغّر أو تبقى ورا برنامج تاني.
const gatewayEnv = () => ({
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  NODE_PATH: gatewayModulePaths()
})

let daemon: ChildProcess | null = null
let watchdog: ReturnType<typeof setInterval> | null = null
let inProcess = false
let starting = false

// آخر جزء من لوج البوابة (اللي العملية المستقلة بتكتب فيه مخرجاتها).
const gatewayLogTail = (limit = 800) => {
  try {
    const text = readFileSync(gatewayLog(), 'utf8')
    return text.slice(-limit).trim().replace(/\s+/g, ' ')
  } catch { return '' }
}

// البوابة شغالة إزاي دلوقتي: عملية مستقلة، ولا جوه عملية البرنامج (احتياطي أخير بس).
// الشاشة واختبار الاتصال بيعرضوا ده، وده اللي بيقول ليه الفرع بيتأثر بحالة النافذة أو لأ.
export const gatewayProcessInfo = () => ({
  mode: inProcess ? 'in-app' : daemon && daemon.exitCode === null ? 'daemon' : 'none',
  pid: daemon && daemon.exitCode === null ? daemon.pid || 0 : 0,
  inProcess
})

export const isGatewayScriptReady = () => existsSync(gatewayScript()) && existsSync(gatewayConfig())

// تشغيل البوابة كعملية منفصلة (detached): بتفضل شغالة بعد ما البرنامج يقفل،
// ومخرجاتها بتتكتب في ملف لوج بدل ما تتوه.
export const spawnGatewayDaemon = (): { ok: boolean; message: string } => {
  if (!isGatewayScriptReady()) return { ok: false, message: 'gateway files are missing at ' + gatewayDir() }
  try {
    mkdirSync(backendDataRoot(), { recursive: true })
    const out = openSync(gatewayLog(), 'a')
    const child = spawn(process.execPath, [gatewayScript()], {
      cwd: gatewayDir(),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', out, out],
      env: gatewayEnv()
    })
    child.unref()
    closeSync(out)
    daemon = child
    const startedAt = Date.now()
    child.once('exit', (code) => {
      log('the gateway process exited with ' + code + ' after ' + (Date.now() - startedAt) + 'ms')
      // آخر سطور لوج البوابة: من غيرها سبب خروج العملية (موديول ناقص مثلاً) ماكانش بيوصل لحاجة.
      const tail = gatewayLogTail()
      if (tail) log('gateway log tail: ' + tail)
      if (daemon === child) daemon = null
    })
    log('started the gateway process (pid ' + (child.pid || 0) + ')')
    return { ok: true, message: '' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log('could not start the gateway process: ' + message)
    return { ok: false, message }
  }
}

// احتياطي: البوابة جوه البرنامج نفسه. بتشتغل طول ما البرنامج مفتوح بس،
// لكنها أحسن من إن الجهاز الرئيسي يبقى من غير بوابة خالص لو العملية المستقلة ماقامتش.
const startGatewayInProcess = async (): Promise<{ ok: boolean; message: string }> => {
  if (inProcess) return { ok: true, message: '' }
  try {
    process.env.NODE_PATH = join(app.getAppPath(), 'node_modules')
    const Module = require('node:module') as { _initPaths?: () => void }
    Module._initPaths?.()
    const script = gatewayScript()
    delete require.cache[require.resolve(script)]
    const loaded = require(script) as { start?: () => Promise<unknown> }
    if (typeof loaded.start !== 'function') return { ok: false, message: 'gateway script did not export start()' }
    await loaded.start()
    inProcess = true
    log('the gateway is running inside the app (fallback mode)')
    return { ok: true, message: '' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log('in-app gateway failed: ' + message)
    return { ok: false, message }
  }
}

export const waitForGateway = async (timeoutMs: number, apikey?: string): Promise<boolean> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { apikey, timeoutMs: 1500 })
    if (probe.reachable) return true
    await new Promise(resolve => setTimeout(resolve, 400))
  }
  return false
}

// البوابة القديمة بتسيب المنفذ بالتدريج بعد taskkill: بنستنى لحد ما المنفذ يفضى فعلاً
// قبل ما نشغّل الجديدة، وإلا الجديدة تطلع EADDRINUSE وتقعد من غير بوابة.
const waitForGatewayClosed = async (timeoutMs: number): Promise<boolean> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { timeoutMs: 800 })
    if (!probe.reachable) return true
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  return false
}

export type GatewayStartResult = { ok: boolean; mode: 'already' | 'daemon' | 'in-app' | 'none'; message: string }

// البوابة شغالة؟ بنسألها بنفسها، وبعدها بنشغّلها كعملية مستقلة، ولو فشلت بنشغّلها جوه البرنامج.
export const ensureGatewayRunning = async (apikey?: string): Promise<GatewayStartResult> => {
  if (starting) {
    const up = await waitForGateway(15000, apikey)
    return { ok: up, mode: up ? 'daemon' : 'none', message: up ? '' : 'gateway did not answer' }
  }
  const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { apikey, timeoutMs: 1500 })
  if (probe.reachable && probe.key !== 'rejected') return { ok: true, mode: 'already', message: '' }
  // بوابة شغالة من تنصيب سابق (بعد مسح مجلد البيانات أو إعادة تسجيل) بتوقّع التوكنات بمفتاح تاني.
  // لو قبلناها زي ما هي، كل تسجيل دخول بينجح وكل طلب بعده بيرجع 401، فبنقفلها ونقوم بواحدة بمفتاح التنصيب ده.
  if (probe.reachable) {
    log('the gateway on port ' + GATEWAY_PORT + ' signs with a different key (an earlier install), restarting it')
    stopGateway()
    await stopListenerOnPort(GATEWAY_PORT, run, process.platform, [String(process.pid)])
    const closed = await waitForGatewayClosed(8000)
    log('the earlier gateway was stopped: ' + closed)
  }

  starting = true
  try {
    const spawned = spawnGatewayDaemon()
    if (spawned.ok && await waitForGateway(12000, apikey)) return { ok: true, mode: 'daemon', message: '' }
    log('the gateway process did not answer, falling back to running it inside the app')
    const inside = await startGatewayInProcess()
    if (inside.ok && await waitForGateway(12000, apikey)) return { ok: true, mode: 'in-app', message: '' }
    return {
      ok: false,
      mode: 'none',
      message: [spawned.message, inside.message, 'the gateway did not open port ' + GATEWAY_PORT].filter(Boolean).join(' / ')
    }
  } finally {
    starting = false
  }
}

export const stopGateway = () => {
  if (daemon) {
    try { daemon.kill() } catch (error) { log('could not stop the gateway: ' + String(error)) }
    daemon = null
  }
  stopGatewayWatchdog()
}

// المراقبة: البوابة اللي وقعت بتقوم تاني لوحدها بدل ما الفرع يفضل واقف لحد ما حد يفتح البرنامج.
export const startGatewayWatchdog = (apikey?: string, onRestart?: () => void) => {
  if (watchdog) return
  watchdog = setInterval(() => {
    void (async () => {
      const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { apikey, timeoutMs: 2000 })
      if (probe.reachable) return
      log('the gateway stopped answering, starting it again')
      const result = await ensureGatewayRunning(apikey)
      if (result.ok) onRestart?.()
      else log('could not bring the gateway back: ' + result.message)
    })()
  }, 30000)
  // المفتاح ده مش بيمنع البرنامج من القفل.
  watchdog.unref?.()
}

export const stopGatewayWatchdog = () => {
  if (!watchdog) return
  clearInterval(watchdog)
  watchdog = null
}

// ---- التشغيل مع الويندوز ----
// نفس أسلوب مهمة قاعدة البيانات: مهمة في Task Scheduler بتشغّل البرنامج بوضع «البوابة بس»
// وقت دخول المستخدم، فالبوابة تبقى شغالة حتى لو محدش فتح البرنامج.

const run = (command: string, args: string[]): Promise<{ code: number; output: string }> => new Promise(resolve => {
  const child = spawn(command, args, { windowsHide: true })
  const chunks: Buffer[] = []
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output: Buffer.concat(chunks).toString('utf8') }))
})

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const userAccount = () => {
  const domain = process.env.USERDOMAIN || process.env.COMPUTERNAME || ''
  const user = process.env.USERNAME || ''
  return domain && user ? domain + '\\' + user : user
}

const taskXml = (exePath: string) => {
  const account = escapeXml(userAccount())
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    '    <Author>EG SOFT POS</Author>',
    '    <Description>Keeps the POS gateway running so branch devices can connect.</Description>',
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    '      <UserId>' + account + '</UserId>',
    '    </LogonTrigger>',
    // تكرار كل 5 دقايق: لو البوابة وقعت والبرنامج مقفول، المهمة بترجّعها لوحدها.
    // MultipleInstancesPolicy IgnoreNew معناها إن النسخة الشغالة مش هيتعملها نسخة تانية.
    '    <TimeTrigger>',
    '      <Repetition>',
    '        <Interval>PT5M</Interval>',
    '        <StopAtDurationEnd>false</StopAtDurationEnd>',
    '      </Repetition>',
    '      <StartBoundary>2026-01-01T00:00:00</StartBoundary>',
    '      <Enabled>true</Enabled>',
    '    </TimeTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    '      <UserId>' + account + '</UserId>',
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>true</Hidden>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <RestartOnFailure>',
    '      <Interval>PT1M</Interval>',
    '      <Count>3</Count>',
    '    </RestartOnFailure>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    '      <Command>' + escapeXml(exePath) + '</Command>',
    '      <Arguments>--gateway-only</Arguments>',
    '    </Exec>',
    '  </Actions>',
    '</Task>'
  ].join('\r\n')
}

const taskExists = async () => (await run('schtasks', ['/Query', '/TN', AUTOSTART_TASK])).code === 0

const readMarker = () => {
  try { return readFileSync(join(backendDataRoot(), AUTOSTART_MARKER), 'utf8').trim() } catch { return '' }
}

// بيتسجّل لو المهمة مش موجودة أو لو مسار البرنامج اتغيّر (ترقية أو إعادة تثبيت في مجلد تاني).
export const registerGatewayAutostart = async (): Promise<{ ok: boolean; created: boolean; message?: string }> => {
  if (process.platform !== 'win32') return { ok: false, created: false, message: 'not windows' }
  if (!isGatewayScriptReady()) return { ok: false, created: false, message: 'the gateway is not ready yet' }
  const exePath = process.execPath
  const fingerprint = exePath + '|' + gatewayScript()
  if (readMarker() === fingerprint && await taskExists()) return { ok: true, created: false }

  const xmlFile = join(backendDataRoot(), 'gateway-autostart.xml')
  try {
    mkdirSync(backendDataRoot(), { recursive: true })
    writeFileSync(xmlFile, '\ufeff' + taskXml(exePath), 'utf16le')
  } catch (error) {
    log('could not write the gateway task file: ' + String(error))
    return { ok: false, created: false, message: String(error) }
  }

  const fromXml = await run('schtasks', ['/Create', '/TN', AUTOSTART_TASK, '/XML', xmlFile, '/F'])
  if (fromXml.code !== 0) {
    log('task scheduler refused the gateway task: ' + fromXml.output.trim() + ' - falling back to a plain logon task')
    const plain = await run('schtasks', ['/Create', '/TN', AUTOSTART_TASK, '/SC', 'ONLOGON', '/TR', '"' + exePath + '" --gateway-only', '/RL', 'LIMITED', '/F'])
    if (plain.code !== 0) {
      log('could not create the gateway logon task: ' + plain.output.trim())
      return { ok: false, created: false, message: plain.output.trim() }
    }
  }
  try { writeFileSync(join(backendDataRoot(), AUTOSTART_MARKER), fingerprint) } catch (error) { log('could not save the gateway task marker: ' + String(error)) }
  log('registered the gateway to start with Windows')
  return { ok: true, created: true }
}

export const gatewayAutostartRegistered = async () => (process.platform === 'win32' ? await taskExists() : false)

// وضع «البوابة بس»: البرنامج بيتشغّل من مهمة الويندوز من غير أي نافذة،
// بيسيب البوابة شغالة، وبيموت بهدوء لو فيه بوابة شغالة أصلاً.
export const runGatewayOnlyMode = async (): Promise<{ ok: boolean; message: string }> => {
  const probe = await probeGateway(urlForHost('127.0.0.1', GATEWAY_PORT), { timeoutMs: 1500 })
  if (probe.reachable) return { ok: true, message: 'the gateway is already running' }
  if (!isGatewayScriptReady()) {
    log('gateway-only mode: the gateway files are not ready yet, nothing to start')
    return { ok: false, message: 'the gateway files are not ready' }
  }
  // وضع «البوابة بس» بيقوم بالبوابة كعملية مستقلة، مش جوه عملية البرنامج: العملية اللي
  // بتشتغل كبرنامج ويندوز بتتصغّر/تتغطّى فيبطّئها ويندوز، والخدمة مالهاش دعوة بالنافذة خالص.
  // بعد ما العملية تقوم، العملية دي بتقفل (المهمة بترجّعها كل 5 دقايق لو وقعت).
  const spawned = spawnGatewayDaemon()
  if (spawned.ok && await waitForGateway(20000)) {
    log('gateway-only mode: the standalone gateway is up, this process can stop')
    return { ok: true, message: '' }
  }
  log('gateway-only mode: the standalone gateway did not answer (' + spawned.message + '), falling back to serving inside this process')
  const inside = await startGatewayInProcess()
  return inside
}
