import { useEffect, useMemo, useState } from 'react'
import MenuMaterialsPage from './MenuMaterialsPage'
import MenuRecipesPage from './MenuRecipesPage'
import MenuChargesPage from './MenuChargesPage'
import WiFiManagementPage from './WiFiManagementPage'
import { ArrowRight, Plus, Pencil, Trash2, Search, Tags, RefreshCw, Power, X, Layers3, Package, Printer, ChefHat, FolderTree, Calculator, Wifi } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type Partition = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; restaurant_id: string }
type Category = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; partition_id: string }
type Product = { id: string; category_id: string; name: string; description: string | null; sku: string | null; base_price: number; image_url: string | null; is_active: boolean; sort_order: number; printer_name: string | null; printer_id: string | null }
type Variant = { id?: string; name: string; price: string; printerId: string }
type PrinterOption = { id: string; name: string; printer_type: string; is_active: boolean }
type Props = { onBack: () => void; canOpen: (permission: string) => boolean }

const emptyVariant = (): Variant => ({ name: '', price: '', printerId: '' })

function MenuCatalogPage({ onBack, canOpen }: Props) {
  const [partitions, setPartitions] = useState<Partition[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [dbVariants, setDbVariants] = useState<Array<{id:string;product_id:string;name:string;price_delta:number;price_override:number|null;printer_name:string|null;printer_id:string|null;is_active:boolean}>>([])
  const [formVariants, setFormVariants] = useState<Variant[]>([emptyVariant()])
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
    setBusy(true)
    setError('')
    try {
      const [rest, parts, cats, items, vars, printerRows] = await Promise.all([
        db.from('restaurants').select('id').limit(1).maybeSingle(),
        db.from('menu_partitions').select('id,restaurant_id,name,description,sort_order,is_active').order('sort_order').order('name'),
        db.from('menu_categories').select('id,name,description,sort_order,is_active,partition_id').order('sort_order').order('name'),
        db.from('products').select('id,category_id,name,description,sku,base_price,image_url,is_active,sort_order,printer_name,printer_id').order('sort_order').order('name'),
        db.from('product_variants').select('id,product_id,name,price_delta,price_override,printer_name,printer_id,is_active,sort_order').order('sort_order'),
        db.from('printers').select('id,name,printer_type,is_active').order('name')
      ])
      const failures = [rest.error && 'بيانات المطعم: ' + rest.error.message, parts.error && 'البارتشنات: ' + parts.error.message, cats.error && 'الأقسام: ' + cats.error.message, items.error && 'الأصناف: ' + items.error.message, vars.error && 'اختيارات الأصناف: ' + vars.error.message, printerRows.error && 'الطابعات: ' + printerRows.error.message].filter(Boolean)
      if (failures.length) setError('تعذر تحميل بعض بيانات المنيو — ' + failures.join(' | '))
      if (!rest.error && rest.data?.id) setRestaurantId(rest.data.id)
      if (!parts.error) setPartitions((parts.data || []) as Partition[])
      if (!cats.error) setCategories((cats.data || []) as Category[])
      if (!items.error) setProducts((items.data || []) as Product[])
      if (!vars.error) setDbVariants((vars.data || []) as typeof dbVariants)
      if (!printerRows.error) setPrinters((printerRows.data || []) as PrinterOption[])
    } catch (cause) {
      setError('حصل خطأ غير متوقع أثناء تحميل المنيو: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!activePartition && partitions.length) setActivePartition(partitions[0].id)
  }, [partitions, activePartition])
  useEffect(() => {
    if (activePartition && !categories.some(c => c.id === activeCategory && c.partition_id === activePartition)) setActiveCategory('all')
  }, [activePartition, categories, activeCategory])

  const partitionCategories = useMemo(() => categories.filter(c => c.partition_id === activePartition), [categories, activePartition])
  const partitionCategoryIds = useMemo(() => new Set(partitionCategories.map(c => c.id)), [partitionCategories])
  const categoryNames = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories])
  const activeVariantsByProduct = useMemo(() => {
    const grouped = new Map<string, typeof dbVariants>()
    for (const variant of dbVariants) {
      if (!variant.is_active) continue
      const rows = grouped.get(variant.product_id)
      if (rows) rows.push(variant)
      else grouped.set(variant.product_id, [variant])
    }
    return grouped
  }, [dbVariants])
  const visibleProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return products.filter(p => (activeCategory === 'all' || p.category_id === activeCategory) && partitionCategoryIds.has(p.category_id) && (!term || p.name.toLocaleLowerCase().includes(term)))
  }, [products, activeCategory, partitionCategoryIds, search])
  const categoryLabel = (id: string) => categoryNames.get(id) || '—'
  const productVariants = (productId: string) => activeVariantsByProduct.get(productId) || []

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
    setProductDescription(''); setProductSku(''); setProductPrinterId('')
    setProductKind('single'); setFormVariants([emptyVariant()]); setShowProductForm(false)
  }
  const openNewProduct = () => { resetProduct(); setShowProductForm(true) }
  const startEditProduct = (p: Product) => {
    const pv = productVariants(p.id)
    setEditing(p.id); setProductName(p.name); setProductPrice(String(p.base_price)); setProductCategory(p.category_id)
    setProductDescription(p.description || ''); setProductSku(p.sku || ''); setProductPrinterId(p.printer_id || '')
    setProductKind(pv.length ? 'group' : 'single')
    setFormVariants(pv.length ? pv.map(v => {
      return { id: v.id, name: v.name, price: String(v.price_override ?? (Number(p.base_price) + Number(v.price_delta))), printerId: v.printer_id || '' }
    }) : [emptyVariant()])
    setShowProductForm(true)
  }


  const saveProduct = async () => {
    const db = supabase
    if (!db || busy) return
    if (!restaurantId || !productName.trim() || !productCategory) {
      setError('اكتب اسم الصنف واختار القسم التابع له.')
      return
    }
    const parsedBasePrice = Number(productPrice)
    if (productKind === 'single' && (productPrice === '' || !Number.isFinite(parsedBasePrice) || parsedBasePrice < 0)) {
      setError('اكتب سعر صحيح للصنف.')
      return
    }
    if (productPrice !== '' && (!Number.isFinite(parsedBasePrice) || parsedBasePrice < 0)) {
      setError('سعر الصنف غير صحيح.')
      return
    }
    if (productKind === 'group') {
      if (!formVariants.length || formVariants.some(v => !v.name.trim() || v.price === '' || !Number.isFinite(Number(v.price)) || Number(v.price) < 0)) {
        setError('اكتب اسم وسعر صحيح لكل اختيار داخل الجروب.')
        return
      }
      const names = formVariants.map(v => v.name.trim().toLocaleLowerCase())
      if (new Set(names).size !== names.length) {
        setError('فيه اختيارات مكررة في نفس الجروب. غيّر الاسم المكرر.')
        return
      }
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        name: productName.trim(),
        base_price: productKind === 'single' ? parsedBasePrice : Number(productPrice || 0),
        category_id: productCategory,
        description: productDescription.trim() || null,
        sku: productSku.trim() || null,
        printer_id: productPrinterId || null,
        printer_name: null
      }
      const result = editing
        ? await db.from('products').update(payload).eq('id', editing).select('id').single()
        : await db.from('products').insert({ ...payload, restaurant_id: restaurantId }).select('id').single()

      if (result.error || !result.data) {
        setError(result.error?.message || 'تعذر حفظ الصنف.')
        return
      }

      const productId = result.data.id as string
      const variantWrites = productKind === 'group'
        ? [
            ...productVariants(productId)
              .filter(oldVariant => !formVariants.some(variant => variant.id === oldVariant.id))
              .map(async oldVariant => (await db.from('product_variants').update({ is_active: false }).eq('id', oldVariant.id)).error),
            ...formVariants.map(async (variant, index) => {
              const variantPayload = {
                product_id: productId,
                name: variant.name.trim(),
                price_override: Number(variant.price),
                price_delta: 0,
                printer_id: variant.printerId || null,
                printer_name: null,
                sort_order: index,
                is_active: true
              }
              const saved = variant.id
                ? await db.from('product_variants').update(variantPayload).eq('id', variant.id)
                : await db.from('product_variants').insert(variantPayload)
              return saved.error
            })
          ]
        : [async () => (await db.from('product_variants').update({ is_active: false }).eq('product_id', productId)).error].map(task => task())

      const variantErrors = await Promise.all(variantWrites)
      const firstVariantError = variantErrors.find(Boolean)
      if (firstVariantError) {
        setError('تم حفظ بيانات الصنف، لكن تعذر حفظ بعض الاختيارات: ' + firstVariantError.message + '. راجع الاختيارات ثم احفظ مرة أخرى.')
        await load()
        return
      }

      setNotice(editing ? 'تم تعديل الصنف وربط اختياراته' : 'تمت إضافة الصنف')
      resetProduct()
      await load()
    } catch (cause) {
      setError('حصل خطأ أثناء حفظ الصنف: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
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
      <div><h1>إدارة المنيو</h1><p>نظّم البارتشنات والأقسام والأصناف والاختيارات والطابعات</p></div>
      <button className="menu-refresh" onClick={() => void load()} disabled={busy}><RefreshCw size={16}/> تحديث</button>
    </header>
    {!isSupabaseConfigured && <div className="menu-alert">قاعدة البيانات غير متصلة. تأكد من إعدادات ملف .env.</div>}
    {error && <div className="menu-alert">{error}</div>}{notice && <div className="menu-notice">{notice}</div>}

    <div className="menu-v2-layout">
      <aside className="menu-structure">
        <div className="menu-structure-title"><FolderTree size={17}/><b>هيكل المنيو</b></div>
        <div className="menu-side-section">
          <div className="menu-side-heading"><span>البارتشنات</span>{canOpen('menu.partitions.manage')&&<button onClick={openNewPartition} title="بارتشن جديد"><Plus size={15}/></button>}</div>
          {partitions.map(p => <div key={p.id} className={'menu-side-item ' + (activePartition === p.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => { setActivePartition(p.id); setActiveCategory('all') }}><Layers3 size={15}/><span>{p.name}</span></button>
            {canOpen('menu.partitions.manage')&&<><button title="تعديل" onClick={() => editPartition(p)}><Pencil size={13}/></button><button title="حذف" onClick={() => void deletePartition(p)}><Trash2 size={13}/></button></>}
          </div>)}
          {partitionEditorOpen ? <div className="menu-inline-editor"><input value={partitionName} onChange={e => setPartitionName(e.target.value)} placeholder="اسم البارتشن"/><div><button onClick={() => void savePartition()} disabled={busy || !partitionName.trim()}>حفظ</button><button onClick={resetPartition}><X size={14}/></button></div></div> : null}
          <div className="menu-side-empty">{partitions.length ? '' : 'ابدأ بإضافة أول بارتشن'}</div>
        </div>
        <div className="menu-side-section">
          <div className="menu-side-heading"><span>الأقسام داخل البارتشن</span>{canOpen('menu.categories.manage')&&<button onClick={openNewCategory} disabled={!activePartition} title="قسم جديد"><Plus size={15}/></button>}</div>
          <button className={'menu-side-category ' + (activeCategory === 'all' ? 'selected' : '')} onClick={() => setActiveCategory('all')}>كل أقسام البارتشن</button>
          {partitionCategories.map(c => <div key={c.id} className={'menu-side-item ' + (activeCategory === c.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => setActiveCategory(c.id)}><Tags size={14}/><span>{c.name}</span></button>
            {canOpen('menu.categories.manage')&&<><button title="تعديل" onClick={() => editCategory(c)}><Pencil size={13}/></button><button title="حذف" onClick={() => void deleteCategory(c)}><Trash2 size={13}/></button></>}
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
          {canOpen('menu.products.create')&&<button className="menu-save menu-add-product" onClick={openNewProduct} disabled={!partitionCategories.length}><Plus size={16}/> إضافة صنف</button>}
        </div>

        {showProductForm && <section className="menu-product-editor">
          <div className="menu-editor-heading"><div><h2>{editing ? 'تعديل الصنف' : 'إضافة صنف جديد'}</h2><p>حدد القسم ونوع الصنف، ثم أضف بياناته واختياراته</p></div><button onClick={resetProduct} title="إغلاق"><X size={18}/></button></div>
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

          </div> : <div className="menu-variants-area">
            <div className="menu-variants-title"><div><b>اختيارات الجروب</b><small>كل اختيار له سعر وطابعة مستقلة</small></div><button onClick={() => setFormVariants(v => [...v, emptyVariant()])}><Plus size={14}/> إضافة اختيار</button></div>
            {formVariants.map((v, i) => <div className="menu-variant-row" key={v.id || i}>
              <div className="menu-variant-number">{i + 1}</div>
              <div className="menu-field"><label>اسم الاختيار *</label><input value={v.name} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, name:e.target.value} : x))} placeholder="مثال: ريد صوص"/></div>
              <div className="menu-field"><label>السعر النهائي *</label><input type="number" min="0" step="0.01" value={v.price} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, price:e.target.value} : x))} placeholder="السعر بالجنيه"/></div>
              <div className="menu-field"><label>الطابعة</label><select value={v.printerId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, printerId:e.target.value} : x))}><option value="">بدون طابعة محددة</option>{printers.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>

            </div>)}
          </div>}
          <div className="menu-field"><label>وصف الصنف</label><textarea value={productDescription} onChange={e => setProductDescription(e.target.value)} placeholder="وصف مختصر يظهر في المنيو"/></div>
          <div className="menu-form-actions"><button className="menu-cancel" onClick={resetProduct}>إلغاء</button><button className="menu-save" onClick={() => void saveProduct()} disabled={busy || !productName.trim() || !productCategory || (productKind === 'single' && (productPrice === '' || Number(productPrice) < 0)) || (productPrice !== '' && Number(productPrice) < 0)}>{busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ الصنف'}</button></div>
        </section>}

        {canOpen('menu.products.view')&&<section className="menu-admin-card menu-v2-products">
          <div className="menu-products-heading"><div><h2>الأصناف</h2><small>{visibleProducts.length} صنف</small></div><div className="menu-search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="menu-filter-tabs"><button className={activeCategory === 'all' ? 'active' : ''} onClick={() => setActiveCategory('all')}>الكل</button>{partitionCategories.map(c => <button key={c.id} className={activeCategory === c.id ? 'active' : ''} onClick={() => setActiveCategory(c.id)}>{c.name}</button>)}</div>
          {busy && !products.length ? <div className="menu-empty">جاري تحميل المنيو...</div> : visibleProducts.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>الصنف / الجروب</th><th>القسم</th><th>النوع والاختيارات</th><th>السعر</th><th>الطابعة</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>{visibleProducts.map(p => {
            const pv = productVariants(p.id)
            return <tr key={p.id}><td><b>{p.name}</b>{p.sku && <small>{p.sku}</small>}</td><td>{categoryLabel(p.category_id)}</td><td>{pv.length ? <span className="menu-group-chip">{pv.length} اختيارات</span> : <span className="menu-single-chip">صنف عادي</span>}</td><td>{pv.length ? 'حسب الاختيار' : Number(p.base_price).toFixed(2) + ' ج.م'}</td><td>{pv.length ? 'حسب الاختيار' : (printers.find(pr => pr.id === p.printer_id)?.name || '—')}</td><td><span className={p.is_active ? 'menu-status on' : 'menu-status off'}>{p.is_active ? 'متاح' : 'متوقف'}</span></td><td className="menu-row-actions">{canOpen('menu.products.edit')&&<><button title="تعديل" onClick={() => startEditProduct(p)}><Pencil size={15}/></button><button title={p.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggleProduct(p)}><Power size={15}/></button></>}{canOpen('menu.products.delete')&&<button title="حذف" onClick={() => void deleteProduct(p)}><Trash2 size={15}/></button>}</td></tr>
          })}</tbody></table></div> : <div className="menu-empty">{partitions.length ? 'لا توجد أصناف هنا حتى الآن. أضف أول صنف.' : 'أضف بارتشن ثم قسم وبعدها ابدأ إضافة الأصناف.'}</div>}
        </section>}
      </main>
    </div>
  </div>
}


export default function MenuManagementPage({ onBack, canOpen }: Props) {
  const [tab, setTab] = useState<'menu' | 'materials' | 'recipes' | 'charges' | 'wifi'>(() => (canOpen('menu.products.view') || canOpen('menu.partitions.view') || canOpen('menu.categories.view')) ? 'menu' : canOpen('menu.ingredients.view') ? 'materials' : canOpen('menu.recipes.view') ? 'recipes' : canOpen('menu.charges.view') ? 'charges' : 'wifi')
  const [reloadKey, setReloadKey] = useState(0)
  return <div className="menu-workspace" dir="rtl">
    <header className="menu-workspace-header">
      <button className="menu-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>إدارة المنيو</h1><p>إدارة المنيو والخامات والوصفات في أماكن منفصلة</p></div>
      <button className="menu-refresh" onClick={() => setReloadKey(x => x + 1)}><RefreshCw size={16}/> تحديث العرض</button>
    </header>
    <nav className="inventory-tabs menu-workspace-tabs">
      {(canOpen('menu.products.view')||canOpen('menu.partitions.view')||canOpen('menu.categories.view'))&&<button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Package size={15}/> المنيو</button>}
      {canOpen('menu.ingredients.view')&&<button className={tab === 'materials' ? 'active' : ''} onClick={() => setTab('materials')}><Layers3 size={15}/> الخامات</button>}
      {canOpen('menu.recipes.view')&&<button className={tab === 'recipes' ? 'active' : ''} onClick={() => setTab('recipes')}><ChefHat size={15}/> الوصفات</button>}
      {canOpen('menu.charges.view')&&<button className={tab === 'charges' ? 'active' : ''} onClick={() => setTab('charges')}><Calculator size={15}/> الخدمة والضريبة</button>}
      {canOpen('wifi.view')&&<button className={tab === 'wifi' ? 'active' : ''} onClick={() => setTab('wifi')}><Wifi size={15}/> خدمة الواي فاي</button>}
    </nav>
    <div className="menu-workspace-content">
      {tab === 'menu' ? <MenuCatalogPage key={reloadKey} onBack={onBack} canOpen={canOpen}/> : tab === 'materials' ? <MenuMaterialsPage key={reloadKey} canOpen={canOpen}/> : tab === 'recipes' ? <MenuRecipesPage key={reloadKey} canOpen={canOpen}/> : tab === 'charges' ? <MenuChargesPage key={reloadKey} canOpen={canOpen}/> : <WiFiManagementPage key={reloadKey} canOpen={canOpen}/>}
    </div>
  </div>
}
