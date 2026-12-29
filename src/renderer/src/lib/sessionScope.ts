// جلسة الدخول مربوطة بتشغيل البرنامج: العملية الرئيسية بتدي كل نوافذ التشغيل رقم واحد،
// والتوكن بيتحفظ تحت الرقم ده. يعني قفل البرنامج وفتحه تاني بيرجع لشاشة الدخول من الأول،
// وأي نافذة تانية بتتفتح في نفس التشغيل بتشوف نفس الجلسة.
export const SESSION_STORAGE_PREFIX = 'egsoft.session.'

export type KeyValueStorage = {
  readonly length: number
  key: (index: number) => string | null
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

// الشكل اللي عميل قاعدة البيانات بيستخدمه لحفظ الجلسة.
export type AuthStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export const launchSessionPrefix = (launchId: string) => `${SESSION_STORAGE_PREFIX}${launchId}.`

// التخزين اللي بيتحفظ فيه التوكن: نفس المفاتيح اللي عميل قاعدة البيانات بيكتبها،
// بس متحفظة جوه نطاق رقم التشغيل، فتشغيل جديد مابيلاقيش توكن التشغيل اللي قبله.
export const launchScopedStorage = (storage: AuthStorage, launchId: string): AuthStorage => {
  const prefix = launchSessionPrefix(launchId)
  return {
    getItem: (key) => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
    removeItem: (key) => storage.removeItem(prefix + key)
  }
}

// أي توكن قديم بيتشال من الجهاز: جلسات التشغيلات اللي فاتت، والتوكنات اللي كانت بتتحفظ
// على المفتاح الافتراضي بتاع قاعدة البيانات قبل التغيير ده.
// إعدادات الجهاز (egsoft.server.* و egsoft.device.*) مالهاش علاقة بالجلسة ومابتلمسش.
export const clearStaleSessions = (storage: KeyValueStorage, launchId: string): string[] => {
  const current = launchSessionPrefix(launchId)
  const stale: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (!key) continue
    if (key.startsWith(SESSION_STORAGE_PREFIX)) {
      if (!key.startsWith(current)) stale.push(key)
      continue
    }
    if (/^sb-.*auth/i.test(key)) stale.push(key)
  }
  stale.forEach(key => storage.removeItem(key))
  return stale
}
