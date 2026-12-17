import { useEffect, useState } from 'react'
import { ArrowRight, Plus, Pencil, Trash2, Search, Package, Tags, RefreshCw, Power, X } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type Category = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean }
type Product = { id: string; category_id: string; name: string; description: string | null; sku: string | null; base_price: number; image_url: string | null; is_active: boolean; sort_order: number }

type Props = { onBack: () => void }

export default function MenuManagementPage({ onBack }: Props) {
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categoryName, setCategoryName] = useState('')
  const [categoryDescription, setCategoryDescription] = useState('')
  const [productName, setProductName] = useState('')
  const [productPrice, setProductPrice] = useState('')
  const [productCategory, setProductCategory] = useState('')
  const [productDescription, setProductDescription] = useState('')
  const [productSku, setProductSku] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editingCategory, setEditingCategory] = useState<string | null>(null)
  const [activeCategory, setActiveCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!supabase) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    setBusy(true); setError('')
    const [cats, items] = await Promise.all([
      supabase.from('menu_categories').select('id,name,description,sort_order,is_active').order('sort_order').order('name'),
      supabase.from('products').select('id,category_id,name,description,sku,base_price,image_url,is_active,sort_order').order('sort_order').order('name')
    ])
    if (cats.error) setError('تعذر تحميل الأقسام: ' + cats.error.message)
    else setCategories((cats.data || []) as Category[])
    if (items.error) setError('تعذر تحميل الأصناف: ' + items.error.message)
    else setProducts((items.data || []) as Product[])
    setBusy(false)
  }

  useEffect(() => { void load() }, [])

  const saveCategory = async () => {
    if (!supabase || !categoryName.trim()) return
    setBusy(true); setError(''); setNotice('')
    const result = editingCategory
      ? await supabase.from('menu_categories').update({ name: categoryName.trim(), description: categoryDescription.trim() || null }).eq('id', editingCategory)
      : await supabase.from('menu_categories').insert({ name: categoryName.trim(), description: categoryDescription.trim() || null, restaurant_id: (await supabase.from('menu_categories').select('restaurant_id').limit(1).single()).data?.restaurant_id })
    if (result.error) setError(result.error.message)
    else { setNotice(editingCategory ? 'تم تعديل القسم' : 'تمت إضافة القسم'); setCategoryName(''); setCategoryDescription(''); setEditingCategory(null); await load() }
    setBusy(false)
  }

  const startEditCategory = (item: Category) => { setEditingCategory(item.id); setCategoryName(item.name); setCategoryDescription(item.description || '') }
  const cancelCategory = () => { setEditingCategory(null); setCategoryName(''); setCategoryDescription('') }

  const saveProduct = async () => {
    if (!supabase || !productName.trim() || !productCategory || productPrice === '' || Number(productPrice) < 0) return
    setBusy(true); setError(''); setNotice('')
    const payload = { name: productName.trim(), base_price: Number(productPrice), category_id: productCategory, description: productDescription.trim() || null, sku: productSku.trim() || null }
    const result = editing
      ? await supabase.from('products').update(payload).eq('id', editing)
      : await supabase.from('products').insert({ ...payload, restaurant_id: categories.find(c => c.id === productCategory) ? (await supabase.from('menu_categories').select('restaurant_id').eq('id', productCategory).single()).data?.restaurant_id : null })
    if (result.error) setError(result.error.message)
    else { setNotice(editing ? 'تم تعديل الصنف' : 'تمت إضافة الصنف'); resetProduct(); await load() }
    setBusy(false)
  }

  const resetProduct = () => { setEditing(null); setProductName(''); setProductPrice(''); setProductCategory(activeCategory === 'all' ? categories[0]?.id || '' : activeCategory); setProductDescription(''); setProductSku('') }
  const startEditProduct = (p: Product) => { setEditing(p.id); setProductName(p.name); setProductPrice(String(p.base_price)); setProductCategory(p.category_id); setProductDescription(p.description || ''); setProductSku(p.sku || ''); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const toggleProduct = async (p: Product) => { if (!supabase) return; const r = await supabase.from('products').update({ is_active: !p.is_active }).eq('id', p.id); if (r.error) setError(r.error.message); else await load() }
  const deleteProduct = async (p: Product) => { if (!supabase || !window.confirm('حذف الصنف "' + p.name + '" نهائياً؟')) return; const r = await supabase.from('products').delete().eq('id', p.id); if (r.error) setError(r.error.message); else { setNotice('تم حذف الصنف'); await load() } }
  const deleteCategory = async (c: Category) => { if (!supabase || !window.confirm('حذف القسم "' + c.name + '"؟ لا يمكن حذفه إذا كان يحتوي على أصناف.')) return; const r = await supabase.from('menu_categories').delete().eq('id', c.id); if (r.error) setError(r.error.message); else { setNotice('تم حذف القسم'); await load() } }

  const shown = products.filter(p => (activeCategory === 'all' || p.category_id === activeCategory) && p.name.toLowerCase().includes(search.toLowerCase()))
  const categoryLabel = (id: string) => categories.find(c => c.id === id)?.name || '—'

  return <div className="menu-admin-page" dir="rtl">
    <header className="menu-admin-header"><button className="menu-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button><div><h1>إدارة المنيو</h1><p>إضافة الأقسام والأصناف والتحكم في الأسعار والتوافر</p></div><button className="menu-refresh" onClick={() => void load()} disabled={busy}><RefreshCw size={16}/> تحديث</button></header>
    {!isSupabaseConfigured && <div className="menu-alert">قاعدة البيانات غير متصلة. تأكد من إعداد VITE_SUPABASE_URL و VITE_SUPABASE_PUBLISHABLE_KEY.</div>}
    {error && <div className="menu-alert">{error}</div>}{notice && <div className="menu-notice">{notice}</div>}
    <div className="menu-admin-columns">
      <section className="menu-form-column">
        <div className="menu-admin-card">
          <h2><Tags size={18}/> الأقسام</h2>
          <div className="menu-field"><label>اسم القسم</label><input value={categoryName} onChange={e=>setCategoryName(e.target.value)} placeholder="مثال: المكرونات"/></div>
          <div className="menu-field"><label>وصف (اختياري)</label><input value={categoryDescription} onChange={e=>setCategoryDescription(e.target.value)} placeholder="وصف القسم"/></div>
          <div className="menu-form-actions">{editingCategory && <button className="menu-cancel" onClick={cancelCategory}>إلغاء</button>}<button className="menu-save" onClick={()=>void saveCategory()} disabled={busy || !categoryName.trim()}>{editingCategory ? <Pencil size={15}/> : <Plus size={15}/>} {editingCategory ? 'حفظ تعديل القسم' : 'إضافة قسم'}</button></div>
          <div className="menu-category-manage-list">{categories.map(c=><div key={c.id}><span>{c.name}</span><small>{products.filter(p=>p.category_id===c.id).length} صنف</small><button title="تعديل" onClick={()=>startEditCategory(c)}><Pencil size={14}/></button><button title="حذف" onClick={()=>void deleteCategory(c)}><Trash2 size={14}/></button></div>)}</div>
        </div>
        <div className="menu-admin-card">
          <h2><Package size={18}/> {editing ? 'تعديل صنف' : 'إضافة صنف جديد'}</h2>
          <div className="menu-field"><label>اسم الصنف *</label><input value={productName} onChange={e=>setProductName(e.target.value)} placeholder="اسم الصنف"/></div>
          <div className="menu-field"><label>السعر بالجنيه *</label><input type="number" min="0" step="0.01" value={productPrice} onChange={e=>setProductPrice(e.target.value)} placeholder="0.00"/></div>
          <div className="menu-field"><label>القسم *</label><select value={productCategory} onChange={e=>setProductCategory(e.target.value)}><option value="">اختر القسم</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="menu-field"><label>كود الصنف (اختياري)</label><input value={productSku} onChange={e=>setProductSku(e.target.value)} placeholder="SKU"/></div>
          <div className="menu-field"><label>الوصف (اختياري)</label><textarea value={productDescription} onChange={e=>setProductDescription(e.target.value)} placeholder="وصف مختصر للصنف"/></div>
          <div className="menu-form-actions">{editing && <button className="menu-cancel" onClick={resetProduct}>إلغاء</button>}<button className="menu-save" onClick={()=>void saveProduct()} disabled={busy || !productName.trim() || !productCategory || productPrice==='' || Number(productPrice)<0}>{editing ? <Pencil size={15}/> : <Plus size={15}/>} {editing ? 'حفظ التعديلات' : 'إضافة الصنف'}</button></div>
        </div>
      </section>
      <section className="menu-list-column">
        <div className="menu-admin-card menu-products-card">
          <div className="menu-products-heading"><div><h2>أصناف المنيو</h2><small>{shown.length} صنف</small></div><div className="menu-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="menu-filter-tabs"><button className={activeCategory==='all'?'active':''} onClick={()=>setActiveCategory('all')}>الكل</button>{categories.map(c=><button key={c.id} className={activeCategory===c.id?'active':''} onClick={()=>setActiveCategory(c.id)}>{c.name}</button>)}</div>
          {busy && !products.length ? <div className="menu-empty">جاري تحميل المنيو...</div> : shown.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>الصنف</th><th>القسم</th><th>السعر</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>{shown.map(p=><tr key={p.id}><td><b>{p.name}</b>{p.sku && <small>{p.sku}</small>}</td><td>{categoryLabel(p.category_id)}</td><td>{Number(p.base_price).toFixed(2)} ج.م</td><td><span className={p.is_active?'menu-status on':'menu-status off'}>{p.is_active?'متاح':'متوقف'}</span></td><td className="menu-row-actions"><button title="تعديل" onClick={()=>startEditProduct(p)}><Pencil size={15}/></button><button title={p.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggleProduct(p)}><Power size={15}/></button><button title="حذف" onClick={()=>void deleteProduct(p)}><Trash2 size={15}/></button></td></tr>)}</tbody></table></div> : <div className="menu-empty">لا توجد أصناف في هذا القسم. أضف أول صنف من النموذج.</div>}
        </div>
      </section>
    </div>
  </div>
}
