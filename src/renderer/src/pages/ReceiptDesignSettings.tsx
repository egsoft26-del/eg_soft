import { useEffect, useState } from 'react'
import { CheckCircle2, Save, Plus, Trash2, Eye } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Department = { id: string; name: string; number: string; printer_id: string; copies: string; footer: string }
type Customer = { place_number: string; place_name: string; branch_name: string; address: string; phone: string; tax_number: string; footer_lines: string[]; qr_enabled: boolean; qr_value: string; barcode_enabled: boolean; barcode_value: string }
const emptyCustomer: Customer = { place_number:'',place_name:'',branch_name:'',address:'',phone:'',tax_number:'',footer_lines:['شكراً لزيارتكم'],qr_enabled:false,qr_value:'',barcode_enabled:false,barcode_value:'' }

export default function ReceiptDesignSettings() {
  const [restaurantId,setRestaurantId]=useState('')
  const [customer,setCustomer]=useState<Customer>(emptyCustomer)
  const [departments,setDepartments]=useState<Department[]>([])
  const [printers,setPrinters]=useState<{id:string;name:string}[]>([])
  const [partitions,setPartitions]=useState<{id:string;name:string}[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>{ void (async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');return}
    const rest=await supabase.from('restaurants').select('id').limit(1).maybeSingle()
    if(rest.error||!rest.data){setError(rest.error?.message||'بيانات المطعم غير متاحة');return}
    setRestaurantId(rest.data.id)
    const [saved,ps,parts]=await Promise.all([
      supabase.from('receipt_print_settings').select('customer_settings,department_settings').eq('restaurant_id',rest.data.id).maybeSingle(),
      supabase.from('printers').select('id,name').eq('restaurant_id',rest.data.id).eq('is_active',true).order('name'),
      supabase.from('menu_partitions').select('id,name').eq('restaurant_id',rest.data.id).eq('is_active',true).order('sort_order')
    ])
    if(saved.error)setError(saved.error.message)
    if(saved.data){
      setCustomer({...emptyCustomer,...(saved.data.customer_settings as Partial<Customer>),footer_lines:Array.isArray((saved.data.customer_settings as Customer)?.footer_lines)?(saved.data.customer_settings as Customer).footer_lines:emptyCustomer.footer_lines})
      setDepartments(Array.isArray(saved.data.department_settings)?saved.data.department_settings as Department[]:[])
    }
    if(ps.error)setError(ps.error.message);else setPrinters(ps.data||[])
    if(parts.error)setError(parts.error.message);else setPartitions(parts.data||[])
  })() },[])
  const setField=(key:keyof Customer,value:string|boolean)=>setCustomer(old=>({...old,[key]:value}))
  const save=async()=>{
    if(!supabase||!restaurantId)return
    setBusy(true);setError('');setMessage('')
    const result=await supabase.from('receipt_print_settings').upsert({restaurant_id:restaurantId,customer_settings:customer,department_settings:departments,updated_at:new Date().toISOString()},{onConflict:'restaurant_id'})
    if(result.error)setError('تعذر حفظ إعدادات الإيصالات: '+result.error.message)
    else setMessage('تم حفظ إعدادات الإيصالات بنجاح')
    setBusy(false)
  }
  const addDepartment=()=>setDepartments(old=>[...old,{id:crypto.randomUUID(),name:'قسم جديد',number:'',printer_id:'',copies:'1',footer:''}])
  const updateDepartment=(id:string,key:keyof Department,value:string)=>setDepartments(old=>old.map(d=>d.id===id?{...d,[key]:value}:d))
  return <section className="receipt-design-page" dir="rtl">
    <header className="receipt-design-heading"><div><h2>إدارة تصميم الإيصالات</h2><p>إعداد بيانات إيصال العميل وإيصالات أقسام التشغيل.</p></div><button onClick={()=>void save()} disabled={busy}><Save size={16}/>{busy?'جاري الحفظ...':'حفظ الإعدادات'}</button></header>
    {error&&<div className="receipt-design-message error">{error}</div>}
    {message&&<div className="receipt-design-message success"><CheckCircle2 size={16}/>{message}</div>}
    <section className="receipt-design-card">
      <h3>إعدادات إيصال العميل</h3>
      <div className="receipt-design-grid">
        <label>رقم المكان / الفرع<input value={customer.place_number} onChange={e=>setField('place_number',e.target.value)} /></label>
        <label>اسم المكان<input value={customer.place_name} onChange={e=>setField('place_name',e.target.value)} placeholder="اسم المطعم أو المكان"/></label>
        <label>اسم الفرع<input value={customer.branch_name} onChange={e=>setField('branch_name',e.target.value)}/></label>
        <label>العنوان<input value={customer.address} onChange={e=>setField('address',e.target.value)}/></label>
        <label>رقم الهاتف<input value={customer.phone} onChange={e=>setField('phone',e.target.value)}/></label>
        <label>الرقم الضريبي<input value={customer.tax_number} onChange={e=>setField('tax_number',e.target.value)}/></label>
      </div>
      <div className="receipt-design-subhead"><b>الأكواد على الفاتورة</b><small>كل نوع مستقل ويمكن إيقافه تماماً.</small></div>
      <div className="receipt-design-code">
        <label><input type="checkbox" checked={customer.qr_enabled} onChange={e=>setField('qr_enabled',e.target.checked)}/> تفعيل QR Code</label>
        <input value={customer.qr_value} onChange={e=>setField('qr_value',e.target.value)} placeholder="محتوى أو رابط QR Code" disabled={!customer.qr_enabled}/>
        <label><input type="checkbox" checked={customer.barcode_enabled} onChange={e=>setField('barcode_enabled',e.target.checked)}/> تفعيل Barcode</label>
        <input value={customer.barcode_value} onChange={e=>setField('barcode_value',e.target.value)} placeholder="القيمة المراد ترميزها" disabled={!customer.barcode_enabled}/>
      </div>
      <div className="receipt-design-subhead"><b>الجمل أسفل إيصال العميل</b><button onClick={()=>setCustomer(old=>({...old,footer_lines:[...old.footer_lines,'']}))}><Plus size={14}/> إضافة جملة</button></div>
      {customer.footer_lines.map((line,index)=><div className="receipt-design-footer-line" key={index}><input value={line} onChange={e=>setCustomer(old=>({...old,footer_lines:old.footer_lines.map((v,i)=>i===index?e.target.value:v)}))} placeholder="اكتب الجملة التي تظهر أسفل الفاتورة"/><button onClick={()=>setCustomer(old=>({...old,footer_lines:old.footer_lines.filter((_,i)=>i!==index)}))} title="حذف"><Trash2 size={15}/></button></div>)}
      <div className="receipt-design-preview"><Eye size={16}/><div><b>{customer.place_name||'اسم المكان'} {customer.place_number&&' - '+customer.place_number}</b><span>{customer.branch_name}</span><span>{customer.address}</span><span>{customer.phone}</span><span>{customer.tax_number&&'الرقم الضريبي: '+customer.tax_number}</span>{customer.footer_lines.filter(Boolean).map((line,i)=><span key={i}>{line}</span>)}<small>{customer.qr_enabled?'QR مفعّل · ':''}{customer.barcode_enabled?'Barcode مفعّل':''}</small></div></div>
    </section>
    <section className="receipt-design-card">
      <div className="receipt-design-subhead"><div><h3>إدارة إيصالات الأقسام</h3><small>كل قسم له اسم ورقم وطابعة وعدد نسخ ونص أسفل الإيصال.</small></div><button onClick={addDepartment}><Plus size={15}/> إضافة قسم</button></div>
      {departments.map(d=><article className="receipt-design-department" key={d.id}>
        <div className="receipt-design-grid">
          <label>القسم<select value={d.id.startsWith('partition:')?d.id.slice(10):''} onChange={e=>{const p=partitions.find(x=>x.id===e.target.value);updateDepartment(d.id,'name',p?.name||d.name);updateDepartment(d.id,'id',p?'partition:'+p.id:d.id)}}><option value="">اسم مخصص</option>{partitions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><input value={d.name} onChange={e=>updateDepartment(d.id,'name',e.target.value)} placeholder="اسم القسم"/></label>
          <label>رقم القسم<input value={d.number} onChange={e=>updateDepartment(d.id,'number',e.target.value)}/></label>
          <label>الطابعة<select value={d.printer_id} onChange={e=>updateDepartment(d.id,'printer_id',e.target.value)}><option value="">اختر الطابعة</option>{printers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>عدد النسخ<input type="number" min="1" max="5" value={d.copies} onChange={e=>updateDepartment(d.id,'copies',e.target.value)}/></label>
          <label className="receipt-design-wide">جملة أسفل إيصال القسم<input value={d.footer} onChange={e=>updateDepartment(d.id,'footer',e.target.value)}/></label>
        </div>
        <button className="receipt-design-delete" onClick={()=>setDepartments(old=>old.filter(x=>x.id!==d.id))}><Trash2 size={14}/> حذف القسم</button>
      </article>)}
      {!departments.length&&<p className="receipt-design-empty">لسه مفيش إعدادات لأقسام الطباعة. أضف القسم وحدد الطابعة وعدد النسخ.</p>}
    </section>
  </section>
}
