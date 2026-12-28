import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeServerUrl } from './netAddress.ts'

// دور الجهاز بيتحدد وقت التثبيت، مش من جوه البرنامج.
// المثبّت بيسأل: الجهاز ده رئيسي ولا فرعي؟ ولو فرعي، بياخد كود الاتصال من الجهاز الرئيسي،
// وبيعمل ملف صغير في مجلد بيانات البرنامج. البرنامج بيقرا الملف ده عند كل تشغيل، وهو المصدر
// الوحيد للدور والعنوان والمفتاح. مفيش شاشة جوه البرنامج بتكتب فيهم.
//
// شكل الملف (المثبّت بيكتبه UTF-16LE مع BOM عشان الأسماء العربية تتحفظ صح):
//   [device]
//   role=main
//   link=
//   branchName=الفرع الرئيسي
//   currency=EGP
// أو
//   [device]
//   role=sub
//   link=egsoft://connect?url=http://192.168.1.20:8000&key=...&branch=...&currency=EGP

export type InstallerDeviceRole = 'main' | 'sub'
// اختيار التسطيب: أول مطعم بيتبني على الجهاز ده، ولا فرع بيتصل بمطعم موجود.
export type InstallerSetupMode = 'new' | 'branch'

export type InstallerDevice = {
  role: InstallerDeviceRole
  url: string
  key: string
  link: string
  // عنوان احتياطي (رقمي) لو اسم الجهاز ماردّش على الشبكة.
  fallbackUrl: string
  // رقم المحل: الفرع بيتأكد إنه وصل لنفس المحل مش لمحل تاني على نفس الشبكة.
  shopId: string
  // بيانات الفرع: الجهاز الرئيسي بيتسأل عنها وقت التثبيت، والفرعي بياخدها من كود الاتصال.
  branchName: string
  currency: string
  // بيانات المطعم والفرع اللي اتكتبت في المثبّت مرة واحدة. البرنامج بيعرضها ومش بيغيّرها
  // من جوه: اسم المطعم وكود الفرع.
  restaurantName: string
  // كود الفرع: المثبّت بقى ما بيكتبهوش (البرنامج بيولّده على الجهاز)، ولسه بنقراه عشان الأجهزة
  // اللي اتسطبت قبل التغيير ده تحتفظ بكودها. فاضي على أي تسطيب جديد.
  branchCode: string
  // كود المطعم اللي الفرع تابع له. بيتكتب في المثبّت على الأجهزة اللي بتتسطّب كفرع بس،
  // وهو اللي الفرع بيتسجل بيه تحت مطعمه على الموقع.
  restaurantCode: string
  setupMode: InstallerSetupMode
  // رسالة للمستخدم لو الكود اللي اتقرا وقت التثبيت مش مفهوم. فاضية لو كل حاجة تمام.
  problem: string
  // مسار الملف اللي الاختيار اتقرا منه.
  source: string
}

const FILE_NAME = 'installer-device.ini'

// نفس مجلد بيانات البرنامج (dataPath.ts بيسيبه ProgramData)، ولو البرنامج اختار مسار تاني
// بنجرب الاتنين عشان اختيار المثبّت ما يضيعش.
export const installerDevicePaths = (dataRoot: string): string[] => {
  const programData = process.env.ProgramData || process.env.PROGRAMDATA || 'C:\\ProgramData'
  const paths = [join(dataRoot, FILE_NAME), join(programData, 'EGSOFT', FILE_NAME)]
  return paths.filter((value, index) => paths.indexOf(value) === index)
}

// المثبّت بيكتب الملف UTF-16LE مع BOM (عشان العربي)، والبرنامج بيكتب علامة الدور ASCII.
// بنقرا الاتنين.
const decodeIni = (raw: Buffer): string => {
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString('utf16le')
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) return raw.subarray(3).toString('utf8')
  return raw.toString('utf8')
}

const readIni = (file: string): Record<string, string> => {
  const values: Record<string, string> = {}
  const text = decodeIni(readFileSync(file)).replace(/^\uFEFF/, '')
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';') || line.startsWith('[')) continue
    const at = line.indexOf('=')
    if (at <= 0) continue
    values[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  return values
}

// نفس كود الاتصال اللي الجهاز الرئيسي بيبنيه: egsoft://connect?url=http://HOST:8000&key=...
// العنوان بيتقبل http أو https، والمفتاح لازم يكون موجود. اسم الفرع والعملة اختياريين:
// الجهاز الرئيسي بيحطّهم في الكود عشان الفرعي ياخدهم من غير ما حد يكتبهم تاني.
//
// العنوان في url= بقى اسم الجهاز على الشبكة (زي http://DESKTOP-7Q2:8000) مش عنوان رقمي:
// اسم الجهاز مش بيتغيّر لما الراوتر يوزّع عنوان جديد. ولو الشبكة مابتترجمش الأسماء،
// الكود بيشيل العنوان الرقمي في ip= كاحتياطي، ورقم المحل في shop= عشان الفرع يتأكد من المحل.
export type ConnectLink = { url: string; key: string; fallbackUrl: string; shopId: string; branchName: string; currency: string }

const HOST_URL = /^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?\/?$/i

export const parseConnectLink = (value: string): ConnectLink | null => {
  const text = String(value || '').trim()
  if (!/^egsoft:\/\/connect\?/i.test(text)) return null
  let parsed: URL
  try { parsed = new URL(text) } catch { return null }
  const rawUrl = String(parsed.searchParams.get('url') || '').trim()
  const key = String(parsed.searchParams.get('key') || '').trim()
  if (!HOST_URL.test(rawUrl)) return null
  // العنوان بالشكل اللي البرنامج بيتعامل بيه: http://اسم:منفذ. لو الكود جاي من غير منفذ
  // أو المنفذ ملزوق في الاسم، بيتصلّح هنا مرة واحدة وبعدها كل حاجة بتقراه سليمة.
  const url = normalizeServerUrl(rawUrl)
  if (!url) return null
  if (!key) return null
  const rawFallback = String(parsed.searchParams.get('ip') || '').trim()
  const fallback = HOST_URL.test(rawFallback) ? normalizeServerUrl(rawFallback) : ''
  return {
    url,
    key,
    fallbackUrl: fallback && fallback !== url ? fallback : '',
    shopId: /^[A-Za-z0-9]{6,32}$/.test(String(parsed.searchParams.get('shop') || '').trim()) ? String(parsed.searchParams.get('shop') || '').trim() : '',
    branchName: String(parsed.searchParams.get('branch') || '').trim(),
    currency: normalizeCurrency(parsed.searchParams.get('currency'))
  }
}

// كود العملة بقى أي كود بيكتبه المستخدم في خانة المثبّت، مش اختيار بين EGP و SAR.
// بنشيل المسافات وبنحوّل الحروف لكبيرة، وبنقبل الحروف الإنجليزية بس (من 2 لـ 8 حروف):
// أي حاجة تانية بترجع فاضية عشان البرنامج يستخدم الافتراضي EGP. الكود المقبول بيتعرض
// جنب الأرقام كنص، فمفيش حاجة بتعتمد عليه في تنسيق ممكن يكسر لو الكود مش معروف.
const CURRENCY_CODE = /^[A-Z]{2,8}$/
const normalizeCurrency = (value: string | null): string => {
  const currency = String(value || '').trim().toUpperCase()
  return CURRENCY_CODE.test(currency) ? currency : ''
}

// علامة الدور اللي البرنامج بيكتبها كل تشغيل. المثبّت بيقراها لما يكون الجهاز اتنصب قبل
// ما يكون فيه ملف اختيار، عشان الترقية تفتكر الدور بدل ما ترجّعه رئيسي.
export const roleMarkerPath = (dataRoot: string): string => join(dataRoot, 'device-role.ini')

export const writeDeviceRoleMarker = (dataRoot: string, role: InstallerDeviceRole): void => {
  try { writeFileSync(roleMarkerPath(dataRoot), '[device]\r\nrole=' + role + '\r\n') } catch { /* مش مشكلة: الترقية هتسأل من جديد */ }
}

// الدور اللي البرنامج كتبه آخر تشغيل. بيتقرا لما ملف المثبّت يكون مش موجود (اتمسح أو اتنقل):
// جهاز اتسطّب فرع مايصحّش يرجع يشغّل قاعدة بيانات محلية على نفسه ويقعد لوحده.
export const readDeviceRoleMarker = (dataRoot: string): InstallerDeviceRole | '' => {
  try {
    const values = readIni(roleMarkerPath(dataRoot))
    return values.role === 'sub' ? 'sub' : values.role === 'main' ? 'main' : ''
  } catch { return '' }
}

// الجهاز الرئيسي بس هو اللي بيشغّل قاعدة بيانات محلية. أي حاجة تانية (فرعي، أو نسخة قديمة
// من غير اختيار مثبّت) مالهاش دعوة بتشغيل قاعدة بيانات محلية.
export const deviceRunsLocalDatabase = (device: InstallerDevice | null): boolean => device?.role === 'main'

// الرئيسي بالنسبة لحاجات المالك (كلمة سر موقع المالك): الفرعي بس هو اللي ممنوع،
// والنسخة اللي بتشتغل من غير ملف مثبّت بتتعامل كرئيسي عشان ما تتقفلش على نفسها.
export const deviceIsMain = (device: InstallerDevice | null): boolean => device?.role !== 'sub'

export const readInstallerDevice = (dataRoot: string): InstallerDevice | null => {
  for (const file of installerDevicePaths(dataRoot)) {
    if (!existsSync(file)) continue
    let values: Record<string, string>
    try { values = readIni(file) } catch { continue }
    const role: InstallerDeviceRole = values.role === 'sub' ? 'sub' : 'main'
    // كود الفرع بيتكتب في المثبّت بحروف كبيرة؛ لو اتكتب صغير بنكبّره هنا (نفس اللي الشاشات بتعمله).
    const branchCode = String(values.branchcode || '').trim().toUpperCase()
    const restaurantName = String(values.restaurantname || '').trim()
    const restaurantCode = String(values.restaurantcode || '').trim().toUpperCase()
    const setupMode: InstallerSetupMode = values.setupmode === 'branch' || values.setupmode === 'new'
      ? values.setupmode
      : (role === 'sub' ? 'branch' : 'new')
    if (role === 'main') {
      return {
        role,
        url: '',
        key: '',
        link: '',
        fallbackUrl: '',
        shopId: '',
        branchName: String(values.branchname || '').trim(),
        currency: normalizeCurrency(values.currency || null),
        restaurantName,
        branchCode,
        restaurantCode,
        setupMode,
        problem: '',
        source: file
      }
    }
    const link = values.link || ''
    const parsed = parseConnectLink(link)
    return {
      role,
      url: parsed?.url || '',
      key: parsed?.key || '',
      link,
      fallbackUrl: parsed?.fallbackUrl || '',
      shopId: parsed?.shopId || '',
      // اسم الفرع اللي اتكتب في المثبّت بيغلب اللي جوه كود الاتصال: ده اسم المكان اللي
      // صاحب المحل كتبه بنفسه، واللي جوه الكود اسم فرع الجهاز الرئيسي.
      branchName: String(values.branchname || '').trim() || parsed?.branchName || '',
      currency: normalizeCurrency(values.currency || null) || parsed?.currency || '',
      restaurantName,
      branchCode,
      restaurantCode,
      setupMode,
      problem: parsed ? '' : 'كود الاتصال اللي اتقرا وقت التثبيت مش مفهوم. أعد التثبيت بكود الجهاز الرئيسي.',
      source: file
    }
  }
  return null
}

// أوامر تحديث صف المطعم والفرع اللي بيتكتبوا وقت التنصيب، من بيانات المثبّت.
// البرنامج بيسجلهم في القاعدة مرة واحدة (applyInstallerIdentity في backend.ts)،
// وإعادة ضبط المصنع بتعيد نفس الأوامر عشان المحل يرجع بنفس الاسم والعملة.
// نص جوه استعلام SQL: علامة التنصيص بتتضاعف.
const sqlText = (value: string) => "'" + String(value).replace(/'/g, "''") + "'"

export const installerIdentityStatements = (device: InstallerDevice | null): string[] => {
  if (!device) return []
  const restaurantName = String(device.restaurantName || '').trim()
  const branchName = String(device.branchName || '').trim()
  const currency = String(device.currency || '').trim().toUpperCase()
  if (!restaurantName && !branchName && !currency) return []
  const restaurantRow = '(select id from public.restaurants order by created_at limit 1)'
  const statements: string[] = []
  if (restaurantName) statements.push('update public.restaurants set name = ' + sqlText(restaurantName) + ' where id = ' + restaurantRow + ';')
  if (currency) statements.push('update public.restaurants set currency_code = ' + sqlText(currency) + ' where id = ' + restaurantRow + ';')
  if (branchName) statements.push('update public.branches set name = ' + sqlText(branchName) + ' where id = (select id from public.branches order by created_at limit 1);')
  return statements
}
