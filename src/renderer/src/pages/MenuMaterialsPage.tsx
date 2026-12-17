import { useEffect, useState } from 'react'
import { Package, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Material = { id:string; name:string; base_unit:string; is_active:boolean; reorder_level:number; notes:string|null }
type Movement = { inventory_item_id:string; quantity_delta:number }

export default function MenuMaterialsPage() {
  const [items,setItems]=useState<Material[]>([])
  const [balances,setBalances]=useState<Record<string,number>>({})
  const [search,setSearch]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة.');return}
    setBusy(true);setError('')
    const [i,m]=await Promise.all([
      supabase.from('inventory_items').select('id,name,base_unit,is_active,reorder_level,notes').order('name'),
      supabase.from('stock_movements').select('inventory_item_id,quantity_delta')
    ])
    if(i.error)setError('تعذر تحميل الخامات: '+i.error.message)
    else setItems((i.data||[]) as Material[])
    if(m.error)setError('تعذر تحميل أرصدة الخامات: '+m.error.message)
    else {
      const next:Record<string,number>={}
      ;((m.data||[]) as Movement[]).forEach(x=>{next[x.inventory_item_id]=(next[x.inventory_item_id]||0)+Number(x.quantity_delta)})
      setBalances(next)
    }
    setBusy(false)
  }
  useEffect(()=>{void load()},[])
  const visible=items.filter(x=>x.name.toLowerCase().includes(search.toLowerCase()))
  return <section className="menu-admin-card menu-resource-card" dir="rtl">
    <div className="menu-products-heading"><div><h2><Package size={17}/> الخامات المستخدمة</h2><small>قائمة بكل خامات المخزن ووحدات قياسها وأرصدتها الحالية</small></div>
      <div className="menu-resource-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
    </div>
    {error&&<div className="menu-alert">{error}</div>}
    {busy&&!items.length?<div className="menu-empty">جاري تحميل الخامات...</div>:visible.length?<div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>الخامة</th><th>وحدة القياس الأساسية</th><th>الرصيد الحالي</th><th>حد التنبيه</th><th>الحالة</th></tr></thead><tbody>
      {visible.map(x=><tr key={x.id}><td><b>{x.name}</b>{x.notes&&<small>{x.notes}</small>}</td><td>{x.base_unit}</td><td>{(balances[x.id]||0).toLocaleString('en-US',{maximumFractionDigits:3})}</td><td>{Number(x.reorder_level).toLocaleString('en-US')}</td><td><span className={'menu-status '+(x.is_active?'on':'off')}>{x.is_active?'نشطة':'متوقفة'}</span></td></tr>)}
    </tbody></table></div>:<div className="menu-empty">لا توجد خامات مطابقة. أضف الخامات من إدارة المخزن أولاً.</div>}
  </section>
}
