import { useEffect, useState } from 'react'
import { CONNECTION_LOST_EVENT, CONNECTION_RESTORED_EVENT, isConnectionLost, requestConnectionRetry } from '../lib/connection'

// حالة الاتصال بجهاز الكاشير الرئيسي: مؤشر صغير ثابت في الشريط الجانبي.
// بدل رسالة بحجم الصفحة بتزقّ الشاشة، الحالة بتفضل ظاهرة في سطر واحد، والكاشير
// بيدوس عليه عشان يجرب يوصل على طول.
export default function ConnectionStatus() {
  const [offline, setOffline] = useState(() => isConnectionLost())
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    const onLost = () => setOffline(true)
    const onBack = () => { setOffline(false); setRetrying(false) }
    window.addEventListener(CONNECTION_LOST_EVENT, onLost)
    window.addEventListener(CONNECTION_RESTORED_EVENT, onBack)
    return () => {
      window.removeEventListener(CONNECTION_LOST_EVENT, onLost)
      window.removeEventListener(CONNECTION_RESTORED_EVENT, onBack)
    }
  }, [])

  const retry = () => {
    if (!offline || retrying) return
    setRetrying(true)
    requestConnectionRetry()
    // المحاولة بترجع بنتيجة في نفس اللحظة تقريبًا؛ المؤقت بيمنع الزرار يفضل معلق
    // لو الشبكة خدت وقت أطول.
    window.setTimeout(() => setRetrying(false), 4000)
  }

  return <button
    type="button"
    className={'connection-status' + (offline ? ' offline' : '')}
    onClick={retry}
    title={offline ? 'مفيش اتصال بجهاز الكاشير الرئيسي. اضغط عشان تجرب توصل تاني.' : 'متصل بجهاز الكاشير الرئيسي'}
    aria-live="polite"
  >
    <span className="connection-dot"/>
    <span className="connection-label">{offline ? (retrying ? 'بنحاول نوصل...' : 'مفيش اتصال') : 'متصل'}</span>
  </button>
}
