import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, X } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Material = { id: string; name: string; is_active: boolean }
export default function MenuMaterialsPage() {
  const [items,setItems]=useState<Material[]>([])
  const [search,setSearch]=useState('')
  const [name,setName]=useState('')
  const [editing,setEditing]=useState<string|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة.');return}
    setBusy(true);setError('')
    const r=await supabase.from('menu_ingredients').select('id,name,is_active').order('name')
    if(r.error)setError('تعذر تحميل خامات المنيو: '+r.error.message)
    else setItems((r.data||[]) as Material[])
    setBusy(false)
  }
  useEffect(()=>{void load()},[])
  const reset=()=>{setEditing(null);setName('')}
  const save=async()=>{
    if(!supabase||!name.trim())return
    setBusy(true);setError('');setNotice('')
    let result
    if(editing) result=await supabase.from('menu_ingredients').update({name:name.trim()}).eq('id',editing)
    else {
      const restaurant=await supabase.from('restaurants').select('id').limit(1).single()
      if(restaurant.error||!restaurant.data?.id){setError('تعذر تحديد المطعم الحالي.');setBusy(false);return}
      result=await supabase.from('menu_ingredients').insert({name:name.trim(),restaurant_id:restaurant.data.id})
    }
    if(result.error)setError(result.error.code==='23505'?'اسم الخامة موجود بالفعل.':result.error.message)
    else{setNotice(editing?'تم تعديل اسم الخامة':'تمت إضافة الخامة');reset();await load()}
    setBusy(false)
  }
  const toggle=async(item:Material)=>{
    if(!supabase)return
    const r=await supabase.from('menu_ingredients').update({is_active:!item.is_active}).eq('id',item.id)
    if(r.error)setError(r.error.message);else await load()
  }
  const remove=async(item:Material)=>{
    if(!supabase||!window.confirm('حذف خامة المنيو «'+item.name+'»؟'))return
    const r=await supabase.from('menu_ingredients').delete().eq('id',item.id)
    if(r.error)setError('لا يمكن حذف الخامة لأنها مستخدمة في وصفة، أو حدث خطأ: '+r.error.message)
    else{setNotice('تم حذف الخامة');await load()}
  }
  const visible=items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase()))
  return <section className="menu-admin-card menu-resource-card" dir="rtl">
    <div className="menu-products-heading"><div><h2>خامات المنيو</h2><small>أسماء مرجعية للاختيار داخل الوصفات فقط، بدون أرصدة أو وحدات أو حسابات مخزون.</small></div>
      <div className="menu-resource-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
    </div>
    <div className="menu-inline-editor">
      <input value={name} onChange={e=>setName(e.target.value)} placeholder="اسم الخامة، مثال: موتزاريلا"/>
      <div><button onClick={()=>void save()} disabled={busy||!name.trim()}>{editing?'حفظ التعديل':'إضافة خامة'}</button>{editing&&<button onClick={reset}><X size={14}/></button>}</div>
    </div>
    {error&&<div className="menu-alert">{error}</div>}{notice&&<div className="menu-notice">{notice}</div>}
    {busy&&!items.length?<div className="menu-empty">جاري تحميل الخامات...</div>:visible.length?<div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>اسم الخامة المرجعية</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {visible.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td><span className={'menu-status '+(x.is_active?'on':'off')}>{x.is_active?'نشطة':'متوقفة'}</span></td><td className="menu-row-actions"><button title="تعديل الاسم" onClick={()=>{setEditing(x.id);setName(x.name)}}><Pencil size={15}/></button><button title={x.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggle(x)}>{x.is_active?'إيقاف':'تفعيل'}</button><button title="حذف" onClick={()=>void remove(x)}><Trash2 size={15}/></button></td></tr>)}
    </tbody></table></div>:<div className="menu-empty">لا توجد خامات مرجعية. أضف أسماء الخامات التي تستخدمها في المنيو.</div>}
  </section>
}
