import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Fingerprint, LogIn, LogOut, UserRound } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props={onBack:()=>void}
type ActiveAttendance={id:string;check_in_at:string;work_date:string;employee:{name:string;job_title:string|null}|null}
const time=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const duration=(minutes:number|null|undefined)=>{const n=Number(minutes||0);return Math.floor(n/60)+' س '+(n%60)+' د'}

export default function AttendanceManagementPage({onBack}:Props){
  const [pin,setPin]=useState('')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [activeAttendances,setActiveAttendances]=useState<ActiveAttendance[]>([])
  const [loadingActive,setLoadingActive]=useState(true)

  const loadActiveAttendances=useCallback(async()=>{
    if(!supabase){setLoadingActive(false);return}
    const {data,error:loadError}=await supabase
      .from('employee_attendance')
      .select('id,check_in_at,work_date,employee:employees!inner(name,job_title,is_active)')
      .is('check_out_at',null)
      .eq('employee.is_active',true)
      .order('check_in_at',{ascending:false})
    if(loadError){setError(loadError.message);setLoadingActive(false);return}
    setActiveAttendances((data||[]) as unknown as ActiveAttendance[])
    setLoadingActive(false)
  },[])

  useEffect(()=>{void loadActiveAttendances()},[loadActiveAttendances])

  const record=async(action:'check_in'|'check_out')=>{
    if(!supabase||saving)return
    if(!/^[0-9]{4,8}$/.test(pin)){setError('اكتب الرقم السري من 4 إلى 8 أرقام');return}
    setSaving(true);setError('')
    const result=await supabase.rpc('record_employee_attendance_action',{p_pin:pin,p_action:action})
    if(result.error)setError(result.error.message)
    else{
      const data=result.data as {error?:string;action:'check_in'|'check_out';employee_name:string;check_in_at:string;actual_minutes:number;overtime_minutes:number;shortage_minutes:number}
      if(data.error){setError(data.error);setSaving(false);return}
      setMessage(data.action==='check_in'
        ? 'تم تسجيل حضور '+data.employee_name+' الساعة '+time(data.check_in_at)
        : 'تم تسجيل انصراف '+data.employee_name+' — ساعات العمل '+duration(data.actual_minutes)+' — إضافي '+duration(data.overtime_minutes)+' — عجز '+duration(data.shortage_minutes))
      setPin('')
      await loadActiveAttendances()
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
    <section className="attendance-list-panel attendance-active-panel">
      <div className="attendance-list-head"><h2><UserRound size={17}/> الموظفون المسجل حضورهم حاليًا</h2><small>تظل البيانات ظاهرة حتى تسجيل الانصراف</small></div>
      {loadingActive?<p className="attendance-active-empty">جارٍ تحميل حالات الحضور...</p>:activeAttendances.length===0?<p className="attendance-active-empty">لا يوجد موظفون مسجلون حضور حاليًا.</p>:<div className="attendance-active-grid">
        {activeAttendances.map(item=><article className="attendance-active-card" key={item.id}>
          <strong>{item.employee?.name||'موظف'}</strong>
          <span>{item.employee?.job_title||'بدون وظيفة محددة'}</span>
          <p><LogIn size={14}/> حضور الساعة <b>{time(item.check_in_at)}</b></p>
          <small>مسجل حضور — في انتظار الانصراف</small>
        </article>)}
      </div>}
    </section>
    <p className="attendance-footnote"><LogIn size={14}/> اختار حضور عند بداية العمل، و<LogOut size={14}/> اختار انصراف عند نهاية العمل. لو نسيت حركة، يقدر المدير يعدل السجل من إدارة الموظفين.</p>
  </div>
}
