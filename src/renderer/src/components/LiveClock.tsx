import { useEffect, useState } from 'react'
import { Clock3 } from 'lucide-react'

// ساعة حقيقية بتتحدث لوحدها كل ثانية. في مكوّن لوحده عشان الشاشة كلها ماتعملش إعادة رسم كل ثانية.
export function LiveClock({ withIcon = true }: { withIcon?: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return <>{withIcon && <Clock3 size={15}/>} {new Date(now).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</>
}
