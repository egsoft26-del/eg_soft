import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, Pencil, Trash2, Search, Tags, RefreshCw, Power, X, Layers3, Package, Printer, ChefHat, FolderTree } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type Partition = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; restaurant_id: string }
type Category = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; partition_id: string }
type Product = { id: string; category_id: string; name: string; description: string | null; sku: string | null; base_price: number; image_url: string | null; is_active: boolean; sort_order: number; printer_name: string | null; printer_id: string | null }
type Variant = { id?: string; name: string; price: string; printerId: string; recipeId: string; recipeName: string }
type PrinterOption = { id: string; name: string; printer_type: string; is_active: boolean }
type Recipe = { id: string; name: string | null; product_id: string; variant_id: string | null; is_active: boolean }
type Props = { onBack: () => void }

const emptyVariant = (): Variant => ({ name: '', price: '', printerId: '', recipeId: '', recipeName: '' })

export default function MenuManagementPage({ onBack }: Props) {
  const [partitions, setPartitions] = useState<Partition[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [dbVariants, setDbVariants] = useState<Array<{id:string;product_id:string;name:string;price_delta:number;price_override:number|null;printer_name:string|null;printer_id:string|null;is_active:boolean}>>([])
  const [formVariants, setFormVariants] = useState<Variant[]>([emptyVariant()])
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [printers, setPrinters] = useState<PrinterOption[]>([])
  const [restaurantId, setRestaurantId] = useState('')
  const [activePartition, setActivePartition] = useState('')
  const [activeCategory, setActiveCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [partitionName, setPartitionName] = useState('')
  const [categoryName, setCategoryName] = useState('')
  const [categoryPartition, setCategoryPartition] = useState('')
  const [productName, setProductName] = useState('')
  const [productPrice, setProductPrice] = useState('')
  const [productCategory, setProductCategory] = useState('')
  const [productDescription, setProductDescription] = useState('')
  const [productSku, setProductSku] = useState('')
  const [productPrinterId, setProductPrinterId] = useState('')
  const [productRecipeId, setProductRecipeId] = useState('')
  const [productRecipeName, setProductRecipeName] = useState('')
  const [productKind, setProductKind] = useState<'single' | 'group'>('single')
  const [editing, setEditing] = useState<string | null>(null)
  const [editingPartition, setEditingPartition] = useState<string | null>(null)
  const [editingCategory, setEditingCategory] = useState<string | null>(null)
  const [partitionEditorOpen, setPartitionEditorOpen] = useState(false)
  const [categoryEditorOpen, setCategoryEditorOpen] = useState(false)
  const [showProductForm, setShowProductForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    const db = supabase
    if (!db) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    setBusy(true); setError('')
    const [rest, parts, cats, items, vars, recs, printerRows] = await Promise.all([
      db.from('restaurants').select('id').limit(1).maybeSingle(),
      db.from('menu_partitions').select('id,restaurant_id,name,description,sort_order,is_active').order('sort_order').order('name'),
      db.from('menu_categories').select('id,name,description,sort_order,is_active,partition_id').order('sort_order').order('name'),
      db.from('products').select('id,category_id,name,description,sku,base_price,image_url,is_active,sort_order,printer_name,printer_id').order('sort_order').order('name'),
      db.from('product_variants').select('id,product_id,name,price_delta,price_override,printer_name,printer_id,is_active,sort_order').order('sort_order'),
      db.from('recipes').select('id,name,product_id,variant_id,is_active').eq('is_active', true).order('name'),
      db.from('printers').select('id,name,printer_type,is_active').order('name')
    ])
    if (rest.error) setError('تعذر تحميل بيانات المطعم: ' + rest.error.message)
    else if (rest.data?.id) setRestaurantId(rest.data.id)
    if (parts.error) setError('تعذر تحميل البارتشنات: ' + parts.error.message)
    else setPartitions((parts.data || []) as Partition[])
    if (cats.error) setError('تعذر تحميل الأقسام: ' + cats.error.message)
    else setCategories((cats.data || []) as Category[])
    if (items.error) setError('تعذر تحميل الأصناف: ' + items.error.message)
    else setProducts((items.data || []) as Product[])
    if (vars.error) setError('تعذر تحميل اختيارات الأصناف: ' + vars.error.message)
    else setDbVariants((vars.data || []) as Array<{id:string;product_id:string;name:string;price_delta:number;price_override:number|null;printer_name:string|null;printer_id:string|null;is_active:boolean}>)
    if (recs.error) setError('تعذر تحميل الوصفات: ' + recs.error.message)
    else setRecipes((recs.data || []) as Recipe[])
    if (printerRows.error) setError('تعذر تحميل الطابعات: ' + printerRows.error.message)
    else setPrinters((printerRows.data || []) as PrinterOption[])
    setBusy(false)
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!activePartition && partitions.length) setActivePartition(partitions[0].id)
  }, [partitions, activePartition])
  useEffect(() => {
    if (activePartition && !categories.some(c => c.id === activeCategory && c.partition_id === activePartition)) setActiveCategory('all')
  }, [activePartition, categories, activeCategory])

  const partitionCategories = useMemo(() => categories.filter(c => c.partition_id === activePartition), [categories, activePartition])
  const visibleProducts = useMemo(() => products.filter(p =>
    (activeCategory === 'all' || p.category_id === activeCategory) &&
    partitionCategories.some(c => c.id === p.category_id) &&
    p.name.toLowerCase().includes(search.toLowerCase())
  ), [products, activeCategory, partitionCategories, search])
  const categoryLabel = (id: string) => categories.find(c => c.id === id)?.name || '—'
  const productVariants = (productId: string) => dbVariants.filter(v => v.product_id === productId && v.is_active)

  const resetPartition = () => { setEditingPartition(null); setPartitionName(''); setPartitionEditorOpen(false) }
  const openNewPartition = () => { setEditingPartition(null); setPartitionName(''); setPartitionEditorOpen(true) }
  const savePartition = async () => {
    const db = supabase
    if (!db || !restaurantId || !partitionName.trim()) return
    setBusy(true); setError(''); setNotice('')
    const payload = { name: partitionName.trim() }
    const result = editingPartition
      ? await db.from('menu_partitions').update(payload).eq('id', editingPartition)
      : await db.from('menu_partitions').insert({ ...payload, restaurant_id: restaurantId, sort_order: partitions.length })
    if (result.error) setError(result.error.message)
    else { setNotice(editingPartition ? 'تم تعديل البارتشن' : 'تمت إضافة البارتشن'); resetPartition(); await load() }
    setBusy(false)
  }
  const editPartition = (p: Partition) => { setEditingPartition(p.id); setPartitionName(p.name); setPartitionEditorOpen(true) }
  const deletePartition = async (p: Partition) => {
    const db = supabase
    if (!db || !window.confirm('حذف البارتشن «' + p.name + '»؟ يجب نقل أو حذف الأقسام التابعة له أولاً.')) return
    const r = await db.from('menu_partitions').delete().eq('id', p.id)
    if (r.error) setError(r.error.message)
    else { setNotice('تم حذف البارتشن'); if (activePartition === p.id) setActivePartition(''); await load() }
  }

  const resetCategory = () => { setEditingCategory(null); setCategoryName(''); setCategoryPartition(activePartition); setCategoryEditorOpen(false) }
  const openNewCategory = () => { setEditingCategory(null); setCategoryName(''); setCategoryPartition(activePartition); setCategoryEditorOpen(true) }
  const saveCategory = async () => {
    const db = supabase
    if (!db || !restaurantId || !categoryName.trim() || !categoryPartition) return
    setBusy(true); setError(''); setNotice('')
    const payload = { name: categoryName.trim(), partition_id: categoryPartition }
    const result = editingCategory
      ? await db.from('menu_categories').update(payload).eq('id', editingCategory)
      : await db.from('menu_categories').insert({ ...payload, restaurant_id: restaurantId, sort_order: categories.length })
    if (result.error) setError(result.error.message)
    else { setNotice(editingCategory ? 'تم تعديل القسم' : 'تمت إضافة القسم'); resetCategory(); await load() }
    setBusy(false)
  }
  const editCategory = (c: Category) => { setEditingCategory(c.id); setCategoryName(c.name); setCategoryPartition(c.partition_id); setCategoryEditorOpen(true) }
  const deleteCategory = async (c: Category) => {
    const db = supabase
    if (!db || !window.confirm('حذف القسم «' + c.name + '»؟ لا يمكن حذفه إذا كان يحتوي على أصناف.')) return
    const r = await db.from('menu_categories').delete().eq('id', c.id)
    if (r.error) setError(r.error.message)
    else { setNotice('تم حذف القسم'); await load() }
  }

  const resetProduct = () => {
    setEditing(null); setProductName(''); setProductPrice(''); setProductCategory(activeCategory === 'all' ? partitionCategories[0]?.id || '' : activeCategory)
    setProductDescription(''); setProductSku(''); setProductPrinterId(''); setProductRecipeId(''); setProductRecipeName('')
    setProductKind('single'); setFormVariants([emptyVariant()]); setShowProductForm(false)
  }
  const openNewProduct = () => { resetProduct(); setShowProductForm(true) }
  const startEditProduct = (p: Product) => {
    const pv = productVariants(p.id)
    const directRecipe = recipes.find(r => r.product_id === p.id && !r.variant_id)
    setEditing(p.id); setProductName(p.name); setProductPrice(String(p.base_price)); setProductCategory(p.category_id)
    setProductDescription(p.description || ''); setProductSku(p.sku || ''); setProductPrinterId(p.printer_id || '')
    setProductRecipeId(directRecipe?.id || ''); setProductRecipeName('')
    setProductKind(pv.length ? 'group' : 'single')
    setFormVariants(pv.length ? pv.map(v => {
      const rec = recipes.find(r => r.variant_id === v.id)
      return { id: v.id, name: v.name, price: String(v.price_override ?? (Number(p.base_price) + Number(v.price_delta))), printerId: v.printer_id || '', recipeId: rec?.id || '', recipeName: '' }
    }) : [emptyVariant()])
    setShowProductForm(true)
  }

  const saveProduct = async () => {
    const db = supabase
    if (!db || !productName.trim() || !productCategory || (productKind === 'single' && (productPrice === '' || Number(productPrice) < 0)) || (productPrice !== '' && Number(productPrice) < 0)) return
    if (productKind === 'group' && (!formVariants.length || formVariants.some(v => !v.name.trim() || v.price === '' || Number(v.price) < 0))) {
      setError('اكتب اسم وسعر كل اختيار داخل الجروب.'); return
    }
    setBusy(true); setError(''); setNotice('')
    const payload = { name: productName.trim(), base_price: productKind === 'single' ? Number(productPrice) : Number(productPrice || 0), category_id: productCategory, description: productDescription.trim() || null, sku: productSku.trim() || null, printer_id: productPrinterId || null, printer_name: null }
    const result = editing
      ? await db.from('products').update(payload).eq('id', editing).select('id').single()
      : await db.from('products').insert({ ...payload, restaurant_id: restaurantId }).select('id').single()
    if (result.error || !result.data) { setError(result.error?.message || 'تعذر حفظ الصنف'); setBusy(false); return }
    const productId = result.data.id as string
    if (productKind === 'group') {
      const existingActive = productVariants(productId)
      const keptIds = formVariants.map(v => v.id).filter(Boolean) as string[]
      const removed = existingActive.filter(v => !keptIds.includes(v.id))
      for (const oldVariant of removed) {
        const off = await db.from('product_variants').update({ is_active: false }).eq('id', oldVariant.id)
        if (off.error) { setError(off.error.message); setBusy(false); return }
      }
      const savedIds: string[] = []
      for (let i = 0; i < formVariants.length; i++) {
        const v = formVariants[i]
        const variantPayload = { product_id: productId, name: v.name.trim(), price_override: Number(v.price), price_delta: 0, printer_id: v.printerId || null, printer_name: null, sort_order: i, is_active: true }
        const savedVariant = v.id
          ? await db.from('product_variants').update(variantPayload).eq('id', v.id).select('id').single()
          : await db.from('product_variants').insert(variantPayload).select('id').single()
        if (savedVariant.error || !savedVariant.data) { setError(savedVariant.error?.message || 'تعذر حفظ الاختيار'); setBusy(false); return }
        savedIds.push(savedVariant.data.id)
      }
      for (let i = 0; i < formVariants.length; i++) {
        const v = formVariants[i]; const variantId = savedIds[i]
        if (!variantId) continue
        if (v.recipeId) {
          const rr = await db.from('recipes').update({ product_id: productId, variant_id: variantId }).eq('id', v.recipeId)
          if (rr.error) setError('تم حفظ الاختيار لكن تعذر ربط الوصفة: ' + rr.error.message)
        } else if (v.recipeName.trim()) {
          const rr = await db.from('recipes').insert({ product_id: productId, variant_id: variantId, name: v.recipeName.trim() })
          if (rr.error) setError('تم حفظ الاختيار لكن تعذر إنشاء الوصفة: ' + rr.error.message)
        }
      }
    } else {
      const oldVariants = await db.from('product_variants').update({ is_active: false }).eq('product_id', productId)
      if (oldVariants.error) { setError(oldVariants.error.message); setBusy(false); return }
      if (productRecipeId) {
        const rr = await db.from('recipes').update({ product_id: productId, variant_id: null }).eq('id', productRecipeId)
        if (rr.error) setError('تم حفظ الصنف لكن تعذر ربط الوصفة: ' + rr.error.message)
      } else if (productRecipeName.trim()) {
        const rr = await db.from('recipes').insert({ product_id: productId, variant_id: null, name: productRecipeName.trim() })
        if (rr.error) setError('تم حفظ الصنف لكن تعذر إنشاء الوصفة: ' + rr.error.message)
      }
    }
    setNotice(editing ? 'تم تعديل الصنف وربط اختياراته' : 'تمت إضافة الصنف وربط بياناته')
    resetProduct(); await load(); setBusy(false)
  }

  const toggleProduct = async (p: Product) => { const db = supabase; if (!db) return; const r = await db.from('products').update({ is_active: !p.is_active }).eq('id', p.id); if (r.error) setError(r.error.message); else await load() }
  const deleteProduct = async (p: Product) => {
    const db = supabase
    if (!db || !window.confirm('حذف الصنف «' + p.name + '» نهائياً؟')) return
    const r = await db.from('products').delete().eq('id', p.id)
    if (r.error) setError(r.error.message)
    else { setNotice('تم حذف الصنف'); await load() }
  }

  return <div className="menu-admin-page menu-admin-v2" dir="rtl">
    <header className="menu-admin-header">
      <button className="menu-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>إدارة المنيو</h1><p>نظّم البارتشنات والأقسام والأصناف والاختيارات والوصفات والطابعات</p></div>
      <button className="menu-refresh" onClick={() => void load()} disabled={busy}><RefreshCw size={16}/> تحديث</button>
    </header>
    {!isSupabaseConfigured && <div className="menu-alert">قاعدة البيانات غير متصلة. تأكد من إعدادات ملف .env.</div>}
    {error && <div className="menu-alert">{error}</div>}{notice && <div className="menu-notice">{notice}</div>}

    <div className="menu-v2-layout">
      <aside className="menu-structure">
        <div className="menu-structure-title"><FolderTree size={17}/><b>هيكل المنيو</b></div>
        <div className="menu-side-section">
          <div className="menu-side-heading"><span>البارتشنات</span><button onClick={openNewPartition} title="بارتشن جديد"><Plus size={15}/></button></div>
          {partitions.map(p => <div key={p.id} className={'menu-side-item ' + (activePartition === p.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => { setActivePartition(p.id); setActiveCategory('all') }}><Layers3 size={15}/><span>{p.name}</span></button>
            <button title="تعديل" onClick={() => editPartition(p)}><Pencil size={13}/></button><button title="حذف" onClick={() => void deletePartition(p)}><Trash2 size={13}/></button>
          </div>)}
          {partitionEditorOpen ? <div className="menu-inline-editor"><input value={partitionName} onChange={e => setPartitionName(e.target.value)} placeholder="اسم البارتشن"/><div><button onClick={() => void savePartition()} disabled={busy || !partitionName.trim()}>حفظ</button><button onClick={resetPartition}><X size={14}/></button></div></div> : null}
          <div className="menu-side-empty">{partitions.length ? '' : 'ابدأ بإضافة أول بارتشن'}</div>
        </div>
        <div className="menu-side-section">
          <div className="menu-side-heading"><span>الأقسام داخل البارتشن</span><button onClick={openNewCategory} disabled={!activePartition} title="قسم جديد"><Plus size={15}/></button></div>
          <button className={'menu-side-category ' + (activeCategory === 'all' ? 'selected' : '')} onClick={() => setActiveCategory('all')}>كل أقسام البارتشن</button>
          {partitionCategories.map(c => <div key={c.id} className={'menu-side-item ' + (activeCategory === c.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => setActiveCategory(c.id)}><Tags size={14}/><span>{c.name}</span></button>
            <button title="تعديل" onClick={() => editCategory(c)}><Pencil size={13}/></button><button title="حذف" onClick={() => void deleteCategory(c)}><Trash2 size={13}/></button>
          </div>)}
          {categoryEditorOpen ? <div className="menu-inline-editor">
            <input value={categoryName} onChange={e => setCategoryName(e.target.value)} placeholder="اسم القسم"/>
            <select value={categoryPartition} onChange={e => setCategoryPartition(e.target.value)}><option value="">اختر البارتشن</option>{partitions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <div><button onClick={() => void saveCategory()} disabled={busy || !categoryName.trim() || !categoryPartition}>حفظ القسم</button><button onClick={resetCategory}><X size={14}/></button></div>
          </div> : null}
          {!activePartition && <div className="menu-side-empty">اختار أو أضف بارتشن الأول</div>}
        </div>
      </aside>

      <main className="menu-v2-main">
        <div className="menu-v2-toolbar">
          <div><small>البارتشن الحالي</small><h2>{partitions.find(p => p.id === activePartition)?.name || 'لم يتم اختيار بارتشن'}</h2><p>{partitionCategories.length} قسم · {visibleProducts.length} صنف ظاهر</p></div>
          <button className="menu-save menu-add-product" onClick={openNewProduct} disabled={!partitionCategories.length}><Plus size={16}/> إضافة صنف</button>
        </div>

        {showProductForm && <section className="menu-product-editor">
          <div className="menu-editor-heading"><div><h2>{editing ? 'تعديل الصنف' : 'إضافة صنف جديد'}</h2><p>حدد القسم ونوع الصنف، ثم أضف بياناته</p></div><button onClick={resetProduct} title="إغلاق"><X size={18}/></button></div>
          <div className="menu-editor-grid">
            <div className="menu-field"><label>القسم التابع له الصنف *</label><select value={productCategory} onChange={e => setProductCategory(e.target.value)}><option value="">اختر القسم</option>{partitionCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div className="menu-field"><label>اسم الصنف / اسم الجروب *</label><input value={productName} onChange={e => setProductName(e.target.value)} placeholder="مثال: مكرونة كرسبي"/></div>
            <div className="menu-field"><label>كود الصنف</label><input value={productSku} onChange={e => setProductSku(e.target.value)} placeholder="SKU (اختياري)"/></div>
            {productKind === 'single' && <div className="menu-field"><label>السعر (ج.م) *</label><input type="number" min="0" step="0.01" value={productPrice} onChange={e => setProductPrice(e.target.value)} placeholder="0.00"/></div>}
          </div>
          <div className="menu-kind-switch">
            <button className={productKind === 'single' ? 'active' : ''} onClick={() => setProductKind('single')}><Package size={16}/> صنف عادي</button>
            <button className={productKind === 'group' ? 'active' : ''} onClick={() => setProductKind('group')}><Layers3 size={16}/> جروب له اختيارات</button>
          </div>
          {productKind === 'single' ? <div className="menu-editor-grid">
            <div className="menu-field"><label><Printer size={13}/> الطابعة المسؤولة</label><select value={productPrinterId} onChange={e => setProductPrinterId(e.target.value)}><option value="">بدون طابعة محددة</option>{printers.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{printers.length===0 && <small>أضف الطابعات أولاً من إدارة الطابعات.</small>}</div>
            <div className="menu-field"><label><ChefHat size={13}/> الوصفة</label><select value={productRecipeId} onChange={e => { setProductRecipeId(e.target.value); setProductRecipeName('') }}><option value="">بدون وصفة / إنشاء وصفة جديدة بالاسم</option>{recipes.filter(r => r.product_id === editing).map(r => <option key={r.id} value={r.id}>{r.name || 'وصفة بدون اسم'}</option>)}</select><input value={productRecipeName} onChange={e => { setProductRecipeName(e.target.value); setProductRecipeId('') }} placeholder="أو اكتب اسم وصفة جديدة"/></div>
          </div> : <div className="menu-variants-area">
            <div className="menu-variants-title"><div><b>اختيارات الجروب</b><small>كل اختيار له سعر وطابعة ووصفة مستقلة</small></div><button onClick={() => setFormVariants(v => [...v, emptyVariant()])}><Plus size={14}/> إضافة اختيار</button></div>
            {formVariants.map((v, i) => <div className="menu-variant-row" key={v.id || i}>
              <div className="menu-variant-number">{i + 1}</div>
              <div className="menu-field"><label>اسم الاختيار *</label><input value={v.name} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, name:e.target.value} : x))} placeholder="مثال: ريد صوص"/></div>
              <div className="menu-field"><label>السعر النهائي *</label><input type="number" min="0" step="0.01" value={v.price} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, price:e.target.value} : x))} placeholder="السعر بالجنيه"/></div>
              <div className="menu-field"><label>الطابعة</label><select value={v.printerId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, printerId:e.target.value} : x))}><option value="">بدون طابعة محددة</option>{printers.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              <div className="menu-field"><label>الوصفة</label><select value={v.recipeId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeId:e.target.value, recipeName:''} : x))}><option value="">بدون وصفة / وصفة جديدة</option>{recipes.filter(r => r.product_id === editing).map(r => <option key={r.id} value={r.id}>{r.name || 'وصفة بدون اسم'}</option>)}</select><input value={v.recipeName} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeName:e.target.value, recipeId:''} : x))} placeholder="اسم وصفة جديدة"/></div>
              <button className="menu-remove-variant" onClick={() => setFormVariants(rows => rows.filter((_, n) => n !== i))} disabled={formVariants.length === 1} title="حذف الاختيار"><Trash2 size={15}/></button>
            </div>)}
          </div>}
          <div className="menu-field"><label>وصف الصنف</label><textarea value={productDescription} onChange={e => setProductDescription(e.target.value)} placeholder="وصف مختصر يظهر في المنيو"/></div>
          <div className="menu-form-actions"><button className="menu-cancel" onClick={resetProduct}>إلغاء</button><button className="menu-save" onClick={() => void saveProduct()} disabled={busy || !productName.trim() || !productCategory || (productKind === 'single' && (productPrice === '' || Number(productPrice) < 0)) || (productPrice !== '' && Number(productPrice) < 0)}>{busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ الصنف'}</button></div>
        </section>}

        <section className="menu-admin-card menu-v2-products">
          <div className="menu-products-heading"><div><h2>الأصناف</h2><small>{visibleProducts.length} صنف</small></div><div className="menu-search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="menu-filter-tabs"><button className={activeCategory === 'all' ? 'active' : ''} onClick={() => setActiveCategory('all')}>الكل</button>{partitionCategories.map(c => <button key={c.id} className={activeCategory === c.id ? 'active' : ''} onClick={() => setActiveCategory(c.id)}>{c.name}</button>)}</div>
          {busy && !products.length ? <div className="menu-empty">جاري تحميل المنيو...</div> : visibleProducts.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>الصنف / الجروب</th><th>القسم</th><th>النوع والاختيارات</th><th>السعر</th><th>الطابعة</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>{visibleProducts.map(p => {
            const pv = productVariants(p.id)
            return <tr key={p.id}><td><b>{p.name}</b>{p.sku && <small>{p.sku}</small>}</td><td>{categoryLabel(p.category_id)}</td><td>{pv.length ? <span className="menu-group-chip">{pv.length} اختيارات</span> : <span className="menu-single-chip">صنف عادي</span>}</td><td>{pv.length ? 'حسب الاختيار' : Number(p.base_price).toFixed(2) + ' ج.م'}</td><td>{pv.length ? 'حسب الاختيار' : (printers.find(pr => pr.id === p.printer_id)?.name || '—')}</td><td><span className={p.is_active ? 'menu-status on' : 'menu-status off'}>{p.is_active ? 'متاح' : 'متوقف'}</span></td><td className="menu-row-actions"><button title="تعديل" onClick={() => startEditProduct(p)}><Pencil size={15}/></button><button title={p.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggleProduct(p)}><Power size={15}/></button><button title="حذف" onClick={() => void deleteProduct(p)}><Trash2 size={15}/></button></td></tr>
          })}</tbody></table></div> : <div className="menu-empty">{partitions.length ? 'لا توجد أصناف هنا حتى الآن. أضف أول صنف.' : 'أضف بارتشن ثم قسم وبعدها ابدأ إضافة الأصناف.'}</div>}
        </section>
      </main>
    </div>
  </div>
}
