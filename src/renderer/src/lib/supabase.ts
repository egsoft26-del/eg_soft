import { createClient } from '@supabase/supabase-js'

// أول نافذة في كل تشغيل للتطبيق بتنسى جلسة الدخول القديمة، فالمستخدم بيسجل دخول من جديد بعد أي إغلاق.
// النوافذ التانية في نفس التشغيل بتكمل بنفس الجلسة، والإعدادات المحفوظة (زي ارتفاع الشريط) مبتتمسحش.
if (typeof window !== 'undefined' && window.egsoft?.freshLogin) {
  try {
    const authKeys: string[] = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key && /^sb-.*-auth-token/.test(key)) authKeys.push(key)
    }
    authKeys.forEach(key => window.localStorage.removeItem(key))
  } catch (error) {
    console.warn('تعذر مسح جلسة الدخول القديمة', error)
  }
}


const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isSupabaseConfigured = Boolean(url && publishableKey)

export const supabase = isSupabaseConfigured
  ? createClient(url, publishableKey)
  : null