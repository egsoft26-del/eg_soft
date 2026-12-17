import { useMemo, useState } from 'react'
import {
  Plus, Search, Clock3, RefreshCw, ClipboardList, LayoutGrid,
  ReceiptText, Printer, CreditCard, Trash2, Merge, ArrowLeftRight,
  UserRound, ChevronDown, Filter, CalendarDays
} from 'lucide-react'
import type { PosSection } from '../App'
import DeliveryPage from './DeliveryPage'
import TakeawayPage from './TakeawayPage'

type Props = {
  section: PosSection
  onSectionChange: (section: PosSection) => void
  onNewOrder: () => void
}

const tables = Array.from({ length: 35 }, (_, i) => {
  const number = i + 1
  const occupied = [1, 3, 5, 7, 8, 10, 15, 17, 19, 21, 23, 25, 27, 29, 31, 33].includes(number)
  const amounts: Record<number, number> = { 1: 420, 3: 185.5, 5: 610, 7: 768.6, 8: 95, 10: 240, 15: 320, 17: 980, 19: 330, 21: 410, 23: 265, 25: 512.4, 27: 148, 29: 875.3, 31: 220.75, 33: 640 }
  return { number, occupied, amount: amounts[number] || 0, guests: occupied ? (number % 4) + 1 : 0 }
})

const orders = [
  { invoice: '3413', order: '1288', type: 'دليفري', time: '22:41', total: 384.3, paid: 0, discount: 15.7, status: 'مفتوحة' },
  { invoice: '3412', order: '1287', type: 'تيك أواي', time: '22:26', total: 268, paid: 100, discount: 12, status: 'مفتوحة' },
  { invoice: '3411', order: '1286', type: 'صالة', time: '22:04', total: 152, paid: 152, discount: 0, status: 'مقفولة' },
  { invoice: '3410', order: '1285', type: 'صالة', time: '21:52', total: 96.5, paid: 96.5, discount: 0, status: 'مقفولة' },
  { invoice: '3409', order: '1284', type: 'صالة', time: '21:37', total: 540, paid: 540, discount: 20, status: 'مقفولة' },
  { invoice: '3408', order: '1283', type: 'صالة', time: '21:19', total: 121, paid: 121, discount: 0, status: 'مقفولة' },
  { invoice: '3407', order: '1282', type: 'دليفري', time: '21:02', total: 78.4, paid: 78.4, discount: 0, status: 'مقفولة' },
  { invoice: '3406', order: '1281', type: 'تيك أواي', time: '20:48', total: 415.6, paid: 415.6, discount: 14.4, status: 'مقفولة' }
]

const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function PosPage({ section, onSectionChange, onNewOrder }: Props) {
  const [selectedTable, setSelectedTable] = useState(7)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('الكل')
  const [selectedInvoice, setSelectedInvoice] = useState('3413')
  const [orderTypeFilter, setOrderTypeFilter] = useState('الكل')
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('نقدي')
  const selected = tables.find(t => t.number === selectedTable)!
  const filteredOrders = useMemo(() => orders.filter(order => {
    const sectionMatch = section === 'all' || (section === 'takeaway' ? order.type === 'تيك أواي' : section === 'delivery' ? order.type === 'دليفري' : true)
    const filterMatch = filter === 'الكل' || order.status === filter
    const searchMatch = !search || order.invoice.includes(search) || order.order.includes(search)
    return sectionMatch && filterMatch && searchMatch
  }), [section, filter, search])

  const tabs: { id: PosSection; label: string }[] = [
    { id: 'hall', label: 'الصالة' }, { id: 'takeaway', label: 'التيك أواي' },
    { id: 'delivery', label: 'الدليفري' }, { id: 'all', label: 'الكل' }
  ]

  return (
    <div className={`pos-layout ${section === 'hall' ? 'hall-layout' : ''}`}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src="/egsoft-logo.svg" alt="EG SOFT" /><div><b>مطعم النخيل</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="global-search"><Search size={17}/><input placeholder="ابحث عن طاولة أو فاتورة أو رقمها"/></div>
        <div className="shift"><span className="live-dot"/> الوردية مفتوحة</div>
        <div className="clock"><Clock3 size={15}/> 22:58</div>
      </header>

      <main className="workspace">
        <div className="toolbar">
          <div className="tabs">{tabs.map(tab => <button key={tab.id} className={section === tab.id ? 'tab active' : 'tab'} onClick={() => onSectionChange(tab.id)}>{tab.label}</button>)}</div>
          <button className="primary-btn" onClick={onNewOrder}><Plus size={17}/> طلب جديد</button>
        </div>

        {section === 'hall' ? (
          <>
            <section className="tables-panel panel">
              <div className="section-heading"><div><h2><LayoutGrid size={19}/> الطاولات</h2><p>اضغط على الطاولة لعرض طلبها في الأسفل</p></div><span className="muted">35 طاولة</span></div>
              <div className="tables-grid">{tables.map(table => <button key={table.number} onClick={() => setSelectedTable(table.number)} className={`table-card ${selectedTable === table.number ? 'selected' : ''} ${table.occupied ? 'occupied' : 'available'}`}>
                <div className="table-top"><b>طاولة {table.number}</b><span className={table.occupied ? 'status-dot busy' : 'status-dot'}/></div>
                <div className="table-guests">{table.occupied ? `${table.guests} أفراد` : 'متاحة'}</div>
                <strong>{money(table.amount)} <small>ج.م</small></strong>
                <span className="table-time">{table.occupied ? 'طلب مفتوح' : 'اضغط لفتح الطاولة'}</span>
              </button>)}</div>
            </section>
            <div className="bottom-grid">
              <section className="panel payment-panel">
                <h3>الدفع <CreditCard size={16}/></h3><div className="amount-line">طاولة {selected.number} · {money(selected.amount)} ج.م</div>
                <div className="action-grid">
                  <button className="action-tile green"><CreditCard/> سداد نقدي</button>
                  <button className="action-tile"><span>%</span> خصم على قيمة الفاتورة</button>
                  <button className="action-tile"><Printer/> طباعة فاتورة العميل</button>
                  <button className="action-tile"><ReceiptText/> إفراغ الطاولة</button>
                  <button className="action-tile danger"><Trash2/> إنهاء الطلب</button>
                </div>
              </section>
              <section className="panel detail-panel">
                <div className="detail-heading"><div><h3>أصناف الفاتورة <span className="pill">فاتورة 3375</span></h3><small>آخر إضافة 22:44 · 4 أصناف</small></div><span className="status-pill">مفتوحة</span></div>
                <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
                {[['كفتة مشوية', '2', '95.00', '190.00'], ['شيش طاووق', '1', '160.00', '160.00'], ['ريش ضاني', '1', '210.00', '210.00'], ['بيبسي', '2', '25.00', '50.00']].map(row => <div className="item-row" key={row[0]}>{row.map((v, i) => <span key={i}>{v}</span>)}</div>)}
                <div className="totals"><div><small>المجموع</small><b>610.00</b></div><div><small>خدمة 12%</small><b>73.20</b></div><div><small>ضريبة 14%</small><b>85.40</b></div><div className="grand-total"><small>الإجمالي</small><b>768.60 ج.م</b></div></div>
              </section>
              <section className="panel movement-panel"><h3>الطلب والحركة</h3><div className="action-grid">
                <button className="action-tile"><Plus/> إضافة أصناف إلى الطلب</button><button className="action-tile"><Trash2/> حذف أصناف من الطلب</button>
                <button className="action-tile"><ArrowLeftRight/> نقل الطاولة إلى طاولة أخرى</button><button className="action-tile"><Merge/> دمج الطاولتين</button>
                <button className="action-tile"><UserRound/> نقل الطلب إلى عميل</button>
              </div></section>
            </div>
          </>
        ) : (
          section === 'delivery' ? <DeliveryPage /> : section === 'takeaway' ? <TakeawayPage /> : (
            <div className="all-orders-page">
              <section className="panel all-filter-panel">
                <div className="all-filter-row">
                  <label>من تاريخ<input type="date" defaultValue="2026-12-17"/></label>
                  <label>إلى تاريخ<input type="date" defaultValue="2026-12-17"/></label>
                  <label>نوع الطلب<select value={orderTypeFilter} onChange={e=>setOrderTypeFilter(e.target.value)}><option>الكل</option><option>صالة</option><option>دليفري</option><option>تيك أواي</option></select></label>
                  <label>اسم المطبخ<select defaultValue="الكل"><option>الكل</option></select></label>
                  <label className="all-search-label">بحث<input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="رقم الفاتورة أو اسم الصنف ..."/></label>
                  <button className="primary-btn">عرض</button><button className="export-btn">تصدير</button>
                </div>
                <div className="all-stats"><span>عدد الفواتير <b>12</b></span><span>إجمالي القيمة المطلوبة <b>2,816.10</b></span><span>الخصم <b>80.10</b></span><span>المدفوع <b>2,111.80</b></span><span>الباقي <b>704.30</b></span></div>
              </section>
              <section className="panel all-invoices-panel">
                <div className="all-invoices-title"><b>فواتير المبيعات</b><small>اضغط على أي سطر لعرض تفاصيل الفاتورة</small></div>
                <div className="orders-table-wrap"><table className="orders-table all-invoices-table"><thead><tr>{['التاريخ','رقم الفاتورة','رقم الطلب','النوع','وقت الطلب','القيمة المطلوبة مع الضريبة والمصروفات','الخصم','المدفوع','الباقي','الحالة'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{orders.concat([{invoice:'3405',order:'1280',type:'صالة',time:'20:31',total:92,paid:92,discount:0,status:'مقفولة'},{invoice:'3404',order:'1279',type:'دليفري',time:'20:15',total:175,paid:100,discount:5,status:'مفتوحة'},{invoice:'3403',order:'1278',type:'صالة',time:'20:02',total:220,paid:220,discount:10,status:'مقفولة'},{invoice:'3402',order:'1277',type:'تيك أواي',time:'19:48',total:130,paid:130,discount:0,status:'مقفولة'}]).filter(o=>(orderTypeFilter==='الكل'||o.type===orderTypeFilter)&&(!invoiceSearch||o.invoice.includes(invoiceSearch)||o.order.includes(invoiceSearch))).map(o=><tr key={o.invoice} className={selectedInvoice===o.invoice?'selected-order-row':''} onClick={()=>setSelectedInvoice(o.invoice)}><td>2026/12/17</td><td>{o.invoice}</td><td>{o.order}</td><td>{o.type}</td><td>{o.time}</td><td>{money(o.total)}</td><td>{money(o.discount)}</td><td>{money(o.paid)}</td><td>{money(Math.max(0,o.total-o.paid))}</td><td><span className={o.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{o.status}</span></td></tr>)}</tbody><tfoot><tr><td colSpan={5}>الإجمالي</td><td>2,816.10</td><td>80.10</td><td>2,111.80</td><td>704.30</td><td>12 فاتورة</td></tr></tfoot></table></div>
              </section>
              <div className="all-order-bottom">
                <section className="panel all-payment-panel"><h3>الدفع</h3><div className="all-pay-actions"><button className="all-cash" onClick={()=>setPaymentMethod('نقدي')}>سداد نقدي</button><button onClick={()=>setPaymentMethod('فيزا')}>سداد فيزا</button><button>خصم على قيمة الفاتورة</button><button>إفراغ الطاولة</button><button>طباعة فاتورة العميل</button></div><small>طريقة السداد: {paymentMethod}</small></section>
                <section className="panel all-items-panel"><div className="all-lower-heading"><b>أصناف الفاتورة</b><span>فاتورة {selectedInvoice}</span><span>طاولة 4</span><span className="invoice-open">مفتوحة</span></div><div className="all-item-head"><span>الصنف</span><span>السعر</span><span>الكمية</span><span>القيمة</span></div>{[['اسكلب - سحب لونيس','80.00','2','160.00'],['قهوة تركي - double','55.00','1','55.00'],['عصير مانجو','45.00','2','90.00']].map(r=><div className="all-item-row" key={r[0]}>{r.map((v,i)=><span key={i}>{v}</span>)}</div>)}<div className="all-totals"><span>المجموع <b>305.00</b></span><span>خدمة 12% <b>36.60</b></span><span>ضريبة 14% <b>42.70</b></span><span>الإجمالي <b>384.30</b></span><span>المدفوع <b>0.00</b></span><span>الباقي <b>384.30</b></span></div></section>
                <section className="panel all-movement-panel"><h3>الطلب والحركة</h3><div className="all-movement-actions"><button>إضافة أصناف إلى الطلب</button><button>حذف أصناف من الطلب</button><button>دمج الطاولتين</button><button>نقل الطاولة إلى طاولة أخرى</button><button>نقل أصناف من الطلب</button></div></section>
              </div>
            </div>
          )
        )}
      </main>
      {section === 'hall' && (
      <aside className="right-rail">
        <div className="rail-brand"><div className="rail-user">EG</div><div><b>مطعم النخيل</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="rail-selected-table"><small>الطاولة المحددة</small><b>طاولة {selected.number}</b><strong>{money(selected.amount)} <small>ج.م</small></strong><span>{selected.occupied ? 'مشغولة' : 'متاحة'}</span></div>
        <button className="rail-action"><RefreshCw/> تحديث الطاولات</button>
        <button className="rail-action"><ClipboardList/> تصفير الجرد</button>
        <div className="rail-summary"><small>إجمالي الطاولات المفتوحة</small><strong>7,373.55 <small>ج.م</small></strong><p className="rail-subtext">18 طاولة مفتوحة من 35</p><hr/><small>حالة الطاولات</small><p><i className="status-dot busy"/> مشغولة <b>18</b></p><p><i className="status-dot reserved"/> محجوزة <b>4</b></p><p><i className="status-dot"/> فاضية <b>13</b></p><hr/><div className="rail-total"><span>الإجمالي</span><b>35</b></div></div>
        <div className="rail-bottom">EGSOFT · POS</div>
      </aside>
      )}
    </div>
  )
}
