import { currentMachineId, readSyncConfig, syncRegistered, syncRpc } from './branchSync'

// أرقام المطعم اللي بتظهر للعميل في صفحة طلب المنيو (دليفري/تيك أواي).
// بتتحفظ في قاعدة البرنامج، وبتترفع للوحة عشان الصفحة العامة تقراها — نفس عقد
// باقي الرفع: رقم الفرع ومفتاحه والجهاز المعتمد. البرنامج ما بيكوّنش أي رابط أو رقم
// من عنده، والصفحة بتعرض اللي اترفع هنا.
export const pushBranchContacts = async (mobile: string, landline: string): Promise<{ ok: boolean; message: string }> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return { ok: false, message: 'الفرع لسه مش مربوط بحساب صاحب المطعم على الموقع.' }
  try {
    const result = await syncRpc('push_branch_contacts', {
      p_branch_id: config.branchId,
      p_ingest_key: config.ingestKey,
      p_mobile: mobile || null,
      p_landline: landline || null,
      p_machine_id: await currentMachineId(),
    })
    if (!result.ok) return { ok: false, message: result.message || 'تعذر رفع الأرقام.' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, message: String(body.error || 'الموقع رفض الأرقام.') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}
