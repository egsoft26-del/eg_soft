// رسالة عربية قصيرة ومفهومة لأي خطأ جاي من قاعدة البيانات، من غير نص قاعدة البيانات ولا أكواد.
type DbErrorLike = { message?: string | null; code?: string | null; details?: string | null } | null | undefined

const textOf = (error: DbErrorLike) => [error?.message, error?.details].filter(Boolean).join(' ')

// كود الترخيص المنتهي: القاعدة بترفض الأوردر وبتكتب الرسالة العربية بنفسها،
// فبنعرضها للكاشير زي ما هي بدل ما نستبدلها برسالة عامة.
const LICENCE_CODE = 'LIC01'

export const isUniqueViolation = (error: DbErrorLike) => {
  const message = textOf(error)
  return error?.code === '23505' || /duplicate key|unique constraint|already exists/i.test(message)
}

// خطأ مؤقت معناه «الخدمة لسه بتقوم» مش «فيه مشكلة في البيانات»: خدمة الاتصال بترد 503
// لحد ما تحمّل السكيما، والطلب اللي بيوصل قبل كده بيفشل من غير أي غلطة من المستخدم.
// الشاشات بتعيد المحاولة لوحدها على الأخطاء دي، وما بتقلقش المستخدم برسالة حمراء.
export const isTransientDbError = (error: DbErrorLike) => {
  const message = textOf(error)
  const code = String(error?.code || '').trim().toUpperCase()
  if (code === 'PGRST002' || code === 'PGRST000' || code === 'PGRST001') return true
  if (code === '503' || code === '502' || code === '504') return true
  return /service unavailable|schema cache|could not query the database|failed to fetch|networkerror|load failed|econnrefused|econnreset|etimedout|fetch failed|aborterror/i.test(message)
}

export const describeDbError = (error: DbErrorLike, fallback: string) => {
  const message = textOf(error)
  if (error?.code === LICENCE_CODE) return String(error?.message || '').trim() || 'انتهت صلاحية ترخيص البرنامج، فالأوردرات موقوفة.'
  if (!message) return fallback
  if (/orders_one_open_per_table/i.test(message)) return 'الطاولة دي فيها أوردر مفتوح بالفعل.'
  if (isUniqueViolation(error)) return 'فيه سجل بنفس البيانات موجود بالفعل. راجع البيانات وجرب تاني.'
  if (/violates foreign key|23503/i.test(message)) return 'الحاجة دي مربوطة ببيانات تانية، فمش ممكن تتغير دلوقتي.'
  if (/row-level security|permission denied|42501/i.test(message)) return 'مش عندك صلاحية تعمل الحاجة دي.'
  if (/null value in column|not-null|23502/i.test(message)) return 'فيه بيانات مطلوبة ناقصة. كمّلها وجرب تاني.'
  if (/failed to fetch|networkerror|load failed|fetch failed|econnrefused|econnreset|timeout/i.test(message)) return 'مش قادر أوصل لقاعدة البيانات. اتأكد من الشبكة وجرب تاني.'
  // رسائل القاعدة المكتوبة بالعربي هي شروط عمل مقصودة (تسليم قبل التجهيز، عمولة اتدفعت،
  // يوم مقفول...) — بتتعرض زي ما هي بدل «تعذر إتمام العملية» اللي مابتقولش حاجة.
  if (/[\u0600-\u06FF]/.test(message)) return message.trim()
  return fallback
}
