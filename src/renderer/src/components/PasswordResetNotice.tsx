import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { isMainDevice } from '../lib/deviceRole'
import { askedAgoText, type PasswordResetRequest } from '../lib/passwordResets'
import { readPendingPasswordResets, syncRegistered } from '../lib/branchSync'

// تنبيه استعادة كلمة السر: الموقع بيسجّل الطلب، والجهاز الرئيسي بيسأل عنه كل دقيقة.
// مفيش شاشة استعادة ولا خانة جديدة: صاحب المحل بيغيّر كلمة السر من خانة «كلمة سر موقع المالك»
// اللي موجودة أصلًا في إعدادات الجهاز، وأول ما تتغير الموقع بيقفل الطلب لوحده.
// الجهاز الفرعي مالوش كلمة سر الموقع، فمابيسألش أصلًا.
const POLL_MS = 60000

export default function PasswordResetNotice({ onOpenDevices }: { onOpenDevices?: () => void }) {
  const [requests, setRequests] = useState<PasswordResetRequest[]>([])

  useEffect(() => {
    if (!isMainDevice()) return
    let alive = true
    const tick = async () => {
      if (!syncRegistered()) return
      const result = await readPendingPasswordResets()
      if (!alive) return
      if (result.ok) setRequests(result.requests)
    }
    void tick()
    const timer = window.setInterval(() => void tick(), POLL_MS)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])

  if (!requests.length) return null
  const first = requests[0]
  const ago = askedAgoText(first.askedAt)
  const who = first.askedText || first.username
  const extra = requests.length > 1 ? ' (' + requests.length + ' طلبات)' : ''

  return <div className="password-reset-banner" dir="rtl" role="status">
    <KeyRound size={18} />
    <div>
      <strong>فيه طلب استعادة كلمة سر على الموقع{extra}</strong>
      <span>
        {who ? 'الطلب من: ' + who : 'الطلب جاي من الموقع'}{ago ? ' — ' + ago : ''}. غيّر كلمة السر من «إعدادات الجهاز» ← «كلمة سر موقع المالك»، والطلب هيتقفل لوحده أول ما تتغير.
      </span>
    </div>
    {onOpenDevices ? <button type="button" onClick={onOpenDevices}>افتح إعدادات الجهاز</button> : null}
  </div>
}
