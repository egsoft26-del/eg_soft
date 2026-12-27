// بديل موديول الاتصال بقاعدة البيانات وقت الاختبار.
// اختبار طلبات الطاولات بيمسك fetch بنفسه، فمحتاجش عميل حقيقي ولا @supabase/supabase-js.
// الاختبار اللي عايز عميل مزيف بيحطه على globalThis قبل ما يستورد الكود.
export const supabase = globalThis.__supabaseFake ?? null
export const isSupabaseConfigured = false
export const readDeviceConfig = () => ({ url: '', key: '', role: '', name: '' })
