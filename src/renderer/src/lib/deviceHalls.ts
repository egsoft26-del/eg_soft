import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { readDeviceRole, type DeviceRole } from './deviceRole'
import { currentMachineId } from './branchSync'

// الصالات على الأجهزة: كل جهاز مسؤول عن صالات معينة، وطلب الطاولة اللي جاي من كود QR
// بيظهر على الجهاز المسؤول عن صالة الطاولة بس.
//   • الصالة الواحدة على جهاز واحد (hall_id مفتاح أساسي في الجدول).
//   • صالة مش متحددة على أي جهاز: الرئيسي بيعرض طلبها زي الأول، عشان مايضيعش طلب عميل.
//   • الأجهزة كلها بتقرا نفس قاعدة الرئيسي، فالاختيار بيتخزن هناك وبيبان من أي جهاز.

export type HallAssignment = { hall_id: string; device_id: string; device_name: string }

// اسم الجهاز اللي بيتعرض في الإعدادات. الفرعي بيتعرف بآخر 4 حروف من بصمته،
// لأن مفيش اسم مكتوب لأجهزة الفرع في أي مكان تاني.
export const deviceLabel = (role: DeviceRole, machineId: string): string => {
  if (role === 'main') return 'الجهاز الرئيسي'
  const tail = String(machineId || '').replace(/[^0-9a-zA-Z]/g, '').slice(-4).toUpperCase()
  return tail ? 'جهاز فرعي ' + tail : 'جهاز فرعي'
}

// مين مسؤول عن الصالة دي؟ فاضي معناها محدش خدها.
export const hallOwner = (assignments: HallAssignment[], hallId: string): string => {
  if (!hallId) return ''
  const row = assignments.find(item => item.hall_id === hallId)
  return row ? String(row.device_id || '') : ''
}

// اسم الجهاز المسؤول عن الصالة، للعرض في الإعدادات.
export const hallOwnerName = (assignments: HallAssignment[], hallId: string): string => {
  const row = assignments.find(item => item.hall_id === hallId)
  return row ? String(row.device_name || '') : ''
}

// صالات الجهاز: الصالات المتعلمة عليه. القايمة الفاضية معناها إن الجهاز مش متعلم
// على أي صالة، وساعتها شاشة الصالات بتعرض كل الطاولات زي الأول.
export const hallsForDevice = (assignments: HallAssignment[], deviceId: string): string[] => {
  const id = String(deviceId || '').trim()
  if (!id) return []
  return assignments.filter(row => String(row.device_id || '').trim() === id).map(row => row.hall_id).filter(Boolean)
}

// الطاولات اللي شاشة الصالات بتعرضها للجهاز ده: طاولات صالاته بس.
export const tablesForDevice = <T extends { hallId: string }>(tables: T[], assignments: HallAssignment[], deviceId: string): T[] => {
  const mine = hallsForDevice(assignments, deviceId)
  if (!mine.length) return tables
  const allowed = new Set(mine)
  return tables.filter(table => allowed.has(table.hallId))
}

// الطلب ده يظهر على الجهاز اللي مسك الطلب، ولا يتبعت للجهاز المسؤول عن الصالة؟
// 'show' = اعرضه هنا، 'handoff' = سجّله للجهاز ده.
export type OrderRoute = 'show' | 'handoff'

export const routeForDevice = (input: { hallId: string; assignments: HallAssignment[]; myDeviceId: string }): { route: OrderRoute; deviceId: string } => {
  const owner = hallOwner(input.assignments, input.hallId)
  // مفيش صالة أو مفيش جهاز مسؤول: اللي ماسك الطلب بيعرضه، زي ما كان بيحصل قبل الاختيار.
  if (!owner || owner === input.myDeviceId) return { route: 'show', deviceId: input.myDeviceId }
  return { route: 'handoff', deviceId: owner }
}

// الجهاز اللي إحنا شغالين عليه: بصمته والاسم اللي بيتعرض.
export const currentDevice = async (): Promise<{ deviceId: string; label: string }> => {
  const machineId = await currentMachineId()
  return { deviceId: String(machineId || ''), label: deviceLabel(readDeviceRole(), machineId) }
}

const rowsOf = (data: unknown): HallAssignment[] => (Array.isArray(data) ? data : []).map((row) => {
  const item = row as Record<string, unknown>
  return { hall_id: String(item.hall_id || ''), device_id: String(item.device_id || ''), device_name: String(item.device_name || '') }
}).filter(row => row.hall_id)

// كل الاختيارات في الفرع. قراءة الجدول مش ممكنة لو القاعدة مش متصلة، والنتيجة
// وقتها فاضية: يعني مفيش جهاز مسؤول، وده بيرجّعنا لسلوك ما قبل الاختيار.
export const listHallAssignments = async (): Promise<HallAssignment[]> => {
  if (!supabase) return []
  try {
    const result = await supabase.from('device_halls').select('hall_id,device_id,device_name')
    if (result.error) return []
    return rowsOf(result.data)
  } catch { return [] }
}

// الجهاز بيسجّل نفسه مسؤول عن صالة. الصالة على جهاز واحد: لو كانت على جهاز تاني
// بننقلها للجهاز ده بدل ما نرفض، لأن ده اللي بيقصده صاحب المطعم لما بيدوس عليها هنا.
export const assignHallToDevice = async (input: { hallId: string; deviceId: string; deviceName: string }): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  if (!input.hallId) return { ok: false, message: 'الصالة مش محددة.' }
  if (!String(input.deviceId || '').trim()) return { ok: false, message: 'تعذر قراءة رقم الجهاز ده، فمش هينفع نحفظ عليه الصالة.' }
  try {
    const result = await supabase.from('device_halls').upsert({
      hall_id: input.hallId,
      device_id: String(input.deviceId).trim(),
      device_name: String(input.deviceName || '').trim(),
    }, { onConflict: 'hall_id' })
    if (result.error) return { ok: false, message: 'تعذر حفظ الصالة على الجهاز: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}

// شيل الصالة من الجهاز ده بس: لو الصالة على جهاز تاني ما بنلمسهاش.
export const clearHallAssignment = async (input: { hallId: string; deviceId: string }): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  if (!input.hallId) return { ok: false, message: 'الصالة مش محددة.' }
  try {
    let query = supabase.from('device_halls').delete().eq('hall_id', input.hallId)
    if (String(input.deviceId || '').trim()) query = query.eq('device_id', String(input.deviceId).trim())
    const result = await query
    if (result.error) return { ok: false, message: 'تعذر شيل الصالة من الجهاز: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}
