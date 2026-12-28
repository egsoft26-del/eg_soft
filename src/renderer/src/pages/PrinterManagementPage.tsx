import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Plus, Pencil, Trash2, Printer, Wifi, RefreshCw, Power, X, TestTube2, CheckCircle2, AlertCircle, Armchair } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import DiningManagementPage from './DiningManagementPage'
import ReceiptDesignSettings from './ReceiptDesignSettings'
import { describeDbError, isUniqueViolation } from '../lib/dbErrors'
import { normalizeIntegerInput } from '../lib/numbers'
import { askConfirm } from '../lib/dialogs'

type PrinterType = 'cashier' | 'kitchen' | 'bar' | 'delivery' | 'other'
type PrinterRow = {
  id: string; restaurant_id: string; name: string; printer_type: PrinterType
  connection_type: 'network'; ip_address: string; port: number; paper_width: 58 | 80
  copies: number; is_active: boolean; notes: string | null
}
type Draft = { name: string; printer_type: PrinterType; ip_address: string; port: string; paper_width: '58' | '80'; copies: string; notes: string }
const blank = (): Draft => ({ name: '', printer_type: 'cashier', ip_address: '', port: '9100', paper_width: '80', copies: '1', notes: '' })
const typeLabels: Record<PrinterType,string> = { cashier: 'كاشير / فواتير', kitchen: 'المطبخ', bar: 'البار / المشروبات', delivery: 'الدليفري', other: 'أخرى' }

export default function PrinterManagementPage({ onBack, canOpen }: { onBack: () => void; canOpen: (permission: string) => boolean }) {
  const [activeTab, setActiveTab] = useState<'printers' | 'dining' | 'receipts'>('printers')
  const [rows,setRows] = useState<PrinterRow[]>([])
  const [restaurantId,setRestaurantId] = useState('')
  const [draft,setDraft] = useState<Draft>(blank())
  const [editing,setEditing] = useState<string|null>(null)
  const [formOpen,setFormOpen] = useState(false)
  const [busy,setBusy] = useState(false)
  const [testing,setTesting] = useState<string|null>(null)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const load = async () => {
    if (!supabase) { setError('إعدادات قاعدة البيانات غير مكتملة.'); return }
    setBusy(true); setError('')
    const rest = await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).maybeSingle()
    if (rest.error) setError(describeDbError(rest.error, 'تعذر تنفيذ العملية'))
    if (!rest.data?.id) { setError('لم يتم العثور على المطعم في قاعدة البيانات.'); setBusy(false); return }
    setRestaurantId(rest.data.id)
    const printers = await supabase.from('printers').select('id,restaurant_id,name,printer_type,connection_type,ip_address,port,paper_width,copies,is_active,notes').eq('restaurant_id', rest.data.id).order('name')
    if (printers.error) setError('تعذر تحميل الطابعات: ' + describeDbError(printers.error, 'تعذر تنفيذ العملية'))
    else setRows((printers.data || []) as PrinterRow[])
    setBusy(false)
  }
  useEffect(() => { void load() }, [])
  const openNew = () => { setEditing(null); setDraft(blank()); setFormOpen(true); setError(''); setNotice('') }
  const edit = (p: PrinterRow) => {
    setEditing(p.id); setDraft({ name:p.name, printer_type:p.printer_type, ip_address:p.ip_address, port:String(p.port), paper_width:String(p.paper_width) as '58'|'80', copies:String(p.copies), notes:p.notes || '' }); setFormOpen(true); setError('')
  }
  const close = () => { setFormOpen(false); setEditing(null); setDraft(blank()) }
  const update = (key: keyof Draft, value: string) => setDraft(d => ({...d,[key]:value}))
  // حارس حفظ: دبل كليك على الحفظ كان بيبعت الحفظ مرتين.
  const savingRef = useRef(false)
  const save = async () => {
    if (!supabase || !restaurantId || savingRef.current) return
    const port=Number(draft.port), copies=Number(draft.copies)
    if (!draft.name.trim() || !draft.ip_address.trim() || !Number.isInteger(port) || port<1 || port>65535 || !Number.isInteger(copies) || copies<1 || copies>5) { setError('راجع الاسم وعنوان IP والمنفذ وعدد النسخ.'); return }
    savingRef.current = true
    setBusy(true); setError(''); setNotice('')
    try {
      // الحفظ بيحدّث الطابعة الموجودة بدل ما يضيف واحدة جديدة لما تكون هي نفسها:
      // نفس الاسم، أو نفس العنوان والمنفذ. قبل كده الإضافة كانت بتخبط في القيد وترجع 409،
      // فالطابعة تتحفظش خالص ويبان للمستخدم إن الإعدادات مش بتتحفظ.
      // طابعة تانية بنفس الاستخدام واسم وعنوان مختلفين بتتضاف عادي (مطبخين، بارين...).
      const name = draft.name.trim(), ip = draft.ip_address.trim()
      const existing = editing ? null : rows.find(row => row.printer_type === draft.printer_type && (row.name.trim() === name || (row.ip_address === ip && Number(row.port) === port)))
      const payload={name:draft.name.trim(),printer_type:draft.printer_type,connection_type:'network',ip_address:draft.ip_address.trim(),port,paper_width:Number(draft.paper_width),copies,notes:draft.notes.trim()||null,updated_at:new Date().toISOString(),...(existing ? { is_active: true } : {})}
      const targetId = editing || existing?.id || ''
      const result = targetId
        ? await supabase.from('printers').update(payload).eq('id', targetId)
        : await supabase.from('printers').insert({...payload,restaurant_id:restaurantId})
      if (result.error) {
        setError(isUniqueViolation(result.error)
          ? 'فيه طابعة تانية بنفس الاسم أو بنفس العنوان والمنفذ. غيّر الاسم أو العنوان، أو عدّل الطابعة الموجودة من القائمة.'
          : 'تعذر حفظ الطابعة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
      } else {
        setNotice(editing ? 'تم تحديث إعدادات الطابعة' : existing ? 'كان فيه طابعة بنفس الاسم أو نفس العنوان، فاتحدّثت بدل ما تتضاف واحدة جديدة' : 'تمت إضافة الطابعة')
        close(); await load()
      }
    } finally {
      savingRef.current = false
      setBusy(false)
    }
  }
  const remove = async (p: PrinterRow) => {
    if(!supabase) return
    const [linked, linkedVariants] = await Promise.all([
      supabase.from('products').select('id').eq('printer_id', p.id).limit(1),
      supabase.from('product_variants').select('id').eq('printer_id', p.id).limit(1)
    ])
    if ((linked.data || []).length || (linkedVariants.data || []).length) { setError('مش ممكن تحذف the printer \"' + p.name + '» لأن فيه أصناف أو اختيارات مربوطة بيها. حوّلها لطابعة تانية الأول.'); return }
    if(!await askConfirm('حذف الطابعة «'+p.name+'»؟')) return
    const r=await supabase.from('printers').delete().eq('id',p.id)
    if(r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية')); else {setNotice('تم حذف الطابعة'); await load()}
  }
  const toggle = async (p: PrinterRow) => {
    if(!supabase) return
    const r=await supabase.from('printers').update({is_active:!p.is_active}).eq('id',p.id)
    if(r.error) setError(describeDbError(r.error, 'تعذر تنفيذ العملية')); else await load()
  }
  const testReceipt = async (p: PrinterRow) => {
    setTesting(p.id); setError(''); setNotice('')
    try {
      if (p.paper_width !== 80) throw new Error('الفاتورة التجريبية دي مخصصة لرول 80 مم. غيّر عرض الطابعة إلى 80 مم الأول.')
      if (!window.egsoft?.printReceipt) throw new Error('خاصية الطباعة الحرارية غير متاحة. حدّث التطبيق وأعد تشغيله.')
      const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
        @page{size:80mm auto;margin:0}
        *{box-sizing:border-box}
        html,body{margin:0;padding:0;width:576px;min-width:576px;max-width:576px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif}
        body{overflow:visible}
        .receipt{width:576px;padding:18px 28px 22px;overflow:visible;font-size:17px;line-height:1.5}
        .center{text-align:center}.title{font-size:24px;font-weight:bold}.sub{font-size:14px}
        .line{border-top:2px dashed #000;margin:12px 0}
        .meta{display:grid;grid-template-columns:1fr auto;gap:8px;margin:5px 0}
        .label{min-width:0;overflow-wrap:anywhere}.value{direction:ltr;unicode-bidi:isolate;white-space:nowrap;font-variant-numeric:tabular-nums}
        table{width:100%;border-collapse:collapse;table-layout:fixed}
        th,td{padding:5px 2px;border-bottom:1px solid #777;vertical-align:top}
        th{font-size:14px}th:nth-child(1){width:250px}th:nth-child(2){width:55px}th:nth-child(3){width:90px}th:nth-child(4){width:95px}
        td:nth-child(n+2){direction:ltr;unicode-bidi:isolate;text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
        .item{min-width:0;overflow-wrap:anywhere;font-weight:bold}.note{font-size:12px;font-weight:normal;padding-right:8px}
        .totals{border:2px solid #000;padding:10px;margin-top:12px}.grand{font-size:23px;font-weight:bold;border-top:2px solid #000;padding-top:8px;margin-top:8px}
        .qr{width:110px;height:110px;border:2px solid #000;margin:12px auto}
      </style></head><body><main class="receipt">
        <header class="center"><div class="title">مطعم النموذج</div><div>فرع المهندسين</div><div class="sub">15 شارع النيل - الجيزة</div><div class="sub">ت: 0101 234 5678</div></header>
        <div class="line"></div>
        <div class="meta"><span class="label">نوع الطلب</span><b class="value">صالة</b></div>
        <div class="meta"><span class="label">الطاولة</span><b class="value">7</b></div>
        <div class="meta"><span class="label">رقم الطلب</span><b class="value">1042</b></div>
        <div class="meta"><span class="label">التاريخ</span><b class="value">22/12/2026</b></div>
        <div class="meta"><span class="label">الوقت</span><b class="value">14:35</b></div>
        <div class="meta"><span class="label">الكاشير</span><b>محمود</b></div>
        <div class="line"></div>
        <table><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر</th><th>الإجمالي</th></tr></thead><tbody>
          <tr><td class="item">شوربة عدس<div class="note">ملاحظة: بدون إضافات</div></td><td>1</td><td>45.00</td><td>45.00</td></tr>
          <tr><td class="item">حمام محشي</td><td>2</td><td>190.00</td><td>380.00</td></tr>
          <tr><td class="item">مشاوي مشكلة</td><td>1</td><td>320.00</td><td>320.00</td></tr>
          <tr><td class="item">أرز بالشعرية</td><td>2</td><td>35.00</td><td>70.00</td></tr>
          <tr><td class="item">سلطة بلدي</td><td>1</td><td>40.00</td><td>40.00</td></tr>
          <tr><td class="item">بيبسي</td><td>3</td><td>20.00</td><td>60.00</td></tr>
          <tr><td class="item">أم علي</td><td>2</td><td>55.00</td><td>110.00</td></tr>
        </tbody></table>
        <section class="totals">
          <div class="meta"><span class="label">المجموع</span><b class="value">1,025.00</b></div>
          <div class="meta"><span class="label">الخصم</span><b class="value">25.00</b></div>
          <div class="meta"><span class="label">Service</span><b class="value">100.00</b></div>
          <div class="meta"><span class="label">ضريبة القيمة المضافة</span><b class="value">154.00</b></div>
          <div class="meta grand"><span class="label">الإجمالي</span><b class="value">1,254.00</b></div>
        </section>
        <div class="line"></div>
        <div class="meta"><span class="label">طريقة الدفع</span><b>كاش</b></div>
        <div class="meta"><span class="label">المدفوع</span><b class="value">1,300.00</b></div>
        <div class="meta"><span class="label">الباقي</span><b class="value">46.00</b></div>
        <div class="line"></div><footer class="center">شكراً لزيارتكم<div class="sub">الرقم الضريبي: —</div><div class="qr"></div></footer>
      </main></body></html>`
      const result=await window.egsoft.printReceipt({html,ipAddress:p.ip_address,port:p.port,paperWidth:p.paper_width,copies:p.copies})
      if(!result.ok) throw new Error(result.message || 'تعذر إرسال الفاتورة التجريبية')
      setNotice('اتبعتت الفاتورة التجريبية لـ '+p.name+'. راجع نافذة المحاكي.')
    } catch(e) { setError(e instanceof Error ? e.message : 'تعذر إرسال الفاتورة التجريبية') }
    finally { setTesting(null) }
  }

  const test = async (p: PrinterRow) => {
    setTesting(p.id); setError(''); setNotice('')
    try {
      if(!window.egsoft?.testPrinter) throw new Error('خاصية اختبار الطابعة غير متاحة. حدّث التطبيق وأعد تشغيله.')
      const result=await window.egsoft.testPrinter({ipAddress:p.ip_address,port:p.port,paperWidth:p.paper_width})
      if(!result.ok) throw new Error(result.message || 'تعذر الاتصال بالطابعة')
      setNotice('اتبعتت ورقة اختبار لـ '+p.name+'. راجع الطابعة.')
    } catch(e) { setError(e instanceof Error ? e.message : 'تعذر اختبار الطابعة') }
    finally { setTesting(null) }
  }

  return <div className="printer-page" dir="rtl">
    <header className="printer-header">
      <button className="printer-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>إدارة الطابعات والطاولات</h1><p>إعداد طابعات المطعم وتنظيم الصالات والمناطق والطاولات</p></div>
      <button className="printer-refresh" onClick={()=>void load()} disabled={busy}><RefreshCw size={16}/> تحديث</button>
    </header>
    <div className="printer-section-tabs">
      <button className={activeTab === 'printers' ? 'active' : ''} onClick={() => setActiveTab('printers')}><Printer size={16}/> إدارة الطابعات</button>
      <button className={activeTab === 'dining' ? 'active' : ''} onClick={() => setActiveTab('dining')}><Armchair size={16}/> إدارة الصالات والطاولات</button>
      <button className={activeTab === 'receipts' ? 'active' : ''} onClick={() => setActiveTab('receipts')}><Printer size={16}/> تصميم الإيصالات</button>
    </div>
    {activeTab === 'dining' ? <DiningManagementPage canOpen={canOpen} /> : activeTab === 'receipts' ? <ReceiptDesignSettings canOpen={canOpen} /> : <>
    {!isSupabaseConfigured && <div className="printer-alert">قاعدة البيانات غير متصلة. تأكد من ملف .env.</div>}
    {error && <div className="printer-alert"><AlertCircle size={16}/>{error}</div>}
    {notice && <div className="printer-notice"><CheckCircle2 size={16}/>{notice}</div>}
    <section className="printer-guide">
      <div className="printer-guide-icon"><Wifi size={25}/></div>
      <div><b>إزاي توصل طابعة الكاشير؟</b><p>وصل الطابعة بالراوتر بكابل LAN، وخلي جهاز الكمبيوتر والطابعة على نفس الشبكة. هات عنوان IP من ورقة إعدادات الطابعة أو من إعدادات الراوتر، واكتبه هنا. المنفذ الشائع لطابعات الإيصال الشبكية هو 9100.</p></div>
    </section>
    <div className="printer-toolbar"><div><h2>الطابعات المسجلة</h2><small>{rows.length} طابعة</small></div><button className="printer-add" onClick={openNew}><Plus size={17}/> إضافة طابعة</button></div>
    {formOpen && <section className="printer-form">
      <div className="printer-form-title"><div><h2>{editing?'تعديل إعدادات الطابعة':'إضافة طابعة شبكة'}</h2><p>البيانات دي بتحدد الكمبيوتر هيوصل للطابعة فين وإزاي</p></div><button onClick={close}><X size={18}/></button></div>
      <div className="printer-form-grid">
        <label>اسم الطابعة *<input value={draft.name} onChange={e=>update('name',e.target.value)} placeholder="مثال: طابعة الكاشير الرئيسية"/></label>
        <label>استخدام الطابعة<select value={draft.printer_type} onChange={e=>update('printer_type',e.target.value)}>{Object.entries(typeLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>عنوان IP للطابعة *<input dir="ltr" value={draft.ip_address} onChange={e=>update('ip_address',e.target.value)} placeholder="192.168.1.150"/></label>
        <label>Port / منفذ RAW *<input dir="ltr" type="text" inputMode="numeric" value={draft.port} onChange={e=>update('port',normalizeIntegerInput(e.target.value))}/><small>الافتراضي 9100 لطباعة ESC/POS المباشرة؛ تأكد من دليل موديل الطابعة.</small></label>
        <label>عرض الورق<select value={draft.paper_width} onChange={e=>update('paper_width',e.target.value)}><option value="80">80 مم (عريض)</option><option value="58">58 مم (صغير)</option></select></label>
        <label>عدد النسخ<input type="text" inputMode="numeric" value={draft.copies} onChange={e=>update('copies',normalizeIntegerInput(e.target.value))}/></label>
        <label className="printer-notes">ملاحظات (اختياري)<input value={draft.notes} onChange={e=>update('notes',e.target.value)} placeholder="مكان الطابعة أو اسم القسم"/></label>
      </div>
      <div className="printer-form-actions"><button className="printer-cancel" onClick={close}>إلغاء</button><button className="printer-save" onClick={()=>void save()} disabled={busy || !canOpen('printers.manage')}>{busy?'جاري الحفظ...':'حفظ الطابعة'}</button></div>
    </section>}
    {rows.length ? <div className="printer-list">{rows.map(p=><article className="printer-card" key={p.id}>
      <div className="printer-card-icon"><Printer size={23}/></div>
      <div className="printer-card-main"><div className="printer-card-name"><b>{p.name}</b><span className={p.is_active?'printer-status on':'printer-status off'}>{p.is_active?'مفعلة':'متوقفة'}</span></div><p>{typeLabels[p.printer_type]} · {p.paper_width} مم · {p.copies} نسخة</p><div className="printer-endpoint" dir="ltr"><Wifi size={13}/>{p.ip_address}:{p.port}</div>{p.notes&&<small>{p.notes}</small>}</div>
      <div className="printer-card-actions"><button className="printer-test" onClick={()=>void test(p)} disabled={testing===p.id}><TestTube2 size={15}/>{testing===p.id?'جاري الاختبار':'اختبار الطباعة'}</button><button className="printer-test" onClick={()=>void testReceipt(p)} disabled={testing===p.id}><Printer size={15}/>فاتورة تجريبية 80 مم</button><button title="تعديل" onClick={()=>edit(p)} disabled={!canOpen('printers.manage')}><Pencil size={15}/></button><button title={p.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggle(p)} disabled={!canOpen('printers.manage')}><Power size={15}/></button><button title="حذف" onClick={()=>void remove(p)} disabled={!canOpen('printers.manage')}><Trash2 size={15}/></button></div>
    </article>)}</div> : <div className="printer-empty"><Printer size={35}/><b>لسه مفيش طابعات متسجلة</b><p>اضغط «إضافة طابعة» وسجل عنوان IP الموجود على نفس شبكة الكمبيوتر.</p></div>}
    <div className="printer-footnote">ملحوظة: اختبار الطباعة بيرسل ورقة تجريبية نصية للطابعة. لازم الطابعة تكون داعمة للطباعة الشبكية المباشرة ESC/POS على المنفذ المحدد؛ بعض الموديلات بتحتاج إعداد مختلف.</div>
    </>}
  </div>
}