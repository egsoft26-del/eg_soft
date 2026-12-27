// بديل موديول الاتصال بقاعدة البيانات وقت الاختبار.
// اختبار طلبات الطاولات بيمسك fetch بنفسه، فمحتاجش عميل حقيقي ولا @supabase/supabase-js.
export const supabase = null
export const isSupabaseConfigured = false
export const readDeviceConfig = () => ({ url: '', key: '', role: '', name: '' })
