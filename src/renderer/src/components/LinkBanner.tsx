import { useEffect, useRef, useState } from 'react'
import { CloudOff, RefreshCw, Wifi } from 'lucide-react'
import type { LinkSnapshot } from '../lib/link'
import { isMainDevice } from '../lib/deviceRole'

// شريط حالة الوصلة للوحة: بيظهر في كل شاشة، وبيقول بصراحة إن طلبات الطاولات واقفة
// لما الوصلة تقطع، وبيقول إنها رجعت لما ترجع. مش بيعتمد على كابل الشبكة، وبياخد
// محاولتين فاشلتين قبل ما يظهر عشان ما يقلقش الكاشير من غير سبب.
const BACK_NOTICE_MS = 8000

export default function LinkBanner({ snapshot, onRetry }: { snapshot: LinkSnapshot; onRetry?: () => void }) {
  const [showBack, setShowBack] = useState(false)
  // كان في انقطاع قبل كده؟ في ref مش في state، عشان إخفاء رسالة الرجوع ما يلغيش المؤقت بتاعه.
  const wasDown = useRef(false)
  useEffect(() => {
    if (snapshot.kind === 'down' || snapshot.kind === 'refused') { wasDown.current = true; setShowBack(false); return }
    if (snapshot.kind === 'ok' && wasDown.current) {
      wasDown.current = false
      setShowBack(true)
      const timer = window.setTimeout(() => setShowBack(false), BACK_NOTICE_MS)
      return () => window.clearTimeout(timer)
    }
  }, [snapshot.kind, snapshot.recoveredAt])

  // الفرعي مالوش وصلة بموقع المالك، فما يعرضش أي بانر بيقول إن النت واقع بسببه.
  if (!isMainDevice()) return null

  if (snapshot.kind === 'down') return <div className="link-banner link-banner-down" role="alert">
    <CloudOff size={16}/>
    <span><strong>النت غير متصل — طلبات الطاولات واقفة.</strong> الكاشير شغال عادي، والرفع هيتم لوحده أول ما الوصلة ترجع.</span>
    <button type="button" onClick={onRetry}><RefreshCw size={14}/> جرّب دلوقتي</button>
  </div>

  if (snapshot.kind === 'refused') return <div className="link-banner link-banner-refused" role="alert">
    <CloudOff size={16}/>
    <span><strong>اللوحة مش بترد صح — طلبات الطاولات واقفة.</strong> النت شغال بس المشروع رافض الطلب. راجع الإعدادات أو كلّم صاحب البرنامج.</span>
    <button type="button" onClick={onRetry}><RefreshCw size={14}/> جرّب دلوقتي</button>
  </div>

  if (showBack) return <div className="link-banner link-banner-back" role="status">
    <Wifi size={16}/>
    <span><strong>الاتصال رجع — طلبات الطاولات شغالة تاني.</strong></span>
  </div>

  return null
}
