import { useEffect, useState } from 'react'
import { CheckCircle2, Save, Plus, Trash2, Eye } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Department = { id: string; name: string; number: string; printer_id: string; copies: string; footer: string }
type LayoutSection = { id: string; label: string; enabled: boolean; font_size: number; align: 'right' | 'center' | 'left'; bold: boolean }
type Customer = { layout_sections: LayoutSection[]; place_number: string; place_name: string; branch_name: string; address: string; phone: string; tax_number: string; footer_lines: string[]; qr_enabled: boolean; qr_value: string; barcode_enabled: boolean; barcode_value: string }
const defaultLayout: LayoutSection[] = [
  {id:'header',label:'بيانات المطعم',enabled:true,font_size:14,align:'center',bold:true},
  {id:'order',label:'بيانات الطلب والعميل',enabled:true,font_size:12,align:'right',bold:false},
  {id:'items',label:'جدول الأصناف',enabled:true,font_size:12,align:'right',bold:false},
  {id:'totals',label:'الإجماليات',enabled:true,font_size:13,align:'right',bold:false},
  {id:'payment',label:'بيانات الدفع',enabled:true,font_size:12,align:'right',bold:false},
  {id:'footer',label:'التذييل والأكواد',enabled:true,font_size:12,align:'center',bold:false},
]
const emptyCustomer: Customer = { layout_sections: defaultLayout, place_number:'',place_name:'',branch_name:'',address:'',phone:'',tax_number:'',footer_lines:['شكراً لزيارتكم'],qr_enabled:false,qr_value:'',barcode_enabled:false,barcode_value:'' }

export default function ReceiptDesignSettings({canOpen}:{canOpen:(permission:string)=>boolean}) {
  const canEdit=canOpen('receipts.manage')
  const canTest=canOpen('printers.test')
  const [restaurantId,setRestaurantId]=useState('')
  const [customer,setCustomer]=useState<Customer>(emptyCustomer)
  const [departments,setDepartments]=useState<Department[]>([])
  const [printers,setPrinters]=useState<{id:string;name:string}[]>([])
  const [partitions,setPartitions]=useState<{id:string;name:string}[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const load = async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة'); return }
    setBusy(true); setError('')
    try {
      const rest = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
      if (rest.error || !rest.data?.id) throw new Error(rest.error?.message || 'بيانات المطعم غير متاحة')
      const id = rest.data.id
      const [saved, ps, parts] = await Promise.all([
        supabase.from('receipt_print_settings').select('customer_settings,department_settings').eq('restaurant_id', id).maybeSingle(),
        supabase.from('printers').select('id,name').eq('restaurant_id', id).eq('is_active', true).order('name'),
        supabase.from('menu_partitions').select('id,name').eq('restaurant_id', id).eq('is_active', true).order('sort_order')
      ])
      const failures = [saved.error && 'إعدادات الإيصالات: ' + saved.error.message, ps.error && 'الطابعات: ' + ps.error.message, parts.error && 'الأقسام: ' + parts.error.message].filter(Boolean)
      if (failures.length) setError(failures.join(' | '))
      if (!saved.error && saved.data) {
        const stored = (saved.data.customer_settings || {}) as Partial<Customer>
        setCustomer({
          ...emptyCustomer, ...stored,
          layout_sections: Array.isArray(stored.layout_sections) ? stored.layout_sections : defaultLayout,
          footer_lines: Array.isArray(stored.footer_lines) ? stored.footer_lines : emptyCustomer.footer_lines
        })
        setDepartments(Array.isArray(saved.data.department_settings) ? saved.data.department_settings as Department[] : [])
      }
      if (!ps.error) setPrinters(ps.data || [])
      if (!parts.error) setPartitions(parts.data || [])
      setRestaurantId(id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء تحميل إعدادات الإيصالات.')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void load() }, [])
  const setField=(key:keyof Customer,value:string|boolean)=>setCustomer(old=>({...old,[key]:value}))
  const save = async () => {
    if (!supabase || !restaurantId || busy || testPrinting) return
    const invalidDepartment = departments.find(department =>
      !department.name.trim() || !department.printer_id ||
      !Number.isInteger(Number(department.copies)) || Number(department.copies) < 1 || Number(department.copies) > 5
    )
    if (invalidDepartment) {
      setError('راجع إعدادات الأقسام: لازم اسم القسم والطابعة وعدد نسخ من 1 إلى 5.')
      return
    }
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await supabase.from('receipt_print_settings').upsert({
        restaurant_id: restaurantId, customer_settings: customer, department_settings: departments,
        updated_at: new Date().toISOString()
      }, { onConflict: 'restaurant_id' })
      if (result.error) throw new Error('تعذر حفظ إعدادات الإيصالات: ' + result.error.message)
      setMessage('تم حفظ إعدادات الإيصالات بنجاح')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء حفظ إعدادات الإيصالات.')
    } finally {
      setBusy(false)
    }
  }
  const moveLayout=(from:number,to:number)=>setCustomer(old=>{const next=[...old.layout_sections];if(to<0||to>=next.length)return old;const [item]=next.splice(from,1);next.splice(to,0,item);return {...old,layout_sections:next}})
  const updateLayout=(id:string,patch:Partial<LayoutSection>)=>setCustomer(old=>({...old,layout_sections:old.layout_sections.map(s=>s.id===id?{...s,...patch}:s)}))
  const [draggedSection,setDraggedSection]=useState<number|null>(null)
  const [testPrinting,setTestPrinting]=useState(false)
  const testPrint=async()=>{
    if(!supabase || busy || testPrinting || !restaurantId)return
    setTestPrinting(true);setError('');setMessage('')
    try{
      const printer=await supabase.from('printers').select('ip_address,port,paper_width,copies').eq('restaurant_id',restaurantId).eq('printer_type','cashier').eq('is_active',true).order('created_at').limit(1).maybeSingle()
      if(printer.error||!printer.data)throw new Error(printer.error?.message||'لا توجد طابعة كاشير مفعلة')
      const width=Number(printer.data.paper_width)===58?384:512
      const safe=(value:unknown)=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]||ch))
      const content:Record<string,string>={
        header:`<header style="text-align:center"><b style="font-size:1.4em">${safe(customer.place_name||'اسم المطعم')}</b><div>${safe(customer.place_number)}</div><div>${safe(customer.branch_name)}</div><div>${safe(customer.address)}</div><div>${safe(customer.phone)}</div></header><hr>`,
        order:`<div>نوع الطلب: صالة</div><div>رقم الفاتورة: TEST-001</div><div>التاريخ: ${new Date().toLocaleDateString('ar-EG')}</div><div>الوقت: ${new Date().toLocaleTimeString('ar-EG')}</div><hr>`,
        items:`<table style="width:100%;border-collapse:collapse"><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr><tr><td>فطيرة كرسبي</td><td>1</td><td>85.00</td><td>85.00</td></tr><tr><td>مشروب</td><td>2</td><td>15.00</td><td>30.00</td></tr></table><hr>`,
        totals:`<div>المجموع: 115.00</div><div>الخصم: 0.00</div><div style="font-size:1.2em;font-weight:bold;border-top:1px solid;padding-top:5px">الإجمالي: 115.00 ج.م</div><hr>`,
        payment:`<div>طريقة الدفع: كاش</div><div>المدفوع: 115.00</div><div>الباقي: 0.00</div>`,
        footer:`<footer style="text-align:center;margin-top:12px">شكراً لزيارتكم${customer.tax_number?`<div>الرقم الضريبي: ${safe(customer.tax_number)}</div>`:''}${customer.footer_lines.filter(Boolean).map(line=>`<div>${safe(line)}</div>`).join('')}${customer.qr_enabled&&customer.qr_value?`<div>QR: ${safe(customer.qr_value)}</div>`:''}${customer.barcode_enabled&&customer.barcode_value?`<div>Barcode: ${safe(customer.barcode_value)}</div>`:''}</footer>`
      }
      const sections=customer.layout_sections.filter(section=>section.enabled&&content[section.id]).map(section=>`<div style="font-size:${Math.max(8,Math.min(24,section.font_size))}px;text-align:${section.align};font-weight:${section.bold?'bold':'normal'}">${content[section.id]}</div>`).join('')
      const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>@page{size:${Number(printer.data.paper_width)===58?'58mm':'80mm'} auto;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif;direction:rtl}.receipt{width:${width}px;padding:14px ${Math.round(width*4/80)}px 20px;line-height:1.45}table{direction:rtl}th,td{padding:5px 3px;border-bottom:1px solid #777;text-align:center}th:first-child,td:first-child{text-align:right}hr{border:0;border-top:1px dashed #000;margin:9px 0}</style></head><body><main class="receipt">${sections}</main></body></html>`
      const result=await window.egsoft.printReceipt({html,ipAddress:printer.data.ip_address,port:printer.data.port,paperWidth:Number(printer.data.paper_width),copies:1})
      if(!result.ok)throw new Error(result.message)
      setMessage('تم إرسال الفاتورة التجريبية للطابعة بنجاح')
    }catch(err){setError(err instanceof Error?err.message:'تعذرت طباعة الفاتورة التجريبية')}
    finally{setTestPrinting(false)}
  }
  const addDepartment=()=>setDepartments(old=>[...old,{id:crypto.randomUUID(),name:'قسم جديد',number:'',printer_id:'',copies:'1',footer:''}])
  const updateDepartment=(id:string,key:keyof Department,value:string)=>setDepartments(old=>old.map(d=>d.id===id?{...d,[key]:value}:d))
  return <section className="receipt-design-page" dir="rtl">
    <header className="receipt-design-heading"><div><h2>إدارة تصميم الإيصالات</h2><p>إعداد بيانات إيصال العميل وإيصالات أقسام التشغيل.</p></div>{canEdit&&<button onClick={()=>void save()} disabled={busy}><Save size={16}/>{busy?'جاري الحفظ...':'حفظ الإعدادات'}</button>}</header>
    {error&&<div className="receipt-design-message error">{error}</div>}
    {message&&<div className="receipt-design-message success"><CheckCircle2 size={16}/>{message}</div>}
    <section className="receipt-design-card">
      <h3>إعدادات إيصال العميل</h3>
      <div className="receipt-design-grid">
        <label>رقم المكان / الفرع<input disabled={!canEdit} value={customer.place_number} onChange={e=>setField('place_number',e.target.value)} /></label>
        <label>اسم المكان<input disabled={!canEdit} value={customer.place_name} onChange={e=>setField('place_name',e.target.value)} placeholder="اسم المطعم أو المكان"/></label>
        <label>اسم الفرع<input disabled={!canEdit} value={customer.branch_name} onChange={e=>setField('branch_name',e.target.value)}/></label>
        <label>العنوان<input disabled={!canEdit} value={customer.address} onChange={e=>setField('address',e.target.value)}/></label>
        <label>رقم الهاتف<input disabled={!canEdit} value={customer.phone} onChange={e=>setField('phone',e.target.value)}/></label>
        <label>الرقم الضريبي<input disabled={!canEdit} value={customer.tax_number} onChange={e=>setField('tax_number',e.target.value)}/></label>
      </div>
      <div className="receipt-design-subhead"><b>الأكواد على الفاتورة</b><small>كل نوع مستقل ويمكن إيقافه تماماً.</small></div>
      <div className="receipt-design-code">
        <label><input disabled={!canEdit} type="checkbox" checked={customer.qr_enabled} onChange={e=>setField('qr_enabled',e.target.checked)}/> تفعيل QR Code</label>
        <input value={customer.qr_value} onChange={e=>setField('qr_value',e.target.value)} placeholder="محتوى أو رابط QR Code" disabled={!canEdit || !customer.qr_enabled}/>
        <label><input disabled={!canEdit} type="checkbox" checked={customer.barcode_enabled} onChange={e=>setField('barcode_enabled',e.target.checked)}/> تفعيل Barcode</label>
        <input value={customer.barcode_value} onChange={e=>setField('barcode_value',e.target.value)} placeholder="القيمة المراد ترميزها" disabled={!canEdit || !customer.barcode_enabled}/>
      </div>
      <div className="receipt-design-subhead"><b>الجمل أسفل إيصال العميل</b>{canEdit&&<button onClick={()=>setCustomer(old=>({...old,footer_lines:[...old.footer_lines,'']}))}><Plus size={14}/> إضافة جملة</button>}</div>
      {customer.footer_lines.map((line,index)=><div className="receipt-design-footer-line" key={index}><input disabled={!canEdit} value={line} onChange={e=>setCustomer(old=>({...old,footer_lines:old.footer_lines.map((v,i)=>i===index?e.target.value:v)}))} placeholder="اكتب الجملة التي تظهر أسفل الفاتورة"/>{canEdit&&<button onClick={()=>setCustomer(old=>({...old,footer_lines:old.footer_lines.filter((_,i)=>i!==index)}))} title="حذف"><Trash2 size={15}/></button>}</div>)}
      <div className="receipt-layout-editor">
        <div className="receipt-design-subhead"><div><b>مصمم ترتيب الفاتورة</b><small>اسحب الأقسام بالماوس لتغيير ترتيب ظهورها في الطباعة.</small></div></div>
        {customer.layout_sections.map((section,index)=><div className={"receipt-layout-row "+(draggedSection===index?"dragging":"")} key={section.id} draggable={canEdit} onDragStart={canEdit?()=>setDraggedSection(index):undefined} onDragOver={canEdit?e=>e.preventDefault():undefined} onDrop={canEdit?()=>{if(draggedSection!==null)moveLayout(draggedSection,index);setDraggedSection(null)}:undefined} onDragEnd={canEdit?()=>setDraggedSection(null):undefined}>
          <span className="receipt-layout-grip" title="اسحب لتغيير الترتيب">⠿</span><b>{section.label}</b>
          <label className="receipt-layout-toggle"><input disabled={!canEdit} type="checkbox" checked={section.enabled} onChange={e=>updateLayout(section.id,{enabled:e.target.checked})}/> ظاهر</label>
          <label>حجم الخط <input disabled={!canEdit} type="number" min="8" max="24" value={section.font_size} onChange={e=>updateLayout(section.id,{font_size:Math.max(8,Math.min(24,Number(e.target.value)||8))})}/></label>
          <label>المحاذاة <select disabled={!canEdit} value={section.align} onChange={e=>updateLayout(section.id,{align:e.target.value as LayoutSection["align"]})}><option value="right">يمين</option><option value="center">وسط</option><option value="left">شمال</option></select></label>
          <label className="receipt-layout-toggle"><input disabled={!canEdit} type="checkbox" checked={section.bold} onChange={e=>updateLayout(section.id,{bold:e.target.checked})}/> عريض</label>
          <button type="button" disabled={!canEdit || index===0} onClick={()=>moveLayout(index,index-1)} title="تحريك لأعلى">↑</button><button type="button" disabled={!canEdit || index===customer.layout_sections.length-1} onClick={()=>moveLayout(index,index+1)} title="تحريك لأسفل">↓</button>
        </div>)}
      </div>
      <div className="receipt-live-preview-wrap">
        <div className="receipt-design-subhead">
          <div>
            <b>معاينة شكل الفاتورة</b>
            <small>المعاينة بتتحدث تلقائيًا مع أي تغيير في التصميم.</small>
          </div>
          {canTest && (
            <button
              type="button"
              onClick={() => { void testPrint() }}
              disabled={testPrinting || !restaurantId}
            >
              <Eye size={14} />
              {testPrinting ? "جاري إرسال الطباعة..." : "طباعة تجريبية"}
            </button>
          )}
        </div>
        <div className="receipt-live-paper" dir="rtl">
          {customer.layout_sections.filter(s=>s.enabled).map(s=><div key={s.id} style={{fontSize:s.font_size,textAlign:s.align,fontWeight:s.bold?'bold':'normal'}}>
            {s.id==='header'&&<div><b>{customer.place_name||'اسم المطعم'}</b>{customer.place_number&&<div>{customer.place_number}</div>}{customer.branch_name&&<div>{customer.branch_name}</div>}{customer.address&&<div>{customer.address}</div>}{customer.phone&&<div>{customer.phone}</div>}</div>}
            {s.id==='order'&&<div className="receipt-live-meta"><div>نوع الطلب <b>صالة</b></div><div>رقم الفاتورة <b>TEST-001</b></div><div>التاريخ <b>{new Date().toLocaleDateString('ar-EG')}</b></div><div>الوقت <b>{new Date().toLocaleTimeString('ar-EG')}</b></div></div>}
            {s.id==='items'&&<table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody><tr><td>فطيرة كرسبي</td><td>1</td><td>85.00</td><td>85.00</td></tr><tr><td>مشروب</td><td>2</td><td>15.00</td><td>30.00</td></tr></tbody></table>}
            {s.id==='totals'&&<div className="receipt-live-meta"><div>المجموع <b>115.00</b></div><div>الخصم <b>0.00</b></div><div className="receipt-live-grand">الإجمالي <b>115.00 ج.م</b></div></div>}
            {s.id==='payment'&&<div className="receipt-live-meta"><div>طريقة الدفع <b>كاش</b></div><div>المدفوع <b>115.00</b></div><div>الباقي <b>0.00</b></div></div>}
            {s.id==='footer'&&<div className="receipt-live-footer">شكراً لزيارتكم{customer.tax_number&&<div>الرقم الضريبي: {customer.tax_number}</div>}{customer.footer_lines.filter(Boolean).map((line,i)=><div key={i}>{line}</div>)}{customer.qr_enabled&&customer.qr_value&&<div>QR: {customer.qr_value}</div>}{customer.barcode_enabled&&customer.barcode_value&&<div>Barcode: {customer.barcode_value}</div>}</div>}
          </div>)}
        </div>
      </div>
      <div className="receipt-design-preview"><Eye size={16}/><div><b>{customer.place_name||'اسم المكان'} {customer.place_number&&' - '+customer.place_number}</b><span>{customer.branch_name}</span><span>{customer.address}</span><span>{customer.phone}</span><span>{customer.tax_number&&'الرقم الضريبي: '+customer.tax_number}</span>{customer.footer_lines.filter(Boolean).map((line,i)=><span key={i}>{line}</span>)}<small>{customer.qr_enabled?'QR مفعّل · ':''}{customer.barcode_enabled?'Barcode مفعّل':''}</small></div></div>
    </section>
    <section className="receipt-design-card">
      <div className="receipt-design-subhead"><div><h3>إدارة إيصالات الأقسام</h3><small>كل قسم له اسم ورقم وطابعة وعدد نسخ ونص أسفل الإيصال.</small></div>{canEdit&&<button onClick={addDepartment}><Plus size={15}/> إضافة قسم</button>}</div>
      {departments.map(d=><article className="receipt-design-department" key={d.id}>
        <div className="receipt-design-grid">
          <label>القسم<select disabled={!canEdit} value={d.id.startsWith('partition:')?d.id.slice(10):''} onChange={e=>{const p=partitions.find(x=>x.id===e.target.value);updateDepartment(d.id,'name',p?.name||d.name);updateDepartment(d.id,'id',p?'partition:'+p.id:d.id)}}><option value="">اسم مخصص</option>{partitions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><input disabled={!canEdit} value={d.name} onChange={e=>updateDepartment(d.id,'name',e.target.value)} placeholder="اسم القسم"/></label>
          <label>رقم القسم<input disabled={!canEdit} value={d.number} onChange={e=>updateDepartment(d.id,'number',e.target.value)}/></label>
          <label>الطابعة<select disabled={!canEdit} value={d.printer_id} onChange={e=>updateDepartment(d.id,'printer_id',e.target.value)}><option value="">اختر الطابعة</option>{printers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>عدد النسخ<input disabled={!canEdit} type="number" min="1" max="5" value={d.copies} onChange={e=>updateDepartment(d.id,'copies',e.target.value)}/></label>
          <label className="receipt-design-wide">جملة أسفل إيصال القسم<input disabled={!canEdit} value={d.footer} onChange={e=>updateDepartment(d.id,'footer',e.target.value)}/></label>
        </div>
        {canEdit&&<button className="receipt-design-delete" onClick={()=>setDepartments(old=>old.filter(x=>x.id!==d.id))}><Trash2 size={14}/> حذف القسم</button>}
      </article>)}
      {!departments.length&&<p className="receipt-design-empty">لسه مفيش إعدادات لأقسام الطباعة. أضف القسم وحدد الطابعة وعدد النسخ.</p>}
    </section>
  </section>
}
