import { useState } from 'react'
import { ArrowRight, Search, Plus, Save, ShoppingBasket, UserRound, Phone, MapPin, Pencil, Trash2 } from 'lucide-react'

type Props = { onBack: () => void }

const categories = ['مكرونات', 'مشروبات', 'مشويات', 'طلبات', 'كريب', 'مأكولات', 'حلويات', 'تسالي', 'سلطات']
const products = [
  { name: 'مكرونة نجرسكو', price: 95, category: 'مكرونات' }, { name: 'مكرونة بشاميل', price: 110, category: 'مكرونات' },
  { name: 'مكرونة فرن', price: 100, category: 'مكرونات' }, { name: 'كريسبي تشيكن', price: 120, category: 'مكرونات' },
  { name: 'رانش', price: 130, category: 'مكرونات' }, { name: 'باربيكيو', price: 125, category: 'مكرونات' },
  { name: 'بيبسي', price: 25, category: 'مشروبات' }, { name: 'عصير مانجو', price: 45, category: 'مشروبات' },
  { name: 'كفتة مشوية', price: 95, category: 'مشويات' }, { name: 'شيش طاووق', price: 160, category: 'مشويات' }
]

export default function NewOrderPage({ onBack }: Props) {
  const [category, setCategory] = useState('مكرونات')
  const [type, setType] = useState('دليفري')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<{ name: string; price: number; qty: number }[]>([])
  const [pending, setPending] = useState<typeof products[number] | null>(null)
  const [customer, setCustomer] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [editingName, setEditingName] = useState<string | null>(null)
  const shown = products.filter(p => p.category === category && p.name.includes(query))
  const total = selected.reduce((sum, item) => sum + item.price * item.qty, 0)
  const add = (p: typeof products[number]) => setSelected(old => {
    const amount = Math.max(1, Number(quantity) || 1)
    const found = old.find(item => item.name === p.name)
    return found ? old.map(item => item.name === p.name ? { ...item, qty: item.qty + amount } : item) : [...old, { ...p, qty: amount }]
  })

  const confirmAdd = () => {
    const amount = Math.max(1, Number(quantity) || 1)
    if (editingName) {
      setSelected(old => old.map(item => item.name === editingName ? { ...item, qty: amount } : item).filter(item => item.qty > 0))
      setEditingName(null)
      setPending(null)
      setQuantity('1')
      return
    }
    if (pending) { add(pending); setPending(null); setQuantity('1') }
  }

  const editItem = (item: { name: string; qty: number }) => {
    setEditingName(item.name)
    setPending(null)
    setQuantity(String(item.qty))
  }

  const removeItem = (name: string) => {
    setSelected(old => old.filter(item => item.name !== name))
    if (editingName === name) { setEditingName(null); setQuantity('1') }
  }

  return <div className="new-order-page" dir="rtl">
    <header className="topbar new-order-topbar" dir="rtl">
      <div className="brand"><img className="brand-logo" src="/egsoft-logo.svg" alt="EG SOFT"/><div><b>مطعم النخيل</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
      <div className="header-breadcrumb"><b>طلب جديد</b><span>/</span><small>إضافة طلب</small></div>
      <div className="clock"><span>22:58</span><span>◷</span></div>
      <div className="shift"><span className="live-dot"/> الوردية مفتوحة</div>
      <nav className="new-order-nav"><button className="tab">الصالة 35</button><button className="tab">التيك أواي 4</button><button className="tab active">الدليفري 2</button><button className="tab">الكل</button></nav>
      <button className="primary-btn new-order-top-action" onClick={onBack}><Plus size={15}/> طلب جديد</button>
    </header>
    <div className="new-order-layout reference-order-layout">
      <aside className="keypad-panel panel">
        <h3>لوحة الأرقام</h3>
        <div className="quantity-display"><small>الكمية المدخلة</small><b>{quantity}</b></div>
        <div className="keypad">{['9','8','7','6','5','4','3','2','1','مسح','0','⌫'].map(k => <button key={k} onClick={() => setQuantity(k === 'مسح' ? '0' : k === '⌫' ? quantity.slice(0, -1) || '0' : quantity === '0' ? k : quantity + k)}>{k}</button>)}</div>
        <div className="quick-qty">{['1+','2+','5+','10+'].map(k => <button key={k} onClick={() => setQuantity(String(Number(quantity) + Number(k[0])))}>{k}</button>)}</div>
        <button className="primary-btn add-order-btn" onClick={confirmAdd} disabled={editingName ? !selected.some(item => item.name === editingName) : !pending}>{editingName ? <><Save/> تعديل الكمية</> : <><Plus/> إضافة إلى الطلب</>}</button>
        <div className="selected-product">
          <small>الصنف المحدد</small>
          {editingName ? <p>{editingName}</p> : pending ? <p>{pending.name}</p> : <p>اختر صنفًا من القائمة</p>}
          <strong>{pending ? pending.price.toFixed(2) : selected.find(item => item.name === editingName)?.price.toFixed(2) || '0.00'} ج.م</strong>
        </div>
        <div className="keypad-cart">
          {selected.length ? selected.map(item => <div className={editingName === item.name ? 'selected-line editing' : 'selected-line'} key={item.name}>
            <span>{item.name} × {item.qty}</span>
            <div><button title="تعديل الكمية" onClick={() => editItem(item)}><Pencil/></button><button title="مسح الصنف" onClick={() => removeItem(item.name)}><Trash2/></button></div>
          </div>) : <small className="empty-cart-note">لم تتم إضافة أصناف بعد</small>}
        </div>
        <div className="keypad-value-strip"><span>{pending ? quantity + " × " + pending.price.toFixed(2) : "قيمة الطلب"}</span><b>{(pending ? Number(quantity || 0) * pending.price : total).toFixed(2)} ج.م</b></div>
        <button className="save-order-btn reference-save-order" onClick={()=>window.alert('سيتم تفعيل الحفظ بعد ربط قاعدة البيانات')}><Save/> حفظ الطلب</button>
      </aside>

      <main className="product-area panel reference-product-area">
        <section className="new-order-items">
          <div className="reference-section-head"><b>أصناف الطلب</b><small>{selected.length} أصناف · {selected.reduce((n,item)=>n+item.qty,0)} قطعة</small></div>
          <div className="new-order-items-scroll">
            <table className="new-order-items-table">
              <thead><tr><th>م</th><th>اسم الصنف</th><th>السعر</th><th>الكمية</th><th>القيمة</th><th>إجراء</th></tr></thead>
              <tbody>{selected.map((item,index) => <tr key={item.name} className={editingName === item.name ? 'editing-row' : ''}>
                <td>{index+1}</td><td>{item.name}</td><td>{item.price.toFixed(2)}</td><td>{item.qty}</td><td>{(item.price*item.qty).toFixed(2)}</td>
                <td><button title="تعديل الكمية" onClick={()=>editItem(item)}><Pencil/></button><button title="مسح الصنف" onClick={()=>removeItem(item.name)}><Trash2/></button></td>
              </tr>)}</tbody>
            </table>
            {!selected.length && <div className="empty-order-items">اختر المنتجات من المربعات بالأسفل لإضافتها إلى الطلب</div>}
          </div>
          <div className="new-order-totals"><span>إجمالي الأصناف <b>{total.toFixed(2)}</b></span><span>خدمة 12% <b>{(total*.12).toFixed(2)}</b></span><span>ضريبة 14% <b>{(total*.14).toFixed(2)}</b></span><strong>إجمالي الفاتورة <b>{(total*1.26).toFixed(2)} ج.م</b></strong></div>
        </section>

        <section className="new-order-products">
          <div className="reference-section-head"><b>{category}</b><div className="search-box"><Search/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="product-grid">{shown.map(p => <button key={p.name} className={pending?.name === p.name ? 'product-card active' : 'product-card'} onClick={() => {setPending(p);setEditingName(null);setQuantity('1')}}><span>{p.name}</span><b>{p.price.toFixed(2)} <small>ج.م</small></b></button>)}</div>
        </section>
      </main>

      <aside className="order-side panel reference-order-side">
        <section className="reference-side-section">
          <div className="reference-section-head"><b>بيانات الفاتورة</b><small>فاتورة جديدة</small></div>
          <div className="invoice-info-grid"><span>رقم الفاتورة</span><b>تلقائي</b><span>التاريخ</span><b>{new Date().toLocaleDateString('en-CA')}</b><span>نوع الطلب</span><b>{type}</b></div>
          <div className="reference-type-switch">{['صالة','تيك أواي','دليفري'].map(t=><button key={t} className={type===t?'active':''} onClick={()=>setType(t)}>{t}</button>)}</div>
        </section>
        <section className="reference-side-section">
          <div className="reference-section-head"><b>بيانات العميل</b><small>{type==='صالة'?'بيانات الطاولة':'توصيل'}</small></div>
          {type !== 'صالة' && <>
            <label><UserRound/> اسم العميل<input value={customer} onChange={e=>setCustomer(e.target.value)} placeholder="اسم العميل"/></label>
            <label><Phone/> رقم الهاتف<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف"/></label>
            {type==='دليفري' && <label><MapPin/> العنوان<input value={address} onChange={e=>setAddress(e.target.value)} placeholder="عنوان التوصيل"/></label>}
          </>}
          {type==='صالة' && <div className="table-placeholder">اختر الطاولة من شاشة الصالة</div>}
        </section>
        <section className="reference-side-section reference-categories">
          <div className="reference-section-head"><b>الأقسام</b><small>{categories.length} أقسام</small></div>
          <div className="reference-category-grid">{categories.map(item=><button key={item} className={category===item?'active':''} onClick={()=>setCategory(item)}>{item}<small>{products.filter(p=>p.category===item).length}</small></button>)}</div>
        </section>
        <button className="primary-btn save-order-btn" onClick={()=>window.alert('سيتم تفعيل الحفظ بعد ربط قاعدة البيانات')}><Save/> حفظ الطلب</button>
      </aside>
    </div>
  </div>
}
