import { useEffect, useState } from 'react'
import { ArrowRight, Fingerprint, Clock3, RefreshCw, LogIn, LogOut } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props={onBack:()=>void}
type AttendanceRow={
  id:string;work_date:string;check_in_at:string|null;check_out_at:string|null;actual_minutes:number;
  late_minutes:number;early_leave_minutes:number;overtime_minutes:number;shortage_minutes:number;
  status:string;employees:{name:string;job_title:string}|null
}
const cairoDate=()=>{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
  const get=(type:string)=>parts.find(p=>p.type===type)?.value||''
  return get('year')+'-'+get('month')+'-'+get('day')
}
const time=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const duration=(minutes:number|null|undefined)=>{const n=Number(minutes||0);return Math.floor(n/60)+' س '+(n%60)+' د'}

export default function AttendanceManagementPage({onBack}:Props){
  const [pin,setPin]=useState('')
  const [date,setDate]=useState(cairoDate())
  const [rows,setRows]=useState<AttendanceRow[]>([])
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [lastAction,setLastAction]=useState<'check_in'|'check_out'|''>('')
  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');setLoading(false);return}
    setLoading(true)
    const result=await supabase.from('employee_attendance')
      .select('id,work_date,check_in_at,check_out_at,actual_minutes,late_minutes,early_leave_minutes,overtime_minutes,shortage_minutes,status,employees(name,job_title)')
      .eq('work_date',date).order('check_in_at',{ascending:false})
    if(result.error)setError(result.error.message)
    else setRows((result.data||[]) as unknown as AttendanceRow[])
    setLoading(false)
  }
  useEffect(()=>{void load()},[date])
  const record=async()=>{
    if(!supabase||saving)return
    if(!/^[0-9]{4,8}$/.test(pin)){setError('اكتب الرقم السري من 4 إلى 8 أرقام');return}
    setSaving(true);setError('');setMessage('')
    const result=await supabase.rpc('record_employee_attendance',{p_pin:pin})
    if(result.error)setError(result.error.message)
    else{
      const data=result.data as {action:'check_in'|'check_out';employee_name:string;actual_minutes:number;late_minutes:number;overtime_minutes:number;shortage_minutes:number}
      setLastAction(data.action)
      setMessage(data.action==='check_in'
        ? 'تم تسجيل حضور '+data.employee_name+' الساعة '+time(new Date().toISOString())
        : 'تم تسجيل انصراف '+data.employee_name+' — ساعات العمل '+duration(data.actual_minutes)+' — إضافي '+duration(data.overtime_minutes)+' — عجز '+duration(data.shortage_minutes))
      setPin('')
      await load()
    }
    setSaving(false)
  }
  return <div className="attendance-page" dir="rtl">
    <header className="attendance-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Fingerprint size={22}/> الحضور والانصراف</h1><p>تسجيل الموظفين بالرقم السري ومراجعة حركة اليوم</p></div>
    </header>
    <section className="attendance-register">
      <div className="attendance-register-icon"><Fingerprint size={32}/></div>
      <h2>تسجيل حضور أو انصراف</h2>
      <p>اكتب الرقم السري الخاص بك. النظام هيحدد تلقائيًا هل دي حركة حضور ولا انصراف.</p>
      <div className="attendance-pin-row">
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="الرقم السري PIN" value={pin} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,'').slice(0,8))} onKeyDown={e=>{if(e.key==='Enter')void record()}}/>
        <button onClick={()=>void record()} disabled={saving}>{saving?'جارٍ التسجيل...':'تسجيل الحركة'}</button>
      </div>
      {error&&<p className="attendance-message error">{error}</p>}
      {message&&<p className="attendance-message success">{message}</p>}
      <small>بعد 5 محاولات خاطئة يتم إيقاف المحاولة لمدة 15 دقيقة.</small>
    </section>
    <section className="attendance-list-panel">
      <div className="attendance-list-head"><div><h2><Clock3 size={18}/> سجل الحضور والانصراف</h2><small>الحضور والانصراف والتأخير والإضافي والعجز</small></div><div className="attendance-date-tools"><input type="date" value={date} onChange={e=>setDate(e.target.value)}/><button onClick={()=>void load()} title="تحديث"><RefreshCw size={15}/></button></div></div>
      {loading?<p className="attendance-empty">جارٍ تحميل السجل...</p>:rows.length===0?<p className="attendance-empty">لا توجد حركات مسجلة في هذا اليوم.</p>:
      <div className="attendance-table-wrap"><table className="attendance-table"><thead><tr><th>الموظف</th><th>الوظيفة</th><th>الحضور</th><th>الانصراف</th><th>ساعات العمل</th><th>التأخير</th><th>انصراف مبكر</th><th>إضافي</th><th>عجز</th><th>الحالة</th></tr></thead><tbody>
        {rows.map(row=><tr key={row.id}><td>{row.employees?.name||'—'}</td><td>{row.employees?.job_title||'—'}</td><td>{time(row.check_in_at)}</td><td>{time(row.check_out_at)}</td><td>{row.check_out_at?duration(row.actual_minutes):'لم ينصرف'}</td><td>{duration(row.late_minutes)}</td><td>{duration(row.early_leave_minutes)}</td><td>{duration(row.overtime_minutes)}</td><td>{duration(row.shortage_minutes)}</td><td><span className={row.check_out_at?'attendance-status done':'attendance-status open'}>{row.check_out_at?'مكتمل':'حاضر'}</span></td></tr>)}
      </tbody></table></div>}
    </section>
    <p className="attendance-footnote"><LogIn size={14}/> أول تسجيل بالرقم السري في اليوم يسجل الحضور، والتسجيل التالي يسجل الانصراف تلقائيًا. <LogOut size={14}/> بعد اكتمال الحركتين لا يمكن تسجيل حركة إضافية لنفس اليوم.</p>
  </div>
}
