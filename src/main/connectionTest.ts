import { backendState } from './backend'
import { readFirewallStatus } from './firewall'
import { GATEWAY_PORT, gatewayAutostartRegistered, gatewayProcessInfo, isGatewayScriptReady } from './gateway-daemon'
import type { InstallerDevice } from './installerDevice'
import { readCachedServer, resolveMainAddress } from './mainAddress'
import { preferredLanAddress, probeGateway, resolveHost, stripTrailingSlash, tcpProbe, urlForHost } from './netAddress'

// اختبار الاتصال اللي الكاشير بيدوس عليه في «إعدادات الجهاز ده».
// بيعمل طلبات حقيقية ويقول بالعربي البسيط فين المشكلة بالظبط، والتفاصيل التقنية تحت سطر «تفاصيل».
// على الجهاز الرئيسي الاختبار بيجرّب عنوان الشبكة بتاعه هو، يعني بيقيس اللي الفرع هيشوفه بالظبط.

export type ConnectionStepId = 'host' | 'port' | 'gateway' | 'key' | 'database' | 'lan' | 'firewall' | 'autostart'
export type ConnectionStep = { id: ConnectionStepId; ok: boolean; label: string }
export type ConnectionFix = '' | 'firewall' | 'restart' | 'rediscover' | 'reinstall' | 'open-main'

export type ConnectionTest = {
  ok: boolean
  device: 'main' | 'sub'
  target: string
  steps: ConnectionStep[]
  title: string
  advice: string
  fix: ConnectionFix
  detail: string
}

const step = (id: ConnectionStepId, ok: boolean, label: string): ConnectionStep => ({ id, ok, label })

const testMainDevice = async (): Promise<ConnectionTest> => {
  const key = backendState().apiKey
  const loopUrl = urlForHost('127.0.0.1', GATEWAY_PORT)
  const loop = await probeGateway(loopUrl, { apikey: key, timeoutMs: 3000 })
  const lanAddress = preferredLanAddress()
  const lanUrl = lanAddress ? urlForHost(lanAddress, GATEWAY_PORT) : ''
  const lan = lanUrl ? await probeGateway(lanUrl, { apikey: key, timeoutMs: 4000 }) : null
  const firewall = await readFirewallStatus(true)
  const firewallBlocked = firewall.applies && !firewall.allowed
  const autostart = await gatewayAutostartRegistered()

  const steps = [
    step('gateway', loop.reachable, loop.reachable ? 'خدمة الاتصال شغالة على الجهاز ده' : 'خدمة الاتصال مش شغالة على الجهاز ده'),
    step('key', loop.key === 'accepted', loop.key === 'accepted' ? 'مفتاح الدخول مقبول' : 'مفتاح الدخول مش مقبول'),
    step('database', loop.database === 'up', loop.database === 'up' ? 'قاعدة البيانات شغالة' : 'قاعدة البيانات مش شغالة'),
    step('lan', Boolean(lan?.reachable), lan?.reachable ? 'الأجهزة التانية على الشبكة بتوصل للجهاز ده' : 'الأجهزة التانية مش بتوصل للجهاز ده'),
    step('firewall', !firewallBlocked, firewallBlocked ? 'جدار الحماية ممكن يمنع الأجهزة التانية' : 'جدار الحماية مش مانع الأجهزة التانية'),
    step('autostart', autostart, autostart ? 'الاتصال بيفضل شغال بعد قفل البرنامج' : 'الاتصال بيقف لما البرنامج يقفل')
  ]

  const running = gatewayProcessInfo()
  const detail = [
    'device: main',
    // البوابة المستقلة مالهاش علاقة بنافذة البرنامج؛ اللي شغالة جوه البرنامج بتتأثر بحالة النافذة.
    'gateway process: ' + running.mode + (running.pid ? ' (pid ' + running.pid + ')' : ''),
    'loopback ' + loopUrl + ' -> ' + (loop.reachable ? 'ok' : (loop.error || 'no answer')) + ' (' + loop.ms + 'ms, http ' + loop.status + ')',
    'key: ' + loop.key + ', database: ' + loop.database,
    'lan ' + (lanUrl || 'none') + ' -> ' + (lan ? (lan.reachable ? 'ok' : (lan.error || 'no answer')) + ' (' + lan.ms + 'ms, http ' + lan.status + ')' : 'no lan address'),
    'firewall: ' + firewall.state + ' (allowed: ' + firewall.allowed + ')',
    'gateway autostart task: ' + (autostart ? 'registered' : 'missing'),
    'gateway files: ' + (isGatewayScriptReady() ? 'ready' : 'missing')
  ].join('\n')

  if (!loop.reachable) {
    return {
      ok: false, device: 'main', target: loopUrl, steps,
      title: 'خدمة الاتصال مش شغالة على الجهاز ده',
      advice: 'اضغط «تشغيل الاتصال من جديد». لو المشكلة فضلت، اقفل البرنامج وافتحه تاني.',
      fix: 'restart', detail
    }
  }
  if (!lan?.reachable) {
    if (firewallBlocked) {
      return {
        ok: false, device: 'main', target: lanUrl, steps,
        title: 'جدار الحماية على الجهاز ده مانع الأجهزة التانية',
        advice: 'اضغط «اسمح للأجهزة التانية» ووافق على سؤال ويندوز. بعدها جرّب الاختبار تاني.',
        fix: 'firewall', detail
      }
    }
    return {
      ok: false, device: 'main', target: lanUrl, steps,
      title: 'الجهاز ده مش ظاهر على الشبكة',
      advice: 'اتأكد إن الجهاز متوصّل بالراوتر بكابل أو Wi-Fi، وبعدها اضغط «تشغيل الاتصال من جديد».',
      fix: 'restart', detail
    }
  }
  if (loop.database !== 'up') {
    return {
      ok: false, device: 'main', target: loopUrl, steps,
      title: 'قاعدة البيانات مش شغالة على الجهاز ده',
      advice: 'اقفل البرنامج وافتحه تاني عشان قاعدة البيانات تقوم.',
      fix: 'restart', detail
    }
  }
  return {
    ok: true, device: 'main', target: lanUrl, steps,
    title: 'الاتصال تمام: الأجهزة التانية تقدر تشتغل على الجهاز ده',
    advice: autostart ? '' : 'الاتصال شغال، بس هيتوقف لما البرنامج يقفل. اضغط «خلي الاتصال شغال دايماً» عشان يفضل شغال.',
    fix: autostart ? '' : 'restart', detail
  }
}

type Candidate = { url: string; source: string }

const candidatesFor = (device: InstallerDevice | null): Candidate[] => {
  const cached = readCachedServer()
  const list: Candidate[] = []
  const push = (url: string, source: string) => {
    const clean = stripTrailingSlash(url || '')
    if (clean && !list.some(entry => entry.url === clean)) list.push({ url: clean, source })
  }
  push(cached?.url || '', 'cache')
  push(device?.url || '', 'code')
  push(device?.fallbackUrl || '', 'fallback')
  return list
}

const testSubDevice = async (device: InstallerDevice | null): Promise<ConnectionTest> => {
  const key = String(device?.key || readCachedServer()?.key || '')
  const expectedShop = String(device?.shopId || '')
  const candidates = candidatesFor(device)
  const detailLines: string[] = ['device: sub']

  if (!candidates.length) {
    return {
      ok: false, device: 'sub', target: '', steps: [step('host', false, 'مفيش عنوان للجهاز الرئيسي على الجهاز ده')],
      title: 'الجهاز ده مش متظبط على جهاز رئيسي',
      advice: 'أعد تثبيت البرنامج بالكود اللي بتاخده من شاشة «إعدادات الجهاز ده» على الجهاز الرئيسي.',
      fix: 'reinstall', detail: detailLines.join('\n')
    }
  }

  // بنجرّب العناوين بالترتيب لحد ما واحد يرد. أول عنوان (اللي اشتغل آخر مرة أو اللي في الكود)
  // هو اللي بنعرض نتيجته لو مفيش حاجة ردّت.
  let firstFailure: { candidate: Candidate; host: string; hostOk: boolean; tcp: { ok: boolean; code: string; ms: number }; probe: Awaited<ReturnType<typeof probeGateway>> } | null = null
  for (const candidate of candidates) {
    let host = ''
    try { host = new URL(candidate.url).hostname } catch { host = '' }
    const resolved = await resolveHost(host)
    const tcp = resolved.ok ? await tcpProbe(resolved.address, GATEWAY_PORT, 3500) : { ok: false, code: 'ENOTFOUND', ms: 0 }
    const probe = tcp.ok ? await probeGateway(candidate.url, { apikey: key, timeoutMs: 4000 }) : null
    detailLines.push(
      candidate.source + ' ' + candidate.url + ' -> host ' + (resolved.ok ? resolved.address : 'failed: ' + resolved.error)
      + ', tcp ' + (tcp.ok ? 'open' : (tcp.code || 'failed')) + ' (' + tcp.ms + 'ms)'
      + (probe ? ', gateway ' + (probe.reachable ? 'ok' : (probe.error || 'no answer')) + ', key ' + probe.key + ', db ' + probe.database : '')
    )
    if (probe?.reachable) {
      const shopOk = !expectedShop || !probe.shopId || probe.shopId === expectedShop
      const steps = [
        step('host', true, 'الجهاز الرئيسي معروف على الشبكة'),
        step('port', true, 'باب الاتصال مفتوح'),
        step('gateway', true, 'برنامج الكاشير بيرد'),
        step('key', probe.key === 'accepted', probe.key === 'accepted' ? 'مفتاح الدخول مقبول' : 'مفتاح الدخول مش مقبول'),
        step('database', probe.database === 'up', probe.database === 'up' ? 'قاعدة البيانات شغالة' : 'قاعدة البيانات مش شغالة')
      ]
      if (!shopOk) {
        return {
          ok: false, device: 'sub', target: candidate.url, steps,
          title: 'الكود اللي على الجهاز ده بتاع محل تاني',
          advice: 'خد كود الاتصال الصح من شاشة «إعدادات الجهاز ده» على الجهاز الرئيسي بتاعك وأعد تثبيت البرنامج بيه.',
          fix: 'reinstall', detail: detailLines.join('\n')
        }
      }
      if (probe.key !== 'accepted') {
        return {
          ok: false, device: 'sub', target: candidate.url, steps,
          title: 'مفتاح الدخول مش مقبول',
          advice: 'أعد تثبيت البرنامج بالكود الجديد من الجهاز الرئيسي.',
          fix: 'reinstall', detail: detailLines.join('\n')
        }
      }
      if (probe.database !== 'up') {
        return {
          ok: false, device: 'sub', target: candidate.url, steps,
          title: 'الجهاز الرئيسي موجود بس قاعدة بياناته مش شغالة',
          advice: 'افتح البرنامج على الجهاز الرئيسي واستنى لحد ما يفتح، وبعدها جرّب تاني.',
          fix: 'open-main', detail: detailLines.join('\n')
        }
      }
      return {
        ok: true, device: 'sub', target: candidate.url, steps,
        title: 'الاتصال بالجهاز الرئيسي تمام',
        advice: '',
        fix: '', detail: detailLines.join('\n')
      }
    }
    if (!firstFailure) firstFailure = { candidate, host, hostOk: resolved.ok, tcp, probe: probe as Awaited<ReturnType<typeof probeGateway>> }
  }

  const failure = firstFailure as NonNullable<typeof firstFailure>
  const steps = [
    step('host', failure.hostOk, failure.hostOk ? 'الجهاز الرئيسي معروف على الشبكة' : 'مش لاقي الجهاز الرئيسي بالاسم ده'),
    step('port', failure.tcp.ok, failure.tcp.ok ? 'باب الاتصال مفتوح' : 'باب الاتصال مقفول'),
    step('gateway', Boolean(failure.probe?.reachable), failure.probe?.reachable ? 'برنامج الكاشير بيرد' : 'مفيش رد من برنامج الكاشير')
  ]

  if (!failure.hostOk) {
    return {
      ok: false, device: 'sub', target: failure.candidate.url, steps,
      title: 'مش لاقي الجهاز الرئيسي على الشبكة',
      advice: 'اتأكد إن الجهازين على نفس الراوتر، وإن الجهاز الرئيسي شغال. بعدها اضغط «دوّر على الجهاز الرئيسي».',
      fix: 'rediscover', detail: detailLines.join('\n')
    }
  }
  if (!failure.tcp.ok) {
    if (failure.tcp.code === 'ECONNREFUSED') {
      return {
        ok: false, device: 'sub', target: failure.candidate.url, steps,
        title: 'الجهاز الرئيسي شغال بس البرنامج مش شغال عليه',
        advice: 'افتح البرنامج على الجهاز الرئيسي واستنى لحد ما يفتح، وبعدها جرّب تاني.',
        fix: 'open-main', detail: detailLines.join('\n')
      }
    }
    return {
      ok: false, device: 'sub', target: failure.candidate.url, steps,
      title: 'مفيش رد من الجهاز الرئيسي',
      advice: 'اتأكد إن الجهازين على نفس الشبكة. لو الجهاز الرئيسي شغال، اضغط «دوّر على الجهاز الرئيسي» وهو هيلاقيه.',
      fix: 'rediscover', detail: detailLines.join('\n')
    }
  }
  return {
    ok: false, device: 'sub', target: failure.candidate.url, steps,
    title: 'الجهاز الرئيسي بيرد بحاجة تانية',
    advice: 'اضغط «دوّر على الجهاز الرئيسي». لو المشكلة فضلت، افتح البرنامج على الجهاز الرئيسي واتأكد إنه فتح عادي.',
    fix: 'rediscover', detail: detailLines.join('\n')
  }
}

// managed = الجهاز ده هو اللي شغّال على قاعدة البيانات المحلية (رئيسي أو نسخة مطوّر)،
// مش جهاز فرعي متظبط بكود اتصال.
export const runConnectionTest = async (device: InstallerDevice | null, managed: boolean): Promise<ConnectionTest> => {
  try {
    return managed ? await testMainDevice() : await testSubDevice(device)
  } catch (error) {
    return {
      ok: false, device: managed ? 'main' : 'sub', target: '',
      steps: [], title: 'مش قادر أكمّل الاختبار',
      advice: 'جرّب تاني. لو المشكلة فضلت، اقفل البرنامج وافتحه.',
      fix: 'restart',
      detail: error instanceof Error ? error.message : String(error)
    }
  }
}

// «دوّر على الجهاز الرئيسي»: بيعيد البحث بالاسم وبالعنوان وبيعمل مسح للشبكة لو الاتنين ماردوش.
export const rediscoverMain = async (device: InstallerDevice | null) => {
  const before = readCachedServer()?.url || ''
  const result = await resolveMainAddress(device)
  return { ...result, changed: result.ok && result.url !== before }
}
