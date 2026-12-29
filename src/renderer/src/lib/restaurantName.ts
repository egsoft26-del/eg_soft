import { supabase } from './supabase'

// اسم المطعم بييجي من صف المطعم في قاعدة البيانات، ومفيش اسم مكتوب في الكود.
// الشاشات بتقراه، وعنوان النافذة بيتحدّث من غير ما البرنامج يتقفل ويتفتح.
export type RestaurantIdentity = { id: string; name: string }

export const readRestaurant = async (): Promise<RestaurantIdentity | null> => {
  if (!supabase) return null
  const result = await supabase.from('restaurants').select('id,name').order('is_active', { ascending: false }).limit(1).maybeSingle()
  if (result.error || !result.data?.id) return null
  return { id: String(result.data.id), name: String(result.data.name || '') }
}

// هيدر أي ورقة بتتطبع: اسم المطعم المسجل في الأبلكيشن، مش اسم البرنامج.
// نفس مصدر الفاتورة (صف المطعم في قاعدة البيانات). لو الاسم لسه مش متسجل بنرجع اسم
// البرنامج، أحسن ما الورقة تطلع من غير اسم خالص.
export const printHeaderName = (name: string | null | undefined): string => String(name || '').trim() || 'EG SOFT'

// عنوان النافذة: «اسم المطعم | EG SOFT POS»، ولو الاسم فاضي يبقى اسم البرنامج لوحده.
export const applyWindowTitle = (name: string) => {
  try { void window.egsoft?.setRestaurantName?.(String(name || '').trim()) } catch { /* النافذة مش موجودة في المتصفح */ }
}
