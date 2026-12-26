import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'

type Material = { id: string; name: string; base_unit: string; is_active: boolean }
type InventoryName = { name: string }
const units=['كيلو','جرام','لتر','مل','قطعة','عبوة','كرتونة','علبة','زجاجة','كيس','ربطة','صندوق']

export default function MenuMaterialsPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [items,setItems]=useState<Material[]>([])
  const [inventoryNames,setInventoryNames]=useState<string[]>([])
  const [search,setSearch]=useState('')
  const [name,setName]=useState('')
  const [unit,setUnit]=useState('جرام')
  const [customUnit,setCustomUnit]=useState('')
  const [editing,setEditing]=useState<string|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const load=async()=>{
    if(!supabase){setError('The database is not connected.');return}
    setBusy(true);setError('')
    const restaurant=await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).single()
    if(restaurant.error||!restaurant.data?.id){
      setError('Could not find the current restaurant.')
      setBusy(false)
      return
    }
    const [materialsResult,inventoryResult]=await Promise.all([
      supabase.from('menu_ingredients').select('id,name,base_unit,is_active').eq('restaurant_id',restaurant.data.id).order('name'),
      supabase.from('inventory_items').select('name').eq('restaurant_id',restaurant.data.id).eq('is_active',true).order('name')
    ])
    if(materialsResult.error)setError('Could not load the menu materials: ' + describeDbError(materialsResult.error, 'The operation could not be completed.'))
    else setItems((materialsResult.data||[]) as Material[])
    if(inventoryResult.error)setError('Could not load the stock material suggestions: ' + describeDbError(inventoryResult.error, 'The operation could not be completed.'))
    else setInventoryNames([...new Set(((inventoryResult.data||[]) as InventoryName[]).map(x=>x.name).filter(Boolean))])
    setBusy(false)
  }
  useEffect(()=>{void load()},[])
  const reset=()=>{setEditing(null);setName('');setUnit('جرام');setCustomUnit('')}
  const startEdit=(item:Material)=>{
    setEditing(item.id);setName(item.name)
    if(units.includes(item.base_unit)){setUnit(item.base_unit);setCustomUnit('')}
    else{setUnit('custom');setCustomUnit(item.base_unit)}
  }
  const save=async()=>{
    if(!supabase||!name.trim())return
    const selectedUnit=(unit==='custom'?customUnit:unit).trim()
    if(!selectedUnit){setError('Choose a unit or type a new one.');return}
    setBusy(true);setError('');setNotice('')
    let result
    if(editing) result=await supabase.from('menu_ingredients').update({name:name.trim(),base_unit:selectedUnit}).eq('id',editing)
    else {
      const restaurant=await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).single()
      if(restaurant.error||!restaurant.data?.id){setError('Could not find the current restaurant.');setBusy(false);return}
      result=await supabase.from('menu_ingredients').insert({name:name.trim(),base_unit:selectedUnit,restaurant_id:restaurant.data.id})
    }
    if(result.error)setError(result.error.code==='23505'?'This material name already exists.':result.error.message)
    else{setNotice(editing?'تم تعديل الخامة ووحدة قياسها':'تمت إضافة الخامة');reset();await load()}
    setBusy(false)
  }
  const toggle=async(item:Material)=>{
    if(!supabase)return
    const r=await supabase.from('menu_ingredients').update({is_active:!item.is_active}).eq('id',item.id)
    if(r.error)setError(describeDbError(r.error, 'The operation could not be completed.'));else await load()
  }
  const remove=async(item:Material)=>{
    if(!supabase||!window.confirm('حذف خامة المنيو «'+item.name+'»؟'))return
    const r=await supabase.from('menu_ingredients').delete().eq('id',item.id)
    if(r.error)setError('The material cannot be deleted because a recipe uses it, or another error occurred: ' + describeDbError(r.error, 'The operation could not be completed.'))
    else{setNotice('تم حذف الخامة');await load()}
  }
  const visible=items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase()))
  const suggestions=inventoryNames.filter(x=>x.toLowerCase().includes(name.trim().toLowerCase()))
  return <section className="menu-admin-card menu-resource-card" dir="rtl">
    <div className="menu-products-heading"><div><h2>خامات المنيو</h2><small>أسماء ووحدات مرجعية للوصفات فقط، بدون أرصدة أو حسابات مخزون. يمكنك اختيار اسم من المخزن أو كتابة اسم جديد.</small></div>
      <div className="menu-resource-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
    </div>
    <div className="menu-inline-editor menu-material-editor">
      <input list="inventory-material-name-suggestions" value={name} onChange={e=>setName(e.target.value)} placeholder="اكتب اسم الخامة أو اختار من خامات المخزن، مثال: موتزاريلا"/>
      <datalist id="inventory-material-name-suggestions">
        {suggestions.map(x=><option key={x} value={x}/>)}
      </datalist>
      <select value={unit} onChange={e=>setUnit(e.target.value)}><option value="">اختر وحدة القياس</option>{units.map(x=><option key={x} value={x}>{x}</option>)}<option value="custom">وحدة جديدة...</option></select>
      {unit==='custom'&&<input value={customUnit} onChange={e=>setCustomUnit(e.target.value)} placeholder="اكتب وحدة القياس الجديدة"/>}
      <div><button onClick={()=>void save()} disabled={busy||!canOpen('menu.ingredients.manage')||!name.trim()||(unit==='custom'&&!customUnit.trim())}>{editing?'حفظ التعديل':'إضافة خامة'}</button>{editing&&<button onClick={reset} title="إلغاء"><X size={14}/></button>}</div>
    </div>
    {error&&<div className="menu-alert">{error}</div>}{notice&&<div className="menu-notice">{notice}</div>}
    {busy&&!items.length?<div className="menu-empty">جاري تحميل الخامات...</div>:visible.length?<div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>اسم الخامة</th><th>وحدة القياس</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {visible.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td>{x.base_unit}</td><td><span className={'menu-status '+(x.is_active?'on':'off')}>{x.is_active?'نشطة':'متوقفة'}</span></td><td className="menu-row-actions"><button title="تعديل الاسم والوحدة" onClick={()=>startEdit(x)} disabled={!canOpen('menu.ingredients.manage')}><Pencil size={15}/></button><button title={x.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggle(x)} disabled={!canOpen('menu.ingredients.manage')}>{x.is_active?'إيقاف':'تفعيل'}</button><button title="حذف" onClick={()=>void remove(x)} disabled={!canOpen('menu.ingredients.manage')}><Trash2 size={15}/></button></td></tr>)}
    </tbody></table></div>:<div className="menu-empty">لا توجد خامات. أضف اسم الخامة ووحدة قياسها من النموذج.</div>}
  </section>
}
