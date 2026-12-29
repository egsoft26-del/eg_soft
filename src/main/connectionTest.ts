import { backendState } from './backend'
import { readFirewallDiagnostics } from './firewall'
import { GATEWAY_PORT, gatewayAutostartRegistered, gatewayProcessInfo, isGatewayScriptReady } from './gateway-daemon'
import type { InstallerDevice } from './installerDevice'
import { diagnoseMainConnection, readCachedServer, type MainConnectionStep } from './mainAddress'
import { preferredLanAddress, probeGateway, urlForHost } from './netAddress'

// اختبار الاتصال اللي الكاشير بيدوس عليه في «إعدادات الجهاز ده».
// بيعمل طلبات حقيقية ويقول بالعربي البسيط فين المشكلة بالظبط، والتفاصيل التقنية تحت سطر «تفاصيل».
//
// على الرئيسي: الاختبار مابيقولش «الأجهزة التانية بتوصل» لمجرد إن الجهاز بيرد على نفسه.
// الجهاز بيوصل نفسه على اللوكال هوست حتى لو ويندوز قافل المنفذ على الشبكة، فده كان بيطلع
// أخضر والفرع مش قادر يوصل. الحكم بقى على حاجتين الأجهزة التانية بتعتمد عليهم فعلاً:
// البوابة سامعة على واجهة الشبكة (مش اللوكال هوست بس)، والفايروول سامح للمنفذ على نوع
// الشبكة الشغال دلوقتي ومن غير قاعدة منع للبرنامج.
//
// على الفرعي: كل عنوان بيتجرّب على مراحله (الاسم، الباب، الخدمة، المفتاح، القاعدة)،
// والرسالة بتقول المرحلة اللي وقفت.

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

// البوابة بتسمع على كل واجهات الشبكة؟ لو البايند لوكال هوست بس، الفرع عمره ما هيوصل
// مهما كان الفايروول مفتوح.
const boundToNetwork = (bind: string, lanAddress: string): boolean => {
  const value = String(bind || '').trim()
  if (!value) return true
  if (value === '0.0.0.0' || value === '::' || value === '*') return true
  return Boolean(lanAddress) && value === lanAddress
}

const testMainDevice = async (): Promise<ConnectionTest> => {
  const key = backendState().apiKey
  const loopUrl = urlForHost('127.0.0.1', GATEWAY_PORT)
  const loop = await probeGateway(loopUrl, { apikey: key, timeoutMs: 3000 })
  const lanAddress = preferredLanAddress()
  const lanUrl = lanAddress ? urlForHost(lanAddress, GATEWAY_PORT) : ''
  const lan = lanUrl ? await probeGateway(lanUrl, { apikey: key, timeoutMs: 4000 }) : null
  const firewall = await readFirewallDiagnostics(true)
  const firewallBlocked = firewall.status.applies && !firewall.status.allowed
  const onNetwork = boundToNetwork(loop.bind, lanAddress)
  const autostart = await gatewayAutostartRegistered()
  // خطوة الشبكة = الحاجات اللي الفرع بيعتمد عليها: البوابة سامعة على واجهة الشبكة،
  // والفايروول سامح للمنفذ. مش مجرد إن الجهاز بيرد على نفسه.
  const lanOk = Boolean(lanUrl) && onNetwork && !firewallBlocked

  const steps = [
    step('gateway', loop.reachable, loop.reachable ? 'خدمة الاتصال شغالة على الجهاز ده' : 'خدمة الاتصال مش شغالة على الجهاز ده'),
    step('key', loop.key === 'accepted', loop.key === 'accepted' ? 'مفتاح الدخول مقبول' : 'مفتاح الدخول مش مقبول'),
    step('database', loop.database === 'up', loop.database === 'up' ? 'قاعدة البيانات شغالة' : 'قاعدة البيانات مش شغالة'),
    step('lan', lanOk, lanOk ? 'المنفذ مفتوح للأجهزة التانية على الشبكة' : 'المنفذ مش مفتوح للأجهزة التانية على الشبكة'),
    step('firewall', !firewallBlocked, firewallBlocked ? 'جدار الحماية ممكن يمنع الأجهزة التانية' : 'جدار الحماية مش مانع الأجهزة التانية'),
    step('autostart', autostart, autostart ? 'الاتصال بيفضل شغال بعد قفل البرنامج' : 'الاتصال بيقف لما البرنامج يقفل')
  ]

  const running = gatewayProcessInfo()
  const detail = [
    'device: main',
    // البوابة المستقلة مالهاش علاقة بنافذة البرنامج؛ اللي شغالة جوه البرنامج بتتأثر بحالة النافذة.
    'gateway process: ' + running.mode + (running.pid ? ' (pid ' + running.pid + ')' : ''),
    'gateway bind: ' + (loop.bind || 'unknown') + ' on port ' + GATEWAY_PORT,
    'loopback ' + loopUrl + ' -> ' + (loop.reachable ? 'ok' : (loop.error || 'no answer')) + ' (' + loop.ms + 'ms, http ' + loop.status + ')',
    'key: ' + loop.key + ', database: ' + loop.database,
    'lan ' + (lanUrl || 'none') + ' -> ' + (lan ? (lan.reachable ? 'ok' : (lan.error || 'no answer')) + ' (' + lan.ms + 'ms, http ' + lan.status + ')' : 'no lan address') + ' (self-probe, loopback does not prove the LAN)',
    firewall.detail,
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
  if (!onNetwork) {
    return {
      ok: false, device: 'main', target: lanUrl || loopUrl, steps,
      title: 'خدمة الاتصال سامعة على الجهاز ده بس',
      advice: 'اضغط «تشغيل الاتصال من جديد». لو المشكلة فضلت، اقفل البرنامج وافتحه تاني.',
      fix: 'restart', detail
    }
  }
  if (firewallBlocked) {
    const title = firewall.status.state === 'profile'
      ? 'جدار الحماية على الجهاز ده قافل المنفذ على نوع الشبكة الشغال دلوقتي'
      : firewall.status.state === 'blocked'
        ? 'ويندوز فيه قاعدة منع قديمة للبرنامج على الجهاز ده'
        : 'جدار الحماية على الجهاز ده مانع الأجهزة التانية'
    return {
      ok: false, device: 'main', target: lanUrl || loopUrl, steps,
      title,
      advice: 'اضغط «اسمح للأجهزة التانية» (ضغطة واحدة، وويندوز ممكن يسأل عن الصلاحية). البرنامج بيحاول يعملها لوحده كل مرة يتفتح كمان.',
      fix: 'firewall', detail
    }
  }
  if (!lanUrl) {
    return {
      ok: false, device: 'main', target: loopUrl, steps,
      title: 'الجهاز ده مش متوصّل بشبكة',
      advice: 'وصّل الجهاز بالراوتر بكابل أو Wi-Fi، وبعدها اضغط «تشغيل الاتصال من جديد».',
      fix: 'restart', detail
    }
  }
  if (!lan?.reachable) {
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

const fixForStep = (step: string): ConnectionFix => {
  switch (step) {
    case 'address': return 'reinstall'
    case 'shop': return 'reinstall'
    case 'key': return 'reinstall'
    case 'database': return 'open-main'
    case 'port': return 'open-main'
    case 'timeout': return 'open-main'
    default: return 'rediscover'
  }
}

const testSubDevice = async (device: InstallerDevice | null): Promise<ConnectionTest> => {
  const diagnosis = await diagnoseMainConnection(device)
  const shown = diagnosis.ok
    ? diagnosis.tried[diagnosis.tried.length - 1]
    : diagnosis.tried[0]
  const steps: ConnectionStep[] = diagnosis.step === 'address'
    ? [step('host', false, 'مفيش عنوان للجهاز الرئيسي على الجهاز ده')]
    : [
        step('host', Boolean(shown?.hostOk), shown?.hostOk ? 'الجهاز الرئيسي معروف على الشبكة' : 'مش لاقي الجهاز الرئيسي بالاسم ده'),
        step('port', shown?.tcp === 'open', shown?.tcp === 'open' ? 'باب الاتصال مفتوح' : 'باب الاتصال مقفول'),
        step('gateway', shown?.gateway === 'ok', shown?.gateway === 'ok' ? 'برنامج الكاشير بيرد' : 'مفيش رد من برنامج الكاشير'),
        step('key', shown?.key === 'accepted', shown?.key === 'accepted' ? 'مفتاح الدخول مقبول' : 'مفتاح الدخول مش مقبول'),
        step('database', shown?.database === 'up', shown?.database === 'up' ? 'قاعدة البيانات شغالة' : 'قاعدة البيانات مش شغالة')
      ]

  if (diagnosis.ok) {
    return { ok: true, device: 'sub', target: diagnosis.url, steps, title: diagnosis.title, advice: '', fix: '', detail: diagnosis.detail }
  }
  return {
    ok: false,
    device: 'sub',
    target: diagnosis.url || shown?.url || '',
    steps,
    title: diagnosis.title,
    advice: diagnosis.advice,
    fix: fixForStep(diagnosis.step),
    detail: diagnosis.detail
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

// «دوّر على الجهاز الرئيسي»: بيعيد البحث بالكود وبالكاش وبمسح الشبكة، وبيقول السبب لو مالقاش.
export const rediscoverMain = async (device: InstallerDevice | null) => {
  const before = readCachedServer()?.url || ''
  const diagnosis = await diagnoseMainConnection(device)
  return {
    ok: diagnosis.ok,
    url: diagnosis.url,
    key: diagnosis.key || String(device?.key || readCachedServer()?.key || ''),
    source: diagnosis.source,
    changed: diagnosis.ok && diagnosis.url !== before,
    detail: diagnosis.detail,
    title: diagnosis.title,
    advice: diagnosis.advice
  }
}

// شاشة الدخول على الفرع بتسأل: إيه اللي حاصل بالظبط؟ نفس التشخيص اللي في اختبار الاتصال،
// عشان الرسالة اللي الكاشير بيشوفها على شاشة الدخول تقول المرحلة اللي وقفت.
export type MainConnectionStatus = {
  ok: boolean
  url: string
  key: string
  title: string
  advice: string
  step: MainConnectionStep
  detail: string
}

export const mainConnectionStatus = async (device: InstallerDevice | null, managed: boolean): Promise<MainConnectionStatus> => {
  // الشاشة اللي بيسأل منها الكاشير عمرها ما تشوف رسالة عامة: لو التشخيص نفسه وقع،
  // بنقول إن الفحص هو اللي ماقدش يكمل، مش «تأكد من الاتصال بقاعدة البيانات».
  try {
    if (managed) {
      const test = await testMainDevice()
      return { ok: test.ok, url: '', key: '', title: test.title, advice: test.advice, step: test.ok ? 'ok' : 'database', detail: test.detail }
    }
    // مهلة أقصر من اختبار الاتصال: ده بيشتغل والشاشة بتستنى، ومهلة طويلة بتخلي الكاشير
    // قاعد قدام «جارٍ التحميل» من غير سبب. المسح بيجرّب باقي الشبكة بعد كده.
    const diagnosis = await diagnoseMainConnection(device, { timeoutMs: 2000 })
    return { ok: diagnosis.ok, url: diagnosis.url, key: diagnosis.key, title: diagnosis.title, advice: diagnosis.advice, step: diagnosis.step, detail: diagnosis.detail }
  } catch (error) {
    return {
      ok: false,
      url: '',
      key: '',
      title: 'مش قادر أفحص الاتصال بالجهاز الرئيسي دلوقتي',
      advice: 'اضغط «دوّر على الجهاز الرئيسي». لو المشكلة فضلت، اقفل البرنامج وافتحه تاني.',
      step: 'address',
      detail: error instanceof Error ? error.message : String(error)
    }
  }
}

// قبل ما نافذة الفرع تفتح: بندوّر على عنوان الرئيسي بحد أقصى للمهلة، عشان أول طلب
// من الواجهة يطلع على عنوان شغال بدل ما يخرج على اسم الجهاز ويفشل ويطلّع خطأ للكاشير.
// لو المهلة خلصت بنكمّل عادي: البحث بيكمّل في الخلفية والنافذة بتفتح زي ما هي.
export const resolveMainBeforeWindow = async (
  device: InstallerDevice | null,
  timeoutMs = 5000,
  onLate?: (result: Awaited<ReturnType<typeof rediscoverMain>>) => void
) => {
  const work = rediscoverMain(device)
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs) })
  try {
    const result = await Promise.race([work, timeout])
    if (result) return result
    // الشبكة بطيئة: النافذة بتفتح، ولو البحث لقى العنوان بعد كده بنقول للشاشات عليه.
    void work.then(found => { if (found?.ok) onLate?.(found) }).catch(() => { /* التشخيص نفسه بيمسك أخطاءه */ })
    return { ok: false, url: '', key: '', source: 'none', changed: false, detail: 'startup timeout', title: '', advice: '' }
  } catch (error) {
    return { ok: false, url: '', key: '', source: 'none', changed: false, detail: String(error), title: '', advice: '' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
