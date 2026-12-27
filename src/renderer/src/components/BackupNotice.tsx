import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'

type QuitReport = { id: string; at: string; ok: boolean; path: string; error: string; timedOut: boolean }

const when = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

// نسخة القفل: النافذة بتتقفل قبل ما الكاشير يشوف النتيجة، فبنحكي له اللي حصل أول ما البرنامج يفتح تاني.
// بتظهر مرة واحدة: بعد ما يقراها بنمسحها من على الجهاز.
export default function BackupNotice() {
  const [report, setReport] = useState<QuitReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [taken, setTaken] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let alive = true
    void window.egsoft?.backupQuitReport?.()
      .then(value => { if (alive) setReport(value || null) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])

  if (!report) return null
  const close = () => { setReport(null); void window.egsoft?.backupQuitAck?.() }
  const takeNow = async () => {
    setBusy(true); setProblem('')
    try {
      const result = await window.egsoft?.backupNow?.()
      if (result && !result.error) setTaken(true)
      else setProblem(result?.error || 'النسخة ما كملتش.')
    } catch (error) { setProblem(String(error)) }
    setBusy(false)
  }

  return <div className={'backup-notice ' + (report.ok ? 'ok' : 'failed')} role="status" dir="rtl">
    {report.ok ? <CheckCircle2 size={17}/> : <AlertTriangle size={17}/>}
    <span className="backup-notice-text">
      {report.ok
        ? <>آخر نسخة احتياطية اتعملت وقت ما البرنامج قفل: <b>{when(report.at)}</b> — محفوظة في مجلد النسخ على الجهاز.</>
        : <>النسخة الاحتياطية وقت ما البرنامج قفل ما اتعملتش: <b>{report.error || 'النسخة ما كملتش.'}</b>{report.timedOut ? ' البرنامج قفل قبل ما تخلص عشان مايتعلقش.' : ''}</>}
      {taken && <b> اتعملت نسخة جديدة دلوقتي.</b>}
      {problem && <b> {problem}</b>}
    </span>
    {!report.ok && !taken && <button type="button" onClick={() => void takeNow()} disabled={busy}>{busy ? 'بناخد نسخة...' : 'خد نسخة دلوقتي'}</button>}
    <button type="button" onClick={close}>إخفاء</button>
  </div>
}
