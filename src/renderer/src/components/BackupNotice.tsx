import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, HardDriveDownload, X } from 'lucide-react'
import { subscribeBackupNotice, type BackupNotice as Notice } from '../lib/backupNotice'

// رسالة النسخة الاحتياطية: بتظهر لحظة ما النسخة بتتعمل وقت إقفال يوم التشغيل،
// بتقول إنها اتعملت، وبتختفي لوحدها. مفيش حاجة بتتحفظ على الجهاز، فمابتظهرش
// تاني لما البرنامج يفتح.
export default function BackupNotice() {
  const [notice, setNotice] = useState<Notice | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
  const hide = () => { stopTimer(); setNotice(null) }

  useEffect(() => {
    const unsubscribe = subscribeBackupNotice(next => {
      stopTimer()
      setNotice(next)
      if (next.hideAfterMs > 0) timer.current = setTimeout(() => setNotice(null), next.hideAfterMs)
    })
    return () => { unsubscribe(); stopTimer() }
  }, [])

  if (!notice) return null
  const failed = notice.kind === 'failed'
  return <div className={'backup-notice ' + (failed ? 'failed' : 'ok')} role="status" dir="rtl">
    {notice.kind === 'ok' ? <CheckCircle2 size={17}/> : failed ? <AlertTriangle size={17}/> : <HardDriveDownload size={17}/>}
    <span className="backup-notice-text">{notice.text}</span>
    {failed && <button type="button" onClick={hide}><X size={13}/> إخفاء</button>}
  </div>
}
