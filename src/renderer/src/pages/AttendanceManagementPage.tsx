import { useState } from 'react'
import { ArrowRight, Fingerprint, LogIn, LogOut } from 'lucide-react'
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
    const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const record=async()=>{
    if(!supabase||saving)return
    if(!/^[0-9]{4,8}$/.test(pin)){setError('اكتب الرقم السري من 4 إلى 8 أرقام');return}
    setSaving(true);setError('');setMessage('')
    const result=await supabase.rpc('record_employee_attendance',{p_pin:pin})
    if(result.error)setError(result.error.message)
    else{
      const data=result.data as {error?:string;action:'check_in'|'check_out';employee_name:string;check_in_at:string;actual_minutes:number;late_minutes:number;overtime_minutes:number;shortage_minutes:number}
      if(data.error){setError(data.error);setSaving(false);return}
      setMessage(data.action==='check_in'
        ? 'تم تسجيل حضور '+data.employee_name+' الساعة '+time(data.check_in_at)
        : 'تم تسجيل انصراف '+data.employee_name+' — ساعات العمل '+duration(data.actual_minutes)+' — إضافي '+duration(data.overtime_minutes)+' — عجز '+duration(data.shortage_minutes))
      setPin('')
    }
    setSaving(false)
  }
  return <div className="attendance-page" dir="rtl">
    <header className="attendance-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Fingerprint size={22}/> الحضور والانصراف</h1><p>تسجيل حضور وانصراف الموظفين بالرقم السري</p></div>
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
    <p className="attendance-footnote"><LogIn size={14}/> أول تسجيل بالرقم السري في اليوم يسجل الحضور، والتسجيل التالي يسجل الانصراف تلقائيًا. <LogOut size={14}/> بعد اكتمال الحركتين لا يمكن تسجيل حركة إضافية لنفس اليوم.</p>
  </div>
}
