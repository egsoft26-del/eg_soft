import { createClient } from '@supabase/supabase-js'
import { createFetchWithTimeout } from './fetchTimeout'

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


// إعدادات الاتصال بتتقرا من الإعدادات المحفوظة على الجهاز، والقيم اللي جوه ملف .env بتبقى الاحتياطي لو الجهاز لسه ماتظبطش.
// لو المثبّت قال إن الجهاز فرعي، العنوان والمفتاح من المثبّت بس: البرنامج مايقراش حاجة المستخدم يقدر يغيّرها.
export const readDeviceConfig = () => {
  const fallbackUrl = String(import.meta.env.VITE_SUPABASE_URL || '')
  const fallbackKey = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '')
  if (typeof window === 'undefined') return { url: fallbackUrl, key: fallbackKey, role: '', name: '' }
  const installed = window.egsoft?.installerDevice
  if (installed && installed.role === 'sub') {
    // جهاز فرعي: العنوان والمفتاح اللي اتقرا وقت التثبيت. ولو البرنامج لقى الجهاز الرئيسي
    // على عنوان جديد (الـDHCP غيّر العنوان أو الاسم بقى هو الأساس)، العنوان الجديد هو اللي بيتستخدم.
    // مفيش رجوع للاحتياطي عشان مايتوصلش بمشروع تاني بالغلط.
    const resolvedUrl = window.localStorage.getItem('egsoft.server.url') || ''
    const resolvedKey = window.localStorage.getItem('egsoft.server.key') || ''
    return { url: resolvedUrl || installed.url, key: resolvedKey || installed.key, role: 'client', name: window.localStorage.getItem('egsoft.device.name') || '' }
  }
  const savedUrl = window.localStorage.getItem('egsoft.server.url') || ''
  const savedKey = window.localStorage.getItem('egsoft.server.key') || ''
  return {
    url: savedUrl || fallbackUrl,
    key: savedKey || fallbackKey,
    role: window.localStorage.getItem('egsoft.device.role') || '',
    name: window.localStorage.getItem('egsoft.device.name') || ''
  }
}

const deviceConfig = readDeviceConfig()
const url = deviceConfig.url
const publishableKey = deviceConfig.key

export const isSupabaseConfigured = Boolean(url && publishableKey)

export const supabase = isSupabaseConfigured
  // كل طلب ليه سقف انتظار، فأي طلب بيعلق بيرجع خطأ اتصال والشاشة بتقول السبب بدل ما تفضل واقفة.
  ? createClient(url, publishableKey, { global: { fetch: createFetchWithTimeout() } })
  : null