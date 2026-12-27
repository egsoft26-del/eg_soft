import { useEffect, useState } from 'react'
import { Bell, Clock, Utensils, X } from 'lucide-react'
import { REFUSE_CODES, releaseTableOrder, type TableOrder } from '../lib/tableOrders'

// نافذة طلب الطاولة للكاشير: طلب واحد في المرة، بترتيب الوصول، وفيه الطاولة والأصناف والإجمالي
// والوقت. ما بتقفلش الطلب من غير قرار: يا قبول، يا رفض بسبب، يا «لاحقًا» بيرجّعه للطابور.
const money = (value: number, currency: string) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ' + (currency || 'ج.م')
const timeOf = (iso: string) => { try { return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' } }

export default function TableOrderPanel({ order, pending, busy, error, onAccept, onRefuse, onLater }: {
  order: TableOrder
  pending: number
  busy: boolean
  error: string
  onAccept?: (order: TableOrder) => void
  onRefuse: (order: TableOrder, code: string, reason: string) => void
  onLater: (order: TableOrder) => void
}) {
  const [refusing, setRefusing] = useState(false)
  const [reason, setReason] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(0)

  useEffect(() => {
    setRefusing(false)
    setReason('')
    const update = () => {
      const expires = new Date(order.expires_at).getTime()
      setSecondsLeft(Number.isFinite(expires) ? Math.max(0, Math.round((expires - Date.now()) / 1000)) : 0)
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [order.id, order.expires_at])

  return <div className="table-order-overlay" dir="rtl">
    <section className="table-order-panel" role="dialog" aria-label="طلب طاولة">
      <header>
        <div className="table-order-title"><Bell size={18}/><b>طلب من طاولة {order.table_label || '—'}</b></div>
        <div className="table-order-meta">
          <span><Clock size={14}/> {timeOf(order.created_at)}</span>
          {secondsLeft > 0 && <span className={secondsLeft <= 60 ? 'table-order-expiring' : ''}>باقي {secondsLeft} ثانية</span>}
          {pending > 0 && <span className="table-order-pending">{pending} في الانتظار</span>}
        </div>
      </header>
      <div className="table-order-lines">
        {order.items.length ? order.items.map((line, index) => <div className="table-order-line" key={line.item_id + '-' + index}>
          <span className="qty">{line.qty}×</span>
          <span className="name">{line.name}{line.variant_name ? ' — ' + line.variant_name : ''}</span>
          <span className="price">{money(line.line_total, order.currency)}</span>
        </div>) : <div className="table-order-empty">الطلب وصل من غير أصناف.</div>}
      </div>
      {order.note && <p className="table-order-note">ملاحظة العميل: {order.note}</p>}
      <div className="table-order-total"><Utensils size={16}/> الإجمالي <b>{money(order.total, order.currency)}</b> · {order.units_count || 0} وحدة</div>
      {error && <div className="table-order-error">{error}</div>}
      {!refusing ? <div className="table-order-actions">
        {onAccept && <button type="button" className="primary-btn" onClick={() => onAccept(order)} disabled={busy}>{busy ? 'جارٍ...' : 'قبول الطلب'}</button>}
        <button type="button" className="table-order-refuse" onClick={() => setRefusing(true)} disabled={busy}>رفض</button>
        <button type="button" className="table-order-later" onClick={() => onLater(order)} disabled={busy}>لاحقًا</button>
      </div> : <div className="table-order-refuse-box">
        <p>سبب الرفض — العميل هيشوف الجملة اللي جنب السبب:</p>
        <input className="table-order-reason" value={reason} onChange={event => setReason(event.target.value)} placeholder="سبب بكلماتك (اختياري — مش بيوصل للعميل)" maxLength={200}/>
        <div className="table-order-refuse-list">
          {REFUSE_CODES.map(option => <button type="button" key={option.code} onClick={() => onRefuse(order, option.code, reason)} disabled={busy}>
            <b>{option.label}</b><small>{option.customer}</small>
          </button>)}
        </div>
        <button type="button" className="table-order-later" onClick={() => setRefusing(false)} disabled={busy}><X size={14}/> رجوع</button>
      </div>}
    </section>
  </div>
}
