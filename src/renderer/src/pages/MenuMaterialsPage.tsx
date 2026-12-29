import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { askConfirm } from '../lib/dialogs'

type Material = { id: string; name: string; base_unit: string; is_active: boolean; used_in_recipes: boolean }
type MergeLog = { id: string; merged_name: string; kept_name: string; recipe_lines: number; created_at: string }
const units=['كيلو','جرام','لتر','مل','قطعة','عبوة','كرتونة','علبة','زجاجة','كيس','ربطة','صندوق']

// خامات المنيو مابقتش قايمة تانية: دي نفس خامات المخزن، بس اللي معلّم عليها
// «تستخدم في الوصفات». أي خامة تتضاف من هنا بتتضاف في المخزن برصيد صفر
// وبوحدة القياس اللي اتكتبت، فتقدر تستعملها في وصفة على طول.
export default function MenuMaterialsPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [items,setItems]=useState<Material[]>([])
  const [inventoryNames,setInventoryNames]=useState<{id:string;name:string;base_unit:string;used_in_recipes:boolean}[]>([])
  const [merges,setMerges]=useState<MergeLog[]>([])
  const [search,setSearch]=useState('')
  const [name,setName]=useState('')
  const [unit,setUnit]=useState('جرام')
  const [customUnit,setCustomUnit]=useState('')
  const [editing,setEditing]=useState<string|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة.');return}
    setBusy(true);setError('')
    const restaurant=await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).single()
    if(restaurant.error||!restaurant.data?.id){
      setError('تعذر تحديد المطعم الحالي.')
      setBusy(false)
      return
    }
    const [materialsResult,allResult,mergeResult]=await Promise.all([
      supabase.from('inventory_items').select('id,name,base_unit,is_active,used_in_recipes').eq('restaurant_id',restaurant.data.id).eq('used_in_recipes',true).order('name'),
      supabase.from('inventory_items').select('id,name,base_unit,used_in_recipes').eq('restaurant_id',restaurant.data.id).eq('is_active',true).order('name'),
      supabase.from('material_merge_log').select('id,merged_name,kept_name,recipe_lines,created_at').eq('restaurant_id',restaurant.data.id).order('created_at',{ascending:false}).limit(20)
    ])
    if(materialsResult.error)setError('تعذر تحميل خامات المنيو: ' + describeDbError(materialsResult.error, 'تعذر تنفيذ العملية'))
    else setItems((materialsResult.data||[]) as Material[])
    if(allResult.error)setError('تعذر تحميل خامات المخزن: ' + describeDbError(allResult.error, 'تعذر تنفيذ العملية'))
    else setInventoryNames((allResult.data||[]) as {id:string;name:string;base_unit:string;used_in_recipes:boolean}[])
    // سجل الدمج: بيقول له إيه الخامات اللي اتوحدت مع بعض وقت تحديث النسخة.
    setMerges(mergeResult.error?[]:((mergeResult.data||[]) as MergeLog[]))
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
    if(!selectedUnit){setError('اختار وحدة القياس أو اكتب وحدة جديدة.');return}
    const cleanName=name.trim()
    const clash=inventoryNames.find(x=>x.id!==editing&&x.name.trim().toLowerCase()===cleanName.toLowerCase())
    if(clash){
      if(clash.used_in_recipes){setError('الخامة «'+clash.name+'» موجودة في المخزن ومتاحة للوصفات بالفعل. اختارها من القايمة بدل ما تضيفها تاني.');return}
      // موجودة في المخزن كخامة مخزن بس: بنعلّم عليها إنها تدخل الوصفات بدل التكرار.
      setBusy(true);setError('');setNotice('')
      const promoted=await supabase.from('inventory_items').update({used_in_recipes:true}).eq('id',clash.id)
      if(promoted.error)setError('تعذر تفعيل الخامة للوصفات: ' + describeDbError(promoted.error, 'تعذر تنفيذ العملية'))
      else{setNotice('الخامة «'+clash.name+'» كانت في المخزن، وبقت متاحة للوصفات');reset();await load()}
      setBusy(false)
      return
    }
    setBusy(true);setError('');setNotice('')
    let result
    if(editing) result=await supabase.from('inventory_items').update({name:cleanName,base_unit:selectedUnit}).eq('id',editing)
    else {
      const restaurant=await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).single()
      if(restaurant.error||!restaurant.data?.id){setError('تعذر تحديد المطعم الحالي.');setBusy(false);return}
      // نفس الخامة في المخزن: رصيد صفر، ووحدة القياس اللي اختارها، ومتاحة للوصفات.
      result=await supabase.from('inventory_items').insert({name:cleanName,base_unit:selectedUnit,restaurant_id:restaurant.data.id,used_in_recipes:true,reorder_level:0})
    }
    if(result.error)setError(result.error.code==='23505'?'اسم الخامة موجود بالفعل.':describeDbError(result.error,'تعذر تنفيذ العملية'))
    else{setNotice(editing?'تم تعديل الخامة ووحدة قياسها في المخزن كمان':'تمت إضافة الخامة للمخزن والمنيو مع بعض');reset();await load()}
    setBusy(false)
  }
  const toggle=async(item:Material)=>{
    if(!supabase)return
    // إيقافها هنا معناها إنها بقت خامة مخزن بس. لو داخلة في وصفة القاعدة بترفض،
    // وبنقول له السبب بدل رسالة عامة.
    const r=await supabase.from('inventory_items').update({used_in_recipes:!item.used_in_recipes}).eq('id',item.id)
    if(r.error)setError(describeDbError(r.error, 'تعذر تنفيذ العملية'))
    else{setNotice(item.used_in_recipes?'الخامة بقت في المخزن بس ومش هتظهر في الوصفات':'الخامة بقت متاحة للوصفات');await load()}
  }
  const remove=async(item:Material)=>{
    if(!supabase||!await askConfirm('حذف الخامة «'+item.name+'» من المخزن والمنيو؟'))return
    const r=await supabase.from('inventory_items').delete().eq('id',item.id)
    if(r.error)setError('مش هينفع أمسحها لأنها داخلة في وصفة، أو فيها حركة مخزن. اقفلها بدل ما تمسحها. (' + describeDbError(r.error, 'تعذر تنفيذ العملية') + ')')
    else{setNotice('تم حذف الخامة');await load()}
  }
  const visible=items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase()))
  const suggestions=inventoryNames.filter(x=>!x.used_in_recipes&&x.name.toLowerCase().includes(name.trim().toLowerCase()))
  return <section className="menu-admin-card menu-resource-card" dir="rtl">
    <div className="menu-products-heading"><div><h2>خامات المنيو</h2><small>نفس خامات المخزن، مفيش قايمة تانية. اللي بتضيفه هنا بيتضاف في المخزن برصيد صفر، واللي بتحطه «مخزن بس» مش بيظهر في الوصفات.</small></div>
      <div className="menu-resource-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
    </div>
    <div className="menu-inline-editor menu-material-editor">
      <input list="inventory-material-name-suggestions" value={name} onChange={e=>setName(e.target.value)} placeholder="اسم الخامة، مثال: رومي"/>
      <datalist id="inventory-material-name-suggestions">
        {suggestions.map(x=><option key={x.id} value={x.name}/>)}
      </datalist>
      <select value={unit} onChange={e=>setUnit(e.target.value)}><option value="">اختر وحدة القياس</option>{units.map(x=><option key={x} value={x}>{x}</option>)}<option value="custom">وحدة جديدة...</option></select>
      {unit==='custom'&&<input value={customUnit} onChange={e=>setCustomUnit(e.target.value)} placeholder="اكتب وحدة القياس الجديدة"/>}
      <div><button onClick={()=>void save()} disabled={busy||!canOpen('menu.ingredients.manage')||!name.trim()||(unit==='custom'&&!customUnit.trim())}>{editing?'حفظ التعديل':'إضافة خامة'}</button>{editing&&<button onClick={reset} title="إلغاء"><X size={14}/></button>}</div>
    </div>
    {merges.length>0&&<div className="menu-notice">اتوحدت خامات مكررة وقت التحديث: {merges.slice(0,5).map(m=>m.merged_name).join('، ')}{merges.length>5?' وأخرى':''} — كلها بقت خامة واحدة في المخزن، والوصفات اتحدّثت عليها.</div>}
    {error&&<div className="menu-alert">{error}</div>}{notice&&<div className="menu-notice">{notice}</div>}
    {busy&&!items.length?<div className="menu-empty">جاري تحميل الخامات...</div>:visible.length?<div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>اسم الخامة</th><th>وحدة القياس</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {visible.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td>{x.base_unit}</td><td><span className={'menu-status '+(x.is_active?'on':'off')}>{x.is_active?'متاحة للوصفات':'مخزن بس'}</span></td><td className="menu-row-actions"><button title="تعديل الاسم والوحدة" onClick={()=>startEdit(x)} disabled={!canOpen('menu.ingredients.manage')}><Pencil size={15}/></button><button title="خليها مخزن بس" onClick={()=>void toggle(x)} disabled={!canOpen('menu.ingredients.manage')}>مخزن بس</button><button title="حذف" onClick={()=>void remove(x)} disabled={!canOpen('menu.ingredients.manage')}><Trash2 size={15}/></button></td></tr>)}
    </tbody></table></div>:<div className="menu-empty">مفيش خامات متاحة للوصفات. أضف الخامة من هنا (بتتضاف في المخزن برصيد صفر) أو من تاب المخزن وعلّم عليها «تستخدم في الوصفات».</div>}
  </section>
}
