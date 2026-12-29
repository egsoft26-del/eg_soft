// اسم القسم متسجل مرة واحدة بس على مستوى المطعم كله، مش مرة في كل بارتيشن
// (قيد القاعدة menu_categories_restaurant_id_name_key على restaurant_id و name).
// يعني لو صاحب المطعم سمّى قسم «مفطر» في بارتيشن، وحاول يضيف «مفطر» في بارتيشن تاني،
// القاعدة بترفض الإدخال بـ23505، والشاشة كانت بتقول «فيه سجل بنفس البيانات موجود بالفعل»
// من غير ما تقول القسم فين — وقائمة الأقسام بتعرض البارتيشن المختار بس، فمفيش قدامه أي حاجة.
//
// عشان كده قبل ما نحفظ بنشوف القسم اللي اسمه هو هو موجود فين، ونقرر:
// نفس البارتيشن = وقّف وقول له، بارتيشن تاني = اقترح تنقله للبارتيشن اللي اختاره.

export type CategoryNameRow = { id: string; name: string; partition_id: string; is_active: boolean }

// الاسم بيتقارن بعد شيل المسافات ومن غير فرق بين الحروف الكبيرة والصغيرة.
export const normalizeCategoryName = (name: string) => name.trim().toLowerCase()

// أول قسم اسمه زي الاسم المكتوب، من غير الصف اللي بيتعدّل نفسه.
export function findCategoryClash(rows: CategoryNameRow[], name: string, ignoreId?: string | null): CategoryNameRow | null {
  const wanted = normalizeCategoryName(name)
  if (!wanted) return null
  for (const row of rows) {
    if (ignoreId && row.id === ignoreId) continue
    if (normalizeCategoryName(row.name) === wanted) return row
  }
  return null
}
