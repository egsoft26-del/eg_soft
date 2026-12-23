import { useEffect, useState } from 'react'
import { ArrowRight, Plus, Pencil, Trash2, Printer, Wifi, RefreshCw, Power, X, TestTube2, CheckCircle2, AlertCircle, Armchair } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import DiningManagementPage from './DiningManagementPage'
import ReceiptDesignSettings from './ReceiptDesignSettings'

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
  const [activeTab, setActiveTab] = useState<'printers' | 'dining' | 'receipts'>(() => canOpen('printers.view') ? 'printers' : (canOpen('halls.view') || canOpen('tables.view')) ? 'dining' : 'receipts')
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
    setBusy(true)
    setError('')
    try {
      const rest = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
      if (rest.error) throw new Error('تعذر تحديد المطعم: ' + rest.error.message)
      if (!rest.data?.id) throw new Error('لم يتم العثور على المطعم في قاعدة البيانات.')
      const id = rest.data.id
      const printers = canOpen('printers.view')
        ? await supabase.from('printers')
            .select('id,restaurant_id,name,printer_type,connection_type,ip_address,port,paper_width,copies,is_active,notes')
            .eq('restaurant_id', id).order('name')
        : { data: [], error: null }
      if (printers.error) throw new Error('تعذر تحميل الطابعات: ' + printers.error.message)
      setRestaurantId(id)
      setRows((printers.data || []) as PrinterRow[])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء تحميل الطابعات.')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void load() }, [])
  const openNew = () => { setEditing(null); setDraft(blank()); setFormOpen(true); setError(''); setNotice('') }
  const edit = (p: PrinterRow) => {
    setEditing(p.id); setDraft({ name:p.name, printer_type:p.printer_type, ip_address:p.ip_address, port:String(p.port), paper_width:String(p.paper_width) as '58'|'80', copies:String(p.copies), notes:p.notes || '' }); setFormOpen(true); setError('')
  }
  const close = () => { setFormOpen(false); setEditing(null); setDraft(blank()) }
  const update = (key: keyof Draft, value: string) => setDraft(d => ({...d,[key]:value}))
  const save = async () => {
    if (!supabase || !restaurantId || busy || testing) return
    const port = Number(draft.port), copies = Number(draft.copies)
    const ip = draft.ip_address.trim()
    const ipv4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(ip)
    const ipv6 = ip.includes(':') && /^[0-9a-f:]+$/i.test(ip)
    if (!draft.name.trim() || (!ipv4 && !ipv6) || !Number.isInteger(port) || port < 1 || port > 65535 ||
        !Number.isInteger(copies) || copies < 1 || copies > 5 || !['58','80'].includes(draft.paper_width)) {
      setError('راجع اسم الطابعة وعنوان IP الصحيح والمنفذ من 1 إلى 65535 وعدد النسخ من 1 إلى 5.')
      return
    }
    const duplicate = rows.find(row => row.id !== editing && row.ip_address.toLowerCase() === ip.toLowerCase() && row.port === port)
    if (duplicate) { setError('عنوان IP والمنفذ مستخدمان بالفعل في الطابعة «' + duplicate.name + '».'); return }

    setBusy(true); setError(''); setNotice('')
    try {
      const payload = {
        name: draft.name.trim(), printer_type: draft.printer_type, connection_type: 'network',
        ip_address: ip, port, paper_width: Number(draft.paper_width), copies,
        notes: draft.notes.trim() || null
      }
      const result = editing
        ? await supabase.from('printers').update(payload).eq('id', editing).eq('restaurant_id', restaurantId)
          .select('id,restaurant_id,name,printer_type,connection_type,ip_address,port,paper_width,copies,is_active,notes').single()
        : await supabase.from('printers').insert({ ...payload, restaurant_id: restaurantId })
          .select('id,restaurant_id,name,printer_type,connection_type,ip_address,port,paper_width,copies,is_active,notes').single()
      if (result.error || !result.data) throw new Error('تعذر حفظ الطابعة: ' + (result.error?.message || 'لم يتم إرجاع بيانات الطابعة.'))
      const saved = result.data as PrinterRow
      setRows(old => [...old.filter(row => row.id !== saved.id), saved].sort((a,b) => a.name.localeCompare(b.name, 'ar')))
      setNotice(editing ? 'تم تحديث إعدادات الطابعة' : 'تمت إضافة الطابعة')
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء حفظ الطابعة.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (p: PrinterRow) => {
    if (!supabase || busy || testing || !window.confirm('حذف الطابعة «' + p.name + '»؟')) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.from('printers').delete().eq('id', p.id).eq('restaurant_id', restaurantId)
      if (result.error) throw new Error('تعذر حذف الطابعة: ' + result.error.message)
      setRows(old => old.filter(row => row.id !== p.id))
      setNotice('تم حذف الطابعة')
      if (editing === p.id) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء حذف الطابعة.')
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (p: PrinterRow) => {
    if (!supabase || busy || testing) return
    const nextActive = !p.is_active
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.from('printers').update({ is_active: nextActive }).eq('id', p.id).eq('restaurant_id', restaurantId)
      if (result.error) throw new Error('تعذر تغيير حالة الطابعة: ' + result.error.message)
      setRows(old => old.map(row => row.id === p.id ? { ...row, is_active: nextActive } : row))
      setNotice(nextActive ? 'تم تفعيل الطابعة' : 'تم إيقاف الطابعة')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'حصل خطأ أثناء تغيير حالة الطابعة.')
    } finally {
      setBusy(false)
    }
  }

  const testReceipt = async (p: PrinterRow) => {
    if (testing || busy) return
    setTesting(p.id); setError(''); setNotice('')
    try {
      if (!window.egsoft?.printReceipt) throw new Error('خاصية الطباعة الحرارية غير متاحة. حدّث التطبيق وأعد تشغيله.')
      const width = p.paper_width === 58 ? 384 : 512
      const paper = p.paper_width + ' مم'
      const now = new Date()
      const date = now.toLocaleDateString('ar-EG')
      const time = now.toLocaleTimeString('ar-EG')
      const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
        @page{size:${p.paper_width}mm auto;margin:0}
        *{box-sizing:border-box}
        html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif}
        body{overflow:visible}.receipt{width:${width}px;padding:16px 20px 22px;overflow:visible;font-size:${p.paper_width===58?14:17}px;line-height:1.5}
        .center{text-align:center}.title{font-size:1.5em;font-weight:bold}.sub{font-size:.85em}
        .line{border-top:2px dashed #000;margin:10px 0}
        .meta{display:flex;justify-content:space-between;gap:8px;margin:5px 0}
        .value{direction:ltr;unicode-bidi:isolate;white-space:nowrap;font-variant-numeric:tabular-nums}
        .total{border:2px solid #000;padding:9px;margin-top:12px;font-size:1.15em;font-weight:bold}
        footer{text-align:center;margin-top:14px}
      </style></head><body><main class="receipt">
        <header class="center"><div class="title">EG SOFT</div><div>اختبار طباعة الفاتورة</div><div class="sub">${p.name.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch))}</div></header>
        <div class="line"></div>
        <div class="meta"><span>حالة الاختبار</span><b>اتصال الطباعة</b></div>
        <div class="meta"><span>عنوان الطابعة</span><b class="value">${p.ip_address}:${p.port}</b></div>
        <div class="meta"><span>عرض الورق</span><b>${paper}</b></div>
        <div class="meta"><span>التاريخ</span><b>${date}</b></div>
        <div class="meta"><span>الوقت</span><b>${time}</b></div>
        <div class="line"></div>
        <div class="meta"><span>صنف تجريبي</span><b>1 × 10.00</b></div>
        <div class="meta"><span>مشروب تجريبي</span><b>2 × 5.00</b></div>
        <div class="total"><div class="meta"><span>إجمالي تجريبي</span><b class="value">20.00</b></div></div>
        <div class="line"></div><footer>تم إنشاء هذه الفاتورة لاختبار الطابعة فقط<br/>لا تمثل عملية بيع حقيقية</footer>
      </main></body></html>`
      const result = await window.egsoft.printReceipt({ html, ipAddress: p.ip_address, port: p.port, paperWidth: p.paper_width, copies: 1 })
      if (!result.ok) throw new Error(result.message || 'فشل إرسال الفاتورة التجريبية')
      setNotice('تم إرسال الفاتورة التجريبية إلى ' + p.name + '. راجع الطابعة.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر إرسال الفاتورة التجريبية')
    } finally {
      setTesting(null)
    }
  }

  const test = async (p: PrinterRow) => {
    if (testing || busy) return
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
      {canOpen('printers.view')&&<button className={activeTab === 'printers' ? 'active' : ''} onClick={() => setActiveTab('printers')}><Printer size={16}/> إدارة الطابعات</button>}
      {(canOpen('halls.view')||canOpen('tables.view'))&&<button className={activeTab === 'dining' ? 'active' : ''} onClick={() => setActiveTab('dining')}><Armchair size={16}/> إدارة الصالات والطاولات</button>}
      {canOpen('receipts.view')&&<button className={activeTab === 'receipts' ? 'active' : ''} onClick={() => setActiveTab('receipts')}><Printer size={16}/> تصميم الإيصالات</button>}
    </div>
    {activeTab === 'dining' ? <DiningManagementPage canOpen={canOpen}/> : activeTab === 'receipts' ? <ReceiptDesignSettings canOpen={canOpen}/> : <>
    {!isSupabaseConfigured && <div className="printer-alert">قاعدة البيانات غير متصلة. تأكد من ملف .env.</div>}
    {error && <div className="printer-alert"><AlertCircle size={16}/>{error}</div>}
    {notice && <div className="printer-notice"><CheckCircle2 size={16}/>{notice}</div>}
    <section className="printer-guide">
      <div className="printer-guide-icon"><Wifi size={25}/></div>
      <div><b>إزاي توصل طابعة الكاشير؟</b><p>وصل الطابعة بالراوتر بكابل LAN، وخلي جهاز الكمبيوتر والطابعة على نفس الشبكة. هات عنوان IP من ورقة إعدادات الطابعة أو من إعدادات الراوتر، واكتبه هنا. المنفذ الشائع لطابعات الإيصال الشبكية هو 9100.</p></div>
    </section>
    <div className="printer-toolbar"><div><h2>الطابعات المسجلة</h2><small>{rows.length} طابعة</small></div>{canOpen('printers.manage')&&<button className="printer-add" onClick={openNew} disabled={busy || testing!==null}><Plus size={17}/> إضافة طابعة</button>}</div>
    {formOpen && canOpen('printers.manage') && <section className="printer-form">
      <div className="printer-form-title"><div><h2>{editing?'تعديل إعدادات الطابعة':'إضافة طابعة شبكة'}</h2><p>البيانات دي بتحدد الكمبيوتر هيوصل للطابعة فين وإزاي</p></div><button onClick={close} disabled={busy}><X size={18}/></button></div>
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
      <div className="printer-card-actions">{canOpen('printers.test')&&<button className="printer-test" onClick={()=>void test(p)} disabled={busy || testing!==null}><TestTube2 size={15}/>{testing===p.id?'جاري الاختبار':'اختبار الطباعة'}</button>}{canOpen('printers.test')&&<button className="printer-test" onClick={()=>void testReceipt(p)} disabled={busy || testing!==null}><Printer size={15}/>فاتورة تجريبية</button>}{canOpen('printers.manage')&&<button title="تعديل" onClick={()=>edit(p)} disabled={busy || testing!==null}><Pencil size={15}/></button>}{canOpen('printers.manage')&&<button title={p.is_active?'إيقاف':'تفعيل'} onClick={()=>void toggle(p)} disabled={busy || testing!==null}><Power size={15}/></button>}{canOpen('printers.manage')&&<button title="حذف" onClick={()=>void remove(p)} disabled={busy || testing!==null}><Trash2 size={15}/></button>}</div>
    </article>)}</div> : <div className="printer-empty"><Printer size={35}/><b>لسه مفيش طابعات متسجلة</b><p>اضغط «إضافة طابعة» وسجل عنوان IP الموجود على نفس شبكة الكمبيوتر.</p></div>}
    <div className="printer-footnote">ملحوظة: اختبار الطباعة بيرسل ورقة تجريبية نصية للطابعة. لازم الطابعة تكون داعمة للطباعة الشبكية المباشرة ESC/POS على المنفذ المحدد؛ بعض الموديلات بتحتاج إعداد مختلف.</div>
    </>}
  </div>
}