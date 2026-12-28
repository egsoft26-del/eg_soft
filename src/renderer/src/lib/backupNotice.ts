// رسالة النسخة الاحتياطية اللي بتظهر وقت إقفال يوم التشغيل.
// النسخة بتتاخد بعد الإقفال، فبنقول للكاشير ساعتها إنها اتعملت (أو ليه ما اتعملتش)،
// والرسالة بتختفي لوحدها بعد شوية. مفيش أي حاجة بتتحفظ على الجهاز: مفيش حالة
// متخزنة ولا ملف، فالرسالة مابترجعش تاني لما البرنامج يفتح في يوم تاني.

export const BACKUP_NOTICE_EVENT = 'egsoft:backup-notice'

// مدة الظهور: اللي نجح بيمشي لوحده، واللي فشل بيفضل لحد ما الكاشير يقفله،
// لأن معناه إن اليوم ده مالوش نسخة.
export const BACKUP_NOTICE_HIDE_MS = 8000
export const BACKUP_NOTICE_OFF_HIDE_MS = 6000

export type BackupNoticeKind = 'ok' | 'exists' | 'off' | 'failed'
export type BackupNotice = { kind: BackupNoticeKind; text: string; hideAfterMs: number }

// نتيجة نسخة يوم التشغيل زي ما العملية الرئيسية بترجعها (أو مفيش، لو الشاشة مش متوصلة بيها).
export type DayCloseBackupResult = { enabled?: boolean; skipped?: boolean; error?: string; errorDetail?: string } | null | undefined

export const backupNotice = (result: DayCloseBackupResult, failure?: unknown): BackupNotice => {
  if (failure !== undefined) {
    const reason = String(failure || '').trim()
    return { kind: 'failed', text: 'النسخة الاحتياطية ما اتعملتش' + (reason ? ': ' + reason : '.'), hideAfterMs: 0 }
  }
  if (!result || result.enabled === false) {
    return { kind: 'off', text: 'النسخة الاحتياطية بتتاخد على جهاز الكاشير الرئيسي.', hideAfterMs: BACKUP_NOTICE_OFF_HIDE_MS }
  }
  if (result.skipped) {
    return { kind: 'exists', text: 'نسخة اليوم ده كانت موجودة بالفعل، فمافيش نسخة تانية اتعملت.', hideAfterMs: BACKUP_NOTICE_HIDE_MS }
  }
  if (result.error) {
    return { kind: 'failed', text: 'النسخة الاحتياطية ما اتعملتش: ' + result.error, hideAfterMs: 0 }
  }
  return { kind: 'ok', text: 'اتعملت نسخة احتياطية لليوم ده', hideAfterMs: BACKUP_NOTICE_HIDE_MS }
}

// الرسالة بتتبعت بنافذة الحدث، فأي شاشة في البرنامج تقدر تعرضها، ومافيش حاجة بتتخزن.
export const publishBackupNotice = (notice: BackupNotice) => {
  try { window.dispatchEvent(new CustomEvent(BACKUP_NOTICE_EVENT, { detail: notice })) } catch { /* مفيش نافذة */ }
}

export const subscribeBackupNotice = (listener: (notice: BackupNotice) => void) => {
  const handler = (event: Event) => {
    const notice = (event as CustomEvent<BackupNotice>).detail
    if (notice && notice.text) listener(notice)
  }
  window.addEventListener(BACKUP_NOTICE_EVENT, handler)
  return () => window.removeEventListener(BACKUP_NOTICE_EVENT, handler)
}
