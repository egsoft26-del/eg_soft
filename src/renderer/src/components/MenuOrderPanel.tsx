import { useEffect, useState } from 'react'
import { Bell, Bike, Clock, Phone, ShoppingBag, MapPin, X } from 'lucide-react'
import { MENU_REFUSE_CODES, releaseMenuOrder, type MenuOrder } from '../lib/menuOrders'
import { formatMoney } from '../lib/numbers'

// نافذة طلب المنيو للكاشير: طلب واحد في المرة، بترتيب الوصول، وفيه نوع الطلب
// (دليفري/تيك أواي)، اسم العميل ورقمه، والعنوان لو دليفري، والأصناف وتعليقات
// العميل، والإجمالي. ما بتقفلش الطلب من غير قرار: يا قبول بوقت جاهزية، يا رفض
// بسبب، يا «لاحقًا» بيرجّعه للطابور.
// وقت الجاهزية بيتبعت مع القبول، والعميل بيشوفه على صفحته على طول.

const READY_CHOICES = [10, 15, 20, 30, 45, 60]

const timeOf = (iso: string) => { try { return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' } }

export default function MenuOrderPanel({ order, pending, busy, error, onAccept, onRefuse, onLater }: {
  order: MenuOrder
  pending: number
  busy: boolean
  error: string
  onAccept: (order: MenuOrder, readyMinutes: number) => void
  onRefuse: (order: MenuOrder, code: string, reason: string) => void
  onLater: (order: MenuOrder) => void
}) {
  const [refusing, setRefusing] = useState(false)
  const [reason, setReason] = useState('')
  const [ready, setReady] = useState(30)
  const [secondsLeft, setSecondsLeft] = useState(0)

  useEffect(() => {
    setRefusing(false)
    setReason('')
    setReady(30)
    const update = () => {
      const expires = new Date(order.expires_at).getTime()
      setSecondsLeft(Number.isFinite(expires) ? Math.max(0, Math.round((expires - Date.now()) / 1000)) : 0)
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [order.id, order.expires_at])

  const delivery = order.kind === 'delivery'

  return <div className="table-order-overlay" dir="rtl">
    <section className="table-order-panel" role="dialog" aria-label="طلب منيو">
      <header>
        <div className="table-order-title">
          {delivery ? <Bike size={18}/> : <ShoppingBag size={18}/>}
          <b>طلب {delivery ? 'دليفري' : 'تيك أواي'}</b>
        </div>
        <div className="table-order-meta">
          <span><Clock size={14}/> {timeOf(order.created_at)}</span>
          {secondsLeft > 0 && <span className={secondsLeft <= 60 ? 'table-order-expiring' : ''}>باقي {secondsLeft} ثانية</span>}
          {pending > 0 && <span className="table-order-pending">{pending} في الانتظار</span>}
        </div>
      </header>

      <div className="menu-order-customer">
        <div><b>{order.customer_name || 'من غير اسم'}</b><a className="menu-order-phone" href={'tel:' + order.customer_phone}><Phone size={13}/> {order.customer_phone}</a></div>
        {delivery
          ? <p><MapPin size={13}/> {order.customer_address || 'من غير عنوان'}</p>
          : <p>استلام من المطعم</p>}
      </div>

      <div className="table-order-lines">
        {order.items.length ? order.items.map((line, index) => <div className="table-order-line" key={line.item_id + '-' + index}>
          <span className="qty">{line.qty}×</span>
          <span className="name">{line.name}{line.variant_name ? ' — ' + line.variant_name : ''}
            {line.note ? <small className="table-order-line-note">تعليق العميل: {line.note}</small> : null}
          </span>
          <span className="price">{formatMoney(line.line_total, order.currency)}</span>
        </div>) : <div className="table-order-empty">الطلب وصل من غير أصناف.</div>}
      </div>

      {order.note && <p className="table-order-note">ملاحظة العميل على الطلب: {order.note}</p>}
      {(order.service_amount > 0 || order.tax_amount > 0) && <p className="table-order-charges">
        {order.service_amount > 0 ? <span>خدمة {formatMoney(order.service_amount, order.currency)}</span> : null}
        {order.tax_amount > 0 ? <span>ضريبة {formatMoney(order.tax_amount, order.currency)}</span> : null}
      </p>}
      <div className="table-order-total"><Bell size={16}/> الإجمالي <b>{formatMoney(order.total, order.currency)}</b> · {order.units_count || 0} وحدة</div>

      {error && <div className="table-order-error">{error}</div>}

      {!refusing ? <div className="menu-order-ready">
        <span>الطلب جاهز بعد كام دقيقة؟ العميل بيشوف الرقم ده على طول.</span>
        <div className="menu-order-chips">
          {READY_CHOICES.map(choice => <button
            key={choice}
            type="button"
            className={ready === choice ? 'active' : ''}
            onClick={() => setReady(choice)}
            disabled={busy}
          >{choice} دقيقة</button>)}
          <input
            className="menu-order-ready-input"
            type="number"
            min={0}
            max={240}
            value={ready}
            onChange={event => setReady(Math.max(0, Math.min(240, Math.round(Number(event.target.value) || 0))))}
            disabled={busy}
            aria-label="وقت الجاهزية بالدقايق"
          />
        </div>
      </div> : null}

      {!refusing ? <div className="table-order-actions">
        <button type="button" className="primary-btn" onClick={() => onAccept(order, ready)} disabled={busy}>{busy ? 'بيتحفظ الأوردر...' : 'قبول الطلب وحفظه'}</button>
        <button type="button" className="table-order-refuse" onClick={() => setRefusing(true)} disabled={busy}>رفض</button>
        <button type="button" className="table-order-later" onClick={() => onLater(order)} disabled={busy}>لاحقًا</button>
      </div> : <div className="table-order-refuse-box">
        <p>سبب الرفض — العميل هيشوف الجملة اللي جنب السبب:</p>
        <input className="table-order-reason" value={reason} onChange={event => setReason(event.target.value)} placeholder="سبب بكلماتك (اختياري — مش بيوصل للعميل)" maxLength={200}/>
        <div className="table-order-refuse-list">
          {MENU_REFUSE_CODES.map(option => <button type="button" key={option.code} onClick={() => onRefuse(order, option.code, reason)} disabled={busy}>
            <b>{option.label}</b><small>{option.customer}</small>
          </button>)}
        </div>
        <button type="button" className="table-order-later" onClick={() => setRefusing(false)} disabled={busy}><X size={14}/> رجوع</button>
      </div>}
    </section>
  </div>
}
