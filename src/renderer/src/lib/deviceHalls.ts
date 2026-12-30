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
// على أي صالة — ومفيش أي استثناء للرئيسي: اللي مش متعلم عليه مابيوصلهوش.
export const hallsForDevice = (assignments: HallAssignment[], deviceId: string): string[] => {
  const id = String(deviceId || '').trim()
  if (!id) return []
  return assignments.filter(row => String(row.device_id || '').trim() === id).map(row => row.hall_id).filter(Boolean)
}

// الطاولات اللي شاشة الصالات بتعرضها للجهاز ده: طاولات صالاته المتعلمة عليه بس.
// مفيش صالة متعلمة = مفيش طاولات، وده بيطبّق على الرئيسي والفرعي بنفس الطريقة.
export const tablesForDevice = <T extends { hallId: string }>(tables: T[], assignments: HallAssignment[], deviceId: string): T[] => {
  const mine = hallsForDevice(assignments, deviceId)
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

// الدليفري والتيك أواي: نفس فكرة الصالات، بس نوع الطلب بدل الصالة.
//   • كل جهاز بيتعلم عليه الأنواع اللي بيستقبلها، وأكتر من جهاز يقدروا ياخدوا نفس النوع.
//   • الطلب بيظهر على كل الأجهزة اللي عليها علامة نوعه، وأول واحد يقرر بيكسب.
//   • مفيش أي علامة على أي جهاز: الطلب بيفضل مستني في الطابور لحد ما جهاز يتعلم
//     على نوعه. الرئيسي مالوش أي استثناء — اللي مش متعلم عليه مابيوصلهوش.
export type OrderChannel = 'delivery' | 'takeaway'

export const orderChannels: OrderChannel[] = ['delivery', 'takeaway']

export type ChannelAssignment = { device_id: string; channel: OrderChannel; device_name: string }

export const channelLabel = (channel: OrderChannel): string => channel === 'delivery' ? 'الدليفري' : 'التيك أواي'

// الأجهزة المسؤولة عن نوع الطلب. فاضية معناها مفيش حد مسؤول، والرئيسي بيعرضه زي الأول.
export const devicesForChannel = (assignments: ChannelAssignment[], channel: OrderChannel): string[] => {
  const ids = assignments.filter(row => row.channel === channel).map(row => String(row.device_id || '').trim()).filter(Boolean)
  return Array.from(new Set(ids))
}

// الجهاز ده مسؤول عن النوع ده؟
export const deviceHasChannel = (assignments: ChannelAssignment[], channel: OrderChannel, deviceId: string): boolean =>
  devicesForChannel(assignments, channel).includes(String(deviceId || '').trim())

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

const channelRows = (data: unknown): ChannelAssignment[] => (Array.isArray(data) ? data : []).map((row) => {
  const item = row as Record<string, unknown>
  const channel = String(item.channel || '')
  return { device_id: String(item.device_id || ''), channel: (channel === 'takeaway' ? 'takeaway' : 'delivery') as OrderChannel, device_name: String(item.device_name || '') }
}).filter(row => row.device_id)

// كل علامات الدليفري والتيك أواي في الفرع.
export const listDeviceChannels = async (): Promise<ChannelAssignment[]> => {
  if (!supabase) return []
  try {
    const result = await supabase.from('device_channels').select('device_id,channel,device_name')
    if (result.error) return []
    return channelRows(result.data)
  } catch { return [] }
}

// الجهاز بيسجّل نفسه مسؤول عن نوع طلب. أكتر من جهاز مسموح على نفس النوع.
export const setDeviceChannel = async (input: { channel: OrderChannel; deviceId: string; deviceName: string; on: boolean }): Promise<{ ok: boolean; message: string }> => {
  if (!supabase) return { ok: false, message: 'قاعدة البيانات مش متصلة.' }
  const deviceId = String(input.deviceId || '').trim()
  if (!deviceId) return { ok: false, message: 'تعذر قراءة رقم الجهاز ده، فمش هينفع نحفظ عليه النوع.' }
  try {
    if (!input.on) {
      const removed = await supabase.from('device_channels').delete().eq('device_id', deviceId).eq('channel', input.channel)
      if (removed.error) return { ok: false, message: 'تعذر شيل النوع من الجهاز: ' + describeDbError(removed.error, 'تعذر تنفيذ العملية') }
      return { ok: true, message: '' }
    }
    const result = await supabase.from('device_channels').upsert({
      device_id: deviceId,
      channel: input.channel,
      device_name: String(input.deviceName || '').trim(),
    }, { onConflict: 'device_id,channel' })
    if (result.error) return { ok: false, message: 'تعذر حفظ النوع على الجهاز: ' + describeDbError(result.error, 'تعذر تنفيذ العملية') }
    return { ok: true, message: '' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) } }
}
