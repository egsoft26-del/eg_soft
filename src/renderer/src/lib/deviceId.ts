// بصمة الجهاز اللي الترخيص مربوط بيها. البرنامج في الـmain بيقراها من ويندوز (MachineGuid)،
// والترخيص صف لكل جهاز: كل نسخة بتسأل عن ترخيص الجهاز اللي شغالة عليه وبس.
let cached: string | null = null

export const currentDeviceId = async (): Promise<string> => {
  if (cached !== null) return cached
  try {
    const result = await window.egsoft?.identityRead?.()
    cached = String(result?.machineId || '')
  } catch { cached = '' }
  return cached
}

// النسخة المتزامنة: بتترجع فاضية لو البصمة لسه ما اتقرتش.
export const deviceIdNow = () => cached || ''
