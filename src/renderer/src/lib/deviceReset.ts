// مسح هوية المحل من الجهاز: بيستخدمه أمر «نقل الجهاز لمحل تاني» اليدوي،
// وبيسخدمه كمان تسليم الجهاز بعد موافقة اللوحة على النقل (النسخة اللي على جهاز غير جهازها).

export const BRANCH_IDENTITY_KEYS = [
  'egsoft.sync.config', 'egsoft.sync.state', 'egsoft.sync.subscription',
  'egsoft.sync.moveRequest', 'egsoft.identity', 'egsoft.license', 'egsoft.license.lastSeenAt',
  'egsoft.menu.slug', 'egsoft.menu.url',
]

export const clearLocalBranchIdentity = () => {
  for (const key of BRANCH_IDENTITY_KEYS) { try { window.localStorage.removeItem(key) } catch { /* مش موجود */ } }
}

// تسليم الجهاز بعد موافقة اللوحة: نسخة احتياطية إجبارية في مجلد البرنامج، وأرشفة مجلد بيانات
// المحل القديم، وبعدها مسح الهوية وإعادة تشغيل البرنامج عشان يقوم كأنه تنصيب جديد.
export const handoverMachine = async (): Promise<{ ok: boolean; message: string; backupPath?: string; archivedTo?: string }> => {
  const bridge = window.egsoft
  if (!bridge?.handoverReset) return { ok: false, message: 'النسخة دي مش قادرة تعمل التسليم لوحدها.' }
  const result = await bridge.handoverReset()
  if (!result?.ok) return { ok: false, message: result?.message || 'التسليم مافيش نجحش.' }
  clearLocalBranchIdentity()
  window.setTimeout(() => { void bridge.reloadApp?.() }, 800)
  return { ok: true, message: 'الجهاز اتسلّم وبيبدأ من جديد.', backupPath: result.backupPath, archivedTo: result.archivedTo }
}
