import { createClient } from '@supabase/supabase-js'
import { createFetchWithTimeout } from './fetchTimeout'
import { clearStaleSessions, launchScopedStorage } from './sessionScope'
import { normalizeServerUrl } from './serverUrl'

// جلسة الدخول بتتحفظ تحت رقم التشغيل اللي العملية الرئيسية بتديه لكل نافذة، فكل مرة البرنامج
// يتقفل ويتفتح تاني بيبدأ من شاشة الدخول ويطلب المستخدم والباسورد من الأول.
// النوافذ التانية في نفس التشغيل بتشارك نفس الجلسة، وإعدادات الجهاز (عنوان الجهاز الرئيسي،
// المفتاح، الدور، الاسم) مالهاش علاقة بالجلسة وبتفضل زي ما هي.
const sessionLaunchId = typeof window === 'undefined' ? '' : String(window.egsoft?.sessionLaunchId || '')
if (typeof window !== 'undefined' && sessionLaunchId) {
  try {
    clearStaleSessions(window.localStorage, sessionLaunchId)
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
    // العنوان بيتصلّح هنا: أي قيمة قديمة اتخزنت ناقصة (اسم من غير منفذ، أو اسم التزق فيه
    // المنفذ) بتتحوّل لـhttp://اسم:منفذ قبل ما العميل يتبني، عشان الطلبات ما تروحش لعنوان مكسور.
    return { url: normalizeServerUrl(resolvedUrl || installed.url), key: resolvedKey || installed.key, role: 'client', name: window.localStorage.getItem('egsoft.device.name') || '' }
  }
  const savedUrl = window.localStorage.getItem('egsoft.server.url') || ''
  const savedKey = window.localStorage.getItem('egsoft.server.key') || ''
  return {
    url: normalizeServerUrl(savedUrl || fallbackUrl),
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
  ? createClient(url, publishableKey, {
      auth: {
        // مفتاح ثابت للجلسة: العنوان اللي البرنامج بيتصل بيه بيتغيّر (اسم الجهاز الرئيسي مرة،
        // وعنوانه على الشبكة مرة تانية)، ولو المفتاح كان متبني على العنوان كانت الجلسة بتضيع
        // والكاشير يتطرد من غير ما يعمل حاجة.
        storageKey: 'egsoft.auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        // الجلسة بتتحفظ في نطاق التشغيل بس، فالتشغيل الجديد مابيلاقيش جلسة قديمة يفتحها.
        ...(sessionLaunchId ? { storage: launchScopedStorage(window.localStorage, sessionLaunchId) } : {})
      },
      global: { fetch: createFetchWithTimeout() }
    })
  : null