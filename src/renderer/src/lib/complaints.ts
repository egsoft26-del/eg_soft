import { readSyncConfig, syncRpc, syncRegistered } from './branchSync'

// شكاوى العملاء اللي بتيجي من الكود اللي على الفاتورة.
// الشكوى بتتخزن على لوحة المالك (Supabase)، والجهاز بيسألها بمفتاح الفرع زي باقي نداءات الرفع:
// مفيش مفتاح خدمة في التطبيق، ومفيش قراءة مباشرة لجداول اللوحة.

export type Complaint = {
  id: string
  rating: number | null
  reason: string | null
  body: string | null
  phone: string | null
  created_at: string
  read_at: string | null
}

/** أسباب الشكوى زي ما الصفحة العامة بتبعتها. الكود هو اللي بيتخزن. */
export const COMPLAINT_REASONS: Record<string, string> = {
  food: 'الأكل',
  service: 'الخدمة',
  wait: 'الانتظار',
  clean: 'النظافة',
  price: 'السعر',
  other: 'حاجة تانية',
}

export const COMPLAINT_RATINGS: Record<number, string> = {
  1: 'سيء',
  2: 'مش حلو',
  3: 'عادي',
  4: 'حلو',
  5: 'ممتاز',
}

export const reasonLabel = (reason: string | null) =>
  reason ? COMPLAINT_REASONS[reason] || reason : ''

export const ratingLabel = (rating: number | null) =>
  rating && COMPLAINT_RATINGS[rating] ? COMPLAINT_RATINGS[rating] : ''

// الجدول اللي بيقول للشاشة إيه اللي اتغير. الشاشة بتسمعه عشان شكوى جديدة تبان
// من غير ما المستخدم يعمل تحديث بإيده.
export const COMPLAINTS_REFRESH_EVENT = 'egsoft:complaints-refresh'

const emptyResult = (message: string) => ({ ok: false, unread: 0, rows: [] as Complaint[], message })

/**
 * قراءة صندوق الشكاوى بتاع الفرع.
 * لو الجهاز لسه مش متسجل على الموقع، بنقولها بصراحة بدل ما نعرض صندوق فاضي
 * وكأنه مفيش شكاوى.
 */
export const fetchComplaints = async (
  limit = 60,
): Promise<{ ok: boolean; unread: number; rows: Complaint[]; message: string }> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) {
    return emptyResult('الفرع لسه مش متسجل على موقع المالك، فالشكاوى مش بتوصل للجهاز ده.')
  }
  const result = await syncRpc(
    'branch_complaints',
    { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_limit: limit },
    config,
  )
  // الاحتفاظ 30 يوم متحركة: بنطلب من اللوحة تشيل أي شكوى أقدم من 30 يوم مع كل قراءة.
  void syncRpc('purge_old_complaints', {}, config).catch(() => null)
  if (!result.ok) return emptyResult(result.message || 'تعذر تحميل الشكاوى.')
  const body = (Array.isArray(result.data) ? result.data[0] : result.data) as Record<string, unknown> | null
  if (!body || body.ok === false) return emptyResult(String(body?.error || 'تعذر تحميل الشكاوى.'))
  const rows = Array.isArray(body.rows) ? (body.rows as Complaint[]) : []
  return { ok: true, unread: Number(body.unread || 0) || 0, rows, message: '' }
}

/** تعليم شكوى كمقروءة. الحالة بتتخزن على اللوحة، فالموقع والتطبيق بيفضلوا متفقين. */
export const markComplaintRead = async (id: string): Promise<boolean> => {
  const config = readSyncConfig()
  if (!syncRegistered(config)) return false
  const result = await syncRpc(
    'branch_complaint_read',
    { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_complaint_id: id },
    config,
  )
  if (!result.ok) return false
  const body = (Array.isArray(result.data) ? result.data[0] : result.data) as Record<string, unknown> | null
  return body?.ok === true
}

/** عدّاد الشكاوى الجديدة لشاشة الإدارة: بنجيب صف واحد بس، والعدد بييجي معاه من اللوحة. */
export const fetchUnreadComplaints = async (): Promise<number> => {
  const result = await fetchComplaints(1)
  return result.ok ? result.unread : 0
}
