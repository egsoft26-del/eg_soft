import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// دور الجهاز بيتحدد وقت التثبيت، مش من جوه البرنامج.
// المثبّت بيسأل: الجهاز ده رئيسي ولا فرعي؟ ولو فرعي، بياخد كود الاتصال من الجهاز الرئيسي،
// وبيعمل ملف صغير في مجلد بيانات البرنامج. البرنامج بيقرا الملف ده عند كل تشغيل، وهو المصدر
// الوحيد للدور والعنوان والمفتاح. مفيش شاشة جوه البرنامج بتكتب فيهم.
//
// شكل الملف (المثبّت بيكتبه بـ WriteINIStr):
//   [device]
//   role=main
//   link=
// أو
//   [device]
//   role=sub
//   link=egsoft://connect?url=http://192.168.1.20:8000&key=...

export type InstallerDeviceRole = 'main' | 'sub'

export type InstallerDevice = {
  role: InstallerDeviceRole
  url: string
  key: string
  link: string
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

const readIni = (file: string): Record<string, string> => {
  const values: Record<string, string> = {}
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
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
// العنوان بيتقبل http أو https، والمفتاح لازم يكون موجود.
export const parseConnectLink = (value: string): { url: string; key: string } | null => {
  const text = String(value || '').trim()
  if (!/^egsoft:\/\/connect\?/i.test(text)) return null
  let parsed: URL
  try { parsed = new URL(text) } catch { return null }
  const url = String(parsed.searchParams.get('url') || '').trim().replace(/\/+$/, '')
  const key = String(parsed.searchParams.get('key') || '').trim()
  if (!/^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/i.test(url)) return null
  if (!key) return null
  return { url, key }
}

// علامة الدور اللي البرنامج بيكتبها كل تشغيل. المثبّت بيقراها لما يكون الجهاز اتنصب قبل
// ما يكون فيه ملف اختيار، عشان الترقية تفتكر الدور بدل ما ترجّعه رئيسي.
export const roleMarkerPath = (dataRoot: string): string => join(dataRoot, 'device-role.ini')

export const writeDeviceRoleMarker = (dataRoot: string, role: InstallerDeviceRole): void => {
  try { writeFileSync(roleMarkerPath(dataRoot), '[device]\r\nrole=' + role + '\r\n') } catch { /* مش مشكلة: الترقية هتسأل من جديد */ }
}

// الجهاز الرئيسي بس هو اللي بيشغّل قاعدة بيانات محلية. أي حاجة تانية (فرعي، أو نسخة قديمة
// من غير اختيار مثبّت) مالهاش دعوة بتشغيل قاعدة بيانات محلية.
export const deviceRunsLocalDatabase = (device: InstallerDevice | null): boolean => device?.role === 'main'

export const readInstallerDevice = (dataRoot: string): InstallerDevice | null => {
  for (const file of installerDevicePaths(dataRoot)) {
    if (!existsSync(file)) continue
    let values: Record<string, string>
    try { values = readIni(file) } catch { continue }
    const role: InstallerDeviceRole = values.role === 'sub' ? 'sub' : 'main'
    if (role === 'main') return { role, url: '', key: '', link: '', problem: '', source: file }
    const link = values.link || ''
    const parsed = parseConnectLink(link)
    return {
      role,
      url: parsed?.url || '',
      key: parsed?.key || '',
      link,
      problem: parsed ? '' : 'كود الاتصال اللي اتقرا وقت التثبيت مش مفهوم. أعد التثبيت بكود الجهاز الرئيسي.',
      source: file
    }
  }
  return null
}
