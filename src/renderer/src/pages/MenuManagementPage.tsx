import { useEffect, useMemo, useState } from 'react'
import MenuMaterialsPage from './MenuMaterialsPage'
import MenuRecipesPage from './MenuRecipesPage'
import { ArrowRight, Plus, Pencil, Trash2, Search, Tags, RefreshCw, Power, X, Layers3, Package, Printer, ChefHat, FolderTree } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type Partition = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; restaurant_id: string }
type Category = { id: string; name: string; description: string | null; sort_order: number; is_active: boolean; partition_id: string }
type Product = { id: string; category_id: string; name: string; description: string | null; sku: string | null; base_price: number; image_url: string | null; is_active: boolean; sort_order: number; printer_name: string | null; printer_id: string | null }
type RecipeLine = { inventoryItemId: string; quantity: string; notes: string }
type RecipeItem = { id: string; recipe_id: string; inventory_item_id: string; quantity: number; notes: string | null }
type InventoryOption = { id: string; name: string; base_unit: string; is_active: boolean }
type Variant = { id?: string; name: string; price: string; printerId: string; recipeId: string; recipeName: string; recipeLines: RecipeLine[] }
type PrinterOption = { id: string; name: string; printer_type: string; is_active: boolean }
type Recipe = { id: string; name: string | null; product_id: string; variant_id: string | null; is_active: boolean }
type Props = { onBack: () => void }

const emptyRecipeLine = (): RecipeLine => ({ inventoryItemId: '', quantity: '', notes: '' })
const emptyVariant = (): Variant => ({ name: '', price: '', printerId: '', recipeId: '', recipeName: '', recipeLines: [] })

function MenuCatalogPage({ onBack }: Props) {
  const [partitions, setPartitions] = useState<Partition[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [dbVariants, setDbVariants] = useState<Array<{id:string;product_id:string;name:string;price_delta:number;price_override:number|null;printer_name:string|null;printer_id:string|null;is_active:boolean}>>([])
  const [formVariants, setFormVariants] = useState<Variant[]>([emptyVariant()])
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipeItems, setRecipeItems] = useState<RecipeItem[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryOption[]>([])
  const [productRecipeLines, setProductRecipeLines] = useState<RecipeLine[]>([])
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
    const [rest, parts, cats, items, vars, recs, recipeLineRows, inventoryRows, printerRows] = await Promise.all([
      db.from('restaurants').select('id').limit(1).maybeSingle(),
      db.from('menu_partitions').select('id,restaurant_id,name,description,sort_order,is_active').order('sort_order').order('name'),
      db.from('menu_categories').select('id,name,description,sort_order,is_active,partition_id').order('sort_order').order('name'),
      db.from('products').select('id,category_id,name,description,sku,base_price,image_url,is_active,sort_order,printer_name,printer_id').order('sort_order').order('name'),
      db.from('product_variants').select('id,product_id,name,price_delta,price_override,printer_name,printer_id,is_active,sort_order').order('sort_order'),
      db.from('recipes').select('id,name,product_id,variant_id,is_active').eq('is_active', true).order('name'),
      db.from('recipe_items').select('id,recipe_id,inventory_item_id,quantity,notes').order('sort_order'),
      db.from('inventory_items').select('id,name,base_unit,is_active').eq('is_active', true).order('name'),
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
    if (recipeLineRows.error) setError('تعذر تحميل مكونات الوصفات: ' + recipeLineRows.error.message)
    else setRecipeItems((recipeLineRows.data || []) as RecipeItem[])
    if (inventoryRows.error) setError('تعذر تحميل أصناف المخزن: ' + inventoryRows.error.message)
    else setInventoryItems((inventoryRows.data || []) as InventoryOption[])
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
    setProductKind('single'); setFormVariants([emptyVariant()]); setProductRecipeLines([]); setShowProductForm(false)
  }
  const openNewProduct = () => { resetProduct(); setShowProductForm(true) }
  const startEditProduct = (p: Product) => {
    const pv = productVariants(p.id)
    const directRecipe = recipes.find(r => r.product_id === p.id && !r.variant_id)
    setEditing(p.id); setProductName(p.name); setProductPrice(String(p.base_price)); setProductCategory(p.category_id)
    setProductDescription(p.description || ''); setProductSku(p.sku || ''); setProductPrinterId(p.printer_id || '')
    setProductRecipeId(directRecipe?.id || ''); setProductRecipeName('')
    setProductRecipeLines(directRecipe ? recipeItems.filter(x => x.recipe_id === directRecipe.id).map(x => ({ inventoryItemId: x.inventory_item_id, quantity: String(x.quantity), notes: x.notes || '' })) : [])
    setProductKind(pv.length ? 'group' : 'single')
    setFormVariants(pv.length ? pv.map(v => {
      const rec = recipes.find(r => r.variant_id === v.id)
      return { id: v.id, name: v.name, price: String(v.price_override ?? (Number(p.base_price) + Number(v.price_delta))), printerId: v.printer_id || '', recipeId: rec?.id || '', recipeName: '', recipeLines: rec ? recipeItems.filter(x => x.recipe_id === rec.id).map(x => ({ inventoryItemId: x.inventory_item_id, quantity: String(x.quantity), notes: x.notes || '' })) : [] }
    }) : [emptyVariant()])
    setShowProductForm(true)
  }

  const saveRecipeDefinition = async (productId: string, variantId: string | null, existingRecipeId: string, recipeName: string, lines: RecipeLine[]) => {
    const db = supabase
    if (!db) throw new Error('قاعدة البيانات غير متصلة.')
    const validLines = lines.filter(line => line.inventoryItemId && line.quantity.trim() !== '')
    if (validLines.some(line => !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0)) throw new Error('كمية كل خامة في الوصفة لازم تكون أكبر من صفر.')
    if (lines.some(line => !line.inventoryItemId || line.quantity.trim() === '')) throw new Error('اختار خامة واكتب كميتها في كل سطر وصفة.')
    if (!validLines.length) {
      if (existingRecipeId) {
        const removed = await db.from('recipes').delete().eq('id', existingRecipeId)
        if (removed.error) throw new Error('تعذر حذف الوصفة القديمة: ' + removed.error.message)
      }
      return
    }
    const name = recipeName.trim() || 'وصفة ' + (variantId ? 'اختيار' : 'الصنف')
    let recipeId = existingRecipeId
    if (recipeId) {
      const updated = await db.from('recipes').update({ product_id: productId, variant_id: variantId, name, is_active: true }).eq('id', recipeId)
      if (updated.error) throw new Error('تعذر تحديث الوصفة: ' + updated.error.message)
    } else {
      const inserted = await db.from('recipes').insert({ product_id: productId, variant_id: variantId, name }).select('id').single()
      if (inserted.error || !inserted.data) throw new Error('تعذر إنشاء الوصفة: ' + (inserted.error?.message || ''))
      recipeId = inserted.data.id
    }
    const removedLines = await db.from('recipe_items').delete().eq('recipe_id', recipeId)
    if (removedLines.error) throw new Error('تعذر تحديث مكونات الوصفة: ' + removedLines.error.message)
    const combined = new Map<string, { quantity: number; notes: string[] }>()
    for (const line of validLines) {
      const current = combined.get(line.inventoryItemId) || { quantity: 0, notes: [] }
      current.quantity += Number(line.quantity)
      if (line.notes.trim()) current.notes.push(line.notes.trim())
      combined.set(line.inventoryItemId, current)
    }
    const insertedLines = await db.from('recipe_items').insert(Array.from(combined.entries()).map(([inventoryItemId, value], index) => ({
      recipe_id: recipeId, inventory_item_id: inventoryItemId, quantity: value.quantity, notes: value.notes.join(' / ') || null, sort_order: index
    })))
    if (insertedLines.error) throw new Error('تعذر حفظ مكونات الوصفة: ' + insertedLines.error.message)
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
    } else {
      const oldVariants = await db.from('product_variants').update({ is_active: false }).eq('product_id', productId)
      if (oldVariants.error) { setError(oldVariants.error.message); setBusy(false); return }
    }
    setNotice(editing ? 'تم تعديل الصنف وربط اختياراته' : 'تمت إضافة الصنف')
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
      <div><h1>إدارة المنيو</h1><p>نظّم البارتشنات والأقسام والأصناف والاختيارات والطابعات</p></div>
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
            <div className="menu-field menu-recipe-editor">
              <label><ChefHat size={13}/> مكونات الوصفة <small>الكميات بوحدة القياس الأساسية لكل خامة</small></label>
              <input value={productRecipeName} onChange={e => setProductRecipeName(e.target.value)} placeholder="اسم الوصفة (اختياري)"/>
              {productRecipeLines.map((line, index) => <div className="menu-recipe-line" key={index}>
                <select value={line.inventoryItemId} onChange={e => setProductRecipeLines(rows => rows.map((x, i) => i === index ? {...x, inventoryItemId:e.target.value} : x))}>
                  <option value="">اختر خامة من المخزن</option>{inventoryItems.map(item => <option key={item.id} value={item.id}>{item.name} — الوحدة: {item.base_unit}</option>)}
                </select>
                <input type="number" min="0.0001" step="0.001" value={line.quantity} onChange={e => setProductRecipeLines(rows => rows.map((x, i) => i === index ? {...x, quantity:e.target.value} : x))} placeholder="الكمية"/>
                <small>{inventoryItems.find(item => item.id === line.inventoryItemId)?.base_unit || 'وحدة القياس'}</small>
                <input value={line.notes} onChange={e => setProductRecipeLines(rows => rows.map((x, i) => i === index ? {...x, notes:e.target.value} : x))} placeholder="ملاحظة (اختياري)"/>
                <button type="button" onClick={() => setProductRecipeLines(rows => rows.filter((_, i) => i !== index))}><Trash2 size={14}/></button>
              </div>)}
              <button type="button" onClick={() => setProductRecipeLines(rows => [...rows, emptyRecipeLine()])}><Plus size={14}/> إضافة خامة للوصفة</button>
              {!inventoryItems.length && <small>لا توجد أصناف مخزنية نشطة. أضف الخامات أولاً من إدارة المخزن.</small>}
            </div>
          </div> : <div className="menu-variants-area">
            <div className="menu-variants-title"><div><b>اختيارات الجروب</b><small>كل اختيار له سعر وطابعة مستقلة</small></div><button onClick={() => setFormVariants(v => [...v, emptyVariant()])}><Plus size={14}/> إضافة اختيار</button></div>
            {formVariants.map((v, i) => <div className="menu-variant-row" key={v.id || i}>
              <div className="menu-variant-number">{i + 1}</div>
              <div className="menu-field"><label>اسم الاختيار *</label><input value={v.name} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, name:e.target.value} : x))} placeholder="مثال: ريد صوص"/></div>
              <div className="menu-field"><label>السعر النهائي *</label><input type="number" min="0" step="0.01" value={v.price} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, price:e.target.value} : x))} placeholder="السعر بالجنيه"/></div>
              <div className="menu-field"><label>الطابعة</label><select value={v.printerId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, printerId:e.target.value} : x))}><option value="">بدون طابعة محددة</option>{printers.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              <div className="menu-field menu-recipe-editor">
                <label>مكونات وصفة الاختيار <small>الكميات بوحدة القياس الأساسية</small></label>
                {v.recipeLines.map((line, lineIndex) => <div className="menu-recipe-line" key={lineIndex}>
                  <select value={line.inventoryItemId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeLines:x.recipeLines.map((item, j) => j === lineIndex ? {...item, inventoryItemId:e.target.value} : item)} : x))}>
                    <option value="">اختر خامة من المخزن</option>{inventoryItems.map(item => <option key={item.id} value={item.id}>{item.name} — {item.base_unit}</option>)}
                  </select>
                  <input type="number" min="0.0001" step="0.001" value={line.quantity} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeLines:x.recipeLines.map((item, j) => j === lineIndex ? {...item, quantity:e.target.value} : item)} : x))} placeholder="الكمية"/>
                  <small>{inventoryItems.find(item => item.id === line.inventoryItemId)?.base_unit || 'الوحدة'}</small>
                  <input value={line.notes} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeLines:x.recipeLines.map((item, j) => j === lineIndex ? {...item, notes:e.target.value} : item)} : x))} placeholder="ملاحظة"/>
                  <button type="button" onClick={() => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeLines:x.recipeLines.filter((_, j) => j !== lineIndex)} : x))}><Trash2 size={14}/></button>
                </div>)}
                <button type="button" onClick={() => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, recipeName:x.name, recipeLines:[...x.recipeLines, emptyRecipeLine()]} : x))}><Plus size={14}/> إضافة خامة للوصفة</button>
              </div>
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


export default function MenuManagementPage({ onBack }: Props) {
  const [tab, setTab] = useState<'menu' | 'materials' | 'recipes'>('menu')
  const [reloadKey, setReloadKey] = useState(0)
  return <div className="menu-workspace" dir="rtl">
    <header className="menu-workspace-header">
      <button className="menu-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>إدارة المنيو</h1><p>إدارة المنيو والخامات والوصفات في أماكن منفصلة</p></div>
      <button className="menu-refresh" onClick={() => setReloadKey(x => x + 1)}><RefreshCw size={16}/> تحديث العرض</button>
    </header>
    <nav className="inventory-tabs menu-workspace-tabs">
      <button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Package size={15}/> المنيو</button>
      <button className={tab === 'materials' ? 'active' : ''} onClick={() => setTab('materials')}><Layers3 size={15}/> الخامات</button>
      <button className={tab === 'recipes' ? 'active' : ''} onClick={() => setTab('recipes')}><ChefHat size={15}/> الوصفات</button>
    </nav>
    <div className="menu-workspace-content">
      {tab === 'menu' ? <MenuCatalogPage key={reloadKey} onBack={onBack}/> : tab === 'materials' ? <MenuMaterialsPage key={reloadKey}/> : <MenuRecipesPage key={reloadKey}/>}
    </div>
  </div>
}
