import { useMemo, useState } from 'react'
import { Search, CreditCard, Banknote, Smartphone, Printer, UserRound, Phone, MapPin } from 'lucide-react'

type OrderKind = 'دليفري' | 'تيك أواي'
type Order = { invoice: string; order: string; type: OrderKind; time: string; total: number; paid: number; discount: number; status: string; customer: string; phone: string; address: string }
const sampleOrders: Order[] = [
  { invoice: '3413', order: '1288', type: 'دليفري', time: '22:41', total: 384.3, paid: 0, discount: 15.7, status: 'مفتوحة', customer: 'أحمد محمد', phone: '01000000000', address: 'شارع الجيش - كفر الشيخ' },
  { invoice: '3412', order: '1287', type: 'تيك أواي', time: '22:26', total: 268, paid: 100, discount: 12, status: 'مفتوحة', customer: 'محمد علي', phone: '01100000000', address: 'استلام من الفرع' },
  { invoice: '3407', order: '1282', type: 'دليفري', time: '21:02', total: 78.4, paid: 78.4, discount: 0, status: 'مقفولة', customer: 'محمود حسن', phone: '01200000000', address: 'القنطرة - كفر الشيخ' },
  { invoice: '3406', order: '1281', type: 'تيك أواي', time: '20:48', total: 415.6, paid: 415.6, discount: 14.4, status: 'مقفولة', customer: 'سارة أحمد', phone: '01500000000', address: 'استلام من الفرع' }
]
const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const sampleItems = [{name:'كفتة مشوية',qty:2,price:95},{name:'شيش طاووق',qty:1,price:160},{name:'بيبسي',qty:2,price:25}]

export default function OrdersPage({ kind }: { kind: OrderKind }) {
  const [orders, setOrders] = useState(sampleOrders.filter(o => o.type === kind))
  const [selectedId, setSelectedId] = useState(orders[0]?.invoice ?? '')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('الكل')
  const selected = orders.find(o => o.invoice === selectedId) ?? orders[0]
  const filtered = useMemo(() => orders.filter(o => (filter === 'الكل' || o.status === filter) && (!search || o.invoice.includes(search) || o.order.includes(search) || o.customer.includes(search))), [orders, filter, search])
  const remaining = selected ? Math.max(0, selected.total - selected.paid) : 0
  const collect = () => {
    if (!selected || remaining <= 0) return
    setOrders(old => old.map(o => o.invoice === selected.invoice ? { ...o, paid: o.total, status: 'مقفولة' } : o))
  }

  return <section className="kind-page">
    <section className="panel orders-panel kind-orders-list">
      <div className="orders-heading"><div><h2>فواتير {kind}</h2><small>اختر الفاتورة لعرض تفاصيل الأوردر والسداد بالأسفل</small></div><div className="order-stats"><span>عدد الفواتير <b>{filtered.length}</b></span><span>إجمالي الفواتير <b>{money(filtered.reduce((s,o)=>s+o.total,0))} ج.م</b></span></div></div>
      <div className="filters"><div className="search-box"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="رقم الفاتورة أو الطلب أو العميل..."/></div><select value={filter} onChange={e=>setFilter(e.target.value)}><option>الكل</option><option>مفتوحة</option><option>مقفولة</option></select></div>
      <div className="orders-table-wrap"><table className="orders-table"><thead><tr>{['التاريخ','رقم الفاتورة','رقم الطلب','وقت الطلب','العميل','القيمة المطلوبة','المدفوع','الباقي','الحالة'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{filtered.map(o=><tr key={o.invoice} onClick={()=>setSelectedId(o.invoice)} className={selected?.invoice===o.invoice?'selected-order-row':''}><td>2026/12/17</td><td>{o.invoice}</td><td>{o.order}</td><td>{o.time}</td><td>{o.customer}</td><td>{money(o.total)}</td><td>{money(o.paid)}</td><td>{money(Math.max(0,o.total-o.paid))}</td><td><span className={o.status==='مفتوحة'?'status-pill':'status-pill closed'}>{o.status}</span></td></tr>)}</tbody></table></div>
    </section>
    {selected && <div className="kind-order-bottom">
      <section className="panel kind-detail-panel">
        <div className="detail-heading"><div><h3>تفاصيل الأوردر <span className="pill">فاتورة {selected.invoice}</span></h3><small>رقم الطلب {selected.order} · {selected.time}</small></div><span className={selected.status==='مفتوحة'?'status-pill':'status-pill closed'}>{selected.status}</span></div>
        <div className="kind-customer"><span><UserRound/> {selected.customer}</span><span><Phone/> {selected.phone}</span><span><MapPin/> {selected.address}</span></div>
        <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
        {sampleItems.map(item=><div className="item-row" key={item.name}><span>{item.name}</span><span>{item.qty}</span><span>{money(item.price)}</span><span>{money(item.qty*item.price)}</span></div>)}
        <div className="totals"><div><small>قيمة الأصناف</small><b>{money(sampleItems.reduce((s,i)=>s+i.qty*i.price,0))}</b></div><div><small>الخصم</small><b>{money(selected.discount)}</b></div><div className="grand-total"><small>إجمالي الفاتورة</small><b>{money(selected.total)} ج.م</b></div></div>
      </section>
      <section className="panel kind-payment-panel">
        <h3><CreditCard/> السداد والتحصيل</h3>
        <div className="kind-payment-amount"><small>إجمالي المطلوب</small><b>{money(selected.total)} <small>ج.م</small></b></div>
        <div className="kind-payment-stats"><div><small>المدفوع</small><b>{money(selected.paid)} ج.م</b></div><div><small>المتبقي</small><b className="remaining-amount">{money(remaining)} ج.م</b></div></div>
        <div className="kind-payment-methods"><button className="selected"><Banknote/> نقدي</button><button><CreditCard/> بطاقة</button><button><Smartphone/> محفظة</button></div>
        <button className="primary-btn collect-btn" disabled={remaining<=0} onClick={collect}><CreditCard/> تحصيل المتبقي {money(remaining)} ج.م</button>
        <button className="filter-btn kind-print-btn" onClick={()=>window.print()}><Printer/> طباعة الفاتورة</button>
      </section>
    </div>}
  </section>
}
