import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Copy, HardDriveDownload } from 'lucide-react'
import { formatBusinessDate } from '../lib/businessDay'

// نتيجة النسخة الاحتياطية اللي بتاخدها العملية الرئيسية وقت إقفال يوم التشغيل.
// نسخة واحدة لكل يوم تشغيل، باسم تاريخ اليوم ده.
export type ShiftCloseBackup =
  | { state: 'running' }
  | { state: 'done'; ok: boolean; date: string; path: string; error: string; errorDetail: string }
  | { state: 'exists'; date: string }
  | { state: 'off' }

// بعد إقفال يوم التشغيل: بنقول للكاشير إن الإقفال تم، وإن النسخة الاحتياطية اتعملت (أو ليه ما اتعملتش).
// النسخة نفسها بتتعمل في العملية الرئيسية، والشاشة دي بتستنى نتيجتها وبتعرضها بس.
export default function ShiftCloseDialog({ dayDate, backup, onClose }: { dayDate: string; backup: ShiftCloseBackup; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const copyPath = async () => {
    if (backup.state !== 'done' || !backup.path) return
    try { await navigator.clipboard.writeText(backup.path); setCopied(true) } catch { setCopied(false) }
  }

  return <div className="pos-dialog-backdrop" dir="rtl">
    <div className="pos-action-dialog shift-close-dialog" role="dialog" aria-modal="true" aria-labelledby="shift-close-title">
      <h2 id="shift-close-title"><CheckCircle2 size={18}/> اتقفل يوم التشغيل {dayDate}</h2>
      <p className="shift-close-line">أي أوردر جديد هيتسجل في يوم تشغيل جديد.</p>

      {backup.state === 'running' && <div className="shift-close-backup running">
        <span className="shift-close-spinner"/>
        <span>بناخد نسخة احتياطية من قاعدة البيانات...</span>
      </div>}

      {backup.state === 'off' && <div className="shift-close-backup running">
        <HardDriveDownload size={15}/>
        <span>النسخة الاحتياطية بتتاخد على جهاز الكاشير الرئيسي.</span>
      </div>}

      {backup.state === 'exists' && <div className="shift-close-backup running">
        <HardDriveDownload size={15}/>
        <span>نسخة يوم {formatBusinessDate(backup.date)} كانت موجودة بالفعل، فمافيش نسخة تانية اتعملت.</span>
      </div>}

      {backup.state === 'done' && backup.ok && <div className="shift-close-backup ok">
        <strong><CheckCircle2 size={15}/> اتعملت نسخة احتياطية لليوم ده</strong>
        <div className="shift-close-meta"><span>النسخة</span><b>{formatBusinessDate(backup.date)}</b></div>
        <div className="shift-close-path"><span>المكان</span><code dir="ltr">{backup.path}</code></div>
        <button type="button" className="shift-close-copy" onClick={() => void copyPath()}><Copy size={13}/> {copied ? 'اتنسخ' : 'انسخ مكان النسخة'}</button>
      </div>}

      {backup.state === 'done' && !backup.ok && <div className="shift-close-backup failed">
        <strong><AlertTriangle size={15}/> النسخة الاحتياطية ما اتعملتش</strong>
        <p>{backup.error || 'النسخة ما كملتش.'}</p>
        {backup.errorDetail && <code dir="ltr">{backup.errorDetail}</code>}
        <small>الإقفال نفسه اتسجل عادي. اتأكد إن فيه مساحة على القرص، وافتح مجلد النسخ من إعدادات الجهاز لو عايز تتأكد.</small>
      </div>}

      <div className="pos-dialog-actions"><button type="button" className="primary-btn" onClick={onClose}>تمام</button></div>
    </div>
  </div>
}
