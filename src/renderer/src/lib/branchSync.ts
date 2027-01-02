import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { cairoDate } from './businessDay'
import { isMainDevice } from './deviceRole'
import { isOwnerAccountSignedIn } from './ownerAccount'
import { newBranchCode } from './branchCode'
import { NEW_RESTAURANT_RPC, newRestaurantRequest, readNewRestaurantResponse } from './restaurantSignup'
import { PASSWORD_RESETS_RPC, passwordResetsRequest, readPasswordResets, type PasswordResetRequest } from './passwordResets'
import { normalizeServerUrl } from './serverUrl'
import { configureLiveSignals, onLiveSignal, sendLiveSignal } from './liveSignals'
import { drawerHasData, drawerPayload, readDrawer } from './cashDrawer'
import { readSharedLink, writeSharedLink } from './sharedLinks'

// رفع بيانات الفرع للوحة المالك على مشروع Supabase المستضاف.
// العقد كله متجمّع في المكانين اللي تحت: rpc() للاتصال، و buildHourPayload/toContractPayload لشكل البيانات.
// قواعد ثابتة: مفيش مفتاح service في التطبيق، والتطبيق ما بيقراش جداول مستضافة مباشرة (RPC بس)،
// وفشل الرفع ما بيوقفش الكاشير أبدًا.

export const SYNC_DEFAULTS = {
  // عنوان مشروع اللوحة والمفتاح المنشور، بيتحطوا وقت البناء فصاحب المحل ما بيكتبش أي حاجة تقنية.
  // المفتاح المنشور مش سر (هو نفسه اللي الموقع بيشيله)، والأمان كله على سياسات الحماية على المشروع.
  url: 'https://xwvkjeplbxwmgecxzhaj.supabase.co',
  key: 'sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x',
}

// كود المحل بتاع صاحب اللوحة، محفوظ كافتراضي عشان أول تثبيت على جهاز من محله يبقى متوجّه ليه من غير كتابة.
export const DEFAULT_SHOP_CODE = 'EE0819800E'

export type SyncConfig = {
  shopCode: string
  // كود التنصيب اللي الموقع بيديه لصاحب المحل لما يضيف الفرع. اختياري: بيتحفظ على الجهاز
  // وبيتبعت مع التسجيل بس لو اتكتب، والفرع اللي ما بيطلبهوش بيتسجل بكود المحل زي الأول.
  installCode: string
  branchName: string
  currency: string
  branchCode: string
  serverBranchCode: string
  branchId: string
  ingestKey: string
  // اسم مستخدم حساب المالك على الموقع (الإيميل أو اسم المستخدم اللي بيدخل بيه). مش سر،
  // فبيتحفظ مع كود الفرع على الجهاز زي ما هو، وبيتبعت مع التسجيل ومع كل رفع عشان الموقع
  // يربط الفرع بالحساب الصح. كلمة السر مالهاش أي نسخة على الجهاز.
  ownerUsername: string
  // اسم الفرع زي ما هيظهر على موقع المالك. المثبّت بيسأل عن اسم الفرع، والخانة دي بتصحّحه
  // لو صاحب المحل عايز اسم تاني على الموقع. فاضية معناها إننا نستخدم اسم المثبّت.
  siteBranchName: string
  // الفرع ده بيتضاف على حساب مالك موجود على الموقع (صح) ولا هو أول فرع والحساب هيتعمل (غلط).
  ownerAccountExists: boolean
  timezone: string
  urlOverride: string
  keyOverride: string
  // صفحة منيو الفرع على الموقع: السلاج والعنوان بييجوا من اللوحة (وقت التسجيل ومع كل سؤال تحديث).
  // البرنامج ما بيكوّنش العنوان بنفسه أبدًا.
  menuSlug: string
  menuUrl: string
  // رابط صفحة الشكوى بتاعة الفرع ده: بييجي من اللوحة (زي رابط المنيو)، وهو اللي بيتطبع
  // في كود QR على الفاتورة. البرنامج ما بيكوّنش الرابط بنفسه أبدًا.
  complaintUrl: string
}

export type SyncState = {
  lastSuccessAt: string
  lastAttemptAt: string
  lastError: string
  lastStatus: 'ok' | 'failed' | 'offline' | 'idle' | 'unregistered' | 'foreign'
  lastBucket: string
  registeredAt: string
  firstSuccessAt: string
  firstSuccessBranch: string
  passwordSetAt: string
  // اسم المستخدم اللي الموقع قبله مع تسجيل الفرع. بنقارنه باللي في الإعدادات عشان الشاشة
  // تعرف تقول «متسجل» ولا «هيتبعت مع الرفع الجاي» بدل ما تدّعي حاجة مش متأكدين منها.
  ownerUsernameSent: string
}

const CONFIG_KEY = 'egsoft.sync.config'
// كود المطعم اللي الموقع رجّعه وقت تسجيل أول مطعم: بيتحفظ لحد ما صاحب المحل يأكده على الشاشة.
const SHOP_CODE_NOTICE_KEY = 'egsoft.sync.shopCodeNotice'
const STATE_KEY = 'egsoft.sync.state'
const MINUTE = 60 * 1000
// رفع الساعة الحالية كل 10 دقايق بدل ربع ساعة: نفس الصف بيتحدّث (upsert على
// branch_id + الساعة)، فمفيش صفوف جديدة بتتضاف، واللوحة بتشوف الرقم أحدث.
const REPOST_EVERY = 10 * MINUTE
const MIN_GAP = 60 * 1000
const REQUEST_POLL = 60 * 1000

const readJson = <T,>(key: string): T | null => {
  try { const raw = window.localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}
const writeJson = (key: string, value: unknown) => { try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* مساحة ممتلئة */ } }

// كود المطعم اللي لسه ما اتأكدش على الشاشة. null معناها مفيش كود جديد.
export type ShopCodeNotice = { code: string; restaurant: string; at: string }

export const pendingShopCodeNotice = (): ShopCodeNotice | null => {
  const saved = readJson<ShopCodeNotice>(SHOP_CODE_NOTICE_KEY)
  return saved && String(saved.code || '').trim() ? saved : null
}

export const acknowledgeShopCodeNotice = () => {
  try { window.localStorage.removeItem(SHOP_CODE_NOTICE_KEY) } catch { /* مساحة ممتلئة */ }
}

// هوية الجهاز: كود الفرع بيتولد مرة واحدة عند أول تشغيل وبيتخزن في ملف جوه مجلد بيانات البرنامج
// (عن طريق الـmain)، ومعه نسخة في إعدادات الجهاز. إعادة التثبيت فوق نفس الجهاز بتحتفظ بالكود،
// والتثبيت على جهاز تاني بياخد كود جديد. بعد التسجيل الكود ثابت ومش بيتغيّر.
const IDENTITY_KEY = 'egsoft.identity'

type Identity = { deviceId: string; branchCode: string; createdAt: string }


const readIdentity = async (): Promise<{ identity: Identity | null; machineId: string }> => {
  const bridge = window.egsoft
  if (bridge?.identityRead) {
    try {
      const result = await bridge.identityRead()
      return { identity: result?.ok && result.identity?.branchCode ? (result.identity as Identity) : null, machineId: String(result?.machineId || '') }
    } catch { /* الملف مش مقروء: بنكمل بالنسخة المحلية */ }
  }
  const local = readJson<Identity>(IDENTITY_KEY)
  return { identity: local && local.branchCode ? local : null, machineId: '' }
}

const writeIdentity = async (identity: Identity) => {
  writeJson(IDENTITY_KEY, identity)
  const bridge = window.egsoft
  if (bridge?.identityWrite) {
    try { await bridge.identityWrite({ deviceId: identity.deviceId, branchCode: identity.branchCode }) } catch { /* الملف هيتكتب في المحاولة الجاية */ }
  }
}

// بيتأكد إن للجهاز كود فرع ثابت، وبيولّد واحد لو مفيش. بيرجع الإعدادات بعد التثبيت.
export const ensureBranchIdentity = async (): Promise<SyncConfig> => {
  const config = readSyncConfig()
  const { identity: existing, machineId } = await readIdentity()
  if (config.branchCode) {
    // الإعدادات فيها كود بالفعل: بنثبته في ملف الهوية لو الملف فاضي (مش بنغيّر كود موجود).
    if (!existing) await writeIdentity({ deviceId: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), branchCode: config.branchCode, createdAt: new Date().toISOString() })
    return config
  }
  // لو مش قادرين نقرا بصمة الجهاز، بنكمل بالجزء العشوائي لوحده بدل ما نفشل الإعداد.
  // الرقم اللي الكود بيتولد منه: رقم الجهاز نفسه، ومش بيتغيّر بعد كده.
  const deviceId = existing?.deviceId || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()))
  const branchCode = existing?.branchCode || newBranchCode(deviceId, machineId)
  const identity: Identity = { deviceId, branchCode, createdAt: existing?.createdAt || new Date().toISOString() }
  await writeIdentity(identity)
  const next = { ...config, branchCode }
  saveSyncConfig(next)
  return next
}

// بعد التسجيل: كود المحل وكود الفرع ثابتين ومش بيتغيروا من الشاشة.
export const syncRegistered = (config = readSyncConfig()) => Boolean(config.branchId && config.ingestKey)

export const readSyncConfig = (): SyncConfig => {
  const saved = readJson<Partial<SyncConfig>>(CONFIG_KEY) || {}
  // اسم الفرع وعملته بييجوا من المثبّت: الجهاز الرئيسي بيتسأل عنهم وقت التثبيت، والفرعي بياخدهم
  // من كود الاتصال. البرنامج ما بيسألش عنهم تاني، وأي قيمة قديمة على الجهاز بتتبدّل.
  const installed = typeof window === 'undefined' ? null : window.egsoft?.installerDevice
  // كود المحل وكود الفرع على الجهاز الفرعي: الاتنين بتوع الجهاز الرئيسي اللي الفرع متصل بيه
  // (بيوصلوا من /gateway/announce)، مش كود محل من المثبّت ولا كود فرع ولّده الفرع لنفسه.
  // الفرع ما بيسجّلش ولا بيرفع، فالكودين مالهمش لازمة غير إنهم يقولوا نفس اللي الموقع
  // والرئيسي بيقولوه: فرع واحد، كود محل واحد، وكود فرع واحد مهما كان فيه كام جهاز.
  const mainShopCode = isMainDevice() ? '' : readMainShopCode()
  const mainBranchCode = isMainDevice() ? '' : readMainBranchCode()
  return {
    shopCode: String(mainShopCode || saved.shopCode || installed?.restaurantCode || DEFAULT_SHOP_CODE).trim(),
    installCode: String(saved.installCode || '').trim().toUpperCase(),
    branchName: String(installed?.branchName || saved.branchName || '').trim(),
    currency: String(installed?.currency || saved.currency || 'EGP').trim(),
    branchCode: String(mainBranchCode || saved.branchCode || '').trim(),
    serverBranchCode: String(saved.serverBranchCode || '').trim(),
    branchId: String(saved.branchId || '').trim(),
    ingestKey: String(saved.ingestKey || '').trim(),
    ownerUsername: String(saved.ownerUsername || '').trim(),
    siteBranchName: String(saved.siteBranchName || '').trim(),
    ownerAccountExists: saved.ownerAccountExists === true,
    timezone: String(saved.timezone || 'Africa/Cairo'),
    urlOverride: String(saved.urlOverride || '').trim(),
    keyOverride: String(saved.keyOverride || '').trim(),
    menuSlug: String(saved.menuSlug || '').trim(),
    menuUrl: String(saved.menuUrl || '').trim(),
    complaintUrl: String(saved.complaintUrl || '').trim(),
  }
}

export const saveSyncConfig = (config: SyncConfig) => {
  writeJson(CONFIG_KEY, { ...config, shopCode: config.shopCode.trim(), branchCode: config.branchCode.trim(), ownerUsername: String(config.ownerUsername || '').trim(), siteBranchName: String(config.siteBranchName || '').trim() })
}

// ---- أكواد المحل والفرع بين الجهازين
// الرئيسي هو الوحيد اللي بيسجّل على الموقع، فهو الوحيد اللي معاه كود المحل اللي الموقع عارفه
// وكود الفرع اللي الفرع اتسجل بيه. الفرع بياخد الاتنين منه على الشبكة (نفس البوابة اللي الفرع
// بيقرا منها كل حاجة) وبيحتفظ بيهم هنا، فمافيش فرع بكودين ولا محل بكودين.
// مفتاح الرفع ورقم الفرع ما بيعدّوش على الشبكة أبدًا: الفرع ما بيرفعش ولا بيسجّل.
const MAIN_SHOP_CODE_KEY = 'egsoft.sync.mainShopCode'
const MAIN_BRANCH_CODE_KEY = 'egsoft.sync.mainBranchCode'
const SHOP_CODE = /^[A-Z0-9-]{4,32}$/

const readStoredCode = (key: string): string => {
  try { return String(window.localStorage.getItem(key) || '').trim().toUpperCase() } catch { return '' }
}

export const readMainShopCode = (): string => readStoredCode(MAIN_SHOP_CODE_KEY)
// كود الفرع اللي الرئيسي نشره. فاضي معناها إن الفرع لسه ما سمعش من الرئيسي، وبيفضل على كوده.
export const readMainBranchCode = (): string => readStoredCode(MAIN_BRANCH_CODE_KEY)

// عنوان الجهاز الرئيسي اللي الفرع متصل بيه: نفس العنوان اللي قاعدة البيانات اتبنت عليه،
// ولو البرنامج لقى الرئيسي على عنوان جديد فده هو اللي مكتوب هنا.
export const mainGatewayUrl = () => {
  if (typeof window === 'undefined') return ''
  const installed = window.egsoft?.installerDevice
  const savedUrl = String(window.localStorage.getItem('egsoft.server.url') || '')
  return normalizeServerUrl(savedUrl || installed?.url || '')
}

// الفرع بيسأل الرئيسي عن كود المحل وكود الفرع مع بعض. لو الرئيسي مش سامع دلوقتي، الفرع بيفضل
// على اللي معاه والمحاولة بتتكرر في التشغيل الجاي. الرئيسي بيرجع كوده هو من غير أي طلب.
export const syncCodesFromMain = async (): Promise<{ shopCode: string; branchCode: string }> => {
  if (typeof window === 'undefined' || isMainDevice()) return { shopCode: readSyncConfig().shopCode, branchCode: readSyncConfig().branchCode }
  const base = mainGatewayUrl()
  if (!base) return { shopCode: readSyncConfig().shopCode, branchCode: readSyncConfig().branchCode }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(base + '/gateway/announce', { signal: controller.signal })
    if (response.ok) {
      const body = await response.json() as { shopCode?: string; branchCode?: string }
      const shopCode = String(body?.shopCode || '').trim().toUpperCase()
      const branchCode = String(body?.branchCode || '').trim().toUpperCase()
      if (SHOP_CODE.test(shopCode) && shopCode !== readMainShopCode()) {
        try { window.localStorage.setItem(MAIN_SHOP_CODE_KEY, shopCode) } catch { /* مساحة ممتلئة */ }
      }
      // كود الفرع بيتاخد بس لو الرئيسي باعت واحد مفهوم: الرئيسي اللي لسه على نسخة قديمة
      // ما بيبعتش كود فرع، والفرع بيفضل على كوده هو بدل ما يفضل من غير كود.
      if (SHOP_CODE.test(branchCode) && branchCode !== readMainBranchCode()) {
        try { window.localStorage.setItem(MAIN_BRANCH_CODE_KEY, branchCode) } catch { /* مساحة ممتلئة */ }
      }
    }
  } catch { /* الرئيسي مش سامع: بنكمل باللي معانا */ } finally { window.clearTimeout(timer) }
  return { shopCode: readSyncConfig().shopCode, branchCode: readSyncConfig().branchCode }
}

// رابط صفحة المنيو: الرئيسي هو اللي بيجيبه من اللوحة، فبينشره في مجلد البوابة عشان أي
// جهاز فرعي يطبعه من غير مفتاح رفع ولا طلب للموقع (نفس طريق أكواد الطاولات).
export const publishMenuLink = (config = readSyncConfig()) => {
  if (typeof window === 'undefined' || !isMainDevice()) return
  const url = String(config.menuUrl || '').trim()
  const complaint = String(config.complaintUrl || '').trim()
  // رابط الشكوى لوحده كفاية للنشر: الفاتورة على الفرع محتاجة كود الشكوى حتى لو
  // المنيو لسه مالوش رابط.
  if (!/^https?:\/\//i.test(url) && !/^https?:\/\//i.test(complaint)) return
  // رابط الشكوى بيطلع مع نفس الملف: الجهاز الفرعي مالوش مفتاح رفع، فبياخد الرابط من
  // الرئيسي زي رابط المنيو بالظبط — من غير كده الفاتورة بتطبع على الفرعي من غير كود QR.
  void window.egsoft?.menuLinkPublish?.({
    url,
    slug: String(config.menuSlug || '').trim(),
    complaintUrl: String(config.complaintUrl || '').trim(),
  })
}

// الجهاز الفرعي بياخد الرابط من الرئيسي على الشبكة. فشل الطلب معناه إن الرئيسي لسه
// ما نشرهوش، وده بيظهر على الشاشة كسبب مفهوم مش كزرار مقفول من غير تفسير.
export const fetchMenuLinkFromMain = async (): Promise<{ url: string; slug: string; complaintUrl: string }> => {
  const empty = { url: '', slug: '', complaintUrl: '' }
  if (typeof window === 'undefined') return empty
  const base = mainGatewayUrl()
  if (!base) return empty
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(base + '/gateway/menu-link', { signal: controller.signal })
    if (!response.ok) return empty
    const body = await response.json() as { url?: string; slug?: string; complaintUrl?: string }
    const complaintUrl = String(body?.complaintUrl || '').trim()
    const url = String(body?.url || '').trim()
    if (!/^https?:\/\//i.test(url)) return { url: '', slug: '', complaintUrl: /^https?:\/\//i.test(complaintUrl) ? complaintUrl : '' }
    return { url, slug: String(body?.slug || '').trim(), complaintUrl: /^https?:\/\//i.test(complaintUrl) ? complaintUrl : '' }
  } catch { return empty } finally { window.clearTimeout(timer) }
}

// الرئيسي بينشر الكودين: بيتحفظوا في مجلد البوابة، والبوابة بترجّعهم في /gateway/announce للفرع.
export const publishCodes = (config = readSyncConfig()) => {
  if (typeof window === 'undefined' || !isMainDevice()) return
  const shopCode = String(config.shopCode || '').trim().toUpperCase()
  if (!SHOP_CODE.test(shopCode)) return
  const branchCode = String(config.branchCode || '').trim().toUpperCase()
  void window.egsoft?.publishCodes?.({ shopCode, branchCode: SHOP_CODE.test(branchCode) ? branchCode : '' })
}

// اسم مستخدم حساب المالك: بيتحقق منه هنا عشان الشاشة والعملية الرئيسية يتفقوا على نفس القواعد.
// مش سر ومفيش أي تشفير ليه، بس لازم يبقى اسم واحد مفهوم عشان الموقع يربط الفرعين بحساب واحد.
export const ownerUsernameProblem = (username: string): string => {
  const value = String(username || '').trim()
  if (!value) return 'اكتب اسم المستخدم اللي بتدخل بيه على موقع المالك (الإيميل أو اسم المستخدم).'
  if (/\s/.test(value)) return 'اسم المستخدم من غير مسافات.'
  if (value.length < 3) return 'اسم المستخدم قصير جدًا.'
  if (value.length > 120) return 'اسم المستخدم طويل جدًا.'
  return ''
}

// كود الفرع اللي بيتكتب في الشاشة قبل التسجيل: بيتحفظ في الإعدادات وفي ملف الهوية مع بعض،
// عشان النسخة اللي على الجهاز تفضل بتقول نفس الكود بعد أي تصحيح.
export const saveBranchCode = async (code: string): Promise<SyncConfig> => {
  const next = { ...readSyncConfig(), branchCode: String(code || '').trim().toUpperCase() }
  saveSyncConfig(next)
  if (next.branchCode) {
    const { identity } = await readIdentity()
    await writeIdentity({ deviceId: identity?.deviceId || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), branchCode: next.branchCode, createdAt: identity?.createdAt || new Date().toISOString() })
  }
  return readSyncConfig()
}

export const syncEndpoint = (config = readSyncConfig()) => (config.urlOverride || SYNC_DEFAULTS.url || '').replace(/\/+$/, '')
export const syncKey = (config = readSyncConfig()) => config.keyOverride || SYNC_DEFAULTS.key || ''
export const syncConfigured = (config = readSyncConfig()) => Boolean(syncEndpoint(config) && syncKey(config) && config.shopCode)

export const readSyncState = (): SyncState => {
  const saved = readJson<Partial<SyncState>>(STATE_KEY) || {}
  return {
    lastSuccessAt: String(saved.lastSuccessAt || ''),
    lastAttemptAt: String(saved.lastAttemptAt || ''),
    lastError: String(saved.lastError || ''),
    lastStatus: (saved.lastStatus as SyncState['lastStatus']) || 'idle',
    lastBucket: String(saved.lastBucket || ''),
    registeredAt: String(saved.registeredAt || ''),
    firstSuccessAt: String(saved.firstSuccessAt || ''),
    firstSuccessBranch: String(saved.firstSuccessBranch || ''),
    passwordSetAt: String(saved.passwordSetAt || ''),
    ownerUsernameSent: String(saved.ownerUsernameSent || ''),
  }
}
const writeSyncState = (patch: Partial<SyncState>) => writeJson(STATE_KEY, { ...readSyncState(), ...patch })

// ---- الجهاز اللي النسخة اتنصبت عليه
// ملف الهوية بيحفظ بصمة الجهاز وقت التنصيب. لو النسخة اتنسخت على جهاز تاني، البصمة ما بتطابقش:
// المحل بيفضل شغال محلي، والرفع بيقف.
export type MachineBinding = { foreign: boolean; currentMachine: string; storedMachine: string }
let binding: MachineBinding = { foreign: false, currentMachine: '', storedMachine: '' }

export const readMachineBinding = () => binding
// بصمة الجهاز الحالي، بتروح مع كل نداء للوحة (المشروع بيرفض أي جهاز غير المعتمد).
export const currentMachineId = async (): Promise<string> => {
  const state = await refreshMachineBinding()
  return state.currentMachine
}

export const refreshMachineBinding = async (): Promise<MachineBinding> => {
  const bridge = window.egsoft
  if (!bridge?.identityRead) { binding = { foreign: false, currentMachine: '', storedMachine: '' }; return binding }
  try {
    const result = await bridge.identityRead() as { ok?: boolean; machineId?: string; storedMachineId?: string; foreign?: boolean }
    binding = { foreign: Boolean(result?.foreign), currentMachine: String(result?.machineId || ''), storedMachine: String(result?.storedMachineId || '') }
  } catch { /* الملف مش مقروء: بنكمل بالحالة اللي عندنا */ }
  return binding
}

// ---- الاتصال: RPC على PostgREST بمفتاح المشروع المنشور

// رد المشروع بلغة مفهومة لصاحب المحل، مش كود حالة لوحده.
const describeSyncFailure = (status: number, body: string) => {
  const detail = String(body || '').replace(/\s+/g, ' ').slice(0, 180)
  // لو المشروع رد برسالة عربية مفهومة، هي الأولى بالعرض (زي «مفتاح الفرع غير صحيح»).
  try {
    const parsed = JSON.parse(String(body || '{}')) as { message?: string }
    const message = String(parsed?.message || '')
    if (message && /[\u0600-\u06FF]/.test(message)) return message
  } catch { /* الرد مش JSON */ }
  if (!status) return detail || 'مش قادر أوصل للوحة. اتأكد من الإنترنت.'
  if (status === 401 || status === 403) return 'المشروع رفض المفتاح (' + status + '). راجع المفتاح المنشور في الإعدادات المتقدمة.'
  if (status === 404) return 'اللوحة مردتش على الطلب (404): الدالة مش موجودة على المشروع.' + (detail ? ' رد المشروع: ' + detail : '')
  if (status === 429) return 'اللوحة بتحد عدد الطلبات (429). هنعيد المحاولة بعد شوية.'
  if (status >= 500) return 'مشكلة في سيرفر اللوحة (' + status + '). هنعيد المحاولة لوحدنا.' + (detail ? ' رد المشروع: ' + detail : '')
  return 'المشروع رفض البيانات (' + status + ').' + (detail ? ' رد المشروع: ' + detail : '')
}

const rpc = async (fn: string, body: Record<string, unknown>, config = readSyncConfig()): Promise<{ ok: boolean; data: unknown; message: string; status: number }> => {
  const url = syncEndpoint(config)
  const key = syncKey(config)
  if (!url || !key) return { ok: false, data: null, message: 'عنوان اللوحة والمفتاح مش مضبوطين في النسخة دي.', status: 0 }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: key, authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text().catch(() => '')
    let data: unknown = null
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    if (!response.ok) return { ok: false, data, message: describeSyncFailure(response.status, text), status: response.status }
    return { ok: true, data, message: '', status: response.status }
  } catch (error) {
    return { ok: false, data: null, message: controller.signal.aborted ? 'الرفع خد وقت أطول من المتوقع.' : (error instanceof Error ? error.message : String(error)), status: 0 }
  } finally { window.clearTimeout(timer) }
}

// نداء للوحة المشروع (نفس المسار اللي بيرفع المنيو والساعات): دوال الطاولات بتاعت اللوحة،
// مش بتاعت القاعدة المحلية.
export const syncRpc = rpc

// تسجيل الفرع مرة واحدة: بيرجع branch_id و ingest_key وبيتحفظوا في إعدادات الجهاز.
// نفس الاسم بيرجع نفس الفرع ونفس المفتاح، فالتكرار آمن.
export const registerBranch = async (config = readSyncConfig()): Promise<{ ok: boolean; message: string }> => {
  // التسجيل على موقع المالك شغل الجهاز الرئيسي. الفرع بياخد كل حاجة من قاعدة الرئيسي.
  if (!isMainDevice()) return { ok: false, message: 'تسجيل الفرع على موقع المالك بيتعمل من الجهاز الرئيسي، ومش من الجهاز ده.' }
  config = await ensureBranchIdentity()
  const { machineId } = await readIdentity()
  if (!syncConfigured(config)) return { ok: false, message: 'كمّل كود المحل الأول.' }
  if (config.branchId && config.ingestKey) return { ok: true, message: 'الفرع متسجل بالفعل.' }
  const branch = await supabase?.from('branches').select('name').eq('is_active', true).order('created_at').limit(1).maybeSingle()
  const restaurant = await supabase?.from('restaurants').select('name,currency_code').order('is_active', { ascending: false }).limit(1).maybeSingle()
  // اسم الفرع على الموقع: اللي اتكتب في خانة حساب المالك، ولو فاضية اسم المثبّت.
  const branchName = config.siteBranchName || config.branchName || String(branch?.data?.name || restaurant?.data?.name || 'الفرع الرئيسي')
  const currency = config.currency || String(restaurant?.data?.currency_code || 'EGP')
  // كود الفرع بيتولّد هنا لو مش موجود: صاحب المحل ما بيكتبش أكواد تقنية.
  const branchCode = config.branchCode
  const attempt = async (code: string) => rpc('register_branch', {
    p_shop_code: config.shopCode,
    p_branch_name: branchName,
    p_branch_code: code,
    p_currency: currency,
    p_timezone: config.timezone,
    // كود التنصيب بيتبعت بس لو اتكتب: الفرع اللي ما بيطلبهوش بيتسجل زي الأول بالظبط.
    ...(config.installCode ? { [INSTALL_CODE_PARAM]: config.installCode } : {}),
    // اسم مستخدم المالك كمان بيتبعت بس لو اتكتب، عشان التسجيل يفضل شغال للفرع اللي
    // صاحبه لسه ماكتبهوش. لما يكون مكتوب، الموقع بيربط الفرع بالحساب ده.
    ...(config.ownerUsername ? {
      [OWNER_USERNAME_PARAM]: config.ownerUsername,
      // الحساب بيتعمل أول مرة بس. لما يكون الفرع تابع لحساب موجود، الموقع بيلحقه بالحساب
      // ده وما بيعملش حساب تاني بنفس اسم المستخدم أبدًا.
      [OWNER_NEW_ACCOUNT_PARAM]: !config.ownerAccountExists,
    } : {}),
  }, config)
  let result = await attempt(branchCode)
  let usedCode = branchCode
  // لو اللوحة رفضت لأن الكود مستخدم عند فرع تاني، بنولّد كود جديد ونجرب مرة واحدة لوحدنا.
  const duplicate = !result.ok && (/duplicate|unique|already exists|مسجل/i.test(result.message) || result.status === 409)
  if (duplicate) {
    const { identity: current } = await readIdentity()
    usedCode = newBranchCode(current?.deviceId || '', machineId)
    await writeIdentity({ deviceId: current?.deviceId || String(Date.now()), branchCode: usedCode, createdAt: current?.createdAt || new Date().toISOString() })
    result = await attempt(usedCode)
  }
  if (!result.ok) return { ok: false, message: result.message }
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { branch_id?: string; ingest_key?: string; branch_code?: string; ok?: boolean; error?: string; install_code_required?: boolean; menu_slug?: string; menu_url?: string } | null
  // الرفض بيرجع 200 وجواه ok:false و error بالعربي (كود تنصيب مطلوب، كود غلط، اتستخدم قبل كده،
  // الفرع مش متسجل). بنعرض نص اللوحة زي ما هو بدل ما نقول «رد مش مفهوم».
  if (row && row.ok === false) return { ok: false, message: String(row.error || 'اللوحة رفضت تسجيل الفرع.') }
  if (!row?.branch_id || !row?.ingest_key) return { ok: false, message: 'رد التسجيل مش مفهوم: ' + JSON.stringify(result.data).slice(0, 160) }
  saveSyncConfig({ ...config, branchName, currency, branchCode: usedCode, branchId: String(row.branch_id), ingestKey: String(row.ingest_key), serverBranchCode: String(row.branch_code || ''), menuSlug: String(row.menu_slug || config.menuSlug || ''), menuUrl: String(row.menu_url || config.menuUrl || '') })
  // الكودين اللي الموقع قبله بينشروا للفرع على الشبكة، عشان الفرع ما يبقاش معاه كود تاني.
  publishCodes()
  // ونفس الشيء لرابط صفحة المنيو اللي رجع مع التسجيل.
  publishMenuLink()
  // رابط الشكوى بيتجاب مرة واحدة بعد التسجيل، وبيفضل محفوظ على الجهاز عشان الفاتورة تطبع
  // حتى لو النت قطع. فشله ما بيوقفش التسجيل.
  void refreshComplaintLink()
  writeSyncState({
    registeredAt: new Date().toISOString(),
    lastStatus: 'idle',
    lastError: '',
    // الموقع قبل اسم المستخدم مع التسجيل: بنسجله عشان الشاشة تقول «متسجل» وهي متأكدة.
    ...(config.ownerUsername ? { ownerUsernameSent: config.ownerUsername } : {}),
  })
  return { ok: true, message: 'تم تسجيل الفرع.' }
}

// أول مطعم: بيتسجل على الموقع من البرنامج نفسه. المثبّت مالوش مفتاح ولا إنترنت، فالتسجيل
// بيحصل أول تشغيل، والموقع بيرجع كود المطعم اللي صاحبه بيدخل بيه على الموقع.
// نفس المرجع في كل محاولة: أول تشغيل من غير نت بيعيد بنفس المرجع فيرجع نفس المطعم
// (existing = true) بدل ما يعمل مطعم تاني.
export const registerNewRestaurant = async (config = readSyncConfig()): Promise<{ ok: boolean; message: string }> => {
  if (!isMainDevice()) return { ok: false, message: 'تسجيل المطعم على موقع المالك بيتعمل من الجهاز الرئيسي، ومش من الجهاز ده.' }
  config = await ensureBranchIdentity()
  const device = typeof window === 'undefined' ? null : window.egsoft?.installerDevice
  const restaurantName = String(device?.restaurantName || '').trim()
  const branchName = String(config.siteBranchName || config.branchName || device?.branchName || '').trim()
  if (!restaurantName) return { ok: false, message: 'اسم المطعم مش موجود. أعد التسطيب واكتبه في المثبّت.' }
  if (!branchName) return { ok: false, message: 'اسم الفرع مش موجود. أعد التسطيب واكتبه في المثبّت.' }
  const { identity } = await readIdentity()
  const result = await rpc(NEW_RESTAURANT_RPC, newRestaurantRequest({
    restaurantName,
    branchName,
    branchCode: config.branchCode,
    currency: config.currency,
    timezone: config.timezone,
    // المرجع الثابت: رقم الجهاز اللي اتولد وقت التسطيب. مش بيتغيّر مهما أعاد.
    deviceRef: String(identity?.deviceId || config.branchCode || ''),
  }), config)
  if (!result.ok) return { ok: false, message: result.message }
  const registered = readNewRestaurantResponse(result.data)
  if (!registered.ok) return { ok: false, message: registered.message }
  saveSyncConfig({
    ...config,
    shopCode: registered.shopCode,
    branchName: registered.branchName || branchName,
    currency: registered.currency || config.currency,
    branchCode: registered.branchCode || config.branchCode,
    serverBranchCode: registered.branchCode || '',
    branchId: registered.branchId,
    ingestKey: registered.ingestKey,
    menuSlug: registered.menuSlug || config.menuSlug,
    menuUrl: registered.menuUrl || config.menuUrl,
  })
  publishCodes()
  publishMenuLink()
  // كود المطعم بيتحفظ عشان يظهر لصاحب المحل مرة واحدة مع زرار نسخ، وبعد ما يأكده بيتشال.
  writeJson(SHOP_CODE_NOTICE_KEY, { code: registered.shopCode, restaurant: registered.shopName || restaurantName, at: new Date().toISOString() })
  void refreshComplaintLink()
  writeSyncState({ registeredAt: new Date().toISOString(), lastStatus: 'idle', lastError: '' })
  return { ok: true, message: registered.existing ? 'المطعم كان متسجل بالفعل.' : 'تم تسجيل المطعم.' }
}

// طلبات استعادة كلمة سر المالك المستنية: الموقع بيسجّلها، والجهاز الرئيسي بيسأل عنها
// بكود الفرع ومفتاح الرفع. الطلبات المنتهية الموقع بيقفلها قبل ما يرد.
export const readPendingPasswordResets = async (config = readSyncConfig()): Promise<{ ok: boolean; message: string; requests: PasswordResetRequest[] }> => {
  if (!config.branchId || !config.ingestKey) return { ok: false, message: 'الفرع لسه ما اتسجلش.', requests: [] }
  const result = await rpc(PASSWORD_RESETS_RPC, passwordResetsRequest(config.branchId, config.ingestKey), config)
  if (!result.ok) return { ok: false, message: result.message, requests: [] }
  return { ok: true, message: '', requests: readPasswordResets(result.data) }
}

// التسجيل: مطعم جديد بيسجل مطعمه، وأي جهاز تاني بيسجل فرعه تحت كود مطعمه.
const ensureRegistered = async (config: SyncConfig): Promise<{ ok: boolean; message: string }> => {
  if (config.branchId && config.ingestKey) return { ok: true, message: '' }
  const device = typeof window === 'undefined' ? null : window.egsoft?.installerDevice
  if (device?.setupMode === 'new') return await registerNewRestaurant(config)
  return await registerBranch(config)
}

// نفس الخطوة، مكشوفة للشاشات اللي بتحتاج تسجّل الفرع عند الطلب (زي رابط المنيو).
export const ensureBranchRegistered = async (): Promise<{ ok: boolean; message: string }> => ensureRegistered(readSyncConfig())

// اسم بارامتر كود التنصيب في عقد register_branch. لو اللوحة سمّته غير كده، التغيير هنا وبس.
export const INSTALL_CODE_PARAM = 'p_install_code'

// اسم بارامتر اسم مستخدم المالك في نفس العقد. بيتشال لو اللوحة سمّته غير كده.
export const OWNER_USERNAME_PARAM = 'p_owner_username'

// بارامتر «الحساب جديد» في نفس العقد: true معناها إن الفرع ده أول فرع والحساب بيتعمل،
// وfalse معناها إن الحساب موجود والفرع بيتضاف عليه.
export const OWNER_NEW_ACCOUNT_PARAM = 'p_owner_new_account'

// ---- تجهيز بيانات الساعة

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
// الفلوس بتتقرب لقرشين عشان الجمع ما يطلعش 145.99999999 على اللوحة.
const money2 = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100) / 100
// قوائم المعرفات بتتبعت على دفعات: ساعة مزدحمة فيها مئات الأوردرات، والطلب الواحد الطويل بيرجع
// «Failed to fetch» من المشروع. نفس اللي شاشة الإيراد بتعمله.
const IN_CHUNK = 100
const fetchInChunks = async <T,>(ids: string[], run: (batch: string[]) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>): Promise<{ data: T[]; error: { message?: string } | null }> => {
  const rows: T[] = []
  for (let start = 0; start < ids.length; start += IN_CHUNK) {
    const result = await run(ids.slice(start, start + IN_CHUNK))
    if (result.error) return { data: rows, error: result.error }
    rows.push(...((result.data || []) as T[]))
  }
  return { data: rows, error: null }
}
// سداد عمولة الطيار بيتسجل في order_payments بطرق زي driver_commission و driver_commission_cash.
// دي فلوس بتتسلم للطيار، مش تحصيل من عميل، فما تدخلش في المحصّل ولا في خانات طرق السداد.
const isCommissionPayment = (method: string) => method.toLowerCase().startsWith('driver_commission')
// نفس خانات اللوحة التلاتة (نقدي، بطاقة، محفظة) عشان العقد ما يتغيّرش.
const paymentBucket = (method: string): 'cash' | 'card' | 'wallet' => {
  const value = method.toLowerCase()
  if (value === 'cash') return 'cash'
  if (value === 'card' || value === 'bank_transfer') return 'card'
  return 'wallet'
}
const hourStart = (date = new Date()) => new Date(Math.floor(date.getTime() / 3600000) * 3600000)
const hourKey = (date: Date) => date.toISOString().slice(0, 13) + ':00:00Z'

export type HourPayload = {
  currency: string
  business_date: string
  // اسم مستخدم حساب المالك اللي الفرع بيتبعه: بيتبعت مع كل ساعة عشان الموقع يعرف يربط
  // الفرع بالحساب الصح حتى لو الفرع اتسجل قبل ما صاحبه يكتب الاسم.
  owner_username: string
  // true معناها إن الفرع ده أول فرع والحساب بيتعمل، وfalse معناها إنه بيتضاف على حساب موجود.
  // الموقع بيستخدمها وقت ما بتوصل كلمة السر عشان يعمل الحساب أو يلحق الفرع بالحساب.
  owner_new_account: boolean
  // المسجّل: مجموع قيمة أوردرات الساعة (اللي اتحاسب عليه العميل، مش اللي دخل الدرج).
  sales_total: number
  // نفس رقم sales_total بالاسم الصريح، عشان اللوحة تسميه «المسجّل» وما يتلخبطش مع المحصّل.
  billed_total: number
  // إجمالي الخصومات على أوردرات الساعة (بدون الملغي)، عشان اللوحة تعرض «إجمالي الخصومات»
  // جنب المبيعات بدل ما الرقم يبان كأنه مبيعات كاملة.
  discounts_total: number
  // المحصّل: اللي دخل فعلاً من العملاء على نفس أوردرات الساعة (بدون سداد عمولة الطيار).
  collected_total: number
  // عمولات الدليفري على نفس الأوردرات، عشان اللوحة تقدر تعرض الصافي لو حبّت.
  delivery_commissions_total: number
  orders_count: number
  payments: { cash: number; card: number; wallet: number }
  // كل الأصناف المتباعة في الساعة، مش أعلى 20 بس: اللوحة بتجمع الساعات، ولو قصينا هنا
  // مجموع اليوم على الموقع يطلع أقل من الحقيقة. الترتيب: الكمية، وبعدها القيمة، وبعدها الاسم.
  top_items: { product_id: string; name: string; category: string; quantity: number; revenue: number; unit: string }[]
  expenses: { category: string; amount: number }[]
  expenses_total: number
  returns_count: number
  returns_amount: number
  returns: { kind: string; reference: string; amount: number; reason: string; by: string; at: string }[]
  cancelled_orders: number
  cancelled_amount: number
  open_tables: number
  running_delivery: number
}

export const buildHourPayload = async (bucket: Date, businessDayId = ''): Promise<HourPayload | null> => {
  if (!supabase) return null
  const restaurant = await supabase.from('restaurants').select('id,name,currency_code').order('is_active', { ascending: false }).limit(1).maybeSingle()
  const from = bucket.toISOString()
  const to = new Date(bucket.getTime() + 3600000).toISOString()
  // يوم التشغيل مش تاريخ الميلادي: البرنامج كله بيحسب باليوم اللي بيتقفل الساعة 1-2 صباحًا.
  // لو حسبنا الساعة بالساعة من created_at بس، أوردر الساعة 12:30 بعد نص الليل بيتحسب في يوم
  // غير اللي الشاشة بتحسبه، وأرقام اللوحة تختلف عن أرقام المحل. فبنفلتر على يوم التشغيل كمان.
  // لما بنعيد رفع ساعات يوم مقفول بنثبّت اليوم بالمعرف، عشان الإقفال بيفتح يوم جديد والبحث عن
  // «اليوم المفتوح» هيلاقي اليوم الجديد مش اللي بنرفع ساعاته.
  let day: { data: Record<string, unknown> | null } = { data: null }
  if (businessDayId) {
    const pinned = await supabase.from('business_days').select('id,business_date,status,opened_at,closed_at').eq('id', businessDayId).maybeSingle()
    day = { data: (pinned.data || null) as Record<string, unknown> | null }
  }
  if (!day.data) {
    // نفس الفرع اللي شاشة الإيراد بتشتغل عليه بالظبط، ونفس قاعدة اختيار اليوم المفتوح:
    // آخر يوم مفتوح بوقت الفتح. لو الاتنين اختلفوا، اللوحة بتاخد يوم غير اللي المحل شايفه.
    const branch = await supabase.from('branches').select('id').eq('is_active', true).limit(1).maybeSingle()
    // يوم التشغيل المفتوح هو اللي الشاشة بتحسب عليه. لو مفيش مفتوح (بعد الإقفال) بناخد آخر يوم.
    const openDay = branch.data?.id
      ? await supabase.from('business_days').select('id,business_date,status,opened_at,closed_at').eq('branch_id', branch.data.id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
      : { data: null }
    day = openDay.data
      ? { data: openDay.data as Record<string, unknown> }
      : branch.data?.id
        ? await supabase.from('business_days').select('id,business_date,status,opened_at,closed_at').eq('branch_id', branch.data.id).order('opened_at', { ascending: false }).limit(1).maybeSingle()
        : { data: null }
  }
  // مفيش يوم تشغيل مقروء؟ مفيش رفع. التاريخ الميلادي مش بديل: يوم التشغيل بيتسلسل من أول تنصيب،
  // ومش بالضرورة تاريخ النهارده، فلو اخترعنا تاريخ من الساعة، اللوحة تفتح يوم غلط وتحته صفر.
  const dayDate = String(day.data?.business_date || '')
  if (!dayDate) return null
  const dayId = String(day.data?.id || '')
  let ordersQuery = supabase
    .from('orders')
    .select('id,invoice_number,order_type,status,total,paid_amount,discount,table_id,created_at,delivery_driver_id,delivery_driver_received,delivery_driver_commission_amount')
    .gte('created_at', from)
    .lt('created_at', to)
  if (dayId) ordersQuery = ordersQuery.eq('business_day_id', dayId)
  const ordersResult = await ordersQuery.order('created_at')
  if (ordersResult.error) throw new Error(describeDbError(ordersResult.error, 'تعذر قراءة فواتير الساعة'))
  const hourOrders = (ordersResult.data || []) as Record<string, unknown>[]
  const live = hourOrders.filter(order => order.status !== 'cancelled')
  const cancelled = hourOrders.filter(order => order.status === 'cancelled')
  const ids = live.map(order => String(order.id))

  const db = supabase
  let items: Record<string, unknown>[] = []
  if (ids.length) {
    const itemsResult = await fetchInChunks<Record<string, unknown>>(ids, batch => db.from('order_items').select('order_id,product_id,product_name,quantity,line_total,wifi_slice_index').in('order_id', batch))
    if (itemsResult.error) throw new Error(describeDbError(itemsResult.error, 'تعذر قراءة أصناف الساعة'))
    items = itemsResult.data
  }
  const paymentsResult = ids.length
    ? await fetchInChunks<Record<string, unknown>>(ids, batch => db.from('order_payments').select('order_id,payment_method,amount').in('order_id', batch))
    : { data: [] as Record<string, unknown>[], error: null }
  const payments = paymentsResult.data

  const products = await supabase.from('products').select('id,category_id')
  const categories = await supabase.from('menu_categories').select('id,name')
  const productCategory = new Map(((products.data || []) as Record<string, unknown>[]).map(product => [String(product.id), String(product.category_id || '')]))
  const categoryName = new Map(((categories.data || []) as Record<string, unknown>[]).map(category => [String(category.id), String(category.name || '')]))

  // التجميع بالصنف نفسه (product_id) مش بالاسم: اسمين متشابهين ممكن يكونوا صنفين مختلفين،
  // والاسم بيتغير على الصنف فيبقى في أوردرات قديمة بالاسم القديم. الأصناف اللي بلا product_id
  // (سطر يدوي) بتتجمّع بالاسم.
  //
  // الواي فاي استثناء: سطوره كمية = دقايق، وبتتكتب سطر لكل جلسة، فلو ترابيزتين خدوا ساعة
  // في نفس الشريحة بيطلع سطرين 60 + 60. على «أكثر الأصناف مبيعًا» المفروض يبانوا سطر واحد
  // 120 دقيقة، فبنتجمّعهم بالشريحة (wifi_slice_index) مش بالاسم، وبنقول الوحدة دقيقة.
  const byItem = new Map<string, { product_id: string; name: string; category: string; quantity: number; revenue: number; unit: string }>()
  for (const item of items) {
    const productId = String(item.product_id || '')
    const name = String(item.product_name || '—')
    const wifiSlice = item.wifi_slice_index === null || item.wifi_slice_index === undefined ? null : Number(item.wifi_slice_index)
    const isWifi = Number.isFinite(wifiSlice as number)
    const key = isWifi ? 'wifi:' + String(wifiSlice) : productId ? 'id:' + productId : 'name:' + name
    const category = categoryName.get(productCategory.get(productId) || '') || ''
    const unit = isWifi ? 'دقيقة' : 'قطعة'
    const current = byItem.get(key) || { product_id: productId, name, category, quantity: 0, revenue: 0, unit }
    byItem.set(key, { ...current, quantity: current.quantity + num(item.quantity), revenue: current.revenue + num(item.line_total) })
  }
  // ترتيب ثابت: الكمية الأول (هو اللي بيخصه)، وبعدها القيمة، وبعدها الاسم عشان التعادل ما يبقاش صدفة.
  const itemRows = [...byItem.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.name.localeCompare(b.name, 'ar'))

  const totals = { cash: 0, card: 0, wallet: 0 }
  // المحصّل: نفس أوردرات الساعة بالظبط (نفس مجموعة الصفوف ونفس فلتر يوم التشغيل)، وبناخد منها
  // سداد العميل بس. صفوف سداد عمولة الطيار مش تحصيل، فبتتستثنى من المحصّل ومن الخانات التلاتة،
  // وبالتالي المحصّل ما بيكبرش بأرقام مش داخلة الدرج.
  let collected = 0
  for (const payment of payments) {
    const method = String(payment.payment_method || '')
    const amount = num(payment.amount)
    // نفس قاعدة شاشة الإيراد: الصفوف الصفرية أو السالبة مش تحصيل.
    if (amount <= 0) continue
    if (isCommissionPayment(method)) continue
    collected += amount
    totals[paymentBucket(method)] += amount
  }
  // عمولة الدليفري على نفس أوردرات الساعة، زي «عمولات الدليفري» في شاشة الإيراد.
  const deliveryCommissions = live
    .filter(order => String(order.order_type) === 'delivery' && order.delivery_driver_received && order.delivery_driver_id)
    .reduce((sum, order) => sum + Math.max(0, num(order.delivery_driver_commission_amount)), 0)

  // الحالة اللحظية: طاولات مفتوحة ودليفري شغال (مش محدودة بالساعة).
  const openOrders = await supabase.from('orders').select('id,order_type,table_id,status').eq('status', 'open')
  const openRows = (openOrders.data || []) as Record<string, unknown>[]

  const billed = live.reduce((sum, order) => sum + num(order.total), 0)
  // الخصومات على نفس أوردرات الساعة اللي دخلت في المسجّل: الملغي مش مبيعات، فخصمه مش خصم.
  const discounted = live.reduce((sum, order) => sum + Math.max(0, num(order.discount)), 0)
  // حساب المالك بيتقرا مرة واحدة: الاسم والوضع اللي هيتبعتوا مع الساعة.
  const syncConfig = readSyncConfig()
  return {
    currency: String(restaurant.data?.currency_code || 'EGP'),
    business_date: dayDate,
    owner_username: syncConfig.ownerUsername,
    owner_new_account: !syncConfig.ownerAccountExists,
    sales_total: money2(billed),
    billed_total: money2(billed),
    discounts_total: money2(discounted),
    collected_total: money2(collected),
    delivery_commissions_total: money2(deliveryCommissions),
    orders_count: live.length,
    payments: { cash: money2(totals.cash), card: money2(totals.card), wallet: money2(totals.wallet) },
    top_items: itemRows,
    expenses: [],
    expenses_total: 0,
    returns_count: cancelled.length,
    returns_amount: cancelled.reduce((sum, order) => sum + num(order.total), 0),
    returns: cancelled.map(order => ({
      kind: 'order',
      reference: String(order.invoice_number || order.id || ''),
      amount: num(order.total),
      reason: 'ملغي',
      by: '',
      at: String(order.created_at || ''),
    })),
    cancelled_orders: cancelled.length,
    cancelled_amount: cancelled.reduce((sum, order) => sum + num(order.total), 0),
    open_tables: openRows.filter(row => row.table_id).length,
    running_delivery: openRows.filter(row => String(row.order_type) === 'delivery').length,
  }
}

// شكل الحمولة اللي بيتبعت في p_payload. لو العقد اتغيّر، بيتغيّر هنا وبس.
export const toContractPayload = (payload: HourPayload) => payload

export const ingestHour = async (bucket: Date, config = readSyncConfig(), businessDayId = ''): Promise<{ ok: boolean; message: string }> => {
  if (!config.branchId || !config.ingestKey) {
    const registered = await ensureRegistered(config)
    if (!registered.ok) return registered
    config = readSyncConfig()
  }
  const payload = await buildHourPayload(bucket, businessDayId)
  if (!payload) return { ok: false, message: 'مش قادر أقرا يوم التشغيل بتاع الفرع، فمش هرفع بيانات الساعة.' }
  const result = await rpc('ingest_hourly_summary', {
    p_branch_id: config.branchId,
    p_ingest_key: config.ingestKey,
    p_bucket_hour: bucket.toISOString(),
    p_payload: toContractPayload(payload),
    // الجهاز لازم يبعت بصمته: المشروع بيرفض أي جهاز غير المعتمد بكود DVC01.
    p_machine_id: await currentMachineId(),
  }, config)
  return { ok: result.ok, message: result.ok ? '' : result.message }
}

// حضور اليوم: عند كل تسجيل حضور أو انصراف، ومرة مع كل رفعة ساعة (ووقت إقفال اليوم كمان).
// الاسم هو المفتاح في العقد: صف الحضور بيتطابق مع الموظف بنفس الاسم داخل الفرع، فالاسمين
// بيتبعتوا من نفس المصدر (employees.name) عشان ما يختلفوش أبدًا.
export const attendanceStatus = (row: Record<string, unknown>): 'present' | 'absent' | 'late' => {
  const checkIn = String(row.check_in_at || '')
  const checkOut = String(row.check_out_at || '')
  const status = String(row.status || '')
  // اللي ليه حضور أو انصراف مسجل اشتغل، حتى لو اليوم متسجل «غياب تسجيل انصراف/حضور».
  if (!checkIn && !checkOut) return 'absent'
  if (status === 'leave' || status === 'holiday') return 'absent'
  return num(row.late_minutes) > 0 ? 'late' : 'present'
}

export const ingestAttendance = async (workDate: string, config = readSyncConfig()): Promise<{ ok: boolean; message: string }> => {
  // الفرع ما بيرفعش على الموقع: الحضور بيتسجل في قاعدة المحل، والجهاز الرئيسي هو اللي
  // بيبعته مع نبضة الساعة.
  if (!isMainDevice()) return { ok: true, message: '' }
  if (!supabase) return { ok: false, message: 'قاعدة البيانات غير متصلة.' }
  const date = String(workDate || '').slice(0, 10)
  if (!date) return { ok: false, message: 'تاريخ يوم الحضور مش معروف.' }
  if (!config.branchId || !config.ingestKey) {
    const registered = await ensureRegistered(config)
    if (!registered.ok) return registered
    config = readSyncConfig()
  }
  // الموظفين الشغالين بس: الموقع بيعمل صف لكل موظف بيوصله، فلو بعتنا اللي مشي
  // هيفضل في قايمة الفرع على اللوحة ويعد في «من كام».
  const staff = await supabase.from('employees').select('id,name,job_title,employee_type').eq('is_active', true)
  const attendance = await supabase.from('employee_attendance').select('employee_id,check_in_at,check_out_at,status,late_minutes,work_date').eq('work_date', date)
  // يوم التشغيل اللي البرنامج واقف عليه: الحضور بيتعرض بتاريخه الحقيقي، والموقع بيجمعه
  // على يوم التشغيل. لو مفيش يوم مفتوح بنبعت التاريخ الحقيقي.
  const openDay = await supabase.from('business_days').select('business_date').eq('status', 'open').order('business_date', { ascending: false }).limit(1).maybeSingle()
  const businessDate = String((openDay.data as { business_date?: string } | null)?.business_date || date).slice(0, 10)
  const staffRows = (staff.data || []) as Record<string, unknown>[]
  const nameOf = new Map(staffRows.map(row => [String(row.id), String(row.name || '')]))
  const result = await rpc('ingest_attendance', {
    p_branch_id: config.branchId,
    p_ingest_key: config.ingestKey,
    p_work_date: date,
    p_machine_id: await currentMachineId(),
    p_staff: staffRows.map(row => ({
      external_id: String(row.id),
      name: String(row.name || ''),
      role: String(row.job_title || row.employee_type || ''),
    })),
    p_attendance: ((attendance.data || []) as Record<string, unknown>[]).map(row => ({
      name: nameOf.get(String(row.employee_id)) || '',
      business_date: businessDate,
      check_in_at: row.check_in_at || null,
      check_out_at: row.check_out_at || null,
      status: attendanceStatus(row),
      late_minutes: num(row.late_minutes),
    })),
  }, config)
  return { ok: result.ok, message: result.ok ? '' : result.message }
}

// الدرج: بيتنادى عند الفتح، وعند القفل، ومرة مع كل رفعة ساعة (نفس الحالة، والصف واحد
// لكل فرع في كل يوم تشغيلي على اللوحة). لو الدرج ما اتفتحش على الجهاز، مفيش حاجة تتبعت:
// اللوحة بتقول «الفرع ما بعتش» بدل ما تعرض صفر.
export const ingestDrawer = async (businessDate: string, config = readSyncConfig(), drawer = readDrawer(businessDate)): Promise<{ ok: boolean; message: string }> => {
  if (!isMainDevice()) return { ok: true, message: '' }
  const date = String(businessDate || '').slice(0, 10)
  if (!date) return { ok: false, message: 'تاريخ يوم التشغيل مش معروف، فمش هرفع الدرج.' }
  if (!drawerHasData(drawer)) return { ok: true, message: '' }
  if (!config.branchId || !config.ingestKey) {
    const registered = await ensureRegistered(config)
    if (!registered.ok) return registered
    config = readSyncConfig()
  }
  const result = await rpc('ingest_drawer', {
    p_branch_id: config.branchId,
    p_ingest_key: config.ingestKey,
    p_business_date: date,
    p_drawer: drawerPayload(drawer),
    p_machine_id: await currentMachineId(),
  }, config)
  return { ok: result.ok, message: result.ok ? '' : result.message }
}

// تاريخ يوم التشغيل اللي الشاشة شغالة عليه: المفتوح، ولو مفيش (بعد الإقفال) آخر يوم.
// الدرج بيتسجل على يوم التشغيل، والحضور بيتسجل على تاريخ اليوم الحقيقي (نفس اللي
// شاشة الحضور بتكتب فيه)، فالاتنين مش بالضرورة نفس التاريخ.
const resolveBusinessDate = async (): Promise<string> => {
  if (!supabase) return ''
  const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
  if (!branch.data?.id) return ''
  const open = await supabase.from('business_days').select('id,business_date,status').eq('branch_id', branch.data.id).eq('status', 'open').order('business_date', { ascending: false }).limit(1).maybeSingle()
  if (open.data?.business_date) return String(open.data.business_date)
  const latest = await supabase.from('business_days').select('id,business_date,status').eq('branch_id', branch.data.id).order('business_date', { ascending: false }).limit(1).maybeSingle()
  return String(latest.data?.business_date || '')
}

// مشتريات يوم التشغيل: بتترفع مع نبضة الساعة (كل بند مشترى سطر)، ووقت الإقفال بترفع «نهائي»
// فاليوم يقفل على أرقامه. نفس source_id بيحدّث السطر مكانه على الموقع، مش بيتكرر.
export const ingestPurchases = async (businessDate: string, config = readSyncConfig(), options: { final?: boolean } = {}): Promise<{ ok: boolean; message: string }> => {
  if (!isMainDevice()) return { ok: true, message: '' }
  if (!supabase) return { ok: false, message: 'قاعدة البيانات غير متصلة.' }
  const date = String(businessDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: true, message: '' }
  // المشتريات بس اللي بترفع: اللي اتدفع فيه فلوس. طلبيات التوريد من غير فلوس
  // فمالهاش أي حاجة تتعرض على الموقع.
  const orders = await supabase.from('purchases')
    .select('id,purchase_date,kind,description,supplier,amount,paid_from_drawer,notes,purchase_lines(id,quantity,unit_cost,inventory_items(name,base_unit))')
    .eq('purchase_date', date)
  if (orders.error) return { ok: false, message: 'تعذر تحميل مشتريات اليوم للرفع.' }
  const rows: Record<string, unknown>[] = []
  for (const order of (orders.data || []) as Array<Record<string, any>>) {
    const lines = (order.purchase_lines || []) as Array<Record<string, any>>
    if (order.kind === 'raw' && lines.length) {
      for (const line of lines) {
        const quantity = Number(line.quantity || 0)
        const unitPrice = Number(line.unit_cost || 0)
        rows.push({
          source_id: String(order.id) + ':' + String(line.id),
          business_date: date,
          purchase_date: String(order.purchase_date || date).slice(0, 10),
          kind: 'raw',
          item_name: line.inventory_items?.name || 'بند',
          unit: line.inventory_items?.base_unit || '',
          quantity,
          unit_price: unitPrice,
          total: quantity * unitPrice,
          supplier: order.supplier || null,
          notes: order.notes || null,
          paid_from_drawer: order.paid_from_drawer !== false,
        })
      }
    } else {
      rows.push({
        source_id: String(order.id),
        business_date: date,
        purchase_date: String(order.purchase_date || date).slice(0, 10),
        kind: 'other',
        item_name: order.description || 'مصروف',
        unit: '',
        quantity: 1,
        unit_price: Number(order.amount || 0),
        total: Number(order.amount || 0),
        supplier: order.supplier || null,
        notes: order.notes || null,
        paid_from_drawer: order.paid_from_drawer !== false,
      })
    }
  }
  if (!config.branchId || !config.ingestKey) {
    const registered = await ensureRegistered(config)
    if (!registered.ok) return registered
    config = readSyncConfig()
  }
  const result = await rpc('push_purchases', {
    p_branch_id: config.branchId,
    p_ingest_key: config.ingestKey,
    p_rows: rows,
    p_machine_id: await currentMachineId(),
    p_replace_date: Boolean(options.final),
    p_business_date: date,
  }, config)
  return { ok: result.ok, message: result.ok ? '' : result.message }
}

// الحضور والدرج مع بعض: بيتنادى مع كل رفعة ساعة (ومع إقفال اليوم). فشلهم ما بيوقفش
// رفعة الساعة نفسها، بس بيتكتب في حالة الرفع عشان يبان على شاشة الجهاز مش يفضل فشل صامت.
export const pushOpsSnapshot = async (config = readSyncConfig()): Promise<{ ok: boolean; message: string }> => {
  const failures: string[] = []
  const attendance = await ingestAttendance(cairoDate(new Date()), config)
  if (!attendance.ok && attendance.message) failures.push(attendance.message)
  const businessDate = await resolveBusinessDate()
  if (businessDate) {
    const drawer = await ingestDrawer(businessDate, config)
    if (!drawer.ok && drawer.message) failures.push(drawer.message)
    // المشتريات بترفع مع نفس النبضة: الموقع بيعرضها جنب الإيراد.
    const purchases = await ingestPurchases(businessDate, config)
    if (!purchases.ok && purchases.message) failures.push(purchases.message)
  }
  return { ok: failures.length === 0, message: failures.join(' ') }
}

// اللوحة بتطلب تحديث: سؤال رخيص كل دقيقة، والرد بيقفل الطلب بعد الرفع.
// حالة الاشتراك زي ما الموقع شايفها: { active, expires_on, period_month, branch_code }
export type ServerSubscription = { active: boolean; expiresOn: string; periodMonth: string; branchCode: string; seenAt: string }
const SERVER_SUBSCRIPTION_KEY = 'egsoft.sync.subscription'

// اللوحة بترجّع كائن subscription مع كل رد على سؤال التحديث. للعرض بس:
// ما بيمنعش أي حاجة، والقرار لسه عند صاحب المحل.
const readServerSubscriptionValue = (row: Record<string, unknown> | null): ServerSubscription | null => {
  if (!row) return null
  const raw = row.subscription
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  return {
    active: source.active === true,
    expiresOn: text(source.expires_on),
    periodMonth: text(source.period_month),
    branchCode: text(source.branch_code),
    seenAt: new Date().toISOString(),
  }
}

export const readServerSubscription = (): ServerSubscription | null => readJson<ServerSubscription>(SERVER_SUBSCRIPTION_KEY)

// رابط الشكوى بيتجاب من اللوحة بمفتاح الفرع، واللوحة هي اللي بتولّد التوكن أول مرة.
// بنسأل عنه لما يكون ناقص بس: الرابط ثابت، ولو النت قطع الفاتورة بتطبع بآخر رابط معروف.
export const refreshComplaintLink = async (config = readSyncConfig()): Promise<string> => {
  if (!config.branchId || !config.ingestKey) return ''
  const result = await rpc('branch_complaint_link', { p_branch_id: config.branchId, p_ingest_key: config.ingestKey }, config)
  if (!result.ok) return ''
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { ok?: boolean; url?: string } | null
  const url = String(row?.url || '').trim()
  if (!row?.ok || !url) return ''
  const current = readSyncConfig()
  if (url !== current.complaintUrl) {
    saveSyncConfig({ ...current, complaintUrl: url })
    // الرئيسي بينشر الرابط على البوابة، وإلا الفرع بيفضل يطبع من غير كود الشكوى.
    publishMenuLink({ ...current, complaintUrl: url })
  }
  return url
}

// رابط صفحة الشكاوى اللي بيتحول لكود QR على الفاتورة:
// - لو محفوظ على الجهاز، هو ده.
// - الجهاز الفرعي بياخده من الرئيسي على الشبكة (زي رابط المنيو) ويحفظه.
// - الرئيسي بيسأل اللوحة مرة ويحفظه.
// الفشل مش بيمنع الطباعة: الفاتورة بتطلع من غير كود، والشاشة اللي بتطبع بتقول السبب.
const COMPLAINT_LINK_KEY = 'complaint_url'

export const resolveComplaintUrl = async (): Promise<string> => {
  const stored = String(readSyncConfig().complaintUrl || '').trim()
  // الرابط المشترك في قاعدة البرنامج هو المصدر: كل الأجهزة (الرئيسي والفرعي) بتقرا منه
  // الأول، عشان كود QR على الفاتورة يبقى واحد من أي جهاز حتى لو النسخة المحلية قديمة.
  const shared = await readSharedLink(COMPLAINT_LINK_KEY)
  if (/^https?:\/\//i.test(shared)) {
    if (shared !== stored) saveSyncConfig({ ...readSyncConfig(), complaintUrl: shared })
    return shared
  }
  if (/^https?:\/\//i.test(stored)) { void writeSharedLink(COMPLAINT_LINK_KEY, stored); return stored }
  if (!isMainDevice()) {
    const fromMain = await fetchMenuLinkFromMain()
    if (fromMain.complaintUrl) {
      saveSyncConfig({ ...readSyncConfig(), complaintUrl: fromMain.complaintUrl })
      void writeSharedLink(COMPLAINT_LINK_KEY, fromMain.complaintUrl)
      return fromMain.complaintUrl
    }
    return ''
  }
  const url = await refreshComplaintLink()
  if (url) void writeSharedLink(COMPLAINT_LINK_KEY, url)
  return url
}

export const claimSyncRequest = async (config = readSyncConfig()): Promise<{ requested: boolean; message: string }> => {
  if (!config.branchId || !config.ingestKey) return { requested: false, message: '' }
  const result = await rpc('claim_sync_request', { p_branch_id: config.branchId, p_ingest_key: config.ingestKey }, config)
  if (!result.ok) return { requested: false, message: result.message }
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as Record<string, unknown> | null
  const subscription = readServerSubscriptionValue(row)
  if (subscription) writeJson(SERVER_SUBSCRIPTION_KEY, subscription)
  // سلاج وعنوان صفحة المنيو، لو اللوحة بعتتهم مع نفس الرد.
  const menuSlug = String(row?.menu_slug || '').trim()
  const menuUrl = String(row?.menu_url || '').trim()
  if (menuSlug || menuUrl) {
    const current = readSyncConfig()
    if ((menuSlug && menuSlug !== current.menuSlug) || (menuUrl && menuUrl !== current.menuUrl)) {
      const next = { ...current, menuSlug: menuSlug || current.menuSlug, menuUrl: menuUrl || current.menuUrl }
      saveSyncConfig(next)
      // الأجهزة الفرعية بتطبع الكود من غير مفتاح رفع، فبينشروا الرابط هنا أول ما يوصل.
      publishMenuLink(next)
    }
  }
  // رابط الشكوى: بنسأل عنه مع نفس السؤال الدوري لحد ما يوصل مرة واحدة، وبعدها بنسيبه.
  if (!readSyncConfig().complaintUrl) void refreshComplaintLink(config)
  return { requested: Boolean(row?.requested), message: '' }
}

// ---- كلمة سر الفرع للوحة المالك
// كلمة السر ما بتتخزنش على الجهاز أبدًا: بتتبعت للوحة بالـingest key وبس، والجهاز بيحتفظ بوقت آخر تغيير.
// الجهاز الفرعي مالوش دعوة بيها: بتتظبط من الرئيسي بس، والشاشة بتخفي الخانات عليه.
// اسم الدالة جايّ من عقد اللوحة، فبيتغيّر من المكان الواحد ده.
// اسم الدالة المبدئي؛ لو عقد اللوحة سمّاها غير كده، التغيير هنا وبس.
export const PASSWORD_RPC = 'set_branch_password'

const WEAK_PASSWORDS = ['password', 'passw0rd', '12345678', '123456789', '1234567890', 'qwertyui', 'admin123', '11111111', '00000000', 'egsoft123']

export const passwordProblem = (password: string): string => {
  const value = String(password || '')
  if (value.length < 8) return 'كلمة السر قصيرة. خليها 8 حروف أو أرقام على الأقل.'
  if (/^[0-9]+$/.test(value)) return 'كلمة السر كلها أرقام. خليط حروف وأرقام أصعب في التخمين.'
  if (WEAK_PASSWORDS.includes(value.toLowerCase())) return 'كلمة السر دي شائعة جدًا وسهل تخمينها. اختار حاجة تانية.'
  if (/^[a-zA-Z]+$/.test(value)) return 'كلمة السر كلها حروف. ضيف عليها رقم أو رمز.'
  return ''
}

export const setBranchPassword = async (password: string, config = readSyncConfig()): Promise<{ ok: boolean; message: string }> => {
  const problem = passwordProblem(password)
  if (problem) return { ok: false, message: problem }
  // صاحب المحل بس: مستخدم تاني — ولو معاه كل الصلاحيات — مالوش دعوة بكلمة سر موقع المالك.
  // الشاشة بتخفي الخانة، والكتابة نفسها بتترفض هنا كمان.
  if (!isOwnerAccountSignedIn()) return { ok: false, message: 'كلمة سر موقع المالك بتتغير من حساب صاحب المحل بس.' }
  // الجهاز الفرعي: مفيش كتابة ولا نداء للوحة، حتى لو الشاشة اتنادات من مكان تاني.
  if (!isMainDevice()) return { ok: false, message: 'كلمة سر موقع المالك بتتظبط من الجهاز الرئيسي، ومش بتتغيّر من الجهاز ده.' }
  if (!config.branchId || !config.ingestKey) return { ok: false, message: 'سجّل الفرع الأول، وبعدها تقدر تظبط كلمة السر.' }
  if (!PASSWORD_RPC) return { ok: false, message: 'خدمة كلمة السر لسه ماوصلتش من اللوحة. هتشتغل أول ما العقد يوصل.' }
  // الكتابة بتمر بالعملية الرئيسية: هي اللي بتعرف الجهاز رئيسي ولا فرعي، وهي اللي بترفض الفرعي.
  const bridge = typeof window === 'undefined' ? null : window.egsoft
  let ok = false
  let message = ''
  let serverBranchCode = ''
  if (bridge?.ownerSitePassword) {
    const result = await bridge.ownerSitePassword({
      endpoint: syncEndpoint(config),
      key: syncKey(config),
      branchId: config.branchId,
      ingestKey: config.ingestKey,
      password,
    })
    ok = result.ok
    message = result.message
    serverBranchCode = String(result.branchCode || '').trim()
  } else {
    // نسخة بتشتغل في المتصفح (من غير العملية الرئيسية): نفس النداء مباشرة.
    const result = await rpc(PASSWORD_RPC, { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_password: password }, config)
    ok = result.ok
    message = result.message
    // كود الفرع اللي اللوحة بترجعه هو اللي بيتعرض ليه، مش واحد من عندنا.
    const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { branch_code?: string } | null
    serverBranchCode = String(row?.branch_code || '').trim()
  }
  if (!ok) return { ok: false, message }
  if (serverBranchCode && serverBranchCode !== config.serverBranchCode) saveSyncConfig({ ...readSyncConfig(), serverBranchCode })
  // بنحتفظ بوقت التغيير بس، ومفيش أي نسخة من كلمة السر على الجهاز.
  writeSyncState({ passwordSetAt: new Date().toISOString() })
  return { ok: true, message: 'اتظبطت كلمة سر الفرع.' }
}

// ---- الجدولة

let running = false
let queued = false
let lastPostAt = 0
let deferredTimer = 0
// الفاصل الأدنى بين الرفعات: دقيقة. ممكن يتقصّر للتشخيص من إعدادات الجهاز (بيستخدمه الاختبار).
const minGapMs = () => {
  try { const saved = Number(window.localStorage.getItem('egsoft.sync.minGap')); return Number.isFinite(saved) && saved > 0 ? saved : MIN_GAP } catch { return MIN_GAP }
}
let lastBucketKey = ''
let failureCount = 0

export type SyncResult = { ok: boolean; status: 'ok' | 'failed' | 'offline' | 'skipped'; message: string }

// رفعة واحدة بس في أي لحظة، وأبدًا أكتر من رفعة في الدقيقة. أي طلب بييجي وهو شغال بيتحول لرفعة واحدة
// بعد ما يخلص، فمفيش طابور بيانات قديمة.
export const syncNow = async (reason: 'manual' | 'quarter' | 'request' | 'close' | 'online' | 'start' = 'manual'): Promise<SyncResult> => {
  // الفرع ما بيرفعش على الموقع أبدًا، ولا حتى لو حد نادى الرفع من زرار أو من شاشة قديمة:
  // الرفع شغل الجهاز الرئيسي، والفرع بياخد كل حاجة من قاعدته.
  if (!isMainDevice()) return { ok: false, status: 'skipped', message: 'رفع بيانات الفرع بيتعمل من الجهاز الرئيسي، والجهاز ده فرعي.' }
  const config = readSyncConfig()
  if (!syncConfigured(config)) return { ok: false, status: 'skipped', message: 'مفيش كود محل وكود فرع مضبوطين.' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    writeSyncState({ lastAttemptAt: new Date().toISOString(), lastStatus: 'offline' })
    return { ok: false, status: 'offline', message: 'مفيش إنترنت دلوقتي، هنجرب لما يرجع.' }
  }
  // النسخة اللي على جهاز غير اللي اتنصبت عليه ما بترفعش. المحل شغال محلي، والربط بيتحدد وقت التنصيب.
  const machine = await refreshMachineBinding()
  if (machine.foreign) {
    writeSyncState({ lastAttemptAt: new Date().toISOString(), lastStatus: 'foreign', lastError: 'النسخة دي شغالة على جهاز غير اللي اتنصبت عليه. المحل شغال محلي، والرفع واقف.' })
    return { ok: false, status: 'skipped', message: 'النسخة دي شغالة على جهاز غير اللي اتنصبت عليه. الرفع واقف، والمحل شغال محلي.' }
  }
  if (running) { queued = true; return { ok: false, status: 'skipped', message: 'فيه رفع شغال، هيتكرر بعد ما يخلص.' } }
  // قاعدة: مش أكتر من رفعة في الدقيقة. لو اللوحة طلبت تحديث أو اليوم اتقفل في خلال الدقيقة دي،
  // الطلب بيتأجل لباقي الدقيقة بدل ما يترمي، فيتنفذ من غير ما نكسر القاعدة.
  const gap = minGapMs()
  if (reason !== 'manual' && lastPostAt && Date.now() - lastPostAt < gap) {
    const wait = gap - (Date.now() - lastPostAt) + 50
    if (reason === 'request' || reason === 'close') {
      window.clearTimeout(deferredTimer)
      deferredTimer = window.setTimeout(() => { deferredTimer = 0; void syncNow('request') }, wait)
      return { ok: true, status: 'skipped', message: 'الرفع هيتنفذ بعد ثواني، في الدقيقة الجاية.' }
    }
    return { ok: true, status: 'skipped', message: 'آخر رفعة كانت قريبة، مش هنكرر.' }
  }
  running = true
  writeSyncState({ lastAttemptAt: new Date().toISOString() })
  try {
    // الساعة اللي فاتت بتترفع كمان أول مرة بعد ما تقفل، عشان كل ساعة مقفولة تتسجل مرة واحدة على الأقل.
    const current = hourStart()
    const currentKey = hourKey(current)
    if (lastBucketKey && lastBucketKey !== currentKey) {
      const previous = new Date(current.getTime() - 3600000)
      await ingestHour(previous)
    }
    const result = await ingestHour(current)
    // الحضور والدرج بيتبعتوا مع نفس نبضة الساعة، عشان اللوحة ما تفضلش تقول «الفرع ما بعتش»
    // والكاشير شايف إن الحضور والدرج متسجلين على الجهاز.
    const ops = await pushOpsSnapshot(config)
    lastPostAt = Date.now()
    if (result.ok) {
      failureCount = 0
      lastBucketKey = currentKey
      const previous = readSyncState()
      // إشارة للوحة إن الرفع وصل: الشاشة بتقرا الأرقام على طول بدل ما تستنى.
      sendLiveSignal('synced', { branchId: config.branchId })
      writeSyncState({
        lastSuccessAt: new Date().toISOString(),
        // الساعة وصلت، وأي فشل في الحضور أو الدرج بيتكتب هنا عشان يبان في حالة الرفع.
        lastError: ops.ok ? '' : ops.message,
        lastStatus: 'ok',
        lastBucket: currentKey,
        // أول مرة يوصل الفرع للوحة بنسجلها بالاسم والوقت عشان تبان له في نظرة واحدة.
        ...(previous.lastSuccessAt ? {} : { firstSuccessAt: new Date().toISOString(), firstSuccessBranch: config.siteBranchName || config.branchName || config.branchCode }),
      })
    } else {
      failureCount += 1
      writeSyncState({ lastError: result.message, lastStatus: 'failed' })
    }
    return { ok: result.ok, status: result.ok ? 'ok' : 'failed', message: result.message }
  } catch (error) {
    failureCount += 1
    const message = error instanceof Error ? error.message : String(error)
    writeSyncState({ lastError: message, lastStatus: 'failed' })
    return { ok: false, status: 'failed', message }
  } finally {
    running = false
    if (queued) { queued = false; window.setTimeout(() => { void syncNow('request') }, 0) }
  }
}

export const syncBackoffMs = () => Math.min(REPOST_EVERY, 15000 * Math.pow(2, Math.min(failureCount, 5)))

// يوم التشغيل اللي بنشتغل عليه دلوقتي: المفتوح، ولو مفيش (بعد الإقفال) آخر يوم.
const resolveBusinessDayId = async (): Promise<string> => {
  if (!supabase) return ''
  const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
  if (!branch.data?.id) return ''
  const open = await supabase.from('business_days').select('id,status').eq('branch_id', branch.data.id).eq('status', 'open').order('business_date', { ascending: false }).limit(1).maybeSingle()
  if (open.data?.id) return String(open.data.id)
  const latest = await supabase.from('business_days').select('id,status').eq('branch_id', branch.data.id).order('business_date', { ascending: false }).limit(1).maybeSingle()
  return String(latest.data?.id || '')
}

// ---- الساعات اللي وصلت للوحة
// الرفع الدوري بيبعت الساعة الحالية بس. أي ساعة البرنامج كان مقفول فيها (أو النت كان قاطع)
// عمرها ما كانت بتتبعت، ورقم اليوم على اللوحة يفضل ناقص لحد ما اللوحة تطلب تحديث أو اليوم يتقفل.
// فبنحفظ الساعات اللي وصلت لكل يوم تشغيل، وكل نبضة بتبعت اللي لسه ناقص من الساعات اللي فيها أوردرات.
const HOURS_KEY = 'egsoft.sync.hours'
type UploadedHours = { dayId: string; hours: string[] }
const readUploadedHours = (): UploadedHours => {
  const saved = readJson<Partial<UploadedHours>>(HOURS_KEY) || {}
  return {
    dayId: String(saved.dayId || ''),
    hours: Array.isArray(saved.hours) ? saved.hours.filter((key): key is string => typeof key === 'string') : [],
  }
}
const isHourUploaded = (dayId: string, key: string) => {
  const saved = readUploadedHours()
  return saved.dayId === dayId && saved.hours.includes(key)
}
const markHourUploaded = (dayId: string, key: string) => {
  const saved = readUploadedHours()
  const hours = saved.dayId === dayId ? saved.hours : []
  if (!hours.includes(key)) hours.push(key)
  // يوم جديد بيبدأ بقايمة فاضية لوحده، فمفيش داعي نمسح حاجة.
  writeJson(HOURS_KEY, { dayId, hours } satisfies UploadedHours)
}

// إعادة رفع ساعات يوم تشغيل كامل مرة واحدة.
// السبب: التحصيل بيوصل بعد ساعة الأوردر. الطيار بيسلّم فلوسه في تصفية آخر اليوم، فالدفعة بتتسجل
// في ساعة متأخرة، وساعة الأوردر كانت اترفعت بدري وهي ناقصة تحصيل. ولحد دلوقتي الساعة القديمة
// ما كانتش بتترفع تاني أبدًا، فالمحصّل على اللوحة يفضل ناقص للأبد. فبنعيد رفع ساعات اليوم
// في اللحظتين اللي الرقم فيهما مهم: لما اللوحة تطلب تحديث، ولما اليوم يتقفل.
// الرفع upsert على نفس الساعة، فالتكرار مش بيعمل صفوف زيادة.
const uploadDayHours = async (businessDayId: string, onlyMissing: boolean): Promise<{ ok: boolean; hours: number; failed: number; message: string }> => {
  // نفس القاعدة على مستوى الساعات: أي محاولة رفع من الفرع بترجع من غير أي طلب على الموقع.
  if (!isMainDevice()) return { ok: true, hours: 0, failed: 0, message: '' }
  if (!supabase || !businessDayId) return { ok: true, hours: 0, failed: 0, message: '' }
  const config = readSyncConfig()
  if (!config.branchId || !config.ingestKey) return { ok: true, hours: 0, failed: 0, message: '' }
  const dayResult = await supabase.from('business_days').select('id,opened_at,closed_at').eq('id', businessDayId).maybeSingle()
  const openedAt = String(dayResult.data?.opened_at || '')
  if (!openedAt) return { ok: false, hours: 0, failed: 0, message: 'مش قادر أقرأ يوم التشغيل عشان أعيد رفع ساعاته.' }
  const openedMs = new Date(openedAt).getTime()
  const closedAt = String(dayResult.data?.closed_at || '')
  const closedMs = closedAt ? new Date(closedAt).getTime() : 0
  const ordersResult = await supabase.from('orders').select('created_at').eq('business_day_id', businessDayId)
  if (ordersResult.error) return { ok: false, hours: 0, failed: 0, message: describeDbError(ordersResult.error, 'تعذر قراءة ساعات اليوم') }
  // الساعات اللي فيها أوردرات بس، من غير ساعات فاضية تتبعت من غير داعي.
  const buckets = new Set<string>()
  for (const row of (ordersResult.data || []) as Record<string, unknown>[]) {
    const at = new Date(String(row.created_at || '')).getTime()
    if (!Number.isFinite(at)) continue
    if (Number.isFinite(openedMs) && at < openedMs) continue
    if (closedMs && at > closedMs) continue
    buckets.add(hourKey(hourStart(new Date(at))))
  }
  const keys = [...buckets].sort()
  const currentKey = hourKey(hourStart())
  let sent = 0
  let failed = 0
  for (const key of keys) {
    // الساعة الحالية بيبعتها الرفع الدوري بنفسه في نفس النبضة، فمش محتاجة تتبعت مرتين.
    if (onlyMissing && (key === currentKey || isHourUploaded(businessDayId, key))) continue
    const result = await ingestHour(new Date(key), readSyncConfig(), businessDayId)
    if (result.ok) {
      sent += 1
      markHourUploaded(businessDayId, key)
    } else {
      failed += 1
    }
  }
  return { ok: failed === 0, hours: sent, failed, message: failed ? 'فيه ' + failed + ' ساعة من اليوم ما اترفعتش على اللوحة.' : '' }
}

// إعادة رفع اليوم كله: لما اللوحة تطلب تحديث أو اليوم يتقفل. الرفع upsert على نفس الساعة.
export const repostBusinessDay = (businessDayId: string) => uploadDayHours(businessDayId, false)

// اللي لسه ماوصلش: بيتنادى في كل نبضة (وأول ما البرنامج يفتح) عشان ساعة اتقفل البرنامج فيها
// توصل لوحدها من غير ما حد يضغط حاجة على اللوحة.
export const syncMissingDayHours = async (): Promise<{ ok: boolean; hours: number; failed: number; message: string }> => {
  const businessDayId = await resolveBusinessDayId()
  if (!businessDayId) return { ok: true, hours: 0, failed: 0, message: '' }
  return uploadDayHours(businessDayId, true)
}

export const startBranchSync = () => {
  // الجهاز الفرعي ما بيرفعش ولا بيسجّل على موقع المالك: الرفع والسؤال عن الطلبات شغل الرئيسي بس،
  // والفرعي بياخد بياناته من قاعدة الرئيسي. اللي بيقدر يعمله الفرع على الموقع هو قراءة أكواد
  // طاولات الفرع (ورقة QR) بربط الرئيسي، عشان الطبعة تشتغل من أي جهاز في المحل.
  if (!isMainDevice()) return () => {}
  // كل تشغيل: كود المحل وكود الفرع بينشروا للبوابة، فالفرع ياخدهم منها بدل ما يفضل بكود
  // من المثبّت أو بكود ولّده على نفسه.
  publishCodes()
  // رابط صفحة المنيو اللي اتجاب قبل كده بينشر مع كل تشغيل، فجهاز فرعي اتضاف بعدين يلاقيه.
  publishMenuLink()
  const timers: number[] = []
  let stopped = false
  const safe = (task: () => Promise<unknown>) => { void task().catch(() => { /* الفشل بيتسجل في الحالة */ }) }

  // أول رفعة بعد دقيقة، وبعدها إعادة رفع الساعة الحالية كل ربع ساعة.
  // أول رفعة بعد دقيقة، وبعدها الساعة الحالية كل ربع ساعة، ومعه أي ساعة من اليوم لسه ماوصلتش.
  timers.push(window.setTimeout(() => {
    if (stopped) return
    safe(async () => { await syncNow('start'); await syncMissingDayHours() })
  }, MINUTE))
  timers.push(window.setInterval(() => {
    if (stopped) return
    if (failureCount && Date.now() - lastPostAt < syncBackoffMs()) return
    safe(async () => { await syncNow('quarter'); await syncMissingDayHours() })
  }, REPOST_EVERY))

  // سؤال اللوحة: كل دقيقة، ولو فيه طلب بنرفع على طول. مع الطلب بنعيد رفع ساعات اليوم كلها،
  // عشان تحصيل اتسجل بعد ساعة الأوردر (تصفية طيار مثلًا) يظهر على اللوحة مش يفضل ناقص.
  timers.push(window.setInterval(() => {
    if (stopped) return
    safe(async () => {
      const config = readSyncConfig()
      if (!config.branchId || !config.ingestKey) return
      const claim = await claimSyncRequest(config)
      if (claim.requested) {
        await syncNow('request')
        await repostBusinessDay(await resolveBusinessDayId())
      }
    })
  }, REQUEST_POLL))

  // إشارة من اللوحة إن صاحب المحل داس تحديث: بناخد الطلب على طول بدل ما نستنى
  // دورة السؤال (كانت كل دقيقة، فالتحديث كان بيقعد لحد دقيقة قبل ما يبدأ).
  const config0 = readSyncConfig()
  if (syncConfigured(config0)) configureLiveSignals(syncEndpoint(config0), syncKey(config0))
  const stopSignal = onLiveSignal('sync', (_event, payload) => {
    if (stopped) return
    const target = String(payload.branchId ?? '')
    const current = readSyncConfig()
    if (target && current.branchId && target !== current.branchId) return
    safe(async () => {
      const claim = await claimSyncRequest(current)
      if (!claim.requested) return
      await syncNow('request')
      await repostBusinessDay(await resolveBusinessDayId())
    })
  })

  // طابور الولاء: بيتصرّف مع نفس دورة الرفع، من غير ما يستنى الشبكة في أي شاشة.
  timers.push(window.setInterval(() => {
    if (stopped) return
    safe(() => import('./loyalty').then(m => m.drainLoyaltySyncQueue()))
  }, MINUTE))

  const onOnline = () => { if (!stopped) safe(() => syncNow('online')) }
  const onClose = (event: Event) => {
    if (stopped) return
    safe(async () => {
      // صفحة الإيراد بتبعت معرف اليوم اللي اتقفل، عشان الإقفال بيفتح يوم جديد وإحنا عايزين
      // نرفع ساعات اليوم المقفول هو.
      const detail = (event as CustomEvent<{ businessDayId?: string }>).detail
      await syncNow('close')
      await repostBusinessDay(String(detail?.businessDayId || '') || await resolveBusinessDayId())
      // الحضور والدرج بيتعادوا بعد الإقفال كمان: آخر حالة في اليوم بتوصل مع الإقفال.
      await pushOpsSnapshot()
    })
  }
  window.addEventListener('online', onOnline)
  window.addEventListener('egsoft:sync-now', onClose)

  return () => {
    stopped = true
    stopSignal()
    for (const timer of timers) { window.clearTimeout(timer); window.clearInterval(timer) }
    window.removeEventListener('online', onOnline)
    window.removeEventListener('egsoft:sync-now', onClose)
  }
}
