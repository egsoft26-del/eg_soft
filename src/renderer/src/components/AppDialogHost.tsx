import { useEffect, useRef, useState } from 'react'
import { settleDialog, subscribeDialogs, type AppDialogRequest } from '../lib/dialogs'

// شاشة الرسالة والتأكيد: بتترسم جوه البرنامج، ومفيش أي صندوق من ويندوز بيتفتح،
// فالكتابة في الخانات ما بتتكسرش بعدها (شوف src/renderer/src/lib/dialogs.ts).
export default function AppDialogHost() {
  const [request, setRequest] = useState<AppDialogRequest | null>(null)
  const confirmRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => subscribeDialogs(setRequest), [])

  useEffect(() => {
    if (!request) return
    // الزرار جاهز على طول: Enter بيأكد، وEsc بيلغي، من غير ما تحتاج تلمس الماوس.
    const focusTimer = window.setTimeout(() => confirmRef.current?.focus(), 30)
    const onKey = (event: KeyboardEvent) => {
      // الرسالة مفتوحة: Enter وEsc بيتحلّوا هنا، وما بيوصلوش للشاشة اللي وراها.
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); settleDialog(false); return }
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); settleDialog(true) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.clearTimeout(focusTimer); window.removeEventListener('keydown', onKey, true) }
  }, [request?.id])

  if (!request) return null

  return <div className="app-dialog-backdrop" dir="rtl" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) settleDialog(false) }}>
    <section
      className={'app-dialog' + (request.tone === 'danger' ? ' app-dialog-danger' : '')}
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-dialog-title"
      aria-describedby="app-dialog-message"
    >
      <h2 id="app-dialog-title">{request.title}</h2>
      <p id="app-dialog-message" className="app-dialog-message">{request.message}</p>
      <div className="app-dialog-actions">
        {request.kind === 'confirm' && <button type="button" className="app-dialog-cancel" onClick={() => settleDialog(false)}>{request.cancelLabel}</button>}
        <button type="button" ref={confirmRef} className="app-dialog-confirm" onClick={() => settleDialog(true)}>{request.confirmLabel}</button>
      </div>
    </section>
  </div>
}
