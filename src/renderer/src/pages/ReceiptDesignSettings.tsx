import { useEffect, useRef, useState } from 'react'
import { formatDateValue } from '../lib/businessDay'
import { CheckCircle2, Save, Plus, Trash2, Eye, Loader2, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { qrSvg } from '../lib/qr'
import { barcodeSvg } from '../lib/barcode'
import { normalizeIntegerInput } from '../lib/numbers'
import { readSyncConfig, refreshComplaintLink } from '../lib/branchSync'
import { buildCustomerReceiptHtml, type SocialAccount } from './receiptHtml'

type Department = { id: string; name: string; number: string; printer_id: string; copies: string; footer: string }
type LayoutSection = { id: string; label: string; enabled: boolean; font_size: number; align: 'right' | 'center' | 'left'; bold: boolean }
// كود QR على الفاتورة بقى صفحة الشكوى بتاعة الفرع، مش محتوى حر بيكتبه المستخدم:
// الرابط بييجي من لوحة المالك، والتوكن بتاع الفرع هو اللي بيتحط في الكود.
// حسابات التواصل بتطبع أسماء بس تحت الكود، بالترتيب اللي المستخدم بيكتبه.
type Customer = { layout_sections: LayoutSection[]; place_number: string; place_name: string; branch_name: string; address: string; phone: string; tax_number: string; footer_lines: string[]; complaint_qr_enabled: boolean; social_accounts: SocialAccount[]; barcode_enabled: boolean; barcode_value: string; footer_rotation_index?: number; qr_enabled?: boolean; qr_value?: string }
const defaultLayout: LayoutSection[] = [
  {id:'header',label:'بيانات المطعم',enabled:true,font_size:14,align:'center',bold:true},
  {id:'order',label:'بيانات الطلب والعميل',enabled:true,font_size:12,align:'right',bold:false},
  {id:'items',label:'جدول الأصناف',enabled:true,font_size:12,align:'right',bold:false},
  {id:'totals',label:'الإجماليات',enabled:true,font_size:13,align:'right',bold:false},
  {id:'payment',label:'بيانات الدفع',enabled:true,font_size:12,align:'right',bold:false},
  {id:'footer',label:'التذييل والأكواد',enabled:true,font_size:12,align:'center',bold:false},
]
const emptyCustomer: Customer = { layout_sections: defaultLayout, place_number:'',place_name:'',branch_name:'',address:'',phone:'',tax_number:'',footer_lines:['شكراً لزيارتكم'],complaint_qr_enabled:true,social_accounts:[],barcode_enabled:false,barcode_value:'' }
// أقصى وقت الشاشة تستناه للتحميل الأول قبل ما تعلن إنها فشلت وتعرض إعادة المحاولة.
const LOAD_TIMEOUT_MS = 15000

export default function ReceiptDesignSettings({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [restaurantId,setRestaurantId]=useState('')
  const [customer,setCustomer]=useState<Customer>(emptyCustomer)
  const [departments,setDepartments]=useState<Department[]>([])
  const [printers,setPrinters]=useState<{id:string;name:string}[]>([])
  const [partitions,setPartitions]=useState<{id:string;name:string}[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  // التحميل الأول: الشاشة ما تفضلش فاضية من غير ما تقول إنها بتستنى، وما تفضلش مستنية للأبد.
  const [loading,setLoading]=useState(true)
  const [loadFailed,setLoadFailed]=useState(false)
  const [reloadToken,setReloadToken]=useState(0)
  // رابط الشكوى اللي بيتطبع في الكود: بيتقرا من إعدادات الجهاز، ولو لسه ما وصلش بنسأل اللوحة مرة.
  const [complaintUrl,setComplaintUrl]=useState(()=>readSyncConfig().complaintUrl)
  useEffect(()=>{
    if(complaintUrl)return
    let alive=true
    void refreshComplaintLink().then(url=>{ if(alive&&url)setComplaintUrl(url) })
    return ()=>{ alive=false }
  },[complaintUrl])
  // اللي المستخدم كتبه بنفسه قبل ما البيانات توصل ما ينفعش يتشال لما الرد المتأخر يوصل.
  const editedRef=useRef<Set<string>>(new Set())
  useEffect(()=>{
    let alive=true
    setLoading(true); setLoadFailed(false)
    // سقف انتظار للتحميل: لو البيانات ما وصلتش في الوقت ده، الشاشة تقول إنها فشلت وتسمح بإعادة المحاولة
    // بدل ما تفضل فاضية ومحدش يعرف هي بتستنى ولا واقفة.
    const watchdog=window.setTimeout(()=>{ if(alive){ setLoading(false); setLoadFailed(true) } }, LOAD_TIMEOUT_MS)
    const finish=()=>{ if(alive){ window.clearTimeout(watchdog); setLoading(false); setLoadFailed(false) } }
    void (async()=>{
      try{
        if(!supabase){setError('قاعدة البيانات غير متصلة');return}
        const rest=await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).maybeSingle()
        if(!alive)return
        if(rest.error||!rest.data){setError(describeDbError(rest.error, 'بيانات المطعم غير متاحة'));return}
        setRestaurantId(rest.data.id)
        const [saved,ps,parts]=await Promise.all([
          supabase.from('receipt_print_settings').select('customer_settings,department_settings').eq('restaurant_id',rest.data.id).maybeSingle(),
          supabase.from('printers').select('id,name').eq('restaurant_id',rest.data.id).eq('is_active',true).order('name'),
          supabase.from('menu_partitions').select('id,name').eq('restaurant_id',rest.data.id).eq('is_active',true).order('sort_order')
        ])
        if(!alive)return
        if(saved.error)setError(describeDbError(saved.error, 'تعذر تنفيذ العملية'))
        if(saved.data){
          const raw=(saved.data.customer_settings||{}) as Partial<Customer>
          setCustomer(old=>{
            const merged:Customer={...emptyCustomer,...raw,layout_sections:Array.isArray(raw.layout_sections)?raw.layout_sections:defaultLayout,footer_lines:Array.isArray(raw.footer_lines)?raw.footer_lines:emptyCustomer.footer_lines}
            // خانة المستخدم كتب فيها بنفسه قبل ما الرد يوصل بتفضل زي ما هو، مهما اتأخر الرد.
            const kept:Record<string,unknown>={}
            for(const key of editedRef.current) kept[key]=(old as unknown as Record<string,unknown>)[key]
            return {...merged,...kept} as Customer
          })
          if(!editedRef.current.has('departments')) setDepartments(Array.isArray(saved.data.department_settings)?saved.data.department_settings as Department[]:[])
        }
        if(ps.error)setError(describeDbError(ps.error, 'تعذر تنفيذ العملية'));else setPrinters(ps.data||[])
        if(parts.error)setError(describeDbError(parts.error, 'تعذر تنفيذ العملية'));else setPartitions(parts.data||[])
      } finally { finish() }
    })()
    return ()=>{ alive=false; window.clearTimeout(watchdog) }
  },[reloadToken])
  const markEdited=(key:keyof Customer|'departments')=>editedRef.current.add(String(key))
  const setField=(key:keyof Customer,value:string|boolean)=>{markEdited(key);setCustomer(old=>({...old,[key]:value}))}
  // الجملة اللي الفاتورة الجاية هتطبعها: واحدة بس بالترتيب، والموضع محفوظ مع إعدادات الطباعة.
  const footerLines = customer.footer_lines.filter(Boolean)
  const nextFooterIndex = footerLines.length ? Math.min(Math.max(Number(customer.footer_rotation_index) || 0, 0), footerLines.length - 1) : 0
  const nextFooterLine = footerLines.length ? footerLines[nextFooterIndex] : ''
  const save=async()=>{
    if(!supabase||!restaurantId)return
    setBusy(true);setError('');setMessage('')
    const result=await supabase.from('receipt_print_settings').upsert({restaurant_id:restaurantId,customer_settings:customer,department_settings:departments,updated_at:new Date().toISOString()},{onConflict:'restaurant_id'})
    if(result.error)setError('تعذر حفظ إعدادات الإيصالات: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else setMessage('تم حفظ إعدادات الإيصالات بنجاح')
    setBusy(false)
  }
  const moveLayout=(from:number,to:number)=>{markEdited('layout_sections');setCustomer(old=>{const next=[...old.layout_sections];if(to<0||to>=next.length)return old;const [item]=next.splice(from,1);next.splice(to,0,item);return {...old,layout_sections:next}})}
  const updateLayout=(id:string,patch:Partial<LayoutSection>)=>{markEdited('layout_sections');setCustomer(old=>({...old,layout_sections:old.layout_sections.map(s=>s.id===id?{...s,...patch}:s)}))}
  const [draggedSection,setDraggedSection]=useState<number|null>(null)
  const [testPrinting,setTestPrinting]=useState(false)
  const testPrint=async()=>{
    if(!supabase)return
    setTestPrinting(true);setError('');setMessage('')
    try{
      const printer=await supabase.from('printers').select('ip_address,port,paper_width,copies').eq('restaurant_id',restaurantId).eq('printer_type','cashier').eq('is_active',true).order('updated_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle()
      if(printer.error||!printer.data)throw new Error(printer.error?describeDbError(printer.error,'لا توجد طابعة كاشير مفعلة'):'لا توجد طابعة كاشير مفعلة')
      // الفاتورة التجريبية بتتبني بنفس الكود اللي بيبني فاتورة العميل،
      // فالمعاينة والطباعة التجريبية ما يختلفوش عن اللي بيطلع للعميل فعلاً.
      const html=buildCustomerReceiptHtml({
        paperWidth:Number(printer.data.paper_width),
        settings:customer,
        restaurantName:customer.place_name||'اسم المطعم',
        branch:{name:customer.branch_name,address:customer.address,phone:customer.phone},
        order:{invoice_number:'TEST-001',order_number:'1024',order_type:'dine_in',created_at:new Date().toISOString(),subtotal:115,delivery_fee:0,wifi_amount:0,service_amount:0,tax_amount:0,discount:0,total:115,paid_amount:115},
        items:[
          {product_name:'فطيرة كرسبي',variant_name:null,quantity:1,unit_price:85,line_total:85,notes:null},
          {product_name:'مشروب',variant_name:null,quantity:2,unit_price:15,line_total:30,notes:null},
        ],
        paymentMethods:['كاش'],
        cashierName:'الكاشير',
        complaintUrl,
        footerLine:nextFooterLine,
      })
      const result=await window.egsoft.printReceipt({html,ipAddress:printer.data.ip_address,port:printer.data.port,paperWidth:Number(printer.data.paper_width),copies:1})
      if(!result.ok)throw new Error(result.message)
      setMessage('تم إرسال الفاتورة التجريبية للطابعة بنجاح')
    }catch(err){setError(err instanceof Error?err.message:'تعذرت طباعة الفاتورة التجريبية')}
    finally{setTestPrinting(false)}
  }
  const addDepartment=()=>{markEdited('departments');setDepartments(old=>[...old,{id:crypto.randomUUID(),name:'قسم جديد',number:'',printer_id:'',copies:'1',footer:''}])}
  const updateDepartment=(id:string,key:keyof Department,value:string)=>{markEdited('departments');setDepartments(old=>old.map(d=>d.id===id?{...d,[key]:value}:d))}
  const retryLoad=()=>{setError('');setLoadFailed(false);setReloadToken(token=>token+1)}
  return <section className="receipt-design-page" dir="rtl">
    <header className="receipt-design-heading"><div><h2>إدارة تصميم الإيصالات</h2><p>إعداد بيانات إيصال العميل وإيصالات أقسام التشغيل.</p></div><button onClick={()=>void save()} disabled={busy || loading || !canOpen('printers.manage')}><Save size={16}/>{busy?'جاري الحفظ...':'حفظ الإعدادات'}</button></header>
    {loading&&<div className="receipt-design-message loading" role="status"><Loader2 size={15}/>جارٍ تحميل إعدادات الإيصالات من قاعدة البيانات...</div>}
    {loadFailed&&<div className="receipt-design-message error" role="alert">تعذر تحميل إعدادات الإيصالات في الوقت المتوقع. تقدر تكتب عادي وإعادة المحاولة لما تحب.<button type="button" className="receipt-design-retry" onClick={retryLoad}><RefreshCw size={13}/>إعادة المحاولة</button></div>}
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
        <label><input type="checkbox" checked={customer.complaint_qr_enabled} onChange={e=>setField('complaint_qr_enabled',e.target.checked)}/> كود QR للشكاوى على الفاتورة</label>
        <div className="receipt-design-link">
          <b>رابط صفحة الشكوى</b>
          <code dir="ltr">{complaintUrl || 'لسه ما وصلش من موقع المالك'}</code>
          <small>{complaintUrl ? 'ده اللي بيتحول لكود QR. العميل بيمسحه بموبايله ويفتح صفحة الشكوى باسم المكان.' : 'الرابط بيتجاب لوحده أول ما الفرع يرفع على الموقع. لحدها الفاتورة بتطبع من غير كود.'}</small>
        </div>
        <label><input type="checkbox" checked={customer.barcode_enabled} onChange={e=>setField('barcode_enabled',e.target.checked)}/> تفعيل Barcode</label>
        <input value={customer.barcode_value} onChange={e=>setField('barcode_value',e.target.value)} placeholder="القيمة المراد ترميزها" disabled={!customer.barcode_enabled}/>
      </div>
      <div className="receipt-design-subhead"><div><b>حسابات التواصل على الفاتورة</b><small>اسم الحساب والمنصة بس، من غير روابط: «فيسبوك: Arkan Egypt». بتطبع تحت الكود بالترتيب اللي مكتوب هنا، وكود QR واحد بس على الفاتورة عشان ورق 58 مم يفضل مقروء.</small></div><button type="button" onClick={()=>{markEdited('social_accounts');setCustomer(old=>({...old,social_accounts:[...old.social_accounts,{platform:'فيسبوك',name:''}]}))}}><Plus size={14}/> إضافة حساب</button></div>
      {customer.social_accounts.length ? customer.social_accounts.map((row,index)=>(
        <div className="receipt-design-social" key={index}>
          <input value={row.platform} onChange={e=>{markEdited('social_accounts');setCustomer(old=>({...old,social_accounts:old.social_accounts.map((v,i)=>i===index?{...v,platform:e.target.value}:v)}))}} placeholder="المنصة، مثال: فيسبوك" list="egsoft-social-platforms"/>
          <input value={row.name} onChange={e=>{markEdited('social_accounts');setCustomer(old=>({...old,social_accounts:old.social_accounts.map((v,i)=>i===index?{...v,name:e.target.value}:v)}))}} placeholder="اسم الحساب، مثال: Arkan Egypt"/>
          <button type="button" title="حذف" onClick={()=>{markEdited('social_accounts');setCustomer(old=>({...old,social_accounts:old.social_accounts.filter((_,i)=>i!==index)}))}}><Trash2 size={15}/></button>
        </div>
      )) : <p className="receipt-design-hint">مفيش حسابات. اللي تضيفه هنا بيطبع تحت الكود باسمه ومنصته.</p>}
      <datalist id="egsoft-social-platforms"><option value="فيسبوك"/><option value="تليجرام"/><option value="إنستجرام"/><option value="تيك توك"/><option value="واتساب"/><option value="الموقع"/></datalist>
      <div className="receipt-design-subhead"><b>الجمل أسفل إيصال العميل</b><button onClick={()=>{markEdited('footer_lines');setCustomer(old=>({...old,footer_lines:[...old.footer_lines,'']}))}}><Plus size={14}/> إضافة جملة</button></div>
      <p className="receipt-design-hint">{footerLines.length > 1 ? `الفاتورة الجاية هتطبع: «${nextFooterLine}» (الجملة ${nextFooterIndex + 1} من ${footerLines.length})، وبعدها اللي بعدها بالترتيب، وبعد آخر جملة يرجع للأولى.` : footerLines.length === 1 ? 'جملة واحدة محفوظة، فهي اللي بتطبع على كل فاتورة.' : 'لسه مفيش جمل محفوظة.'}</p>
      {customer.footer_lines.map((line,index)=><div className="receipt-design-footer-line" key={index}><input value={line} onChange={e=>{markEdited('footer_lines');setCustomer(old=>({...old,footer_lines:old.footer_lines.map((v,i)=>i===index?e.target.value:v)}))}} placeholder="اكتب الجملة التي تظهر أسفل الفاتورة"/><button onClick={()=>{markEdited('footer_lines');setCustomer(old=>({...old,footer_lines:old.footer_lines.filter((_,i)=>i!==index)}))}} title="حذف"><Trash2 size={15}/></button></div>)}
      <div className="receipt-layout-editor">
        <div className="receipt-design-subhead"><div><b>مصمم ترتيب الفاتورة</b><small>اسحب الأقسام بالماوس لتغيير ترتيب ظهورها في الطباعة.</small></div></div>
        {customer.layout_sections.map((section,index)=><div className={"receipt-layout-row "+(draggedSection===index?"dragging":"")} key={section.id} draggable onDragStart={()=>setDraggedSection(index)} onDragOver={e=>e.preventDefault()} onDrop={()=>{if(draggedSection!==null)moveLayout(draggedSection,index);setDraggedSection(null)}} onDragEnd={()=>setDraggedSection(null)}>
          <span className="receipt-layout-grip" title="اسحب لتغيير الترتيب">⠿</span><b>{section.label}</b>
          <label className="receipt-layout-toggle"><input type="checkbox" checked={section.enabled} onChange={e=>updateLayout(section.id,{enabled:e.target.checked})}/> ظاهر</label>
          <label>حجم الخط <input type="text" inputMode="numeric" value={section.font_size} onChange={e=>updateLayout(section.id,{font_size:Math.max(8,Math.min(24,Number(normalizeIntegerInput(e.target.value))||8))})}/></label>
          <label>المحاذاة <select value={section.align} onChange={e=>updateLayout(section.id,{align:e.target.value as LayoutSection["align"]})}><option value="right">يمين</option><option value="center">وسط</option><option value="left">شمال</option></select></label>
          <label className="receipt-layout-toggle"><input type="checkbox" checked={section.bold} onChange={e=>updateLayout(section.id,{bold:e.target.checked})}/> عريض</label>
          <button type="button" disabled={index===0} onClick={()=>moveLayout(index,index-1)} title="تحريك لأعلى">↑</button><button type="button" disabled={index===customer.layout_sections.length-1} onClick={()=>moveLayout(index,index+1)} title="تحريك لأسفل">↓</button>
        </div>)}
      </div>
      <div className="receipt-live-preview-wrap">
        <div className="receipt-design-subhead"><div><b>معاينة شكل الفاتورة</b><small>المعاينة بتتحدث تلقائيًا مع أي تغيير في التصميم.</small></div><button type="button" onClick={()=>void testPrint()} disabled={testPrinting||!restaurantId}><Eye size={14}/>{testPrinting?'جاري إرسال الطباعة...':'طباعة تجريبية'}</button></div>
        <div className="receipt-live-paper" dir="rtl">
          {customer.layout_sections.filter(s=>s.enabled).map(s=><div key={s.id} style={{fontSize:s.font_size,textAlign:s.align,fontWeight:s.bold?'bold':'normal'}}>
            {s.id==='header'&&<div><b>{customer.place_name||'اسم المطعم'}</b>{customer.place_number&&<div>{customer.place_number}</div>}{customer.branch_name&&<div>{customer.branch_name}</div>}{customer.address&&<div>{customer.address}</div>}{customer.phone&&<div>{customer.phone}</div>}{customer.tax_number&&<div>الرقم الضريبي: {customer.tax_number}</div>}</div>}
            {s.id==='order'&&<div className="receipt-live-meta"><div>نوع الطلب <b>صالة</b></div><div>رقم الفاتورة <b>TEST-001</b></div><div>التاريخ <b>{formatDateValue(new Date())}</b></div><div>الوقت <b>{new Date().toLocaleTimeString('ar-EG')}</b></div></div>}
            {s.id==='items'&&<table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody><tr><td>فطيرة كرسبي</td><td>1</td><td>85.00</td><td>85.00</td></tr><tr><td>مشروب</td><td>2</td><td>15.00</td><td>30.00</td></tr></tbody></table>}
            {s.id==='totals'&&<div className="receipt-live-meta"><div>المجموع <b>115.00</b></div><div>الخصم <b>0.00</b></div><div className="receipt-live-grand">الإجمالي <b>115.00 ج.م</b></div></div>}
            {s.id==='payment'&&<div className="receipt-live-meta"><div>طريقة الدفع <b>كاش</b></div><div>المدفوع <b>115.00</b></div><div>الباقي <b>0.00</b></div></div>}
            {s.id==='footer'&&<div className="receipt-live-footer">شكراً لزيارتكم{nextFooterLine&&<div>{nextFooterLine}</div>}{customer.complaint_qr_enabled&&complaintUrl?<div className="receipt-live-qr" dangerouslySetInnerHTML={{__html: qrSvg(complaintUrl, 72) || complaintUrl}}/>:customer.qr_enabled&&customer.qr_value?<div className="receipt-live-qr" dangerouslySetInnerHTML={{__html: qrSvg(customer.qr_value, 72) || customer.qr_value}}/>:null}{customer.social_accounts.filter(row=>row.name.trim()).map((row,index)=><div key={index}>{row.platform.trim()?row.platform.trim()+': ':''}{row.name}</div>)}{customer.barcode_enabled&&customer.barcode_value&&<div className="receipt-live-barcode" dangerouslySetInnerHTML={{__html: barcodeSvg(customer.barcode_value, 250, 30) || customer.barcode_value}}/>}</div>}
          </div>)}
        </div>
      </div>
      <div className="receipt-design-preview"><Eye size={16}/><div><b>{customer.place_name||'اسم المكان'} {customer.place_number&&' - '+customer.place_number}</b><span>{customer.branch_name}</span><span>{customer.address}</span><span>{customer.phone}</span><span>{customer.tax_number&&'الرقم الضريبي: '+customer.tax_number}</span>{customer.footer_lines.filter(Boolean).map((line,i)=><span key={i}>{line}</span>)}<small>{customer.complaint_qr_enabled?'QR الشكاوى مفعّل · ':''}{customer.social_accounts.length?`${customer.social_accounts.length} حساب تواصل · `:''}{customer.barcode_enabled?'Barcode مفعّل':''}</small></div></div>
    </section>
    <section className="receipt-design-card">
      <div className="receipt-design-subhead"><div><h3>إدارة إيصالات الأقسام</h3><small>كل قسم له اسم ورقم وطابعة وعدد نسخ ونص أسفل الإيصال.</small></div><button onClick={addDepartment}><Plus size={15}/> إضافة قسم</button></div>
      {departments.map(d=><article className="receipt-design-department" key={d.id}>
        <div className="receipt-design-grid">
          <label>القسم<select value={d.id.startsWith('partition:')?d.id.slice(10):''} onChange={e=>{const p=partitions.find(x=>x.id===e.target.value);updateDepartment(d.id,'name',p?.name||d.name);updateDepartment(d.id,'id',p?'partition:'+p.id:d.id)}}><option value="">اسم مخصص</option>{partitions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><input value={d.name} onChange={e=>updateDepartment(d.id,'name',e.target.value)} placeholder="اسم القسم"/></label>
          <label>رقم القسم<input value={d.number} onChange={e=>updateDepartment(d.id,'number',e.target.value)}/></label>
          <label>الطابعة<select value={d.printer_id} onChange={e=>updateDepartment(d.id,'printer_id',e.target.value)}><option value="">اختر الطابعة</option>{printers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>عدد النسخ<input type="text" inputMode="numeric" value={d.copies} onChange={e=>updateDepartment(d.id,'copies',normalizeIntegerInput(e.target.value))}/></label>
          <label className="receipt-design-wide">جملة أسفل إيصال القسم<input value={d.footer} onChange={e=>updateDepartment(d.id,'footer',e.target.value)}/></label>
        </div>
        <button className="receipt-design-delete" onClick={()=>setDepartments(old=>old.filter(x=>x.id!==d.id))}><Trash2 size={14}/> حذف القسم</button>
      </article>)}
      {!departments.length&&<p className="receipt-design-empty">لسه مفيش إعدادات لأقسام الطباعة. أضف القسم وحدد الطابعة وعدد النسخ.</p>}
    </section>
  </section>
}
