import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addressCandidates,
  lanAddresses,
  machineName,
  normalizeServerUrl,
  preferredLanAddress,
  probeGateway,
  resolveHost,
  scanForGateway,
  splitHostPort,
  tcpProbe,
  type AddressCandidate,
  urlForHost,
  type LanAddress
} from './netAddress'
import { GATEWAY_PORT } from './gateway-daemon'
import type { InstallerDevice } from './installerDevice'

// عنوان الجهاز الرئيسي:
// - الرئيسي بينشر عنوانه الحالي (اسمه على الشبكة + عنوانه الرقمي) في ملف، وبيحدّثه لما العنوان يتغيّر.
// - الفرعي بيدوّر عليه: الكود الأول (اسم الجهاز أو عنوانه الرقمي)، وبعده الكاش، وبعدها مسح الشبكة.
// كل عنوان بيتقرا أو بيتحفظ بيمر على normalizeServerUrl، فأي عنوان قديم اتخزن ناقص
// (اسم من غير منفذ، أو منفذ التزق في الاسم) بيتصلح قبل ما يتستخدم بدل ما يتنقل زي ما هو.

export type PublishedAddress = {
  shopId: string
  hostname: string
  url: string
  fallbackUrl: string
  addresses: LanAddress[]
  port: number
  updatedAt: string
}

const addressPath = () => join(app.getPath('userData'), 'main-address.json')
const resolvedPath = () => join(app.getPath('userData'), 'server-address.json')

const readJson = <T>(file: string): T | null => {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null } catch { return null }
}

// اللوكال هوست عنوان الجهاز لنفسه بس: مينفعش يتنشر كعنوان اتصال، لأن أي جهاز تاني
// بياخده ويفضل يدوّر على نفسه.
const isLoopbackHost = (host: string) => /^(127\.|localhost$|::1$)/i.test(String(host || '').trim())

// العنوان اللي بيتنشر: الاسم هو الأساس (مش بيتغيّر)، والعنوان الرقمي احتياطي لو الشبكة مابتترجمش الأسماء.
// لو الاسم مش متاح أو طلع لوكال هوست، العنوان الرقمي هو اللي بيتنشر بدل ما ننشر عنوان
// محدش يقدر يوصله.
export const currentAddress = (shopId: string): PublishedAddress => {
  const host = machineName()
  const ip = preferredLanAddress()
  const usableHost = host && !isLoopbackHost(host) ? host : ''
  const usableIp = ip && !isLoopbackHost(ip) ? ip : ''
  return {
    shopId,
    hostname: host,
    url: usableHost ? urlForHost(usableHost, GATEWAY_PORT) : (usableIp ? urlForHost(usableIp, GATEWAY_PORT) : ''),
    fallbackUrl: usableHost && usableIp ? urlForHost(usableIp, GATEWAY_PORT) : '',
    addresses: lanAddresses(),
    port: GATEWAY_PORT,
    updatedAt: new Date().toISOString()
  }
}

// بيتنادى عند التشغيل وكل ما عناوين الشبكة تتغيّر. بيرجع true لو العنوان اتغيّر فعلاً.
export const publishAddress = (shopId: string): { changed: boolean; address: PublishedAddress } => {
  const next = currentAddress(shopId)
  const previous = readJson<PublishedAddress>(addressPath())
  const same = previous
    && previous.shopId === next.shopId
    && previous.url === next.url
    && previous.fallbackUrl === next.fallbackUrl
    && JSON.stringify(previous.addresses) === JSON.stringify(next.addresses)
  if (same) return { changed: false, address: previous as PublishedAddress }
  try { writeFileSync(addressPath(), JSON.stringify(next, null, 2)) } catch { /* الملف للعرض بس */ }
  return { changed: true, address: next }
}

export const readPublishedAddress = (): PublishedAddress | null => readJson<PublishedAddress>(addressPath())

export type CachedServer = { url: string; key: string; shopId: string; source: string; updatedAt: string }

const saveCachedServer = (value: CachedServer) => {
  try { writeFileSync(resolvedPath(), JSON.stringify(value, null, 2)) } catch { /* بنكمل بالعنوان اللي في الكود */ }
}

// آخر عنوان اشتغل. بيتصلّح لو كان متخزن بشكل قديم أو ناقص، والتصليح بيتكتب تاني في الملف
// عشان كل حاجة بتقرا الكاش (واجهة البرنامج، الشاشات) تلاقي عنوان سليم.
export const readCachedServer = (): CachedServer | null => {
  const saved = readJson<CachedServer>(resolvedPath())
  if (!saved) return null
  const url = normalizeServerUrl(saved.url)
  if (!url) return null
  const repaired: CachedServer = { ...saved, url }
  if (saved.url !== url) saveCachedServer(repaired)
  return repaired
}

export type MainCandidate = AddressCandidate

// العناوين اللي الفرع بيجرّبها، من الكود والكاش والاحتياطي (الترتيب في netAddress.addressCandidates).
export const mainCandidates = (device: InstallerDevice | null, cached: CachedServer | null = readCachedServer()): MainCandidate[] =>
  addressCandidates(device?.url || '', device?.fallbackUrl || '', cached?.url || '')

export type ResolvedMain = {
  ok: boolean
  url: string
  key: string
  shopId: string
  // إزاي وصلنا للعنوان: كاش من مرة سابقة، الكود، احتياطي الكود، أو مسح الشبكة.
  source: 'cache' | 'code' | 'fallback' | 'scan' | 'none'
  detail: string
}

export type MainConnectionStep = 'none' | 'address' | 'host' | 'port' | 'timeout' | 'gateway' | 'shop' | 'key' | 'database' | 'ok'

export type MainTrial = {
  url: string
  source: string
  host: string
  hostOk: boolean
  address: string
  tcp: string
  gateway: string
  key: string
  database: string
  ms: number
}

// نتيجة محاولة الوصول للجهاز الرئيسي، بالخطوة اللي وقفت بالعربي البسيط.
// الشاشات (اختبار الاتصال، وشاشة الدخول) بتقرا من هنا عشان كل واحدة تقول نفس الكلام.
export type MainDiagnosis = {
  ok: boolean
  url: string
  key: string
  shopId: string
  source: ResolvedMain['source']
  step: MainConnectionStep
  title: string
  advice: string
  tried: MainTrial[]
  detail: string
}

const failureText = (step: MainConnectionStep): { title: string; advice: string } => {
  switch (step) {
    case 'address':
      return {
        title: 'الجهاز ده مش متظبط على جهاز رئيسي',
        advice: 'أعد تثبيت البرنامج بكود الاتصال من شاشة «إعدادات الجهاز» على الجهاز الرئيسي.'
      }
    case 'host':
      return {
        title: 'مش لاقي الجهاز الرئيسي على الشبكة',
        advice: 'اتأكد إن الجهازين على نفس الراوتر، وإن اسم الجهاز الرئيسي مكتوب صح في كود الاتصال. لو المشكلة فضلت، اضغط «دوّر على الجهاز الرئيسي».'
      }
    case 'port':
      return {
        title: 'الجهاز الرئيسي موجود بس باب الاتصال مقفول',
        advice: 'البرنامج على الجهاز الرئيسي هو اللي بيفتح الباب لوحده أول ما يتفتح. افتحه على الرئيسي وارجع اضغط «دوّر على الجهاز الرئيسي» هنا.'
      }
    case 'timeout':
      return {
        title: 'الجهاز الرئيسي مردّش على باب الاتصال',
        advice: 'الجهاز الرئيسي مش بيرد على الفرع. البرنامج على الرئيسي بيصلّح الفايروول لوحده أول ما يتفتح، فاتأكد إنه مفتوح على الرئيسي، وإن الجهازين على نفس الراوتر. بعدها اضغط «دوّر على الجهاز الرئيسي».'
      }
    case 'gateway':
      return {
        title: 'في حاجة بترد على العنوان ده بس مش برنامج الكاشير',
        advice: 'العنوان اللي على الجهاز ده مش بتاع الجهاز الرئيسي. خد كود الاتصال تاني من شاشة «إعدادات الجهاز» على الرئيسي وأعد التثبيت بيه.'
      }
    case 'shop':
      return {
        title: 'الكود اللي على الجهاز ده بتاع محل تاني',
        advice: 'خد كود الاتصال الصح من شاشة «إعدادات الجهاز» على الجهاز الرئيسي بتاعك وأعد تثبيت البرنامج بيه.'
      }
    case 'key':
      return {
        title: 'مفتاح الاتصال مش مقبول',
        advice: 'أعد تثبيت البرنامج بالكود الجديد من شاشة «إعدادات الجهاز» على الجهاز الرئيسي.'
      }
    case 'database':
      return {
        title: 'الجهاز الرئيسي شغال بس قاعدة بياناته مش شغالة',
        advice: 'افتح البرنامج على الجهاز الرئيسي واستنى لحد ما يخلص تشغيل قاعدة البيانات، وبعدها جرّب تاني.'
      }
    default:
      return {
        title: 'مش قادر أوصل للجهاز الرئيسي',
        advice: 'اتأكد إن الجهازين على نفس الشبكة، وبعدها اضغط «دوّر على الجهاز الرئيسي».'
      }
  }
}

// المحاولة الكاملة: كل عنوان في القائمة بيتجرّب على مراحل — الاسم بيترجم؟ الباب مفتوح؟
// الخدمة هي خدمة البرنامج؟ المفتاح مقبول؟ القاعدة شغالة؟ أول عنوان بيعدّي كل المراحل هو الرئيسي،
// وبيتحفظ كاش. ولو مفيش عنوان رد، بندوّر في الشبكة كلها قبل ما نقول للكاشير إن مفيش اتصال.
export const diagnoseMainConnection = async (
  device: InstallerDevice | null,
  options: { timeoutMs?: number; allowScan?: boolean } = {}
): Promise<MainDiagnosis> => {
  const timeoutMs = options.timeoutMs ?? 3000
  const cached = readCachedServer()
  const key = String(device?.key || cached?.key || '')
  const expectedShop = String(device?.shopId || '')
  const candidates = mainCandidates(device, cached)
  const tried: MainTrial[] = []
  const lines: string[] = []

  const empty = (step: MainConnectionStep, source: ResolvedMain['source'] = 'none'): MainDiagnosis => ({
    ok: false, url: '', key, shopId: expectedShop, source, step,
    ...failureText(step),
    tried,
    detail: lines.join('\n')
  })

  if (!candidates.length) return empty('address')

  const evaluate = async (candidate: MainCandidate): Promise<{ ok: boolean; step: MainConnectionStep; probe?: Awaited<ReturnType<typeof probeGateway>>; shopId: string }> => {
    const parsed = splitHostPort(candidate.url)
    const host = parsed.host
    // المنفذ من العنوان نفسه: كود الاتصال هو اللي بيقول البوابة على أي منفذ، مش رقم ثابت هنا.
    const port = parsed.port || GATEWAY_PORT
    const resolved = await resolveHost(host)
    const tcp = resolved.ok ? await tcpProbe(resolved.address, port, Math.min(timeoutMs, 3500)) : { ok: false, code: 'ENOTFOUND', ms: 0 }
    const probe = tcp.ok ? await probeGateway(candidate.url, { apikey: key, timeoutMs: Math.max(timeoutMs, 2500) }) : null
    tried.push({
      url: candidate.url,
      source: candidate.source,
      host,
      hostOk: resolved.ok,
      address: resolved.ok ? resolved.address : resolved.error,
      tcp: tcp.ok ? 'open' : (tcp.code || 'failed'),
      gateway: probe ? (probe.reachable ? 'ok' : (probe.error || 'no answer')) : 'not tried',
      key: probe ? probe.key : '-',
      database: probe ? probe.database : '-',
      ms: tcp.ms
    })
    lines.push(
      candidate.source + ' ' + candidate.url + ' -> host ' + (resolved.ok ? resolved.address : 'failed: ' + resolved.error)
      + ', tcp ' + (tcp.ok ? 'open' : (tcp.code || 'failed')) + ' (' + tcp.ms + 'ms)'
      + (probe ? ', gateway ' + (probe.reachable ? 'ok' : (probe.error || 'no answer')) + ', key ' + probe.key + ', db ' + probe.database : '')
    )
    if (!resolved.ok) return { ok: false, step: 'host', shopId: '' }
    if (!tcp.ok) {
      // ECONNREFUSED = الجهاز موجود ومفيش حاجة بتسمع على المنفذ. المهلة = الحزم بتضيع
      // (فايروول بيقفل، أو شبكة تانية). EHOSTUNREACH = الجهاز نفسه مش موصول.
      const step: MainConnectionStep = tcp.code === 'ECONNREFUSED' ? 'port' : tcp.code === 'ETIMEDOUT' ? 'timeout' : 'host'
      return { ok: false, step, shopId: '' }
    }
    if (!probe?.reachable) return { ok: false, step: 'gateway', shopId: '' }
    if (expectedShop && probe.shopId && probe.shopId !== expectedShop) {
      lines.push('shop mismatch: ' + probe.shopId)
      return { ok: false, step: 'shop', probe, shopId: probe.shopId }
    }
    if (probe.key !== 'accepted') return { ok: false, step: 'key', probe, shopId: probe.shopId }
    if (probe.database !== 'up') return { ok: false, step: 'database', probe, shopId: probe.shopId }
    return { ok: true, step: 'ok', probe, shopId: probe.shopId }
  }

  let firstFailure: MainConnectionStep = 'host'
  for (const candidate of candidates) {
    const result = await evaluate(candidate)
    if (result.ok) {
      const shopId = result.shopId || expectedShop
      saveCachedServer({ url: candidate.url, key, shopId, source: candidate.source, updatedAt: new Date().toISOString() })
      return { ok: true, url: candidate.url, key, shopId, source: candidate.source, step: 'ok', title: 'الاتصال بالجهاز الرئيسي تمام', advice: '', tried, detail: lines.join('\n') }
    }
    // أول سبب فشل هو اللي بيتعرض: هو اللي بيوصف الحالة اللي الكاشير شايفها.
    if (firstFailure === 'host' && result.step !== 'host') firstFailure = result.step
    // المفتاح والقاعدة مالهومش علاقة بالعنوان: أي عنوان تاني هيرجع نفس الحاجة، فبنقول السبب.
    // «محل تاني» بقى ممكن يكون كاش قديم بيشاور على محل مختلف، فبنكمل نجرب الكود والاحتياطي،
    // ولو محدش منهم رد بنقول إن الكود بتاع محل تاني.
    if (result.step === 'key' || result.step === 'database') return empty(result.step, candidate.source)
    if (result.step === 'shop') firstFailure = 'shop'
  }

  if (options.allowScan !== false) {
    const scanPort = splitHostPort(candidates[0]?.url || '').port || GATEWAY_PORT
    const found = await scanForGateway({ shopId: expectedShop, port: scanPort })
    lines.push('scan -> ' + (found || 'nothing found'))
    if (found) {
      const result = await evaluate({ url: found, source: 'fallback' })
      if (result.ok) {
        const shopId = result.shopId || expectedShop
        saveCachedServer({ url: found, key, shopId, source: 'scan', updatedAt: new Date().toISOString() })
        return { ok: true, url: found, key, shopId, source: 'scan', step: 'ok', title: 'لقيت الجهاز الرئيسي على الشبكة', advice: '', tried, detail: lines.join('\n') }
      }
    }
  }

  return empty(firstFailure)
}

// غلاف بسيط لبقية الكود: بيرجع العنوان اللي اشتغل بس.
export const resolveMainAddress = async (
  device: InstallerDevice | null,
  options: { timeoutMs?: number; allowScan?: boolean } = {}
): Promise<ResolvedMain> => {
  const diagnosis = await diagnoseMainConnection(device, options)
  return { ok: diagnosis.ok, url: diagnosis.url, key: diagnosis.key, shopId: diagnosis.shopId, source: diagnosis.source, detail: diagnosis.detail }
}
