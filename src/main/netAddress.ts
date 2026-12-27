import { hostname as osHostname, networkInterfaces } from 'node:os'
import { lookup } from 'node:dns/promises'
import net from 'node:net'

// عناوين الشبكة المحلية والاسم اللي الجهاز الرئيسي بيعرّف نفسه بيه.
// الجهاز الفرعي بيدوّر على الرئيسي بالاسم الأول (الاسم مش بيتغيّر زي عنوان الـDHCP)،
// ولو الاسم ماردّش بيجرّب عنوانه الرقمي، وبعدها بيدوّر في الشبكة كلها.
// الملف ده مافيهوش حاجة خاصة بـ Electron عشان يتختبر لوحده.

export type LanAddress = { name: string; address: string }

const PRIVATE_RANGES = [/^192\.168\./, /^10\./, /^172\.(1[6-9]|2\d|3[01])\./]

export const lanAddresses = (): LanAddress[] => {
  const list: LanAddress[] = []
  const interfaces = networkInterfaces()
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) list.push({ name, address: entry.address })
    }
  }
  return list
}

export const isPrivateAddress = (address: string) => PRIVATE_RANGES.some(pattern => pattern.test(address))

// عنوان الشبكة المحلية اللي المفروض الأجهزة التانية توصله. بيقدّم عناوين المحل
// (192.168 و10 و172.16-31) على أي عنوان تاني، عشان نسخة فيها Hyper-V أو VPN ما تضلّعناش.
export const preferredLanAddress = (list: LanAddress[] = lanAddresses()): string =>
  (list.find(entry => isPrivateAddress(entry.address)) || list[0] || { address: '' }).address

export const machineName = (): string => {
  try { return osHostname().trim() } catch { return '' }
}

// اسم الجهاز بيتحط في رابط الاتصال: بنشيل أي حاجة مش مسموحة في اسم مستضيف،
// لأن كود الاتصال بيتحقق من شكل العنوان قبل ما يتقبل.
export const cleanHost = (value: string): string => String(value || '').trim().replace(/\.$/, '').replace(/[^A-Za-z0-9.-]/g, '')

export const urlForHost = (host: string, port: number) => 'http://' + cleanHost(host) + ':' + port

export const stripTrailingSlash = (value: string) => String(value || '').trim().replace(/\/+$/, '')

export type GatewayProbe = {
  reachable: boolean
  status: number
  // اسم الخدمة اللي ردّت. فاضي معناه إن اللي رد مش بوابة EG SOFT.
  name: string
  shopId: string
  hostname: string
  key: 'accepted' | 'rejected' | 'missing' | 'unknown'
  database: 'up' | 'down' | 'unknown'
  ms: number
  error: string
}

const emptyProbe = (error: string, ms: number): GatewayProbe => ({
  reachable: false, status: 0, name: '', shopId: '', hostname: '', key: 'unknown', database: 'unknown', ms, error
})

// طلب حقيقي على /health: بيرجع إن الجهاز رد، وإن الخدمة هي خدمة البرنامج،
// وإن المفتاح مقبول، وإن قاعدة البيانات شغالة. ده اللي شاشة «اختبار الاتصال» بتعرضه.
export const probeGateway = async (url: string, options: { apikey?: string; timeoutMs?: number } = {}): Promise<GatewayProbe> => {
  const timeoutMs = options.timeoutMs ?? 4000
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const headers: Record<string, string> = {}
  if (options.apikey) {
    headers.apikey = options.apikey
    headers.authorization = 'Bearer ' + options.apikey
  }
  try {
    const response = await fetch(stripTrailingSlash(url) + '/health', { method: 'GET', headers, signal: controller.signal })
    const text = await response.text()
    let body: Record<string, unknown> = {}
    try { body = JSON.parse(text) as Record<string, unknown> } catch { body = {} }
    const name = String(body.name || '')
    const key = String(body.key || 'unknown')
    const database = String(body.database || 'unknown')
    return {
      reachable: response.ok && name === 'egsoft-gateway',
      status: response.status,
      name,
      shopId: String(body.shopId || ''),
      hostname: String(body.hostname || ''),
      key: key === 'accepted' || key === 'rejected' || key === 'missing' ? key : 'unknown',
      database: database === 'up' || database === 'down' ? database : 'unknown',
      ms: Date.now() - started,
      error: response.ok ? '' : 'HTTP ' + response.status
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return emptyProbe(controller.signal.aborted ? 'timeout' : message, Date.now() - started)
  } finally {
    clearTimeout(timer)
  }
}

export type TcpProbe = { ok: boolean; code: string; ms: number }

// هل فيه حاجة بتسمع على المنفذ ده؟ بنفصل بين «مفيش حد بيسمع» (ECONNREFUSED)
// و«مفيش رد خالص» (مهلة) و«الجهاز نفسه مش موجود» (EHOSTUNREACH)، وكل واحدة ليها كلام مختلف للكاشير.
export const tcpProbe = (host: string, port: number, timeoutMs = 4000): Promise<TcpProbe> => new Promise(resolve => {
  const started = Date.now()
  const socket = net.connect({ host: cleanHost(host), port })
  let settled = false
  const finish = (ok: boolean, code: string) => {
    if (settled) return
    settled = true
    socket.removeAllListeners()
    socket.destroy()
    resolve({ ok, code, ms: Date.now() - started })
  }
  socket.setTimeout(timeoutMs)
  socket.once('connect', () => finish(true, ''))
  socket.once('timeout', () => finish(false, 'ETIMEDOUT'))
  socket.once('error', (error: NodeJS.ErrnoException) => finish(false, error.code || 'ERROR'))
})

// تحويل اسم الجهاز لعنوان. لو الاسم نفسه عنوان، بنرجّعه زي ما هو.
export const resolveHost = async (host: string): Promise<{ ok: boolean; address: string; error: string }> => {
  const clean = cleanHost(host)
  if (!clean) return { ok: false, address: '', error: 'empty' }
  if (net.isIP(clean)) return { ok: true, address: clean, error: '' }
  try {
    const found = await lookup(clean, { family: 4 })
    return { ok: true, address: found.address, error: '' }
  } catch (error) {
    return { ok: false, address: '', error: error instanceof Error ? error.message : String(error) }
  }
}

// كل عنوان في نفس شبكة /24 بتاعة الجهاز ده، من غير عنوانه هو.
// شبكة المحل في الواقع /24 مهما كان الـnetmask (الراوتر المنزلي بيدي /24)،
// فبنمسح الـ/24 بس عشان المسح يخلص في ثواني.
export const subnetCandidates = (list: LanAddress[] = lanAddresses()): string[] => {
  const candidates: string[] = []
  const seen = new Set<string>()
  for (const entry of list) {
    if (!isPrivateAddress(entry.address)) continue
    const prefix = entry.address.split('.').slice(0, 3).join('.')
    const own = entry.address
    for (let last = 1; last <= 254; last += 1) {
      const address = prefix + '.' + last
      if (address === own || seen.has(address)) continue
      seen.add(address)
      candidates.push(address)
    }
  }
  return candidates
}

export type ScanOptions = {
  shopId?: string
  port: number
  timeoutMs?: number
  concurrency?: number
  candidates?: string[]
}

// بندوّر على الجهاز الرئيسي في الشبكة: كل عنوان بنسأله على /health، واللي بيرد
// بنفس رقم المحل هو الرئيسي. ده اللي بيخلّي الفرع يرجع لوحده لو عنوان الـDHCP اتغيّر.
export const scanForGateway = async (options: ScanOptions): Promise<string> => {
  const candidates = options.candidates ?? subnetCandidates()
  if (!candidates.length) return ''
  const timeoutMs = options.timeoutMs ?? 700
  const concurrency = Math.max(1, options.concurrency ?? 48)
  const deadline = Date.now() + (options.timeoutMs ? options.timeoutMs * 4 : 12000)
  let found = ''
  let index = 0

  const worker = async () => {
    for (;;) {
      if (found || Date.now() > deadline) return
      const position = index
      index += 1
      if (position >= candidates.length) return
      const url = urlForHost(candidates[position], options.port)
      const probe = await probeGateway(url, { timeoutMs })
      if (!probe.reachable) continue
      // نفس المحل: لو الكود جاي برقم محل، لازم يطابق. لو مش معانا رقم، أول بوابة نلاقيها كفاية.
      if (options.shopId && probe.shopId && probe.shopId !== options.shopId) continue
      found = url
      return
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker()))
  return found
}
