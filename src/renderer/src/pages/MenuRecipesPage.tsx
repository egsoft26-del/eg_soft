import { useEffect, useMemo, useState } from 'react'
import { ChefHat, Plus, Pencil, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'

type Product={id:string;name:string;category_id:string;is_active:boolean}
type Variant={id:string;product_id:string;name:string;is_active:boolean}
type Material={id:string;name:string;base_unit:string;is_active:boolean;inventory_item_id:string|null}
type InventoryStock={id:string;name:string;base_unit:string;is_active:boolean}
type Recipe={id:string;name:string|null;product_id:string;variant_id:string|null;is_active:boolean}
type RecipeItem={id:string;recipe_id:string;menu_ingredient_id:string;quantity:number;unit:string;notes:string|null;sort_order:number}
type Line={menu_ingredient_id:string;quantity:string;unit:string;notes:string}
const units=['كيلو','جرام','لتر','مل','قطعة','عبوة','كرتونة','علبة','زجاجة','كيس','ربطة','صندوق']
const blank=():Line=>({menu_ingredient_id:'',quantity:'',unit:'جرام',notes:''})

export default function MenuRecipesPage({ canOpen }: { canOpen: (permission: string) => boolean }){
 const [products,setProducts]=useState<Product[]>([])
 const [variants,setVariants]=useState<Variant[]>([])
 const [materials,setMaterials]=useState<Material[]>([])
 const [inventoryItems,setInventoryItems]=useState<InventoryStock[]>([])
 const [mappingBusy,setMappingBusy]=useState<string|null>(null)
 const [recipes,setRecipes]=useState<Recipe[]>([])
 const [recipeItems,setRecipeItems]=useState<RecipeItem[]>([])
 const [editing,setEditing]=useState<string|null>(null)
 const [productId,setProductId]=useState('')
 const [variantId,setVariantId]=useState('')
 const [recipeName,setRecipeName]=useState('')
 const [lines,setLines]=useState<Line[]>([blank()])
 const [search,setSearch]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const load=async()=>{
  if(!supabase){setError('The database is not connected.');return}
  setBusy(true);setError('')
  const [p,v,m,r,ri,stock]=await Promise.all([
   supabase.from('products').select('id,name,category_id,is_active').order('name'),
   supabase.from('product_variants').select('id,product_id,name,is_active').eq('is_active',true).order('sort_order'),
   supabase.from('menu_ingredients').select('id,name,base_unit,is_active,inventory_item_id').eq('is_active',true).order('name'),
   supabase.from('recipes').select('id,name,product_id,variant_id,is_active').order('name'),
   supabase.from('recipe_items').select('id,recipe_id,menu_ingredient_id,quantity,unit,notes,sort_order').order('sort_order'),
   supabase.from('inventory_items').select('id,name,base_unit,is_active').eq('is_active',true).order('name')
  ])
  for(const x of [p,v,m,r,ri,stock])if(x.error){setError('Could not load the recipe data: ' + describeDbError(x.error, 'The operation could not be completed.'));setBusy(false);return}
  setProducts((p.data||[]) as Product[]);setVariants((v.data||[]) as Variant[]);setMaterials((m.data||[]) as Material[]);setInventoryItems((stock.data||[]) as InventoryStock[])
  setRecipes((r.data||[]) as Recipe[]);setRecipeItems((ri.data||[]) as RecipeItem[])
  setBusy(false)
 }
 useEffect(()=>{void load()},[])
 const availableVariants=useMemo(()=>variants.filter(v=>v.product_id===productId),[variants,productId])
 const saveMaterialLink=async(materialId:string,inventoryItemId:string)=>{
  if(!supabase)return
  setMappingBusy(materialId);setError('');setNotice('')
  const result=await supabase.from('menu_ingredients').update({inventory_item_id:inventoryItemId||null}).eq('id',materialId)
  if(result.error)setError('Could not link the stock material: ' + describeDbError(result.error, 'The operation could not be completed.'))
  else{setMaterials(old=>old.map(m=>m.id===materialId?{...m,inventory_item_id:inventoryItemId||null}:m));setNotice('تم حفظ ربط الخامة بالمخزن')}
  setMappingBusy(null)
 }
 const reset=()=>{setEditing(null);setProductId('');setVariantId('');setRecipeName('');setLines([blank()])}
 const startEdit=(r:Recipe)=>{
  setEditing(r.id);setProductId(r.product_id);setVariantId(r.variant_id||'');setRecipeName(r.name||'')
  setLines(recipeItems.filter(x=>x.recipe_id===r.id).map(x=>({menu_ingredient_id:x.menu_ingredient_id,quantity:String(x.quantity),unit:x.unit||materials.find(m=>m.id===x.menu_ingredient_id)?.base_unit||'جرام',notes:x.notes||''})))
 }
 const save=async()=>{
  if(!supabase||!productId){setError('Choose the product from the menu first.');return}
  const duplicate=recipes.find(r=>r.id!==editing&&r.product_id===productId&&r.variant_id===(variantId||null))
  if(duplicate){setError('A recipe already exists for this product or option. Open it and edit it instead of creating a duplicate.');return}
  const valid=lines.filter(x=>x.menu_ingredient_id&&x.quantity.trim())
  if(!valid.length||valid.length!==lines.length||valid.some(x=>!Number.isFinite(Number(x.quantity))||Number(x.quantity)<=0||!x.unit.trim())){setError('Choose a material and a unit, and enter a quantity above zero for every line.');return}
  const seen=new Set<string>();for(const l of valid){if(seen.has(l.menu_ingredient_id)){setError('This material is repeated. Combine its quantity in one line.');return}seen.add(l.menu_ingredient_id)}
  setBusy(true);setError('');setNotice('')
  const payload={product_id:productId,variant_id:variantId||null,name:recipeName.trim()||('وصفة '+(products.find(p=>p.id===productId)?.name||'')),is_active:true}
  let id=editing
  if(id){
   const u=await supabase.from('recipes').update(payload).eq('id',id)
   if(u.error){setError('Could not update the recipe: ' + describeDbError(u.error, 'The operation could not be completed.'));setBusy(false);return}
   const d=await supabase.from('recipe_items').delete().eq('recipe_id',id)
   if(d.error){setError('Could not update the recipe ingredients: ' + describeDbError(d.error, 'The operation could not be completed.'));setBusy(false);return}
  }else{
   const ins=await supabase.from('recipes').insert(payload).select('id').single()
   if(ins.error||!ins.data){setError('Could not create the recipe: '+(ins.error?.message||''));setBusy(false);return}
   id=ins.data.id
  }
  const insLines=await supabase.from('recipe_items').insert(valid.map((l,i)=>({recipe_id:id,menu_ingredient_id:l.menu_ingredient_id,quantity:Number(l.quantity),unit:l.unit,notes:l.notes.trim()||null,sort_order:i})))
  if(insLines.error){setError('The recipe was saved but the ingredients could not be saved: ' + describeDbError(insLines.error, 'The operation could not be completed.'));setBusy(false);return}
  setNotice(editing?'تم تحديث الوصفة':'تمت إضافة الوصفة');reset();await load();setBusy(false)
 }
 const remove=async(r:Recipe)=>{
  if(!supabase||!window.confirm('حذف الوصفة دي؟'))return
  setBusy(true);const d=await supabase.from('recipes').delete().eq('id',r.id)
  if(d.error)setError('Could not delete the recipe: ' + describeDbError(d.error, 'The operation could not be completed.'));else{setNotice('تم حذف الوصفة');await load()}
  setBusy(false)
 }
 const label=(r:Recipe)=>{const p=products.find(x=>x.id===r.product_id);const v=variants.find(x=>x.id===r.variant_id);return (p?.name||'منتج غير معروف')+(v?' — '+v.name:'')}
 const visible=recipes.filter(r=>label(r).toLowerCase().includes(search.toLowerCase())||(r.name||'').toLowerCase().includes(search.toLowerCase()))
 return <section className="menu-recipes-layout" dir="rtl">
  <section className="menu-product-editor menu-recipe-page-editor">
   <div className="menu-editor-heading"><div><h2>{editing?'تعديل وصفة':'إضافة وصفة جديدة'}</h2><p>حدد وحدة الاستخدام في الوصفة بشكل مستقل عن وحدة شراء أو تخزين الخامة.</p></div>{editing&&<button onClick={reset} title="إلغاء التعديل"><X size={17}/></button>}</div>
   <div className="menu-editor-grid">
    <div className="menu-field"><label>المنتج من المنيو *</label><select value={productId} onChange={e=>{setProductId(e.target.value);setVariantId('')}}><option value="">اختر المنتج</option>{products.filter(p=>p.is_active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    {availableVariants.length>0&&<div className="menu-field"><label>اختيار المنتج (اختياري)</label><select value={variantId} onChange={e=>setVariantId(e.target.value)}><option value="">وصفة المنتج الأساسية</option>{availableVariants.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></div>}
    <div className="menu-field"><label>اسم الوصفة</label><input value={recipeName} onChange={e=>setRecipeName(e.target.value)} placeholder="اختياري — اسم المنتج تلقائياً"/></div>
   </div>
   <div className="menu-recipe-lines-head"><b>خامات الوصفة</b><button onClick={()=>setLines(x=>[...x,blank()])}><Plus size={14}/> إضافة خامة</button></div>
   {lines.map((l,i)=><div className="menu-recipe-line" key={i}>
    <select value={l.menu_ingredient_id} onChange={e=>{const material=materials.find(m=>m.id===e.target.value);setLines(x=>x.map((v,n)=>n===i?{...v,menu_ingredient_id:e.target.value,unit:material?.base_unit||v.unit}:v))}}><option value="">اختر خامة من قائمة خامات المنيو</option>{materials.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
    <select aria-label="وحدة استخدام الخامة في الوصفة" value={l.unit} onChange={e=>setLines(x=>x.map((v,n)=>n===i?{...v,unit:e.target.value}:v))}>{units.map(u=><option key={u} value={u}>{u}</option>)}</select>
    <input type="number" min="0.0001" step="0.001" value={l.quantity} onChange={e=>setLines(x=>x.map((v,n)=>n===i?{...v,quantity:e.target.value}:v))} placeholder="الكمية"/>
    <input value={l.notes} onChange={e=>setLines(x=>x.map((v,n)=>n===i?{...v,notes:e.target.value}:v))} placeholder="ملاحظة (اختياري)"/>
    <button onClick={()=>setLines(x=>x.filter((_,n)=>n!==i))} disabled={lines.length===1}><Trash2 size={14}/></button>
   </div>)}
   {!materials.length&&<div className="menu-alert">There are no menu materials. Add them from the materials tab first.</div>}
   <div className="menu-form-actions"><button className="menu-cancel" onClick={reset}>تفريغ</button><button className="menu-save" onClick={()=>void save()} disabled={busy||!canOpen('menu.recipes.manage')||!productId||!materials.length}>{busy?'جاري الحفظ...':editing?'حفظ التعديلات':'حفظ الوصفة'}</button></div>
  </section>
  <section className="menu-admin-card menu-v2-products">
   <div className="menu-products-heading"><div><h2><ChefHat size={17}/> الوصفات المسجلة</h2><small>{visible.length} وصفة</small></div><input className="menu-recipes-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث باسم المنتج أو الوصفة..."/></div>
   <div className="menu-stock-mapping" style={{marginBottom:16}}>
    <div className="menu-recipe-lines-head"><b>ربط خامات المنيو بالمخزن</b><small>اختار صنف المخزن المقابل لكل خامة علشان الخصم يتم من الرصيد الصحيح.</small></div>
    {materials.map(m=><div className="menu-recipe-line" key={m.id}>
     <span>{m.name} ({m.base_unit})</span>
     <select value={m.inventory_item_id||''} onChange={e=>void saveMaterialLink(m.id,e.target.value)} disabled={mappingBusy===m.id||!canOpen('menu.recipes.manage')}>
      <option value="">غير مربوط بالمخزن</option>
      {inventoryItems.map(i=><option key={i.id} value={i.id}>{i.name} — {i.base_unit}</option>)}
     </select>
     {mappingBusy===m.id&&<small>جاري الحفظ...</small>}
    </div>)}
    {!inventoryItems.length&&<div className="menu-alert">There are no active stock items to link.</div>}
   </div>

   {error&&<div className="menu-alert">{error}</div>}{notice&&<div className="menu-notice">{notice}</div>}
   {busy&&!recipes.length?<div className="menu-empty">جاري التحميل...</div>:visible.length?<div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>المنتج</th><th>اسم الوصفة</th><th>الخامات والكميات</th><th>إجراءات</th></tr></thead><tbody>
    {visible.map(r=><tr key={r.id}><td><b>{label(r)}</b></td><td>{r.name||'—'}</td><td>{recipeItems.filter(x=>x.recipe_id===r.id).map(x=>{const m=materials.find(y=>y.id===x.menu_ingredient_id);return (m?.name||'خامة')+' '+Number(x.quantity).toLocaleString('en-US')+' '+(x.unit||m?.base_unit||'')}).join('، ')||'لا توجد خامات'}</td><td className="menu-row-actions"><button title="تعديل" onClick={()=>startEdit(r)} disabled={!canOpen('menu.recipes.manage')}><Pencil size={15}/></button><button title="حذف" onClick={()=>void remove(r)} disabled={!canOpen('menu.recipes.manage')}><Trash2 size={15}/></button></td></tr>)}
   </tbody></table></div>:<div className="menu-empty">لا توجد وصفات حتى الآن. أضف أول وصفة من النموذج.</div>}
  </section>
 </section>
}
