// روابط مشتركة بين أجهزة الفرع، محفوظة في قاعدة البرنامج نفسها.
// الجهاز الفرعي بيقرا من نفس القاعدة، فمابيبقاش محتاج بوابة الرئيسي عشان
// يطبع كود الشكوى على الفاتورة.
import { supabase } from './supabase'

const text = (value: unknown) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))

export const readSharedLink = async (key: string): Promise<string> => {
  if (!supabase) return ''
  try {
    const result = await supabase.from('shared_links').select('value').eq('key', key).maybeSingle()
    if (result.error) return ''
    return text((result.data as { value?: string } | null)?.value).trim()
  } catch { return '' }
}

export const writeSharedLink = async (key: string, value: string): Promise<boolean> => {
  if (!supabase) return false
  try {
    const result = await supabase.from('shared_links').upsert({ key, value: String(value || '').trim(), updated_at: new Date().toISOString() }, { onConflict: 'key' })
    return !result.error
  } catch { return false }
}
