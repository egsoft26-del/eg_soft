import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// وصلة الموقع: رابط مشروع Supabase اللي البرنامج بيرفع عليه، والمفتاح المنشور بتاعه.
//
// المصدر الوحيد هو ملف صغير على الجهاز (site.ini)، وبيتكتب من مكانين:
//   • connect-site.bat اللي جنب البرنامج — صاحب المحل بيفتحه ويكتب الرابط والمفتاح.
//   • شاشة «إعدادات الجهاز ده» جوه البرنامج — نفس الملف، فالاتنين ما يختلفوش أبدًا.
//
// الملف بيتقرا مرة واحدة عند التشغيل، والواجهة بتاخده جاهز. مفيش أي مفتاح خدمة هنا:
// المفتاح المنشور بس، وهو نفسه اللي الموقع بيشيله.
//
// الشكل (زي ملف المثبّت، عشان أي حد يفتحه بمحرر نصوص يفهمه):
//   [site]
//   url=https://xxxx.supabase.co
//   key=sb_publishable_...
//
// مسارات القراءة بالترتيب: مجلد بيانات البرنامج، وبعده ProgramData\EGSOFT، وبعده
// مجلد التنصيب. أول ملف فيه القيمتين هو اللي بيتستخدم، والكتابة بتحصل في أول
// مسار نقدر نكتب فيه (مجلد التنصيب دايمًا قابل للكتابة لأنه في بروفايل المستخدم).

export type SiteConnection = {
  url: string
  key: string
  // الملف اللي القيم اتقرت منه، أو فاضي لو مفيش وصلة متظبطة.
  source: string
}

export const SITE_FILE_NAME = 'site.ini'

export type SitePathOptions = {
  dataRoot: string
  programData?: string
  installDir: string
}

export const siteConfigPaths = (options: SitePathOptions): string[] => {
  const programData = options.programData || process.env.ProgramData || process.env.PROGRAMDATA || 'C:\\ProgramData'
  const paths = [
    join(options.dataRoot, SITE_FILE_NAME),
    join(programData, 'EGSOFT', SITE_FILE_NAME),
    join(options.installDir, SITE_FILE_NAME)
  ]
  return paths.filter((value, index) => paths.indexOf(value) === index)
}

// الملف بيتكتب UTF-8، وأي محرر نصوص على ويندوز ممكن يحفظه UTF-16 — بنقرا الاتنين.
const decode = (raw: Buffer): string => {
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString('utf16le')
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) return raw.subarray(3).toString('utf8')
  return raw.toString('utf8')
}

const readIni = (file: string): Record<string, string> => {
  const values: Record<string, string> = {}
  const text = decode(readFileSync(file)).replace(/^\uFEFF/, '')
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue
    const at = line.indexOf('=')
    if (at <= 0) continue
    values[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim()
  }
  return values
}

// الرابط بيتظبط: مسافات بتتشال، https:// بتتضاف لو ناقصة، والسلاش في الآخر بيتشال.
export const normalizeSiteUrl = (value: unknown): string => {
  let text = String(value ?? '').trim()
  if (!text) return ''
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text
  text = text.replace(/\/+$/, '')
  return text
}

export const validSiteUrl = (value: string): boolean =>
  /^https?:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/i.test(String(value || ''))

// المفتاح المنشور الجديد بيبدأ بـ sb_publishable_، والقديم JWT (eyJ...).
// بنقبل الاتنين، وبنرفض أي حاجة قصيرة أو فيها مسافات.
export const validSiteKey = (value: string): boolean => {
  const text = String(value || '').trim()
  if (text.length < 20 || /\s/.test(text)) return false
  return /^[A-Za-z0-9._-]+$/.test(text)
}

export const readSiteConnection = (paths: string[]): SiteConnection => {
  for (const file of paths) {
    try {
      if (!existsSync(file)) continue
      const values = readIni(file)
      const url = normalizeSiteUrl(values.url || '')
      const key = String(values.key || '').trim()
      if (url && validSiteUrl(url) && key) return { url, key, source: file }
    } catch {
      // ملف مش مقروء أو مش نص: بنجرّب اللي بعده
    }
  }
  return { url: '', key: '', source: '' }
}

export type SiteSaveResult = { ok: boolean; message: string; connection: SiteConnection }

// الحفظ: أول مسار نقدر نكتب فيه. المجلد بيتعمل لو مش موجود.
export const writeSiteConnection = (paths: string[], url: string, key: string): SiteSaveResult => {
  const cleanUrl = normalizeSiteUrl(url)
  const cleanKey = String(key || '').trim()
  if (!validSiteUrl(cleanUrl)) {
    return { ok: false, message: 'الرابط مش مظبوط. لازم يكون عنوان المشروع زي https://xxxx.supabase.co', connection: readSiteConnection(paths) }
  }
  if (!validSiteKey(cleanKey)) {
    return { ok: false, message: 'المفتاح مش مظبوط. الصق المفتاح المنشور (publishable) زي ما هو.', connection: readSiteConnection(paths) }
  }
  const body = '[site]\nurl=' + cleanUrl + '\nkey=' + cleanKey + '\n'
  const errors: string[] = []
  for (const file of paths) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body, 'utf8')
      return { ok: true, message: '', connection: { url: cleanUrl, key: cleanKey, source: file } }
    } catch (error) {
      errors.push(file + ': ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  return { ok: false, message: 'مش قادر أكتب ملف الإعداد: ' + (errors[0] || 'مفيش مسار متاح'), connection: readSiteConnection(paths) }
}

// فحص المشروع: طلب رخيص على إعدادات الدخول. بيرجع ok لو المشروع رد، وبيرجع سبب
// مفهوم لو الرابط غلط أو المفتاح مرفوض.
export type SiteCheck = { ok: boolean; message: string; status: number }

export const checkSiteProject = async (url: string, key: string, timeoutMs = 8000): Promise<SiteCheck> => {
  const cleanUrl = normalizeSiteUrl(url)
  if (!validSiteUrl(cleanUrl)) return { ok: false, message: 'الرابط مش مظبوط. لازم يكون عنوان المشروع زي https://xxxx.supabase.co', status: 0 }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(cleanUrl + '/auth/v1/settings', {
      method: 'GET',
      headers: { apikey: key, authorization: 'Bearer ' + key },
      signal: controller.signal
    })
    if (response.ok) return { ok: true, message: '', status: response.status }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: 'المشروع اترد عليه، بس المفتاح مرفوض. اتأكد إنك لصقت المفتاح المنشور (publishable) بالكامل.', status: response.status }
    }
    return { ok: false, message: 'المشروع رد بخطأ (' + response.status + '). اتأكد من رابط المشروع.', status: response.status }
  } catch {
    return { ok: false, message: 'مش قادر أوصل للمشروع على العنوان ده. اتأكد من الرابط وإن فيه نت.', status: 0 }
  } finally {
    clearTimeout(timer)
  }
}
