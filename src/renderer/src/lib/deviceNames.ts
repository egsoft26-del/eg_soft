// أسماء الأجهزة: كل جهاز بيسجّل اسمه (اسم الجهاز اللي اتسجل بيه في ويندوز) في
// قاعدة البرنامج المشتركة أول ما يفتح، فأي شاشة تقدر تقول «مين قفل الفاتورة»
// بالاسم بدل «الجهاز الرئيسي» و«غير معروف».
import { supabase } from './supabase'
import { readSharedLink, writeSharedLink } from './sharedLinks'
import { currentDevice } from './deviceHalls'

const KEY = (deviceId: string) => 'device_name:' + String(deviceId || '').trim()

const hostName = async (): Promise<string> => {
  try {
    const info = await (window as unknown as { egsoft?: { deviceInfo?: () => Promise<{ hostname?: string }> } }).egsoft?.deviceInfo?.()
    return String(info?.hostname || '').trim()
  } catch { return '' }
}

// اسم الجهاز ده: اسم ويندوز، ولو مش متاح بنستخدم اللي محفوظ، وأخيرًا «جهاز».
export const myDeviceName = async (): Promise<string> => {
  const device = await currentDevice()
  const saved = await readSharedLink(KEY(device.deviceId))
  if (saved) return saved
  const host = await hostName()
  if (host) { void writeSharedLink(KEY(device.deviceId), host); return host }
  return 'جهاز'
}

// بيسجّل اسم الجهاز ده في القاعدة المشتركة (بيتنادى مرة عند فتح البرنامج).
// لو صاحب المحل كتب اسم بنفسه، بنسيب اسمه — الاسم اللي بيكتبه هو اللي بيفضل.
export const registerDeviceName = async (): Promise<void> => {
  const device = await currentDevice()
  if (!device.deviceId) return
  const saved = await readSharedLink(KEY(device.deviceId))
  if (saved) return
  const host = await hostName()
  if (!host) return
  void writeSharedLink(KEY(device.deviceId), host)
}

// الاسم اللي صاحب المحل بيكتبه للجهاز ده (مثال: «كاشير ١»). بيفضل هو الاسم اللي
// بيتعرض في كل الشاشات بدل كود الجهاز.
export const setMyDeviceName = async (name: string): Promise<string> => {
  const device = await currentDevice()
  if (!device.deviceId) return ''
  const clean = String(name || '').trim()
  if (!clean) return ''
  await writeSharedLink(KEY(device.deviceId), clean)
  return clean
}

// خريطة اسم لكل جهاز: من صالات الأجهزة (الاسم اللي اتسجل مع الصالة)، وبعدها من
// سجل الأسماء المشترك، وأخيرًا «جهاز» + آخر ٤ حروف من المعرّف (مش «غير معروف»).
export const deviceNameMap = async (known: Map<string, string>): Promise<Map<string, string>> => {
  const map = new Map(known)
  if (!supabase) return map
  try {
    const result = await supabase.from('shared_links').select('key,value').like('key', 'device_name:%')
    for (const row of ((result.error ? [] : result.data) || []) as { key: string; value: string }[]) {
      const id = String(row.key || '').replace('device_name:', '')
      const name = String(row.value || '').trim()
      if (id && name && !map.has(id)) map.set(id, name)
    }
  } catch { /* السجل مش شرط */ }
  return map
}

export const nameForDevice = (map: Map<string, string>, deviceId: string): string => {
  const id = String(deviceId || '').trim()
  if (!id) return 'جهاز'
  const known = map.get(id)
  if (known) return known
  return 'جهاز ' + id.slice(-4)
}
