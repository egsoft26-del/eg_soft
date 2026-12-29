import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { dismissNotice, subscribeNotices, type Notice, type NoticeTone } from '../lib/notices'

// طبقة الرسايل: ثابتة فوق الشاشة، مالهاش أي مساحة في الصفحة، فظهور رسالة ما بيزقّش
// ولا بيعمل سكرول في أي شاشة (شوف lib/notices.ts). كل رسالة بتترسم عند الزرار اللي
// اتضغط، ولو مفيش زرار بتبقى في آخر الشاشة.
const BUBBLE_GAP = 8
const EDGE = 12
const MAX_WIDTH = 420

const toneIcon = (tone: NoticeTone) => {
  if (tone === 'error') return <AlertCircle size={16}/>
  if (tone === 'success') return <CheckCircle2 size={16}/>
  return <Info size={16}/>
}

function NoticeBubble({ notice, onClose }: { notice: Notice; onClose?: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [placement, setPlacement] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const place = () => {
      const anchor = notice.anchor
      const element = ref.current
      if (!anchor || !element || !anchor.isConnected) { setPlacement(null); return }
      const rect = anchor.getBoundingClientRect()
      // زرار مش ظاهر (اتشال أو مطوي): الرسالة ترجع لآخر الشاشة بدل ما تطلع برّا.
      if (!rect.width && !rect.height) { setPlacement(null); return }
      const width = element.offsetWidth || MAX_WIDTH
      const height = element.offsetHeight || 44
      const center = rect.left + rect.width / 2
      const left = Math.min(Math.max(center - width / 2, EDGE), window.innerWidth - EDGE - width)
      const below = rect.bottom + BUBBLE_GAP
      const above = rect.top - height - BUBBLE_GAP
      const top = below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, above)
      setPlacement({ left, top })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [notice.id, notice.anchor])

  const style = placement ? { left: placement.left, top: placement.top, width: MAX_WIDTH } : undefined

  return <div
    ref={ref}
    className={'notice-bubble notice-' + notice.tone + (placement ? ' notice-anchored' : ' notice-bottom')}
    style={style}
    role={notice.tone === 'error' ? 'alert' : 'status'}
  >
    {toneIcon(notice.tone)}
    <span className="notice-text">{notice.text}</span>
    <button type="button" className="notice-close" onClick={onClose ?? (() => dismissNotice(notice.id))} aria-label="إغلاق الرسالة"><X size={14}/></button>
  </div>
}

export default function NoticeHost({ extra }: { extra?: { text: string; tone?: NoticeTone; anchor?: Element | null; onClose?: () => void } | null }) {
  const [list, setList] = useState<Notice[]>([])

  useEffect(() => subscribeNotices(setList), [])

  useEffect(() => {
    const timers = list.filter(notice => notice.hideAfterMs > 0)
      .map(notice => window.setTimeout(() => dismissNotice(notice.id), notice.hideAfterMs))
    return () => { for (const timer of timers) window.clearTimeout(timer) }
  }, [list.map(notice => notice.id + ':' + notice.hideAfterMs).join('|')])

  const extraText = String(extra?.text || '').trim()
  if (!list.length && !extraText) return null

  return <div className="notice-layer" dir="rtl">
    {list.map(notice => <NoticeBubble key={notice.id} notice={notice}/>)}
    {extraText && <NoticeBubble
      key={'extra:' + extraText}
      notice={{ id: -1, text: extraText, tone: extra?.tone || 'error', anchor: extra?.anchor ?? null, hideAfterMs: 0 }}
      onClose={extra?.onClose}
    />}
  </div>
}
