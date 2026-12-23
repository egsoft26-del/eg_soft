import { useEffect, useMemo, useState } from 'react'
import { ChefHat, Plus, Pencil, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Product = { id: string; name: string; category_id: string; is_active: boolean }
type Variant = { id: string; product_id: string; name: string; is_active: boolean }
type Material = { id: string; name: string; base_unit: string; is_active: boolean; inventory_item_id: string | null }
type InventoryStock = { id: string; name: string; base_unit: string; is_active: boolean }
type Recipe = { id: string; name: string | null; product_id: string; variant_id: string | null; is_active: boolean }
type RecipeItem = { id: string; recipe_id: string; menu_ingredient_id: string; quantity: number; unit: string; notes: string | null; sort_order: number }
type Line = { menu_ingredient_id: string; quantity: string; unit: string; notes: string }
const units = ['كيلو', 'جرام', 'لتر', 'مل', 'قطعة', 'عبوة', 'كرتونة', 'علبة', 'زجاجة', 'كيس', 'ربطة', 'صندوق']
const blank = (): Line => ({ menu_ingredient_id: '', quantity: '', unit: 'جرام', notes: '' })

export default function MenuRecipesPage({canOpen}:{canOpen:(permission:string)=>boolean}) {
  const [products, setProducts] = useState<Product[]>([])
  const [variants, setVariants] = useState<Variant[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryStock[]>([])
  const [mappingBusy, setMappingBusy] = useState<string | null>(null)
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipeItems, setRecipeItems] = useState<RecipeItem[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [productId, setProductId] = useState('')
  const [variantId, setVariantId] = useState('')
  const [recipeName, setRecipeName] = useState('')
  const [lines, setLines] = useState<Line[]>([blank()])
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة.'); return }
    setBusy(true)
    setError('')
    try {
      const [p, v, m, r, ri, stock] = await Promise.all([
        supabase.from('products').select('id,name,category_id,is_active').order('name'),
        supabase.from('product_variants').select('id,product_id,name,is_active').eq('is_active', true).order('sort_order'),
        supabase.from('menu_ingredients').select('id,name,base_unit,is_active,inventory_item_id').eq('is_active', true).order('name'),
        supabase.from('recipes').select('id,name,product_id,variant_id,is_active').order('name'),
        supabase.from('recipe_items').select('id,recipe_id,menu_ingredient_id,quantity,unit,notes,sort_order').order('sort_order'),
        supabase.from('inventory_items').select('id,name,base_unit,is_active').eq('is_active', true).order('name')
      ])
      const failures = [
        p.error && 'الأصناف: ' + p.error.message,
        v.error && 'اختيارات الأصناف: ' + v.error.message,
        m.error && 'خامات المنيو: ' + m.error.message,
        r.error && 'الوصفات: ' + r.error.message,
        ri.error && 'مكونات الوصفات: ' + ri.error.message,
        stock.error && 'المخزن: ' + stock.error.message
      ].filter(Boolean)
      if (failures.length) setError('تعذر تحميل بعض البيانات — ' + failures.join(' | '))
      if (!p.error) setProducts((p.data || []) as Product[])
      if (!v.error) setVariants((v.data || []) as Variant[])
      if (!m.error) setMaterials((m.data || []) as Material[])
      if (!r.error) setRecipes((r.data || []) as Recipe[])
      if (!ri.error) setRecipeItems((ri.data || []) as RecipeItem[])
      if (!stock.error) setInventoryItems((stock.data || []) as InventoryStock[])
    } catch (cause) {
      setError('حصل خطأ غير متوقع أثناء تحميل الوصفات: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void load() }, [])

  const availableVariants = useMemo(() => variants.filter(v => v.product_id === productId), [variants, productId])
  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const variantById = useMemo(() => new Map(variants.map(v => [v.id, v])), [variants])
  const materialById = useMemo(() => new Map(materials.map(m => [m.id, m])), [materials])
  const recipeItemsByRecipe = useMemo(() => {
    const grouped = new Map<string, RecipeItem[]>()
    for (const item of recipeItems) {
      const rows = grouped.get(item.recipe_id)
      if (rows) rows.push(item)
      else grouped.set(item.recipe_id, [item])
    }
    return grouped
  }, [recipeItems])

  const saveMaterialLink = async (materialId: string, inventoryItemId: string) => {
    if (!supabase || mappingBusy) return
    setMappingBusy(materialId)
    setError('')
    setNotice('')
    try {
      const result = await supabase.from('menu_ingredients').update({ inventory_item_id: inventoryItemId || null }).eq('id', materialId)
      if (result.error) setError('تعذر ربط خامة المخزن: ' + result.error.message)
      else {
        setMaterials(old => old.map(m => m.id === materialId ? { ...m, inventory_item_id: inventoryItemId || null } : m))
        setNotice('تم حفظ ربط الخامة بالمخزن')
      }
    } catch (cause) {
      setError('حصل خطأ أثناء ربط الخامة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setMappingBusy(null)
    }
  }

  const reset = () => { setEditing(null); setProductId(''); setVariantId(''); setRecipeName(''); setLines([blank()]) }
  const startEdit = (recipe: Recipe) => {
    setEditing(recipe.id)
    setProductId(recipe.product_id)
    setVariantId(recipe.variant_id || '')
    setRecipeName(recipe.name || '')
    setLines((recipeItemsByRecipe.get(recipe.id) || []).map(item => ({
      menu_ingredient_id: item.menu_ingredient_id,
      quantity: String(item.quantity),
      unit: item.unit || materialById.get(item.menu_ingredient_id)?.base_unit || 'جرام',
      notes: item.notes || ''
    })))
  }

  const save = async () => {
    if (!supabase || busy || !productId) { if (!productId) setError('اختار المنتج من المنيو أولاً.'); return }
    const duplicate = recipes.find(recipe => recipe.id !== editing && recipe.product_id === productId && recipe.variant_id === (variantId || null))
    if (duplicate) { setError('فيه وصفة مسجلة بالفعل للمنتج أو الاختيار ده. افتحها وعدلها بدل ما تعمل وصفة مكررة.'); return }

    const valid = lines.filter(line => line.menu_ingredient_id && line.quantity.trim())
    if (!valid.length || valid.length !== lines.length || valid.some(line => !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0 || !line.unit.trim())) {
      setError('اختار خامة ووحدة قياس واكتب كمية صحيحة أكبر من صفر لكل سطر.')
      return
    }
    const seen = new Set<string>()
    for (const line of valid) {
      if (seen.has(line.menu_ingredient_id)) { setError('الخامة مكررة؛ اجمع كميتها في سطر واحد.'); return }
      seen.add(line.menu_ingredient_id)
    }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        product_id: productId,
        variant_id: variantId || null,
        name: recipeName.trim() || ('وصفة ' + (productById.get(productId)?.name || '')),
        is_active: true
      }
      const previousItems = editing ? (recipeItemsByRecipe.get(editing) || []) : []
      let recipeId = editing
      if (recipeId) {
        const updated = await supabase.from('recipes').update(payload).eq('id', recipeId)
        if (updated.error) { setError('تعذر تحديث الوصفة: ' + updated.error.message); return }
      } else {
        const inserted = await supabase.from('recipes').insert(payload).select('id').single()
        if (inserted.error || !inserted.data) { setError('تعذر إنشاء الوصفة: ' + (inserted.error?.message || 'لم يتم إرجاع رقم الوصفة.')); return }
        recipeId = inserted.data.id
      }

      const insertedLines = await supabase.from('recipe_items').insert(valid.map((line, index) => ({
        recipe_id: recipeId,
        menu_ingredient_id: line.menu_ingredient_id,
        quantity: Number(line.quantity),
        unit: line.unit,
        notes: line.notes.trim() || null,
        sort_order: index
      }))).select('id')

      if (insertedLines.error || !insertedLines.data) {
        if (!editing && recipeId) {
          const cleanup = await supabase.from('recipes').delete().eq('id', recipeId)
          setError('تعذر حفظ خامات الوصفة: ' + insertedLines.error?.message + (cleanup.error ? ' — وتعذر تنظيف سجل الوصفة الفارغ: ' + cleanup.error.message : ''))
        } else {
          setError('تعذر حفظ خامات الوصفة، وتم الاحتفاظ بالمكونات القديمة: ' + (insertedLines.error?.message || 'خطأ غير معروف'))
        }
        return
      }

      const oldIds = previousItems.map(item => item.id)
      if (oldIds.length) {
        const removed = await supabase.from('recipe_items').delete().in('id', oldIds)
        if (removed.error) {
          const insertedIds = insertedLines.data.map(item => item.id)
          const rollback = await supabase.from('recipe_items').delete().in('id', insertedIds)
          setError('تعذر استبدال مكونات الوصفة: ' + removed.error.message + (rollback.error ? ' — تعذر التراجع عن المكونات الجديدة: ' + rollback.error.message : ''))
          return
        }
      }

      setNotice(editing ? 'تم تحديث الوصفة' : 'تمت إضافة الوصفة')
      reset()
      await load()
    } catch (cause) {
      setError('حصل خطأ أثناء حفظ الوصفة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (recipe: Recipe) => {
    if (!supabase || busy || !window.confirm('حذف الوصفة دي؟')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await supabase.from('recipes').delete().eq('id', recipe.id)
      if (result.error) setError('تعذر حذف الوصفة: ' + result.error.message)
      else {
        setRecipes(old => old.filter(item => item.id !== recipe.id))
        setRecipeItems(old => old.filter(item => item.recipe_id !== recipe.id))
        if (editing === recipe.id) reset()
        setNotice('تم حذف الوصفة')
      }
    } catch (cause) {
      setError('حصل خطأ أثناء حذف الوصفة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  const label = (recipe: Recipe) => {
    const product = productById.get(recipe.product_id)
    const variant = recipe.variant_id ? variantById.get(recipe.variant_id) : undefined
    return (product?.name || 'منتج غير معروف') + (variant ? ' — ' + variant.name : '')
  }
  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return recipes.filter(recipe => {
      const recipeLabel = label(recipe).toLocaleLowerCase()
      return !term || recipeLabel.includes(term) || (recipe.name || '').toLocaleLowerCase().includes(term)
    })
  }, [recipes, search, productById, variantById])

  return <section className="menu-recipes-layout" dir="rtl">
    {canOpen('menu.recipes.manage')&&<section className="menu-product-editor menu-recipe-page-editor">
      <div className="menu-editor-heading"><div><h2>{editing ? 'تعديل وصفة' : 'إضافة وصفة جديدة'}</h2><p>حدد وحدة الاستخدام في الوصفة بشكل مستقل عن وحدة شراء أو تخزين الخامة.</p></div>{editing && <button onClick={reset} title="إلغاء التعديل"><X size={17}/></button>}</div>
      <div className="menu-editor-grid">
        <div className="menu-field"><label>المنتج من المنيو *</label><select value={productId} onChange={e => { setProductId(e.target.value); setVariantId('') }}><option value="">اختر المنتج</option>{products.filter(product => product.is_active).map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
        {availableVariants.length > 0 && <div className="menu-field"><label>اختيار المنتج (اختياري)</label><select value={variantId} onChange={e => setVariantId(e.target.value)}><option value="">وصفة المنتج الأساسية</option>{availableVariants.map(variant => <option key={variant.id} value={variant.id}>{variant.name}</option>)}</select></div>}
        <div className="menu-field"><label>اسم الوصفة</label><input value={recipeName} onChange={e => setRecipeName(e.target.value)} placeholder="اختياري — اسم المنتج تلقائياً"/></div>
      </div>
      <div className="menu-recipe-lines-head"><b>خامات الوصفة</b><button onClick={() => setLines(old => [...old, blank()])} disabled={busy}><Plus size={14}/> إضافة خامة</button></div>
      {lines.map((line, index) => <div className="menu-recipe-line" key={index}>
        <select value={line.menu_ingredient_id} onChange={e => { const material = materialById.get(e.target.value); setLines(old => old.map((row, rowIndex) => rowIndex === index ? { ...row, menu_ingredient_id: e.target.value, unit: material?.base_unit || row.unit } : row)) }} disabled={busy}>
          <option value="">اختر خامة من قائمة خامات المنيو</option>{materials.map(material => <option key={material.id} value={material.id}>{material.name}</option>)}
        </select>
        <select aria-label="وحدة استخدام الخامة في الوصفة" value={line.unit} onChange={e => setLines(old => old.map((row, rowIndex) => rowIndex === index ? { ...row, unit: e.target.value } : row))} disabled={busy}>
          {units.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <input type="number" min="0.0001" step="0.001" value={line.quantity} onChange={e => setLines(old => old.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: e.target.value } : row))} placeholder="الكمية" disabled={busy}/>
        <input value={line.notes} onChange={e => setLines(old => old.map((row, rowIndex) => rowIndex === index ? { ...row, notes: e.target.value } : row))} placeholder="ملاحظة (اختياري)" disabled={busy}/>
        <button onClick={() => setLines(old => old.filter((_, rowIndex) => rowIndex !== index))} disabled={busy || lines.length === 1}><Trash2 size={14}/></button>
      </div>)}
      {!materials.length && <div className="menu-alert">مفيش خامات منيو. أضف الأسماء من تبويب الخامات الأول.</div>}
      <div className="menu-form-actions"><button className="menu-cancel" onClick={reset} disabled={busy}>تفريغ</button><button className="menu-save" onClick={() => void save()} disabled={busy || !productId || !materials.length}>{busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'حفظ الوصفة'}</button></div>
    </section>}
    <section className="menu-admin-card menu-v2-products">
      <div className="menu-products-heading"><div><h2><ChefHat size={17}/> الوصفات المسجلة</h2><small>{visible.length} وصفة</small></div><input className="menu-recipes-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث باسم المنتج أو الوصفة..."/></div>
      <div className="menu-stock-mapping" style={{ marginBottom: 16 }}>
        <div className="menu-recipe-lines-head"><b>ربط خامات المنيو بالمخزن</b><small>اختار صنف المخزن المقابل لكل خامة علشان الخصم يتم من الرصيد الصحيح.</small></div>
        {materials.map(material => <div className="menu-recipe-line" key={material.id}>
          <span>{material.name} ({material.base_unit})</span>
          <select value={material.inventory_item_id || ''} onChange={e => void saveMaterialLink(material.id, e.target.value)} disabled={!canOpen('menu.recipes.manage') || mappingBusy !== null || busy}>
            <option value="">غير مربوط بالمخزن</option>
            {inventoryItems.map(item => <option key={item.id} value={item.id}>{item.name} — {item.base_unit}</option>)}
          </select>
          {mappingBusy === material.id && <small>جاري الحفظ...</small>}
        </div>)}
        {!inventoryItems.length && <div className="menu-alert">لا توجد أصناف مخزن نشطة لربطها.</div>}
      </div>

      {error && <div className="menu-alert">{error}</div>}{notice && <div className="menu-notice">{notice}</div>}
      {busy && !recipes.length ? <div className="menu-empty">جاري التحميل...</div> : visible.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>المنتج</th><th>اسم الوصفة</th><th>الخامات والكميات</th><th>إجراءات</th></tr></thead><tbody>
        {visible.map(recipe => <tr key={recipe.id}>
          <td><b>{label(recipe)}</b></td><td>{recipe.name || '—'}</td>
          <td>{(recipeItemsByRecipe.get(recipe.id) || []).map(item => {
            const material = materialById.get(item.menu_ingredient_id)
            return (material?.name || 'خامة') + ' ' + Number(item.quantity).toLocaleString('en-US') + ' ' + (item.unit || material?.base_unit || '')
          }).join('، ') || 'لا توجد خامات'}</td>
          <td className="menu-row-actions">{canOpen('menu.recipes.manage')&&<><button title="تعديل" onClick={() => startEdit(recipe)} disabled={busy}><Pencil size={15}/></button><button title="حذف" onClick={() => void remove(recipe)} disabled={busy}><Trash2 size={15}/></button></>}</td>
        </tr>)}
      </tbody></table></div> : <div className="menu-empty">لا توجد وصفات حتى الآن. أضف أول وصفة من النموذج.</div>}
    </section>
  </section>
}
