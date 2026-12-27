// اشتراك شهري لكل نسخة: كود موقّع بـ HMAC-SHA256 بيتحقق منه الجهاز من غير إنترنت.
//
// شكل الكود (v1) زي ما اتفق عليه مع اللوحة:
//   EGS1-<كود الفرع>-<YYYYMMDD>-<أول 16 حرف hex من HMAC-SHA256>
// والتوقيع بيتحسب على النص:  EGS1|كود الفرع|YYYYMMDD
//
// السر واحد عند البائع (على السيرفر) وجوه البرنامج. الحد الحقيقي: اللي يستخرج السر من النسخة
// المثبتة يقدر يصنع أكواد لأي فرع، واللي يعدّل البرنامج نفسه يقدر يتخطى التحقق. الحمايتين دول
// مش بيتحلوا بكود أطول، بيتحلوا بس بسؤال السيرفر (شوف تقرير الجولة).
//
// التاريخ في الكود هو آخر يوم صلاحية، وبيتقفل آخر اليوم بتوقيت القاهرة.

export const LICENSE_VERSION = 'EGS1'
// السر المشترك بييجي من بيئة البناء بس: VITE_EGSOFT_LICENSE_SECRET.
// مفيش أي قيمة احتياطية في المستودع: المستودع ده عام، وأي سر مكتوب فيه بيبقى سر علني.
// لو النسخة اتبنت من غير السر، التحقق بيرفض كل الأكواد ويقول كده بصراحة - ما بيقبلش أي حاجة بالغلط.
const buildSecret = (() => {
  try { return String((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_EGSOFT_LICENSE_SECRET || '').trim() } catch { return '' }
})()
export const LICENSE_SECRET = buildSecret
export const licenseCanVerify = () => LICENSE_SECRET.length >= 16

// مفتاح الحسم الوحيد: 'off' مفيش أي منع خالص، 'warn' تنبيه بس، 'block' منع الشاشات.
// لحد ما صاحب المحل يختار اللي يحصل بعد انتهاء الشهر، القيمة 'off' ومفيش أي حاجة بتتمنع.
const ENFORCEMENT: 'off' | 'warn' | 'block' = 'off'
export const LICENSE_ENFORCEMENT = ENFORCEMENT
export const licenseEnforcement = (): 'off' | 'warn' | 'block' => ENFORCEMENT

const STORAGE_KEY = 'egsoft.license'
const CLOCK_KEY = 'egsoft.license.lastSeenAt'
const SIG_LENGTH = 16
const DATE_LENGTH = 8
const WARN_DAYS = 7

export type LicenseEntry = { code: string; branchCode: string; expiresAt: string; appliedAt: string }
export type LicenseStore = { current: LicenseEntry | null; previous: LicenseEntry | null }
export type LicenseStatus = 'none' | 'active' | 'expiring' | 'expired'
export type LicenseState = { status: LicenseStatus; expiresAt: string; daysLeft: number; branchCode: string; code: string; label: string }

const encoder = new TextEncoder()
const normalize = (value: string) => String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '')

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()

// التوقيع = أول 16 حرف hex من HMAC-SHA256، زي العقد.
const hmac = async (message: string) => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(LICENSE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(message))).slice(0, SIG_LENGTH)
}

// مقارنة ثابتة الوقت: ما بنقفش عند أول حرف غلط.
const sameSignature = (left: string, right: string) => {
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return diff === 0
}

// إزاحة القاهرة وقت اللحظة نفسها، عشان نهاية اليوم تبقى مضبوطة في التوقيت الصيفي وبعده.
const cairoOffsetMs = (at: Date) => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'longOffset' }).formatToParts(at)
    const zone = parts.find(part => part.type === 'timeZoneName')?.value || ''
    const match = /GMT([+-])(\d{2}):(\d{2})/.exec(zone)
    if (!match) return 2 * 3600000
    return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 3600000 + Number(match[3]) * 60000)
  } catch { return 2 * 3600000 }
}

// آخر لحظة في اليوم المكتوب في الكود، بتوقيت القاهرة.
const endOfDay = (day: string) => {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(4, 6))
  const date = Number(day.slice(6, 8))
  if (!year || !month || !date) return null
  const nextMidnightUtc = Date.UTC(year, month - 1, date + 1)
  if (!Number.isFinite(nextMidnightUtc)) return null
  return new Date(nextMidnightUtc - cairoOffsetMs(new Date(nextMidnightUtc)) - 1)
}

// ساعة الجهاز: بنسجّل أقصى وقت شفناه، ولو الساعة رجعت لورا بنكمل من الوقت الأعلى.
// يعني رجوع ساعة الجهاز ما بيمدّدش اشتراك خلص، ولا بيرجّع اشتراك منتهي.
const effectiveNow = () => {
  const now = Date.now()
  let lastSeen = 0
  try { lastSeen = Number(window.localStorage.getItem(CLOCK_KEY) || 0) || 0 } catch { /* مش مقروء */ }
  const effective = Math.max(now, lastSeen)
  if (effective > lastSeen) { try { window.localStorage.setItem(CLOCK_KEY, String(effective)) } catch { /* مساحة ممتلئة */ } }
  return effective
}

const readStore = (): LicenseStore => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { current: null, previous: null }
    const parsed = JSON.parse(raw) as Partial<LicenseStore>
    const clean = (entry: Partial<LicenseEntry> | null | undefined): LicenseEntry | null => entry && entry.expiresAt && entry.branchCode
      ? { code: String(entry.code || ''), branchCode: String(entry.branchCode), expiresAt: String(entry.expiresAt), appliedAt: String(entry.appliedAt || '') }
      : null
    return { current: clean(parsed.current), previous: clean(parsed.previous) }
  } catch { return { current: null, previous: null } }
}

const writeStore = (store: LicenseStore) => {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store)) } catch { /* مساحة ممتلئة */ }
}

// أطول صلاحية محفوظة: الكود القديم بيتحفظ، فكود بالغلط لشهر فات ما بيقصّرش الاشتراك.
const activeExpiry = (store: LicenseStore) => {
  const times = [store.current?.expiresAt, store.previous?.expiresAt]
    .map(value => (value ? new Date(value).getTime() : 0))
    .filter(value => Number.isFinite(value) && value > 0)
  return times.length ? Math.max(...times) : 0
}

export const readLicense = () => readStore()

export const licenseState = (branchCode = ''): LicenseState => {
  const store = readStore()
  const ownBranch = normalize(branchCode || store.current?.branchCode || '')
  const expiry = activeExpiry(store)
  const entry = store.current
  if (!entry || !expiry) return { status: 'none', expiresAt: '', daysLeft: 0, branchCode: ownBranch, code: '', label: 'مفيش اشتراك مفعّل على الجهاز ده' }
  if (ownBranch && normalize(entry.branchCode) !== ownBranch) {
    return { status: 'none', expiresAt: '', daysLeft: 0, branchCode: ownBranch, code: '', label: 'الاشتراك المحفوظ لفرع تاني' }
  }
  const daysLeft = Math.ceil((expiry - effectiveNow()) / 86400000)
  const dateText = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(expiry))
  if (daysLeft <= 0) return { status: 'expired', expiresAt: new Date(expiry).toISOString(), daysLeft: 0, branchCode: entry.branchCode, code: entry.code, label: 'الاشتراك خلص في ' + dateText }
  if (daysLeft <= WARN_DAYS) return { status: 'expiring', expiresAt: new Date(expiry).toISOString(), daysLeft, branchCode: entry.branchCode, code: entry.code, label: 'الاشتراك بينتهي بعد ' + daysLeft + ' يوم (' + dateText + ')' }
  return { status: 'active', expiresAt: new Date(expiry).toISOString(), daysLeft, branchCode: entry.branchCode, code: entry.code, label: 'الاشتراك ساري لحد ' + dateText }
}

// هل الحالة دي بتمنع الشاشات؟ بيتحدد بالمفتاح اللي فوق، والقيمة الحالية 'off' يعني مفيش منع.
export const licenseBlocks = (state: LicenseState) => licenseEnforcement() === 'block' && (state.status === 'none' || state.status === 'expired')
export const licenseWarns = (state: LicenseState) => licenseEnforcement() !== 'off' && state.status !== 'active'

export type LicenseCheck = { ok: boolean; message: string; expiresAt?: string; branchCode?: string }

// التحقق بالترتيب: الشكل، وبعدها الفرع، وبعدها التوقيع، وبعدها التاريخ.
// الكود ممكن ييجي بشرطات (زي ما بيتولد) أو من غيرها (لو حد نشره في رسالة اتشالت منها الشرطات)،
// وكود الفرع نفسه فيه شرطة، فبنفصل من الآخر: التوقيع آخر حاجة، والتاريخ قبله، والباقي كود الفرع.
const splitCode = (code: string): { signature: string; day: string; branches: string[] } | null => {
  const raw = String(code || '').toUpperCase().replace(/[\s\u200e\u200f]+/g, '')
  if (!raw) return null
  if (raw.includes('-')) {
    const parts = raw.split('-').filter(Boolean)
    if (parts[0] !== LICENSE_VERSION || parts.length < 4) return null
    const signature = parts[parts.length - 1]
    const day = parts[parts.length - 2]
    const branch = parts.slice(1, parts.length - 2).join('-')
    return { signature, day, branches: [branch, normalize(branch)] }
  }
  const compact = normalize(raw)
  if (!compact.startsWith(LICENSE_VERSION)) return null
  const body = compact.slice(LICENSE_VERSION.length)
  if (body.length <= SIG_LENGTH + DATE_LENGTH) return null
  const signature = body.slice(-SIG_LENGTH)
  const day = body.slice(-(SIG_LENGTH + DATE_LENGTH), -SIG_LENGTH)
  const branch = body.slice(0, body.length - SIG_LENGTH - DATE_LENGTH)
  return { signature, day, branches: [branch] }
}

export const verifyLicenseCode = async (code: string, branchCode: string): Promise<LicenseCheck> => {
  const raw = String(code || '').trim()
  // نسخة مبنية من غير السر ما بتحققش من أي كود، وبتقول السبب. الرفض هو التصرف الآمن هنا.
  if (!licenseCanVerify()) return { ok: false, message: 'النسخة دي اتبنت من غير مفتاح التحقق، فمش قادرة تتأكد من الأكواد. اتصل بصاحب البرنامج.' }
  if (!raw) return { ok: false, message: 'اكتب كود الاشتراك الأول.' }
  if (!String(branchCode || '').trim()) return { ok: false, message: 'الفرع لسه مش متسجل على الجهاز، سجّله الأول وبعدها فعّل الاشتراك.' }
  const parsed = splitCode(raw)
  if (!parsed) return { ok: false, message: 'الكود مش مفهوم. لازم يبدأ بـ EGS1 ويكون فيه التاريخ والتوقيع.' }
  const { signature, day, branches } = parsed
  if (!/^\d{8}$/.test(day)) return { ok: false, message: 'تاريخ الكود مش مفهوم. راجع إنك نسخته كامل.' }
  if (!/^[0-9A-F]{16}$/.test(signature)) return { ok: false, message: 'توقيع الكود مش كامل. اتأكد إنك نسخته كله.' }
  const expires = endOfDay(day)
  if (!expires) return { ok: false, message: 'تاريخ الكود مش صحيح.' }
  const own = normalize(branchCode)
  // الفرع اللي في الكود لازم يطابق فرع الجهاز (بالشكلين: بشرطات ومن غيرها).
  const branchForms = [...new Set(branches.filter(Boolean))]
  if (!branchForms.some(candidate => normalize(candidate) === own)) return { ok: false, message: 'الكود ده لفرع تاني، مش للفرع المسجل على الجهاز.' }
  // التوقيع بيتحسب على كود الفرع زي ما التطبيق شايله كمان، عشان الكود يشتغل لو الشرطات
  // اتشالت في الرسالة. ده مش بيفتح باب لفرع تاني: الفرع فوق لازم يطابق الأول.
  const signingForms = [...new Set([...branchForms, String(branchCode).trim().toUpperCase()])]
  const expected = await Promise.all(signingForms.map(candidate => hmac(LICENSE_VERSION + '|' + candidate + '|' + day)))
  if (!expected.some(candidate => sameSignature(candidate, signature))) {
    return { ok: false, message: 'الكود مش صحيح. راجع إنك نسخته كامل زي ما هو.' }
  }
  if (effectiveNow() > expires.getTime()) return { ok: false, message: 'الكود ده صلاحيته خلصت في ' + day + '. لازم كود الشهر الجديد.', expiresAt: expires.toISOString(), branchCode: branchForms[0] }
  return { ok: true, message: '', expiresAt: expires.toISOString(), branchCode: branchForms[0] }
}

export const applyLicenseCode = async (code: string, branchCode: string): Promise<{ ok: boolean; message: string; state: LicenseState }> => {
  const check = await verifyLicenseCode(code, branchCode)
  if (!check.ok) return { ok: false, message: check.message, state: licenseState(branchCode) }
  const store = readStore()
  const entry: LicenseEntry = {
    code: String(code || '').trim(),
    branchCode: String(branchCode).trim().toUpperCase(),
    expiresAt: String(check.expiresAt),
    appliedAt: new Date().toISOString(),
  }
  const next: LicenseStore = { current: entry, previous: store.current }
  writeStore(next)
  const state = licenseState(branchCode)
  const shortened = new Date(entry.expiresAt).getTime() < activeExpiry({ current: store.current, previous: store.previous })
  return {
    ok: true,
    message: shortened
      ? 'الكود ده أقدم من الاشتراك الحالي، فما قصّرش الاشتراك: الصلاحية زي ما هي.'
      : 'تم تفعيل الاشتراك. ' + state.label,
    state,
  }
}
