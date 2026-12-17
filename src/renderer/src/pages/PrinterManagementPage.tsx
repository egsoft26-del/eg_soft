import { useEffect, useState } from 'react'
import { ArrowRight, Plus, Pencil, Trash2, Printer, Wifi, RefreshCw, Power, X, TestTube2, CheckCircle2, AlertCircle, Armchair } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import DiningManagementPage from './DiningManagementPage'

type PrinterType = 'cashier' | 'kitchen' | 'bar' | 'delivery' | 'other'
type PrinterRow = {
  id: string; restaurant_id: string; name: string; printer_type: PrinterType
  connection_type: 'network'; ip_address: string; port: number; paper_width: 58 | 80
  copies: number; is_active: boolean; notes: string | null
}
type Draft = { name: string; printer_type: PrinterType; ip_address: string; port: string; paper_width: '58' | '80'; copies: string; notes: string }
const blank = (): Draft => ({ name: '', printer_type: 'cashier', ip_address: '', port: '9100', paper_width: '80', copies: '1', notes: '' })
const typeLabels: Record<PrinterType,string> = { cashier: 'كاشير / فواتير', kitchen: 'المطبخ', bar: 'البار / المشروبات', delivery: 'الدليفري', other: 'أخرى' }

export default function PrinterManagementPage({ onBack }: { onBack: () => void }) {
  const [activeTab, setActiveTab] = useState<'printers' | 'dining'>('printers')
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
    const rest = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
    if (rest.error) setError(rest.error.message)
    if (!rest.data?.id) { setError('لم يتم العثور على المطعم في قاعدة البيانات.'); setBusy(false); return }
    setRestaurantId(rest.data.id)
    const printers = await supabase.from('printers').select('id,restaurant_id,name,printer_type,connection_type,ip_address,port,paper_width,copies,is_active,notes').eq('restaurant_id', rest.data.id).order('name')
    if (printers.error) setError('تعذر تحميل الطابعات: ' + printers.error.message)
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
  const save = async () => {
    if (!supabase || !restaurantId) return
    const port=Number(draft.port), copies=Number(draft.copies)
    if (!draft.name.trim() || !draft.ip_address.trim() || !Number.isInteger(port) || port<1 || port>65535 || !Number.isInteger(copies) || copies<1 || copies>5) { setError('راجع الاسم وعنوان IP والمنفذ وعدد النسخ.'); return }
    setBusy(true); setError(''); setNotice('')
    const payload={name:draft.name.trim(),printer_type:draft.printer_type,connection_type:'network',ip_address:draft.ip_address.trim(),port,paper_width:Number(draft.paper_width),copies,notes:draft.notes.trim()||null}
    const result=editing ? await supabase.from('printers').update(payload).eq('id',editing) : await supabase.from('printers').insert({...payload,restaurant_id:restaurantId})
    if(result.error) setError('تعذر حفظ الطابعة: '+result.error.message)
    else { setNotice(editing?'تم تحديث إعدادات الطابعة':'تمت إضافة الطابعة'); close(); await load() }
    setBusy(false)
  }
  const remove = async (p: PrinterRow) => {
    if(!supabase || !window.confirm('حذف الطابعة «'+p.name+'»؟')) return
    const r=await supabase.from('printers').delete().eq('id',p.id)
    if(r.error) setError(r.error.message); else {setNotice('تم حذف الطابعة'); await load()}
  }
  const toggle = async (p: PrinterRow) => {
    if(!supabase) return
    const r=await supabase.from('printers').update({is_active:!p.is_active}).eq('id',p.id)
    if(r.error) setError(r.error.message); else await load()
  }
  const test = async (p: PrinterRow) => {
    setTesting(p.id); setError(''); setNotice('')
    try {
      if(!window.egsoft?.testPrinter) throw new Error('خاصية اختبار الطابعة غير متاحة. حدّث التطبيق وأعد تشغيله.')
      const result=await window.egsoft.testPrinter({ipAddress:p.ip_address,port:p.port,paperWidth:p.paper_width})
      if(!result.ok) throw new Error(result.message || 'فشل الاتصال بالطابعة')
      setNotice('تم إرسال ورقة اختبار إلى '+p.name+'. راجع الطابعة.')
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
    </div>
    {activeTab === 'dining' ? <DiningManagementPage /> : <>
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
        <label>Port / منفذ RAW *<input dir="ltr" type="number" min="1" max="65535" value={draft.port} onChange={e=>update('port',e.target.value)}/><small>الافتراضي 9100 لطباعة ESC/POS المباشرة؛ تأكد من دليل موديل الطابعة.</small></label>
        <label>عرض الورق<select value={draft.paper_width} onChange={e=>update('paper_width',e.target.value)}><option value="80">80 مم (عريض)</option><option value="58">58 مم (صغير)</option></select></label>
        <label>عدد النسخ<input type="number" min="1" max="5" value={draft.copies} onChange={e=>update('copies',e.target.value)}/></label>
        <label className="printer-notes">ملاحظات (اختياري)<input value={draft.notes} onChange={e=>update('notes',e.target.value)} placeholder="مكان الطابعة أو اسم القسم"/></label>
      </div>
      <div className="printer-form-actions"><button className="printer-cancel" onClick={close}>إلغاء</button><button className="printer-save" onClick={()=>void save()} disabled={busy}>{busy?'جاري الحفظ...':'حفظ الطابعة'}</button></div>
    </section>}
    {rows.length ? <div className="printer-list">{rows.map(p=><article className="printer-card" key={p.id}>
      <div className="printer-card-icon"><Printer size={23}/></div>
      <div className="printer-card-main"><div className="printer-card-name"><b>{p.name}</b><span className={p.is_active?'printer-status on':'printer-status off'}>{p.is_active?'مفعلة':'متوقفة'}</span></div><p>{typeLabels[p.printer_type]} · {p.paper_width} مم · {p.copies} نسخة</p><div className="printer-endpoint" dir="ltr"><Wifi size={13}/>{p.ip_address}:{p.port}</div>{p.notes&&<small>{p.notes}</small>}</div>
      <div className="printer-card-actions"><button className="printer-test" onClick={()=>void test(p)} disabled={testing===p.id}><TestTube2 size={15}/>{testing===p.id?'جاري الاختبار':'اختبار الطباعة'}</button><button title="تعديل" onClick={()=>edit(p)}><Pencil size={15}/></button><button title={p.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggle(p)}><Power size={15}/></button><button title="حذف" onClick={()=>void remove(p)}><Trash2 size={15}/></button></div>
    </article>)}</div> : <div className="printer-empty"><Printer size={35}/><b>لسه مفيش طابعات متسجلة</b><p>اضغط «إضافة طابعة» وسجل عنوان IP الموجود على نفس شبكة الكمبيوتر.</p></div>}
    <div className="printer-footnote">ملحوظة: اختبار الطباعة بيرسل ورقة تجريبية نصية للطابعة. لازم الطابعة تكون داعمة للطباعة الشبكية المباشرة ESC/POS على المنفذ المحدد؛ بعض الموديلات بتحتاج إعداد مختلف.</div>
    </>}
  </div>
}