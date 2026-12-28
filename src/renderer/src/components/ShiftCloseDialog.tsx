import { CheckCircle2 } from 'lucide-react'

// بعد إقفال يوم التشغيل: بنقول للكاشير إن الإقفال تم. رسالة النسخة الاحتياطية
// بقت إشعار بيظهر لوحده لحظة ما النسخة بتتعمل وبيختفي (BackupNotice).
export default function ShiftCloseDialog({ dayDate, onClose }: { dayDate: string; onClose: () => void }) {
  return <div className="pos-dialog-backdrop" dir="rtl">
    <div className="pos-action-dialog shift-close-dialog" role="dialog" aria-modal="true" aria-labelledby="shift-close-title">
      <h2 id="shift-close-title"><CheckCircle2 size={18}/> اتقفل يوم التشغيل {dayDate}</h2>
      <p className="shift-close-line">أي أوردر جديد هيتسجل في يوم تشغيل جديد.</p>
      <div className="pos-dialog-actions"><button type="button" className="primary-btn" onClick={onClose}>تمام</button></div>
    </div>
  </div>
}
