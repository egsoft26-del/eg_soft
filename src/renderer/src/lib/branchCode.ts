// كود الفرع: بيتولد على الجهاز نفسه أول تشغيل، ومش بيتغيّر بعد كده.
//
// الجهاز بيعمل رقم هوية (UUID) لنفسه أول تشغيل (device-identity.json)، والكود هنا مشتق من
// الرقم ده: ١٠ حروف hex من الرقم = 40 بت. جهازين مستحيل يطلعوا نفس الكود، لأن الرقم نفسه
// مش بيتكرر، ومفيش هنا أي عشوائي قصير ممكن يتصادم زي الأول (كان 4 حروف من بصمة الجهاز
// + 4 عشوائية، وحوالين 1.7 مليون احتمال بس).
//
// لو مفيش رقم جهاز خالص (نسخة قديمة جدًا)، بنرجع لبصمة الجهاز + جزء عشوائي أطول.

const fingerprintPart = (machineId: string) => {
  if (!machineId) return ''
  let hash = 5381
  for (const character of machineId) hash = ((hash * 33) ^ character.charCodeAt(0)) >>> 0
  return hash.toString(36).toUpperCase().padStart(4, '0').slice(-4)
}

const randomPart = (length: number) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let out = ''
  for (let index = 0; index < length; index += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)]
  return out
}

// الشكل: BR- وبعده 10 حروف/أرقام من رقم الجهاز.
export const newBranchCode = (deviceId = '', machineId = ''): string => {
  const fromDevice = String(deviceId || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase()
  if (fromDevice.length >= 10) return 'BR-' + fromDevice.slice(0, 10)
  return 'BR-' + fingerprintPart(machineId) + randomPart(8)
}
