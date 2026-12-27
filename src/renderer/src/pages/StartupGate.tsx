import { useState } from 'react'
import { AlertCircle, Database, RefreshCw } from 'lucide-react'

type Snapshot = { phase: string; step: string; progress: number; message: string; apiUrl: string; detail?: string; reason?: string; dataRoot?: string; ownerPassword?: string }

// شاشة التشغيل: بتظهر لحد ما قاعدة البيانات وخدمة الاتصال يبقوا جاهزين.
export default function StartupGate({ snapshot, onRetry, onOwnerPasswordSeen }: { snapshot: Snapshot | null; onRetry: () => void; onOwnerPasswordSeen?: () => void }) {
  const [showDetail, setShowDetail] = useState(false)
  const failed = snapshot?.phase === 'failed'
  const progress = Math.max(5, Math.min(100, Number(snapshot?.progress || 0)))
  return <div className="startup-gate" dir="rtl">
    <div className="startup-card">
      <div className="startup-icon"><Database size={26}/></div>
      <h1>بنشغّل قاعدة البيانات</h1>
      <p>{failed ? 'مش قادر أشغّل قاعدة البيانات على الجهاز ده.' : (snapshot?.message || 'بنجهّز البرنامج أول مرة...')}</p>
      {!failed && <div className="startup-bar"><span style={{ width: progress + '%' }}/></div>}
      {!failed && <small className="startup-step">{snapshot?.step || 'البداية'} · {progress}%</small>}
      {snapshot?.ownerPassword && <div className="startup-owner-password">
        <strong>كلمة سر المالك لأول مرة</strong>
        <p>البرنامج ولّد كلمة سر خاصة بالجهاز ده. اكتبها دلوقتي في مكان آمن، وبتتغير من أول ما تدخل.</p>
        <code dir="ltr">{snapshot.ownerPassword}</code>
        <small>لو قفلت البرنامج قبل ما تكتبها، هتلاقيها تاني هنا لما تفتحه.</small>
        {onOwnerPasswordSeen && <button type="button" className="primary-btn" onClick={onOwnerPasswordSeen}>كتبتها، كمّل</button>}
      </div>}
      {failed && <>
        {/* السبب الحقيقي اللي جاي من خطوة التشغيل، بالعربي، بدل رسالة عامة مقفولة. */}
        <div className="startup-error"><AlertCircle size={16}/> {snapshot?.reason || 'اتأكد إن مفيش نسخة تانية من البرنامج شغالة، وبعدين جرّب تاني.'}</div>
        <button type="button" className="primary-btn" onClick={onRetry}><RefreshCw size={16}/> إعادة المحاولة</button>
        <button type="button" className="startup-detail-btn" onClick={() => setShowDetail(value => !value)}>{showDetail ? 'إخفاء التفاصيل' : 'تفاصيل للمسؤول'}</button>
        {showDetail && <pre className="startup-detail" dir="auto">{snapshot?.detail || 'مفيش تفاصيل.'}</pre>}
      </>}
    </div>
  </div>
}
