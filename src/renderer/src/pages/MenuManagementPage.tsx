import { useEffect, useMemo, useState } from 'react'
import { QrCode } from 'lucide-react'
import { markMenuDirty } from '../lib/menuPush'
import { readSyncConfig } from '../lib/branchSync'
import { pushBranchContacts } from '../lib/branchContacts'
import { ensureMenuLink, menuQrSheet, publicMenuState } from '../lib/menuQr'
import MenuMaterialsPage from './MenuMaterialsPage'
import MenuRecipesPage from './MenuRecipesPage'
import MenuChargesPage from './MenuChargesPage'
import WiFiManagementPage from './WiFiManagementPage'
import { ArrowRight, Plus, Pencil, Trash2, Search, Tags, RefreshCw, Power, X, Layers3, Package, Printer, ChefHat, FolderTree, Calculator, Wifi, Phone } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { findCategoryClash, type CategoryNameRow } from '../lib/categoryClash'
import { normalizeAmountInput } from '../lib/numbers'
import { askConfirm } from '../lib/dialogs'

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
  // الصنف ممكن يطلع على أكتر من طابعة تحضير: بنحفظ الاختيار كله، وأول واحدة في
  // العمود القديم للتوافق مع أي حاجة لسه بتقراه.
  const [productPrinterIds, setProductPrinterIds] = useState<string[]>([])
  const [printerPickerOpen, setPrinterPickerOpen] = useState(false)
  const [productPrinters, setProductPrinters] = useState<Record<string, string[]>>({})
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
    const [rest, parts, cats, productPrinterRows, items, vars, printerRows] = await Promise.all([
      db.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).maybeSingle(),
      db.from('menu_partitions').select('id,restaurant_id,name,description,sort_order,is_active').order('sort_order').order('name'),
      db.from('menu_categories').select('id,name,description,sort_order,is_active,partition_id').order('sort_order').order('name'),
      db.from('product_printers').select('product_id,printer_id'),
      db.from('products').select('id,category_id,name,description,sku,base_price,image_url,is_active,sort_order,printer_name,printer_id').order('sort_order').order('name'),
      db.from('product_variants').select('id,product_id,name,price_delta,price_override,printer_name,printer_id,is_active,sort_order').order('sort_order'),
      db.from('printers').select('id,name,printer_type,is_active').order('name')
    ])
    if (rest.error) setError('تعذر تحميل بيانات المطعم: ' + describeDbError(rest.error, 'تعذر تنفيذ العملية'))
    else if (rest.data?.id) setRestaurantId(rest.data.id)
    if (parts.error) setError('تعذر تحميل البارتشنات: ' + describeDbError(parts.error, 'تعذر تنفيذ العملية'))
    else setPartitions((parts.data || []) as Partition[])
    if (cats.error) setError('تعذر تحميل الأقسام: ' + describeDbError(cats.error, 'تعذر تنفيذ العملية'))
    else setCategories((cats.data || []) as Category[])
    if (productPrinterRows.error) { /* الجدول لسه ما اتعملش على قاعدة قديمة: بنرجع للعمود القديم */ }
    else {
      const map: Record<string, string[]> = {}
      for (const row of (productPrinterRows.data || []) as { product_id: string; printer_id: string }[]) {
        map[row.product_id] = [...(map[row.product_id] || []), row.printer_id]
      }
      setProductPrinters(map)
    }
    if (items.error) setError('تعذر تحميل الأصناف: ' + describeDbError(items.error, 'تعذر تنفيذ العملية'))
    else setProducts((items.data || []) as Product[])
    if (vars.error) setError('تعذر تحميل اختيارات الأصناف: ' + describeDbError(vars.error, 'تعذر تنفيذ العملية'))
    else setDbVariants((vars.data || []) as Array<{id:string;product_id:string;name:string;price_delta:number;price_override:number|null;printer_name:string|null;printer_id:string|null;is_active:boolean}>)
    if (printerRows.error) setError('تعذر تحميل الطابعات: ' + describeDbError(printerRows.error, 'تعذر تنفيذ العملية'))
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
      : await db.from('menu_partitions').insert({ ...payload, restaurant_id: restaurantId, sort_order: partitions.length }).select('id').single()
    if (result.error) setError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else {
      setNotice(editingPartition ? 'تم تعديل البارتشن' : 'تمت إضافة البارتشن')
      resetPartition(); markMenuDirty(); await load()
      // البارتشن الجديد بيتحدد على طول عشان يبان في الشاشة من غير ما تخرج وترجع.
      if (!editingPartition) {
        const id = String((result.data as { id?: string } | null)?.id || '')
        if (id) {
          setActivePartition(id); setActiveCategory('all')
          // البارتشن الجديد بيتحدد وبينزل عليه الشريط الجانبي عشان يبان على طول.
          window.setTimeout(() => { document.querySelector('[data-partition-id="' + id + '"]')?.scrollIntoView({ block: 'nearest' }) }, 60)
        }
      }
    }
    setBusy(false)
  }
  const editPartition = (p: Partition) => { setEditingPartition(p.id); setPartitionName(p.name); setPartitionEditorOpen(true) }
  const deletePartition = async (p: Partition) => {
    const db = supabase
    if (!db || !await askConfirm('حذف البارتشن «' + p.name + '»؟ يجب نقل أو حذف الأقسام التابعة له أولاً.')) return
    const r = await db.from('menu_partitions').delete().eq('id', p.id)
    if (r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية'))
    else { setNotice('تم حذف البارتشن'); if (activePartition === p.id) setActivePartition(''); markMenuDirty(); await load() }
  }

  const resetCategory = () => { setEditingCategory(null); setCategoryName(''); setCategoryPartition(activePartition); setCategoryEditorOpen(false) }
  const openNewCategory = () => { setEditingCategory(null); setCategoryName(''); setCategoryPartition(activePartition); setCategoryEditorOpen(true) }
  const saveCategory = async () => {
    const db = supabase
    if (!db || !restaurantId || !categoryName.trim() || !categoryPartition) return
    setBusy(true); setError(''); setNotice('')
    const name = categoryName.trim()
    const targetPartitionName = partitions.find(p => p.id === categoryPartition)?.name || ''
    // اسم القسم متسجل مرة واحدة على مستوى المطعم، فقسم بنفس الاسم في بارتيشن تاني بيرجّع
    // 23505 من غير ما يبان في القائمة. بنلاقيه الأول ونقول مكانه بدل الرسالة العامة.
    const existing = await db.from('menu_categories').select('id,name,partition_id,is_active').eq('restaurant_id', restaurantId)
    if (existing.error) { setError(describeDbError(existing.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    const clash = findCategoryClash((existing.data || []) as CategoryNameRow[], name, editingCategory)
    if (clash) {
      const clashPartitionName = partitions.find(p => p.id === clash.partition_id)?.name || ''
      if (editingCategory) {
        // في التعديل مفيش نقل بيحل المشكلة: الاسم لازم يفضل موجود في مكان واحد بس.
        setError(clash.partition_id === categoryPartition
          ? 'القسم «' + clash.name + '» موجود بالفعل في البارتيشن ده.'
          : 'القسم «' + clash.name + '» موجود بالفعل في بارتيشن «' + clashPartitionName + '». اختار اسم تاني.')
        setBusy(false); return
      }
      if (clash.partition_id === categoryPartition) {
        if (clash.is_active) {
          setError('القسم «' + clash.name + '» موجود بالفعل في البارتيشن ده.')
          setBusy(false); return
        }
        const revive = await db.from('menu_categories').update({ is_active: true }).eq('id', clash.id)
        if (revive.error) setError(describeDbError(revive.error, 'تعذر تنفيذ العملية'))
        else { setNotice('تم إعادة تفعيل القسم «' + clash.name + '»'); resetCategory(); markMenuDirty(); await load() }
        setBusy(false); return
      }
      if (!await askConfirm('القسم «' + clash.name + '» موجود في بارتيشن «' + clashPartitionName + '». أنقله للبارتيشن «' + targetPartitionName + '»؟')) { setBusy(false); return }
      // الأصناف مربوطة بالـid مش بالبارتيشن، فبتمشي مع القسم لوحده.
      const move = await db.from('menu_categories').update({ partition_id: categoryPartition, is_active: true }).eq('id', clash.id)
      if (move.error) setError(describeDbError(move.error, 'تعذر تنفيذ العملية'))
      else { setNotice('تم نقل القسم «' + clash.name + '» للبارتيشن «' + targetPartitionName + '»'); resetCategory(); markMenuDirty(); await load() }
      setBusy(false); return
    }
    const payload = { name, partition_id: categoryPartition }
    const result = editingCategory
      ? await db.from('menu_categories').update(payload).eq('id', editingCategory)
      : await db.from('menu_categories').insert({ ...payload, restaurant_id: restaurantId, sort_order: categories.length }).select('id').single()
    if (result.error) setError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else {
      setNotice(editingCategory ? 'تم تعديل القسم' : 'تمت إضافة القسم')
      resetCategory(); markMenuDirty(); await load()
      if (!editingCategory) {
        const id = String((result.data as { id?: string } | null)?.id || '')
        if (id) {
          setActiveCategory(id)
          window.setTimeout(() => { document.querySelector('[data-category-id="' + id + '"]')?.scrollIntoView({ block: 'nearest' }) }, 60)
        }
      }
    }
    setBusy(false)
  }
  const editCategory = (c: Category) => { setEditingCategory(c.id); setCategoryName(c.name); setCategoryPartition(c.partition_id); setCategoryEditorOpen(true) }
  const deleteCategory = async (c: Category) => {
    const db = supabase
    if (!db || !await askConfirm('حذف القسم «' + c.name + '»؟ لا يمكن حذفه إذا كان يحتوي على أصناف.')) return
    const r = await db.from('menu_categories').delete().eq('id', c.id)
    if (r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية'))
    else { setNotice('تم حذف القسم'); markMenuDirty(); await load() }
  }

  const resetProduct = () => {
    setProductPrinterIds([]); setPrinterPickerOpen(false)
    setEditing(null); setProductName(''); setProductPrice(''); setProductCategory(activeCategory === 'all' ? partitionCategories[0]?.id || '' : activeCategory)
    setProductDescription(''); setProductSku(''); setProductPrinterId('')
    setProductKind('single'); setFormVariants([emptyVariant()]); setShowProductForm(false)
  }
  const openNewProduct = () => { resetProduct(); setShowProductForm(true) }
  const startEditProduct = (p: Product) => {
    const pv = productVariants(p.id)
    setEditing(p.id); setProductName(p.name); setProductPrice(String(p.base_price)); setProductCategory(p.category_id)
    setProductDescription(p.description || ''); setProductSku(p.sku || ''); setProductPrinterId(p.printer_id || '')
    setProductPrinterIds(productPrinters[p.id]?.length ? productPrinters[p.id] : (p.printer_id ? [p.printer_id] : []))
    setPrinterPickerOpen(false)
    setProductKind(pv.length ? 'group' : 'single')
    setFormVariants(pv.length ? pv.map(v => {
      return { id: v.id, name: v.name, price: String(v.price_override ?? (Number(p.base_price) + Number(v.price_delta))), printerId: v.printer_id || '' }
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
    if (result.error || !result.data) { setError(describeDbError(result.error, 'مش قادر أحفظ الصنف.')); setBusy(false); return }
    const productId = result.data.id as string
    // طابعات الصنف: بنمسح القديم ونكتب المختار، وأول طابعة بتتحفظ في العمود القديم.
    const chosenPrinters = Array.from(new Set(productPrinterIds.filter(Boolean)))
    const firstPrinter = chosenPrinters[0] || null
    if (firstPrinter !== (payload.printer_id || null)) {
      await db.from('products').update({ printer_id: firstPrinter, printer_name: null }).eq('id', productId)
    }
    const clearPrinters = await db.from('product_printers').delete().eq('product_id', productId)
    if (!clearPrinters.error && chosenPrinters.length) {
      const insertPrinters = await db.from('product_printers').insert(chosenPrinters.map(printerId => ({ product_id: productId, printer_id: printerId })))
      if (insertPrinters.error) { setError('اتحفظ الصنف، لكن طابعاته ما اتحفظوش: ' + describeDbError(insertPrinters.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    }
    if (productKind === 'group') {
      const existingActive = productVariants(productId)
      const keptIds = formVariants.map(v => v.id).filter(Boolean) as string[]
      const removed = existingActive.filter(v => !keptIds.includes(v.id))
      for (const oldVariant of removed) {
        const off = await db.from('product_variants').update({ is_active: false }).eq('id', oldVariant.id)
        if (off.error) { setError(describeDbError(off.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
      }
      const savedIds: string[] = []
      for (let i = 0; i < formVariants.length; i++) {
        const v = formVariants[i]
        const variantPayload = { product_id: productId, name: v.name.trim(), price_override: Number(v.price), price_delta: 0, printer_id: v.printerId || null, printer_name: null, sort_order: i, is_active: true }
        const savedVariant = v.id
          ? await db.from('product_variants').update(variantPayload).eq('id', v.id).select('id').single()
          : await db.from('product_variants').insert(variantPayload).select('id').single()
        if (savedVariant.error || !savedVariant.data) { setError(describeDbError(savedVariant.error, 'تعذر حفظ الاختيار')); setBusy(false); return }
        savedIds.push(savedVariant.data.id)
      }
    } else {
      const oldVariants = await db.from('product_variants').update({ is_active: false }).eq('product_id', productId)
      if (oldVariants.error) { setError(describeDbError(oldVariants.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    }
    setNotice(editing ? 'تم تعديل الصنف وربط اختياراته' : 'تمت إضافة الصنف')
    resetProduct(); markMenuDirty(); await load(); setBusy(false)
  }

  const toggleProduct = async (p: Product) => { const db = supabase; if (!db) return; const r = await db.from('products').update({ is_active: !p.is_active }).eq('id', p.id); if (r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية')); else { markMenuDirty(); await load() } }
  const deleteProduct = async (p: Product) => {
    const db = supabase
    if (!db || !await askConfirm('حذف الصنف «' + p.name + '» نهائياً؟')) return
    const r = await db.from('products').delete().eq('id', p.id)
    if (r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية'))
    else { setNotice('تم حذف الصنف'); markMenuDirty(); await load() }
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
          <div className="menu-side-heading"><span>البارتشنات</span><button onClick={openNewPartition} disabled={!canOpen('menu.partitions.manage')} title="بارتشن جديد"><Plus size={15}/></button></div>
          {partitions.map(p => <div key={p.id} data-partition-id={p.id} className={'menu-side-item ' + (activePartition === p.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => { setActivePartition(p.id); setActiveCategory('all') }}><Layers3 size={15}/><span>{p.name}</span></button>
            <button title="تعديل" onClick={() => editPartition(p)} disabled={!canOpen('menu.partitions.manage')}><Pencil size={13}/></button><button title="حذف" onClick={() => void deletePartition(p)} disabled={!canOpen('menu.partitions.manage')}><Trash2 size={13}/></button>
          </div>)}
          {partitionEditorOpen ? <div className="menu-inline-editor"><input value={partitionName} onChange={e => setPartitionName(e.target.value)} placeholder="اسم البارتشن"/><div><button onClick={() => void savePartition()} disabled={busy || !canOpen('menu.partitions.manage') || !partitionName.trim()}>حفظ</button><button onClick={resetPartition}><X size={14}/></button></div></div> : null}
          <div className="menu-side-empty">{partitions.length ? '' : 'ابدأ بإضافة أول بارتشن'}</div>
        </div>
        <div className="menu-side-section">
          <div className="menu-side-heading"><span>الأقسام داخل البارتشن</span><button onClick={openNewCategory} disabled={!activePartition} title="قسم جديد"><Plus size={15}/></button></div>
          <button className={'menu-side-category ' + (activeCategory === 'all' ? 'selected' : '')} onClick={() => setActiveCategory('all')}>كل أقسام البارتشن</button>
          {partitionCategories.map(c => <div key={c.id} data-category-id={c.id} className={'menu-side-item ' + (activeCategory === c.id ? 'selected' : '')}>
            <button className="menu-side-select" onClick={() => setActiveCategory(c.id)}><Tags size={14}/><span>{c.name}</span></button>
            <button title="تعديل" onClick={() => editCategory(c)} disabled={!canOpen('menu.categories.manage')}><Pencil size={13}/></button><button title="حذف" onClick={() => void deleteCategory(c)} disabled={!canOpen('menu.categories.manage')}><Trash2 size={13}/></button>
          </div>)}
          {/* أقسام محفوظة في بارتشنات تانية: بتظهر هنا كمان عشان أي قسم محفوظ يكون ظاهر ومتاح للتعديل أو الحذف */}
          {categories.filter(c => c.partition_id !== activePartition).length > 0 && <div className="menu-side-other">
            <div className="menu-side-heading"><span>أقسام في بارتشنات تانية</span></div>
            {categories.filter(c => c.partition_id !== activePartition).map(c => <div key={c.id} data-category-id={c.id} className="menu-side-item">
              <button className="menu-side-select" onClick={() => { setActivePartition(c.partition_id); setActiveCategory(c.id) }}><Tags size={14}/><span>{c.name} <small>({partitions.find(p => p.id === c.partition_id)?.name || '—'})</small></span></button>
              <button title="تعديل" onClick={() => editCategory(c)} disabled={!canOpen('menu.categories.manage')}><Pencil size={13}/></button><button title="حذف" onClick={() => void deleteCategory(c)} disabled={!canOpen('menu.categories.manage')}><Trash2 size={13}/></button>
            </div>)}
          </div>}
          {categoryEditorOpen ? <div className="menu-inline-editor">
            <input value={categoryName} onChange={e => setCategoryName(e.target.value)} placeholder="اسم القسم"/>
            <select value={categoryPartition} onChange={e => setCategoryPartition(e.target.value)}><option value="">اختر البارتشن</option>{partitions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <div><button onClick={() => void saveCategory()} disabled={busy || !canOpen('menu.categories.manage') || !categoryName.trim() || !categoryPartition}>حفظ القسم</button><button onClick={resetCategory}><X size={14}/></button></div>
          </div> : null}
          {!activePartition && <div className="menu-side-empty">اختار أو أضف بارتشن الأول</div>}
        </div>
      </aside>

      <main className="menu-v2-main">
        <div className="menu-v2-toolbar">
          <div><small>البارتشن الحالي</small><h2>{partitions.find(p => p.id === activePartition)?.name || 'لم يتم اختيار بارتشن'}</h2><p>{partitionCategories.length} قسم · {visibleProducts.length} صنف ظاهر</p></div>
          <button className="menu-save menu-add-product" onClick={openNewProduct} disabled={!partitionCategories.length || !canOpen('menu.products.create')}><Plus size={16}/> إضافة صنف</button>
        </div>

        {showProductForm && <section className="menu-product-editor">
          <div className="menu-editor-heading"><div><h2>{editing ? 'تعديل الصنف' : 'إضافة صنف جديد'}</h2><p>حدد القسم ونوع الصنف، ثم أضف بياناته واختياراته</p></div><button onClick={resetProduct} title="إغلاق"><X size={18}/></button></div>
          <div className="menu-editor-grid">
            <div className="menu-field"><label>القسم التابع له الصنف *</label><select value={productCategory} onChange={e => setProductCategory(e.target.value)}><option value="">اختر القسم</option>{partitionCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div className="menu-field"><label>اسم الصنف / اسم الجروب *</label><input value={productName} onChange={e => setProductName(e.target.value)} placeholder="مثال: مكرونة كرسبي"/></div>
            {/* كود الصنف بيتولّد في القاعدة لوحده (26-product-sku.sql): الفورم ما بيسألش عنه. */}
            <div className="menu-field"><label>كود الصنف</label><input value={productSku || 'هيتولّد تلقائيًا'} readOnly disabled /><small>الكود بيتولّد في قاعدة البيانات وما بيتغيرش.</small></div>
            {productKind === 'single' && <div className="menu-field"><label>السعر (ج.م) *</label><input type="text" inputMode="decimal" value={productPrice} onChange={e => setProductPrice(normalizeAmountInput(e.target.value))} placeholder="0.00"/></div>}
          </div>
          <div className="menu-kind-switch">
            <button className={productKind === 'single' ? 'active' : ''} onClick={() => setProductKind('single')}><Package size={16}/> صنف عادي</button>
            <button className={productKind === 'group' ? 'active' : ''} onClick={() => setProductKind('group')}><Layers3 size={16}/> جروب له اختيارات</button>
          </div>
          {productKind === 'single' ? <div className="menu-editor-grid">
            <div className="menu-field"><label><Printer size={13}/> طابعات التحضير</label>
              <button type="button" className="menu-printer-picker" onClick={() => setPrinterPickerOpen(true)}>
                {productPrinterIds.length
                  ? productPrinterIds.map(id => printers.find(pr => pr.id === id)?.name || '').filter(Boolean).join('، ') || 'بدون طابعة'
                  : 'بدون طابعة'}
              </button></div>

          </div> : <div className="menu-variants-area">
            <div className="menu-variants-title"><div><b>اختيارات الجروب</b><small>كل اختيار له سعر وطابعة مستقلة</small></div><button onClick={() => setFormVariants(v => [...v, emptyVariant()])}><Plus size={14}/> إضافة اختيار</button></div>
            {formVariants.map((v, i) => <div className="menu-variant-row" key={v.id || i}>
              <div className="menu-variant-number">{i + 1}</div>
              <div className="menu-field"><label>اسم الاختيار *</label><input value={v.name} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, name:e.target.value} : x))} placeholder="مثال: ريد صوص"/></div>
              <div className="menu-field"><label>السعر النهائي *</label><input type="text" inputMode="decimal" value={v.price} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, price:normalizeAmountInput(e.target.value)} : x))} placeholder="السعر بالجنيه"/></div>
              <div className="menu-field"><label>الطابعة</label><select value={v.printerId} onChange={e => setFormVariants(rows => rows.map((x, n) => n === i ? {...x, printerId:e.target.value} : x))}><option value="">بدون طابعة محددة</option>{printers.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>

            </div>)}
          </div>}
          <div className="menu-field"><label>وصف الصنف</label><textarea value={productDescription} onChange={e => setProductDescription(e.target.value)} placeholder="وصف مختصر يظهر في المنيو"/></div>
          <div className="menu-form-actions"><button className="menu-cancel" onClick={resetProduct}>إلغاء</button><button className="menu-save" onClick={() => void saveProduct()} disabled={!canOpen(editing ? 'menu.products.edit' : 'menu.products.create') || busy || !productName.trim() || !productCategory || (productKind === 'single' && (productPrice === '' || Number(productPrice) < 0)) || (productPrice !== '' && Number(productPrice) < 0)}>{busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ الصنف'}</button></div>
        </section>}

      {printerPickerOpen && <div className="pos-dialog-backdrop" role="presentation"><section className="pos-action-dialog menu-printer-dialog">
        <h3><Printer size={16}/> طابعات التحضير</h3>
        <p>علّم كل الطابعات اللي الصنف بيتحضّر عليها — الصنف الواحد ممكن يطلع على أكتر من طابعة.</p>
        <div className="menu-printer-grid">
          {printers.filter(pr => pr.is_active).map(pr => <label key={pr.id} className={'menu-printer-box' + (productPrinterIds.includes(pr.id) ? ' on' : '')}>
            <input type="checkbox" checked={productPrinterIds.includes(pr.id)} onChange={event => setProductPrinterIds(ids => event.target.checked ? [...ids, pr.id] : ids.filter(id => id !== pr.id))}/>
            <span>{pr.name}</span>
          </label>)}
          {!printers.filter(pr => pr.is_active).length && <p className="menu-empty">مفيش طابعات مضافة. ضيفها من إدارة الطابعات الأول.</p>}
        </div>
        <div className="pos-dialog-actions"><button type="button" className="pos-dialog-primary" onClick={() => setPrinterPickerOpen(false)}>تم</button></div>
      </section></div>}

        <section className="menu-admin-card menu-v2-products">
          <div className="menu-products-heading"><div><h2>الأصناف</h2><small>{visibleProducts.length} صنف</small></div><div className="menu-search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></div></div>
          <div className="menu-filter-tabs"><button className={activeCategory === 'all' ? 'active' : ''} onClick={() => setActiveCategory('all')}>الكل</button>{partitionCategories.map(c => <button key={c.id} className={activeCategory === c.id ? 'active' : ''} onClick={() => setActiveCategory(c.id)}>{c.name}</button>)}</div>
          {busy && !products.length ? <div className="menu-empty">جاري تحميل المنيو...</div> : visibleProducts.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>الصنف / الجروب</th><th>القسم</th><th>النوع والاختيارات</th><th>السعر</th><th>الطابعة</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>{visibleProducts.map(p => {
            const pv = productVariants(p.id)
            return <tr key={p.id}><td><b>{p.name}</b>{p.sku && <small>{p.sku}</small>}</td><td>{categoryLabel(p.category_id)}</td><td>{pv.length ? <span className="menu-group-chip">{pv.length} اختيارات</span> : <span className="menu-single-chip">صنف عادي</span>}</td><td>{pv.length ? 'حسب الاختيار' : Number(p.base_price).toFixed(2) + ' ج.م'}</td><td>{pv.length ? 'حسب الاختيار' : (printers.find(pr => pr.id === p.printer_id)?.name || '—')}</td><td><span className={p.is_active ? 'menu-status on' : 'menu-status off'}>{p.is_active ? 'متاح' : 'متوقف'}</span></td><td className="menu-row-actions"><button title="تعديل" onClick={() => startEditProduct(p)} disabled={!canOpen('menu.products.edit')}><Pencil size={15}/></button><button title={p.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggleProduct(p)} disabled={!canOpen('menu.products.edit')}><Power size={15}/></button><button title="حذف" onClick={() => void deleteProduct(p)} disabled={!canOpen('menu.products.delete')}><Trash2 size={15}/></button></td></tr>
          })}</tbody></table></div> : <div className="menu-empty">{partitions.length ? 'لا توجد أصناف هنا حتى الآن. أضف أول صنف.' : 'أضف بارتشن ثم قسم وبعدها ابدأ إضافة الأصناف.'}</div>}
        </section>
      </main>
    </div>
  </div>
}


export default function MenuManagementPage({ onBack, canOpen }: Props) {
  const [tab, setTab] = useState<'menu' | 'materials' | 'recipes' | 'charges' | 'wifi'>('menu')
  const [reloadKey, setReloadKey] = useState(0)
  const [qrError, setQrError] = useState('')
  const [qrNote, setQrNote] = useState('')
  const [qrBusy, setQrBusy] = useState(false)
  // أرقام المطعم اللي بتظهر للعميل في صفحة طلب المنيو: بيتكتبوا هنا، وبيترفعوا
  // للوحة مع الحفظ، وصفحة العميل بتعرضهم لو الكاشير ما ردش على الطلب في 5 دقايق.
  const [contactMobile, setContactMobile] = useState('')
  const [contactLandline, setContactLandline] = useState('')
  const [contactRestaurantId, setContactRestaurantId] = useState('')
  const [contactBusy, setContactBusy] = useState(false)
  const [contactNote, setContactNote] = useState('')
  const [contactError, setContactError] = useState('')

  useEffect(() => {
    const db = supabase
    if (!db) return
    let active = true
    void db.from('restaurants')
      .select('id,phone,contact_mobile,contact_landline')
      .order('is_active', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(result => {
        if (!active || result.error || !result.data) return
        setContactRestaurantId(String(result.data.id || ''))
        // أول مرة: بنعرض رقم المطعم المسجل قبل كده، عشان الخانة ما تبقاش فاضية بلا سبب.
        setContactMobile(String(result.data.contact_mobile || result.data.phone || ''))
        setContactLandline(String(result.data.contact_landline || ''))
      })
    return () => { active = false }
  }, [])

  const saveContacts = async () => {
    const db = supabase
    if (!db || !contactRestaurantId) { setContactError('تعذر قراءة بيانات المطعم. جرّب تحديث الشاشة.'); return }
    const mobile = contactMobile.replace(/[^0-9+]/g, '').trim()
    const landline = contactLandline.replace(/[^0-9+]/g, '').trim()
    if (!mobile) { setContactError('رقم الموبايل مطلوب: هو اللي بيتعرض للعميل.'); return }
    setContactBusy(true); setContactError(''); setContactNote('')
    const saved = await db.from('restaurants')
      .update({ contact_mobile: mobile, contact_landline: landline || null, updated_at: new Date().toISOString() })
      .eq('id', contactRestaurantId)
    if (saved.error) { setContactError(describeDbError(saved.error, 'تعذر حفظ أرقام المطعم')); setContactBusy(false); return }
    // الرفع للموقع: الأرقام اللي العميل بيشوفها في صفحة الطلب. فشل الرفع مايلغيش الحفظ.
    const pushed = await pushBranchContacts(mobile, landline)
    setContactBusy(false)
    if (!pushed.ok) setContactError('الأرقام اتحفظت في البرنامج، لكن ما وصلتش للموقع: ' + pushed.message + ' — اضغط حفظ تاني بعد شوية.')
    else setContactNote('الأرقام اتحفظت ووصلت لصفحة الطلب على الموقع.')
  }

  // رابط صفحة المنيو من إعدادات الفرع (بييجي من اللوحة)، وكود QR بيتطبع على ورقة واحدة.
  // الرابط بيوصل بعد فتح الشاشة كمان (البرنامج بيسأل اللوحة كل دقيقة)، فالقراءة بتتكرر
  // بدل ما الرابط يفضل محبوس على أول قراءة.
  const [menuLink, setMenuLink] = useState(() => { const config = readSyncConfig(); return { url: config.menuUrl, slug: config.menuSlug } })
  useEffect(() => {
    const read = () => { const config = readSyncConfig(); setMenuLink({ url: config.menuUrl, slug: config.menuSlug }) }
    read()
    const timer = window.setInterval(read, 5000)
    return () => window.clearInterval(timer)
  }, [])
  // الطباعة بتمشي السلسلة كلها عند الطلب: تسجيل الفرع لو مش متسجل، سؤال اللوحة عن الرابط،
  // ورفع المنيو لو الموقع لسه ما استلمهوش. لو خطوة وقفت، الورقة بتحمل سببها بالعربي.
  const printMenuQr = async () => {
    setQrError(''); setQrNote(''); setQrBusy(true)
    try {
      const link = await ensureMenuLink()
      setMenuLink({ url: link.url, slug: link.slug })
      const contact = contactMobile.trim()
      if (!link.url) {
        setQrError(link.reason)
        const sheet = menuQrSheet({ url: '', reason: link.reason })
        const printed = await window.egsoft.printDocument(sheet.html)
        if (!printed.ok && !printed.canceled) setQrError(link.reason + ' — ' + printed.message)
        return
      }
      // الورقة بتتقري من بعيد: الكود كبير، والكلام اللي تحته بيقول إن العميل يقدر يطلب
      // دليفري أو تيك أواي، ورقم المطعم لو حصلت مشكلة في الطلب.
      const sheet = menuQrSheet({ url: link.url, phone: contact })
      const printed = await window.egsoft.printDocument(sheet.html)
      if (!printed.ok && !printed.canceled) { setQrError(printed.message); return }
      // الرابط لوحده مش كفاية: لو المنيو نفسه لسه ماوصلش الموقع، الكود بيفتح صفحة فاضية للعميل.
      const published = await publicMenuState(link.slug)
      if (published.ok) setQrNote('الكود اتطبع. امسحه بكاميرا الموبايل مرة قبل ما توزعه.')
      else setQrError('الكود اتطبع، بس المنيو نفسه لسه مش منشور على الموقع: ' + published.message)
    } finally { setQrBusy(false) }
  }
  return <div className="menu-workspace" dir="rtl">
    <header className="menu-workspace-header">
      <button className="menu-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>إدارة المنيو</h1><p>إدارة المنيو والخامات والوصفات في أماكن منفصلة</p></div>
      <div className="menu-header-actions">
        {/* كود QR لصفحة منيو الفرع على الموقع. العنوان بييجي من اللوحة، والبرنامج ما بيكوّنوش بنفسه. */}
        <button
          className="menu-qr"
          onClick={() => void printMenuQr()}
          disabled={qrBusy}
          title={menuLink.url ? 'طباعة كود QR لصفحة المنيو' : 'بيجيب رابط صفحة المنيو من الموقع ويطبع الكود'}
        ><QrCode size={16}/> {qrBusy ? 'بيتجهّز...' : 'طباعة كود QR للمنيو'}</button>
        <button className="menu-refresh" onClick={() => setReloadKey(x => x + 1)}><RefreshCw size={16}/> تحديث العرض</button>
        {/* أرقام المطعم للعملاء: إدخال صغير على السطر جنب الأزرار، مش بلوك كبير واخد نص الشاشة. */}
        <span className="menu-contacts-inline" title="بتظهر في صفحة طلب المنيو لو الكاشير ما ردش على طلب دليفري أو تيك أواي في 5 دقايق">
          <Phone size={14}/>
          <input value={contactMobile} onChange={event => setContactMobile(event.target.value)} placeholder="موبايل" inputMode="tel" dir="ltr" maxLength={20} aria-label="موبايل"/>
          <input value={contactLandline} onChange={event => setContactLandline(event.target.value)} placeholder="أرضي" inputMode="tel" dir="ltr" maxLength={20} aria-label="أرضي"/>
          <button onClick={() => void saveContacts()} disabled={contactBusy || !contactRestaurantId}>{contactBusy ? '...' : 'حفظ الأرقام'}</button>
        </span>
      </div>
    </header>
    {!menuLink.url && <div className="menu-hint-line">رابط صفحة المنيو لسه ماوصلش للجهاز ده. الزرار بيجوزه من الموقع لوحده، ولو فيه خطوة واقفة بيقولك هي إيه.</div>}
    {qrError && <div className="menu-hint-line menu-hint-error" role="alert">{qrError}</div>}
    {qrNote && <div className="menu-hint-line">{qrNote}</div>}
    <nav className="inventory-tabs menu-workspace-tabs">
      <button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Package size={15}/> المنيو</button>
      <button className={tab === 'materials' ? 'active' : ''} onClick={() => setTab('materials')}><Layers3 size={15}/> الخامات</button>
      <button className={tab === 'recipes' ? 'active' : ''} onClick={() => setTab('recipes')}><ChefHat size={15}/> الوصفات</button>
      <button className={tab === 'charges' ? 'active' : ''} onClick={() => setTab('charges')}><Calculator size={15}/> الخدمة والضريبة</button>
      <button className={tab === 'wifi' ? 'active' : ''} onClick={() => setTab('wifi')}><Wifi size={15}/> خدمة الواي فاي</button>
    </nav>
    {contactError ? <div className="menu-hint-line menu-hint-error" role="alert">{contactError}</div> : null}
    {contactNote ? <div className="menu-hint-line">{contactNote}</div> : null}
    <div className="menu-workspace-content">
      {tab === 'menu' ? <MenuCatalogPage key={reloadKey} onBack={onBack} canOpen={canOpen}/> : tab === 'materials' ? <MenuMaterialsPage key={reloadKey} canOpen={canOpen}/> : tab === 'recipes' ? <MenuRecipesPage key={reloadKey} canOpen={canOpen}/> : tab === 'charges' ? <MenuChargesPage key={reloadKey} canOpen={canOpen}/> : canOpen('wifi.view') ? <WiFiManagementPage key={reloadKey} canOpen={canOpen}/> : <div className="access-denied" dir="rtl">شاشة الواي فاي مش ضمن صلاحياتك.</div>}
    </div>
  </div>
}
