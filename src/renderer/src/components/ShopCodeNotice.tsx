import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { acknowledgeShopCodeNotice, pendingShopCodeNotice, type ShopCodeNotice as Notice } from '../lib/branchSync'

// كود المطعم: الموقع بيعمله وقت تسجيل أول مطعم، وهو اللي صاحب المطعم بيدخل بيه على موقع
// المالك ويشوف كل فروعه تحته. بيتعرض مرة واحدة مع زرار نسخ، وبيتقفل لما يأكده.
// التسجيل بيحصل في الخلفية مع أول رفع، فالشاشة بتبص على الملف المحفوظ كل شوية.
export default function ShopCodeNotice() {
  const [notice, setNotice] = useState<Notice | null>(() => pendingShopCodeNotice())
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (notice) return
    const timer = window.setInterval(() => {
      const next = pendingShopCodeNotice()
      if (next) setNotice(next)
    }, 4000)
    return () => window.clearInterval(timer)
  }, [notice])

  if (!notice) return null

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(notice.code)
      setCopied(true)
    } catch { setCopied(false) }
  }

  const close = () => {
    acknowledgeShopCodeNotice()
    setNotice(null)
  }

  return <div className="shop-code-overlay" role="dialog" aria-modal="true" dir="rtl">
    <div className="shop-code-card">
      <h3>كود المطعم بتاعك</h3>
      <p>الكود ده بيدخلك على موقع المالك وتشوف بيه كل فروعك تحته. احتفظ بيه: مش بيتغير.</p>
      <div className="shop-code-value" dir="ltr">{notice.code}</div>
      <div className="shop-code-actions">
        <button type="button" className="primary-btn" onClick={() => void copy()}>
          {copied ? <><Check size={16} /> اتنسخ</> : <><Copy size={16} /> انسخ الكود</>}
        </button>
        <button type="button" className="shop-code-close" onClick={close}>تمام</button>
      </div>
      {notice.restaurant ? <small>المطعم: {notice.restaurant}</small> : null}
    </div>
  </div>
}
