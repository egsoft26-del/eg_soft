import { useEffect, useState } from 'react'
import { formatDateTimeValue } from '../lib/businessDay'
import { Plus, Pencil, Trash2, RefreshCw, X, Printer } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { askConfirm } from '../lib/dialogs'
import { addUnit, useUnits } from '../lib/units'

type Material = { id: string; name: string; base_unit: string; is_active: boolean; used_in_recipes: boolean }
type MergeLog = { id: string; merged_name: string; kept_name: string; recipe_lines: number; created_at: string }


// خامات المنيو مابقتش قايمة تانية: دي نفس خامات المخزن، بس اللي معلّم عليها
// «تستخدم في الوصفات». أي خامة تتضاف من هنا بتتضاف في المخزن برصيد صفر
// وبوحدة القياس اللي اتكتبت، فتقدر تستعملها في وصفة على طول.
export default function MenuMaterialsPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [items,setItems]=useState<Material[]>([])
  const [inventoryNames,setInventoryNames]=useState<{id:string;name:string;base_unit:string;used_in_recipes:boolean}[]>([])
  const [merges,setMerges]=useState<MergeLog[]>([])
  const [search,setSearch]=useState('')
  const [name,setName]=useState('')
  const units=useUnits()
  const [unit,setUnit]=useState('جرام')
  const [customUnit,setCustomUnit]=useState('')
  const [editing,setEditing]=useState<string|null>(null)
  const [busy,setBusy]=useState(false)
  // قايمة المشتريات: بتتطبع من هنا لأن دي شاشة الخامات اللي صاحب المحل بيشتغل عليها.
  type PurchaseRow={id:string;order_date:string;kind:string|null;status:string;supplier_name:string|null;purchase_order_items:{quantity:number;unit_cost:number|null;item_name:string|null;unit:string|null;inventory_items:{name:string;base_unit:string}|null}[]}
  const [purchaseRows,setPurchaseRows]=useState<PurchaseRow[]>([])
  const [printPurchases,setPrintPurchases]=useState(false)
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

  // مشتريات آخر 90 يوم (المستلمة بس) — القايمة اللي بتتطبع.
  const loadPurchases=async()=>{
    if(!supabase)return
    const from=new Date(Date.now()-90*24*60*60*1000).toISOString().slice(0,10)
    const result=await supabase.from('purchase_orders')
      .select('id,order_date,kind,status,supplier_name,purchase_order_items(quantity,unit_cost,item_name,unit,inventory_items(name,base_unit))')
      .eq('status','received').gte('order_date',from).order('order_date',{ascending:false})
    if(result.error){setError('تعذر تحميل المشتريات: ' + describeDbError(result.error,'تعذر تنفيذ العملية'));return}
    setPurchaseRows((result.data||[]) as unknown as PurchaseRow[])
    setPrintPurchases(true)
  }

  useEffect(()=>{
    if(!printPurchases)return
    const timer=setTimeout(()=>{window.print();setPrintPurchases(false)},120)
    return ()=>clearTimeout(timer)
  },[printPurchases])
  const reset=()=>{setEditing(null);setName('');setUnit('جرام');setCustomUnit('')}
  const startEdit=(item:Material)=>{
    setEditing(item.id);setName(item.name)
    if(units.includes(item.base_unit)){setUnit(item.base_unit);setCustomUnit('')}
    else{setUnit('custom');setCustomUnit(item.base_unit)}
  }
  const save=async()=>{
    if(!supabase||!name.trim())return
    const selectedUnit=(unit==='custom'?customUnit:unit).trim()
    if (selectedUnit && !units.includes(selectedUnit)) await addUnit(selectedUnit)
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
      <div className="menu-resource-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={()=>void loadPurchases()} disabled={busy}><Printer size={15}/> طباعة قايمة المشتريات</button><button className="menu-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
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
    {printPurchases && <div className="inventory-print-only" dir="rtl">
      <h2>قايمة المشتريات — آخر 90 يوم</h2>
      <p>تاريخ الطباعة: {formatDateTimeValue(new Date())}</p>
      <table className="inventory-table"><thead><tr><th>التاريخ</th><th>النوع</th><th>البند</th><th>الكمية</th><th>الوحدة</th><th>سعر الوحدة</th><th>القيمة</th></tr></thead><tbody>
        {purchaseRows.flatMap(order => (order.purchase_order_items || []).map((line, index) => <tr key={order.id + '-' + index}>
          <td>{index === 0 ? order.order_date : ''}</td>
          <td>{index === 0 ? (order.kind === 'other' ? 'غير خامة' : 'خامة') : ''}</td>
          <td>{line.inventory_items?.name || line.item_name || '—'}</td>
          <td>{Number(line.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
          <td>{line.inventory_items?.base_unit || line.unit || '—'}</td>
          <td>{Number(line.unit_cost || 0).toFixed(2)}</td>
          <td>{(Number(line.quantity || 0) * Number(line.unit_cost || 0)).toFixed(2)}</td>
        </tr>))}
        {!purchaseRows.length && <tr><td colSpan={7}>لا توجد مشتريات مستلمة في آخر 90 يوم.</td></tr>}
      </tbody></table>
      <p><b>إجمالي المشتريات: {purchaseRows.reduce((sum, order) => sum + (order.purchase_order_items || []).reduce((lineSum, line) => lineSum + Number(line.quantity || 0) * Number(line.unit_cost || 0), 0), 0).toFixed(2)} ج.م</b></p>
    </div>}
  </section>
}
