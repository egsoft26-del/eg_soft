import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

// منطق تشغيل قاعدة البيانات المحلية: الاستنى لحد ما تقبل اتصال حقيقي، وإعادة المحاولة لوحدها،
// ومعرفة مين ماسك المنفذ، وملف postmaster.pid القديم.
// الملف ده مافيهوش أي حاجة خاصة بـ Electron عشان يتختبر لوحده.

export type Sleep = (ms: number) => Promise<void>

export const sleep: Sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export type StartupFailureCode = 'not-ready' | 'port-in-use' | 'previous-install-stuck'

// خطأ في خطوة معروفة: اسم الخطوة بيتحفظ للوج و«تفاصيل للمسؤول»، والرسالة اللي الكاشير بيشوفها بتتكتب في backend.ts.
export class StartupError extends Error {
  step: string
  retryable: boolean
  code: StartupFailureCode

  constructor(step: string, message: string, options: { retryable?: boolean; code?: StartupFailureCode } = {}) {
    super(message)
    this.name = 'StartupError'
    this.step = step
    this.retryable = options.retryable !== false
    this.code = options.code ?? 'not-ready'
  }
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

// بنستنى لحد ما الفحص ينجح. «المنفذ مفتوح» مش دليل على إن الخدمة جاهزة، فكل نداء بيرجع
// القرار بنفسه، والوقت الكلي محدد بسقف عشان ما نعلّقش الشاشة للأبد.
export const waitUntil = async (
  probe: () => Promise<boolean>,
  options: { timeoutMs: number; intervalMs?: number; sleep?: Sleep; onTick?: (elapsedMs: number) => void; shouldAbort?: () => boolean }
): Promise<boolean> => {
  const intervalMs = options.intervalMs ?? 500
  const nap = options.sleep ?? sleep
  const startedAt = Date.now()
  for (;;) {
    // استنى على حاجة وقعت خلاص مش استنى: بنرجع على طول بدل ما نضيّع المهلة كلها.
    if (options.shouldAbort?.()) return false
    if (await probe()) return true
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs >= options.timeoutMs) return false
    options.onTick?.(elapsedMs)
    await nap(Math.max(1, Math.min(intervalMs, options.timeoutMs - elapsedMs)))
  }
}

// خدمة الاتصال (PostgREST) بتفتح المنفذ قبل ما تبقى قادرة تخدم: لحد ما تحمّل كاش السكيما
// كل طلب بيرجع 503. فالجاهزية بتتقاس برد فعلي 200 على الجذر، مش بإن المنفذ مفتوح.
export type HttpReadyResult = { ok: boolean; status: number; message: string; waitedMs: number }

export const waitForHttpReady = async (
  url: string,
  options: {
    timeoutMs: number
    intervalMs?: number
    sleep?: Sleep
    fetchImpl?: (input: string, init?: { method?: string }) => Promise<{ status: number; text: () => Promise<string> }>
    shouldAbort?: () => boolean
  }
): Promise<HttpReadyResult> => {
  const intervalMs = options.intervalMs ?? 300
  const nap = options.sleep ?? sleep
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as NonNullable<typeof options.fetchImpl>)
  const startedAt = Date.now()
  let status = 0
  let message = ''
  for (;;) {
    try {
      const response = await fetchImpl(url, { method: 'GET' })
      status = response.status
      if (status === 200) return { ok: true, status, message: '', waitedMs: Date.now() - startedAt }
      message = (await response.text().catch(() => '')).slice(0, 300)
    } catch (error) {
      status = 0
      message = errorMessage(error)
    }
    if (options.shouldAbort?.()) break
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs >= options.timeoutMs) break
    await nap(Math.max(1, Math.min(intervalMs, options.timeoutMs - elapsedMs)))
  }
  return { ok: false, status, message, waitedMs: Date.now() - startedAt }
}

// خدمة قديمة من تنصيب سابق ماسكة المنفذ: لازم تتقفل قبل ما نشغّل نسخة بإعدادات التنصيب ده،
// وإلا البرنامج بيتبنى على مفتاح وباسورد قاعدة مش بتوعه (401 على كل طلب).
export type CommandRunner = (command: string, args: string[]) => Promise<{ code: number; output: string }>

export const listeningPidsOnPort = (netstatOutput: string, port: number): string[] => {
  const pids = new Set<string>()
  for (const line of String(netstatOutput || '').split(/\r?\n/)) {
    const match = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line)
    if (!match) continue
    if (Number(match[1]) !== port) continue
    if (match[2] && match[2] !== '0') pids.add(match[2])
  }
  return [...pids]
}

export const stopListenerOnPort = async (
  port: number,
  run: CommandRunner,
  platform: string = process.platform,
  // العملية نفسها ممكن تكون هي اللي سامعة (البوابة جوه البرنامج): مش بنقتل نفسنا.
  keepAlivePids: string[] = []
): Promise<{ stopped: boolean; pids: string[] }> => {
  if (platform !== 'win32') return { stopped: false, pids: [] }
  const netstat = await run('netstat', ['-ano', '-p', 'tcp'])
  const pids = listeningPidsOnPort(netstat.output, port).filter(pid => !keepAlivePids.includes(pid))
  for (const pid of pids) await run('taskkill', ['/PID', pid, '/F'])
  return { stopped: pids.length > 0, pids }
}

// الفواصل قبل كل محاولة بعد الأولى: 5 محاولات في حدود دقيقة ونص تقريباً.
export const DEFAULT_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000]
export const DEFAULT_RETRY_DEADLINE_MS = 75000

export type RetryInfo = { attempt: number; attempts: number; remainingMs: number }

export type RetryOptions<T> = {
  task: (info: RetryInfo) => Promise<T>
  delaysMs?: number[]
  deadlineMs?: number
  now?: () => number
  sleep?: Sleep
  onRetry?: (info: RetryInfo & { error: unknown; waitMs: number }) => void
  isRetryable?: (error: unknown) => boolean
}

// إعادة المحاولة بإيقاع متزايد: كل محاولة بتاخد وقت أطول، والسقف الزمني بيمنع إن الشاشة تقعد دقيقة زيادة.
export const runWithRetries = async <T>(options: RetryOptions<T>): Promise<T> => {
  const delays = options.delaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const attempts = delays.length + 1
  const deadlineMs = options.deadlineMs ?? DEFAULT_RETRY_DEADLINE_MS
  const now = options.now ?? Date.now
  const nap = options.sleep ?? sleep
  const startedAt = now()
  let lastError: unknown

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const remainingMs = Math.max(0, deadlineMs - (now() - startedAt))
    try {
      return await options.task({ attempt, attempts, remainingMs })
    } catch (error) {
      lastError = error
      if (options.isRetryable && !options.isRetryable(error)) throw error
      if (attempt === attempts) break
      const waitMs = Math.max(0, Math.min(delays[attempt - 1], deadlineMs - (now() - startedAt)))
      options.onRetry?.({ attempt, attempts, remainingMs, error, waitMs })
      if (waitMs > 0) await nap(waitMs)
    }
  }
  throw lastError
}

const normalizeDir = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

// مسار جوه مجلد البرنامج نفسه: ProgramData\EGSOFT أو مجلد النسخة المحمولة.
export const looksLikeOurInstall = (dir: string) => /(^|[\\/])egsoft/i.test(dir)

export type PortOwner =
  | { kind: 'free' }
  | { kind: 'ours'; dataDir: string }
  | { kind: 'previous-install'; dataDir: string }
  | { kind: 'other-program'; dataDir: string }
  | { kind: 'unknown' }

export type PortProbe = { listening: boolean; dataDir: string | null }

// مين ماسك المنفذ؟ بنسأل السيرفر نفسه عن مكان بياناته، بدل ما نفترض إنه بتاعنا
// ونشتغل على قاعدة بيانات تانية أو نعتبر قاعدة قديمة بتاعتنا.
export const classifyPortOwner = (
  probe: PortProbe,
  options: { dataDir: string; looksLikeOurInstall?: (dir: string) => boolean }
): PortOwner => {
  if (!probe.listening) return { kind: 'free' }
  if (!probe.dataDir) return { kind: 'unknown' }
  const reported = normalizeDir(probe.dataDir)
  if (reported === normalizeDir(options.dataDir)) return { kind: 'ours', dataDir: probe.dataDir }
  const ours = options.looksLikeOurInstall ?? looksLikeOurInstall
  if (ours(probe.dataDir)) return { kind: 'previous-install', dataDir: probe.dataDir }
  return { kind: 'other-program', dataDir: probe.dataDir }
}

export const POSTMASTER_PID = 'postmaster.pid'

export type PidFileState = 'missing' | 'running' | 'stale'
export type PidFileInspection = { state: PidFileState; pid?: number; dataDir?: string; reason?: string }

// محتوى postmaster.pid: أول سطر رقم العملية، وتانيه مكان البيانات.
// رقم العملية الحي لوحده مش دليل: ويندوز بيعيد استخدام الأرقام، فبنسأل كمان اسم البرنامج.
export const inspectPidFile = (
  content: string | null,
  options: { dataDir: string; isAlive: (pid: number) => boolean; isPostgresProcess: (pid: number) => boolean }
): PidFileInspection => {
  if (!content) return { state: 'missing' }
  const lines = content.split(/\r?\n/).map(line => line.trim())
  const pid = Number(lines[0])
  const recordedDir = lines[1] || ''
  if (!Number.isInteger(pid) || pid <= 0) return { state: 'stale', reason: 'the file has no process id' }
  if (!options.isAlive(pid)) return { state: 'stale', pid, reason: 'the process that wrote it is gone' }
  if (!options.isPostgresProcess(pid)) return { state: 'stale', pid, reason: 'the process id belongs to another program now' }
  return { state: 'running', pid, dataDir: recordedDir }
}

// ملف postmaster.pid قديم بيمنع بوستجريس إنه يقوم («another postmaster may be running»).
// بنمسح الملف نفسه بس، ومفيش أي ملف بيانات بيتلمس.
export const clearStalePidFile = (options: {
  dataDir: string
  isAlive: (pid: number) => boolean
  isPostgresProcess: (pid: number) => boolean
  log: (line: string) => void
}): boolean => {
  const pidFile = join(options.dataDir, POSTMASTER_PID)
  if (!existsSync(pidFile)) return false
  let content = ''
  try { content = readFileSync(pidFile, 'utf8') } catch (error) { options.log('could not read the pid file: ' + errorMessage(error)); return false }
  const inspection = inspectPidFile(content, options)
  if (inspection.state !== 'stale') return false
  options.log('removing a stale ' + POSTMASTER_PID + ' (pid ' + (inspection.pid || '?') + ', ' + (inspection.reason || 'unknown reason') + ')')
  try {
    rmSync(pidFile, { force: true })
    return true
  } catch (error) {
    options.log('could not remove the stale pid file: ' + errorMessage(error))
    return false
  }
}

export type BringUpDeps = {
  dataDir: string
  isListening: () => Promise<boolean>
  readServerDataDir: () => Promise<string | null>
  stopPreviousInstall: (dataDir: string) => Promise<void>
  clearStalePidFile: () => void
  startDaemon: () => void
  isDaemonRunning: () => boolean
  stopDaemon?: () => void
  // وقّف الاستنى لو الحاجة اللي بنستناها بقت مستحيلة (الدايمون اللي شغّلناه وقع).
  abortWait?: () => boolean
  isReady: () => Promise<boolean>
  waitForPortClosed: (timeoutMs: number) => Promise<boolean>
  log: (line: string) => void
  looksLikeOurInstall?: (dir: string) => boolean
  readyTimeoutMs?: number
  intervalMs?: number
  sleep?: Sleep
  onWaiting?: (elapsedMs: number) => void
}

export type BringUpResult = { stoppedPreviousInstall: boolean; startedDaemon: boolean; waitedMs: number }

// تشغيل قاعدة البيانات: كل خطوة بتتقرر من الحالة الحقيقية للمنفذ، مش من افتراض إنه جاهز.
export const bringUpDatabase = async (deps: BringUpDeps): Promise<BringUpResult> => {
  const listening = await deps.isListening()
  const owner: PortOwner = listening
    ? classifyPortOwner({ listening, dataDir: await deps.readServerDataDir() }, {
        dataDir: deps.dataDir,
        looksLikeOurInstall: deps.looksLikeOurInstall
      })
    : { kind: 'free' }

  if (owner.kind === 'other-program') {
    // مش بتاعتنا: بنوقف ونقول للمسؤول، ومفيش أي محاولة إغلاق لبرنامج حد تاني.
    throw new StartupError('تشغيل قاعدة البيانات', 'port held by a database that is not ours: ' + owner.dataDir, {
      retryable: false,
      code: 'port-in-use'
    })
  }

  let stoppedPreviousInstall = false
  if (owner.kind === 'previous-install') {
    deps.log('the database port is held by an earlier install at ' + owner.dataDir)
    await deps.stopPreviousInstall(owner.dataDir)
    stoppedPreviousInstall = true
    if (!await deps.waitForPortClosed(20000)) {
      throw new StartupError('تشغيل قاعدة البيانات', 'port still held by the earlier install at ' + owner.dataDir, {
        retryable: true,
        code: 'previous-install-stuck'
      })
    }
  }

  // ملف pid قديم بيمنع أي تشغيل جديد، فبيتشال قبل ما نشغّل.
  deps.clearStalePidFile()

  // المنفذ فاضي: نشغّل الدايمون مرة واحدة بس في المحاولة الواحدة.
  let startedDaemon = false
  if (owner.kind === 'free' || stoppedPreviousInstall) {
    if (!await deps.isListening() && !deps.isDaemonRunning()) {
      deps.startDaemon()
      startedDaemon = true
    }
  }

  // «المنفذ مفتوح» مش «جاهز»: بوستجريس بيفتح المنفذ قبل ما يقبل استعلامات، وده كان سبب فشل أول محاولة.
  const readyTimeoutMs = deps.readyTimeoutMs ?? 25000
  const startedWaiting = Date.now()
  const ready = await waitUntil(deps.isReady, {
    timeoutMs: readyTimeoutMs,
    intervalMs: deps.intervalMs ?? 500,
    sleep: deps.sleep,
    onTick: deps.onWaiting,
    shouldAbort: deps.abortWait
  })
  const waitedMs = Date.now() - startedWaiting
  if (!ready) {
    // دايمون شغّلناه إحنا وواقف مش بيرد: بنقفله قبل المحاولة الجاية عشان المحاولة الجاية تبدأ من جديد.
    // اللي مش بتاعنا (قاعدة قديمة أو برنامج تاني) مابنلمسوش.
    if (deps.isDaemonRunning() && deps.stopDaemon) {
      deps.log('the database process did not accept connections, stopping it before the next attempt')
      deps.stopDaemon()
    }
    throw new StartupError('تشغيل قاعدة البيانات', 'the database did not accept connections within ' + readyTimeoutMs + 'ms', {
      retryable: true,
      code: 'not-ready'
    })
  }
  return { stoppedPreviousInstall, startedDaemon, waitedMs }
}
