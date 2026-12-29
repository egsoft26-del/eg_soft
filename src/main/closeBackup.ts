// منطق قفلة البرنامج: بنسأل «هل تريد الإغلاق؟»، ولو أيوه بناخد نسخة من البيانات
// **قبل** ما العملية تقفل، وبعدها بنقفل. المنطق هنا منفصل عن Electron عشان يتختبر
// من غير ما نفتح نافذة.
export type CloseFlowDeps = {
  ask: () => Promise<boolean>
  backup: () => Promise<{ ok: boolean; path: string; message: string }>
  tellFailure: (message: string) => Promise<void> | void
  log?: (message: string) => void
}

export type CloseFlowResult = { close: boolean; backupPath: string; backupOk: boolean }

// الترتيب مهم: السؤال → النسخة → القفل. لو النسخة فشلت بنقول السبب وبنقفل برضه،
// لأن قفل البرنامج مابيستناش إذن قاعدة بيانات واقفة.
export const runCloseFlow = async (deps: CloseFlowDeps): Promise<CloseFlowResult> => {
  const wants = await deps.ask()
  if (!wants) return { close: false, backupPath: '', backupOk: false }
  const backup = await deps.backup()
  if (!backup.ok) {
    deps.log?.('close backup failed: ' + backup.message)
    await deps.tellFailure('البرنامج هيتقفل، بس النسخة الاحتياطية ما اتاخدتش: ' + (backup.message || 'سبب غير معروف'))
  } else {
    deps.log?.('close backup ok: ' + backup.path)
  }
  return { close: true, backupPath: backup.path, backupOk: backup.ok }
}
