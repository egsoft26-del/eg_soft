import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ReceiptPrintArgs } from './printer'

// طابور الطباعة: أي ورقة مش قادرة توصل للطابعة (الطابعة مقفولة أو الشبكة قطعت) بتتحفظ هنا
// على القرص، وبتتعاد لوحدها لحد ما تطبع. الطابور بيفضل موجود لو البرنامج اتقفل واتفتح تاني،
// وأول ما الطابعة ترجع الأوردرات اللي اتأخرت بتطبع كلها مرة واحدة وبنفس ترتيبها.
export type PrintJobInput = { key: string; label: string; args: ReceiptPrintArgs }
export type PrintJobResult = { ok: boolean; queued?: boolean; duplicate?: boolean; message: string }

type StoredJob = PrintJobInput & {
  id: string
  createdAt: number
  attempts: number
  nextAttemptAt: number
  state: 'pending' | 'printing'
}

// فواصل إعادة المحاولة: أول محاولة بعد 3 ثواني، وبعدها بتطول لحد دقيقة. كده أول ما الطابعة
// ترجع الورق بيطلع بسرعة، والطابعة اللي مقفولة بالساعات ما بتتضربش بطلب كل ثانية.
const DEFAULT_RETRY_MS = [3000, 6000, 12000, 20000, 30000, 60000]
// سقف أمان لملف الطابور: محل مقفول عليه الطابعة يوم كامل مش بيوصل للنص ده.
const MAX_JOBS = 1000
const TICK_MS = 2000

const endpointOf = (args: ReceiptPrintArgs) => String(args.ipAddress) + ':' + Number(args.port)

export type PrintQueue = {
  start: () => void
  enqueue: (input: PrintJobInput) => Promise<PrintJobResult>
  drain: () => Promise<{ printed: number; waiting: number }>
  size: () => number
  list: () => { key: string; label: string; attempts: number; endpoint: string; createdAt: number }[]
  close: () => void
}

export const createPrintQueue = (options: {
  filePath: string
  send: (args: ReceiptPrintArgs) => Promise<{ ok: boolean; message: string }>
  onRecovered?: (count: number) => void
  onQueued?: (job: PrintJobInput) => void
  now?: () => number
  retryDelaysMs?: number[]
  maxJobs?: number
  tickMs?: number
}): PrintQueue => {
  const now = options.now || (() => Date.now())
  const retry = options.retryDelaysMs && options.retryDelaysMs.length ? options.retryDelaysMs : DEFAULT_RETRY_MS
  const maxJobs = options.maxJobs || MAX_JOBS
  const tickMs = options.tickMs || TICK_MS
  let jobs: StoredJob[] = []
  let loaded = false
  let draining = false
  let timer: ReturnType<typeof setInterval> | null = null
  let seq = 0
  // الطابور ممكن يبقى فيه عشرات الأوراق، وملفه بيتكتب كله كل مرة. فبنكتبه مرة واحدة في آخر
  // دورة المحاولة بدل مرة لكل ورقة، عشان الطابعة اللي مقفولة بالساعات ما تفضلش تكتب القرص.
  let dirty = false

  const save = () => {
    try {
      mkdirSync(dirname(options.filePath), { recursive: true })
      const temp = options.filePath + '.tmp'
      writeFileSync(temp, JSON.stringify({ version: 1, jobs }, null, 2), 'utf8')
      // الكتابة على ملف مؤقت وبعدها تغيير الاسم: لو الكهرباء قطعت في نص الكتابة،
      // الملف القديم بيفضل سليم بدل ما يبقى نص ملف.
      renameSync(temp, options.filePath)
    } catch (error) {
      console.warn('[print-queue] save failed', error)
    }
  }

  const load = () => {
    if (loaded) return
    loaded = true
    try {
      if (!existsSync(options.filePath)) return
      const parsed = JSON.parse(readFileSync(options.filePath, 'utf8')) as { jobs?: StoredJob[] }
      const list = Array.isArray(parsed?.jobs) ? parsed.jobs : []
      jobs = list
        .filter(job => job && job.args && typeof job.args.html === 'string' && job.args.html.trim() && job.args.ipAddress)
        .map(job => ({
          ...job,
          // لو البرنامج اتقفل وهو بيطبع، مش معروف الورقة طلعت ولا لأ. بنعيدها بدل ما نضيع أوردر:
          // التكرار في الحالة النادرة دي أهون من أوردر ناقص.
          state: 'pending' as const,
          attempts: Number(job.attempts) || 0,
          // أول ما البرنامج يقوم بنحاول على طول: يمكن الطابعة رجعت وهو مقفول.
          nextAttemptAt: 0,
          createdAt: Number(job.createdAt) || now(),
        }))
        .sort((a, b) => a.createdAt - b.createdAt)
      if (jobs.length) console.warn('[print-queue] ' + jobs.length + ' sheet(s) waiting from the last run')
    } catch (error) {
      console.warn('[print-queue] load failed', error)
      jobs = []
    }
  }

  const syncTimer = () => {
    if (jobs.length && !timer) {
      timer = setInterval(() => { void drain() }, tickMs)
    } else if (!jobs.length && timer) {
      clearInterval(timer)
      timer = null
    }
  }

  const remove = (job: StoredJob) => {
    jobs = jobs.filter(item => item.id !== job.id)
    save()
  }

  // محاولة واحدة لورقة واحدة. بترجع true لو الورقة طلعت، وfalse لو لسه مستنية.
  // persist=false وقت الدورة الجماعية: التغيير بيتحفظ مرة واحدة بعد ما الدورة تخلص.
  const attempt = async (job: StoredJob, persist = true): Promise<boolean> => {
    const write = () => { if (persist) save(); else dirty = true }
    job.state = 'printing'
    write()
    let result: { ok: boolean; message: string }
    try {
      result = await options.send(job.args)
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (result.ok) {
      jobs = jobs.filter(item => item.id !== job.id)
      write()
      return true
    }
    job.state = 'pending'
    job.attempts += 1
    job.nextAttemptAt = now() + retry[Math.min(job.attempts - 1, retry.length - 1)]
    write()
    console.warn('[print-queue] waiting for the printer: ' + job.label + ' (' + result.message + ')')
    return false
  }

  const drain = async (): Promise<{ printed: number; waiting: number }> => {
    load()
    if (draining) return { printed: 0, waiting: jobs.length }
    draining = true
    let printed = 0
    const blocked = new Set<string>()
    try {
      const queue = [...jobs].sort((a, b) => a.createdAt - b.createdAt)
      for (const job of queue) {
        if (job.state === 'printing') continue
        if (!jobs.some(item => item.id === job.id)) continue
        if (job.nextAttemptAt > now()) continue
        const endpoint = endpointOf(job.args)
        // نفس الطابعة: طالما الورقة اللي قبلها لسه مستنية، اللي بعدها بتستنى دورها
        // عشان الترتيب ما يتقلبش وقت ما الطابعة ترجع.
        if (blocked.has(endpoint)) continue
        const wasWaiting = job.attempts > 0
        const ok = await attempt(job, false)
        if (ok) {
          if (wasWaiting) printed += 1
        } else {
          blocked.add(endpoint)
        }
      }
    } finally {
      draining = false
      if (dirty) { dirty = false; save() }
      syncTimer()
      if (printed > 0 && options.onRecovered) {
        try { options.onRecovered(printed) } catch (error) { console.warn('[print-queue] recovered notice failed', error) }
      }
    }
    return { printed, waiting: jobs.length }
  }

  const enqueue = async (input: PrintJobInput): Promise<PrintJobResult> => {
    load()
    const key = String(input.key || '').trim()
    // نفس الورقة محفوظة ولسه مستنية: مش بنحطها مرتين، عشان ما تطبعش مرتين لما الطابعة ترجع.
    if (key && jobs.some(job => job.key === key)) {
      syncTimer()
      return { ok: true, queued: true, duplicate: true, message: 'الورقة دي محفوظة في الطابور بالفعل وهتطبع أول ما الطابعة ترجع.' }
    }
    if (jobs.length >= maxJobs) {
      return { ok: false, message: 'طابور الطباعة مليان (' + maxJobs + ' ورقة). راجع الطابعة وشيل اللي مش محتاجه.' }
    }
    const job: StoredJob = {
      id: 'job-' + now().toString(36) + '-' + (seq++).toString(36),
      key,
      label: String(input.label || 'طباعة'),
      args: input.args,
      createdAt: now(),
      attempts: 0,
      nextAttemptAt: 0,
      state: 'pending',
    }
    jobs.push(job)
    save()
    if (await attempt(job)) {
      return { ok: true, queued: false, message: 'تم إرسال الفاتورة الحرارية للطابعة.' }
    }
    if (options.onQueued) {
      try { options.onQueued(input) } catch (error) { console.warn('[print-queue] queued notice failed', error) }
    }
    syncTimer()
    return { ok: true, queued: true, message: 'الطابعة مش متاحة. الورقة اتحفظت في الطابور وهتطبع لوحدها أول ما الطابعة ترجع.' }
  }

  const start = () => {
    load()
    void drain()
    syncTimer()
  }

  return {
    start,
    enqueue,
    drain,
    size: () => jobs.length,
    list: () => jobs.map(job => ({ key: job.key, label: job.label, attempts: job.attempts, endpoint: endpointOf(job.args), createdAt: job.createdAt })),
    close: () => { if (timer) { clearInterval(timer); timer = null } },
  }
}
