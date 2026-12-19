import { useState } from 'react'
import { ArrowRight, Fingerprint, LogIn, LogOut } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props={onBack:()=>void}
const time=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const duration=(minutes:number|null|undefined)=>{const n=Number(minutes||0);return Math.floor(n/60)+' س '+(n%60)+' د'}

export default function AttendanceManagementPage({onBack}:Props){
  const [pin,setPin]=useState('')
    const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const record=async(action:'check_in'|'check_out')=>{
    if(!supabase||saving)return
    if(!/^[0-9]{4,8}$/.test(pin)){setError('اكتب الرقم السري من 4 إلى 8 أرقام');return}
    setSaving(true);setError('');setMessage('')
    const result=await supabase.rpc('record_employee_attendance_action',{p_pin:pin,p_action:action})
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
      <p>اكتب PIN الحضور والانصراف، وبعدها اختار نوع الحركة بنفسك.</p>
      <div className="attendance-pin-row">
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="الرقم السري PIN" value={pin} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,'').slice(0,8))} />
        <div className="attendance-action-buttons"><button onClick={()=>void record('check_in')} disabled={saving}>{saving?'جارٍ التسجيل...':'تسجيل حضور'}</button><button onClick={()=>void record('check_out')} disabled={saving}>{saving?'جارٍ التسجيل...':'تسجيل انصراف'}</button></div>
      </div>
      {error&&<p className="attendance-message error">{error}</p>}
      {message&&<p className="attendance-message success">{message}</p>}
      <small>بعد 5 محاولات خاطئة يتم إيقاف المحاولة لمدة 15 دقيقة.</small>
    </section>
    <p className="attendance-footnote"><LogIn size={14}/> اختار حضور عند بداية العمل، و<LogOut size={14}/> اختار انصراف عند نهاية العمل. لو نسيت حركة، يقدر المدير يعدل السجل من إدارة الموظفين.</p>
  </div>
}
