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
    <header className="new-order-header"><button className="back-btn" onClick={onBack}><ArrowRight/> رجوع</button><div className="brand"><span className="brand-mark">EG</span><b>مطعم النخيل</b></div><div className="order-kind">{['صالة','تيك أواي','دليفري'].map(t => <button key={t} className={type === t ? 'active' : ''} onClick={() => setType(t)}>{t}</button>)}</div><span className="draft-label">طلب جديد · مسودة</span></header>
    <div className="new-order-layout">
      <aside className="keypad-panel panel"><h3>لوحة الأرقام</h3><div className="quantity-display"><small>الكمية المدخلة</small><b>{quantity}</b></div><div className="keypad">{['9','8','7','6','5','4','3','2','1','مسح','0','⌫'].map(k => <button key={k} onClick={() => setQuantity(k === 'مسح' ? '0' : k === '⌫' ? quantity.slice(0, -1) || '0' : quantity === '0' ? k : quantity + k)}>{k}</button>)}</div><div className="quick-qty">{['1+','2+','5+','10+'].map(k => <button key={k} onClick={() => setQuantity(String(Number(quantity) + Number(k[0])))}>{k}</button>)}</div><button className="primary-btn add-order-btn" onClick={confirmAdd} disabled={editingName ? !selected.some(item => item.name === editingName) : !pending}>{editingName ? <><Save/> تعديل الكمية</> : <><Plus/> إضافة إلى الطلب</>}</button><div className="selected-product"><small>أصناف الطلب · اضغط تعديل لتغيير الكمية</small>{selected.length ? selected.map(item => <div className={editingName === item.name ? 'selected-line editing' : 'selected-line'} key={item.name}><span>{item.name} × {item.qty}</span><div><button title="تعديل الكمية" onClick={() => editItem(item)}><Pencil/></button><button title="مسح الصنف" onClick={() => removeItem(item.name)}><Trash2/></button></div></div>) : <p>لم يتم اختيار أصناف</p>}<strong>{total.toFixed(2)} ج.م</strong></div></aside>
      <main className="product-area panel"><div className="product-head"><div><h2>أصناف الطلب</h2><small>{selected.length} أصناف محددة</small></div><div className="search-box"><Search/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="ابحث عن صنف..."/></div></div><div className="category-list">{categories.map(item => <button key={item} className={category === item ? 'category-chip active' : 'category-chip'} onClick={() => setCategory(item)}>{item}</button>)}</div><div className="product-grid">{shown.map(p => <button key={p.name} className={pending?.name === p.name ? 'product-card active' : 'product-card'} onClick={() => setPending(p)}><span>{p.name}</span><b>{p.price.toFixed(2)} <small>ج.م</small></b></button>)}</div></main>
      <aside className="order-side panel"><h3>بيانات الطلب</h3><div className="field-label">نوع الطلب</div><div className="type-chip">{type}</div>{type !== 'صالة' && <><label><UserRound/> اسم العميل<input value={customer} onChange={e => setCustomer(e.target.value)} placeholder="اسم العميل"/></label><label><Phone/> رقم الهاتف<input value={phone} onChange={e => setPhone(e.target.value)} placeholder="رقم الهاتف"/></label>{type === 'دليفري' && <label><MapPin/> العنوان<input value={address} onChange={e => setAddress(e.target.value)} placeholder="عنوان التوصيل"/></label>}</>}<div className="cart-summary"><h3><ShoppingBasket/> ملخص الفاتورة</h3>{selected.map(p => <div key={p.name}><span>{p.name} × {p.qty}</span><b>{(p.price * p.qty).toFixed(2)}</b></div>)}<div><span>الإجمالي</span><b>{total.toFixed(2)} ج.م</b></div></div><button className="primary-btn save-order-btn" onClick={() => window.alert('سيتم تفعيل الحفظ بعد ربط قاعدة البيانات')}><Save/> حفظ الطلب</button></aside>
    </div>
  </div>
}
