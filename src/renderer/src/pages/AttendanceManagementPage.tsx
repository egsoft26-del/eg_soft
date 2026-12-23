import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Fingerprint, LogIn, UserRound, Clock3, CheckCircle2, AlertTriangle } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props={onBack:()=>void;canOpen:(permission:string)=>boolean}
type ActiveAttendance={id:string;employee_id:string;check_in_at:string;work_date:string;employee:{name:string;job_title:string|null}|null}
type Preview={employee_name:string;work_date:string;action:string;action_at:string;previous_work_date?:string|null;missingCheckin:boolean}
const time=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const duration=(minutes:number|null|undefined)=>{const n=Number(minutes||0);return Math.floor(n/60)+' س '+(n%60)+' د'}
const dateLabel=(value:string)=>new Date(value+'T12:00:00').toLocaleDateString('ar-EG-u-nu-latn')

const actionLabel=(action:string)=>{
  if(action==='check_in')return 'تسجيل حضور'
  if(action==='check_out')return 'تسجيل انصراف'
  if(action==='check_in_after_absence')return 'تسجيل حضور بعد تسجيل الغياب تلقائيًا'
  if(action==='close_previous_and_check_in')return 'إغلاق اليوم السابق كغياب تسجيل انصراف وبدء يوم جديد'
  if(action==='missing_checkin')return 'تسجيل انصراف بدون تسجيل حضور'
  return 'تسجيل حركة'
}

export default function AttendanceManagementPage({onBack,canOpen}:Props){
  const canManage=canOpen('attendance.manage')
  const [pin,setPin]=useState('')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [pending,setPending]=useState<Preview|null>(null)
  const [activeAttendances,setActiveAttendances]=useState<ActiveAttendance[]>([])
  const [loadingActive,setLoadingActive]=useState(true)
  const [restaurantId,setRestaurantId]=useState('')
  const [cutoffHour,setCutoffHour]=useState('6')
  const [savingCutoff,setSavingCutoff]=useState(false)

  const loadActiveAttendances=useCallback(async()=>{
    if(!supabase){setLoadingActive(false);return}
    const {data,error:loadError}=await supabase
      .from('employee_attendance')
      .select('id,employee_id,check_in_at,work_date')
      .eq('status','present')
      .not('check_in_at','is',null)
      .is('check_out_at',null)
      .order('check_in_at',{ascending:false})
    if(loadError){setError(loadError.message);setLoadingActive(false);return}
    const rows=(data||[]) as Array<Omit<ActiveAttendance,'employee'>>
    const employeeIds=[...new Set(rows.map(row=>row.employee_id))]
    const directory=employeeIds.length
      ? await supabase.from('employee_attendance_directory').select('id,name,job_title,is_active').in('id',employeeIds)
      : {data:[],error:null}
    if(directory.error){setError(directory.error.message);setLoadingActive(false);return}
    const byId=new Map((directory.data||[]).filter(employee=>employee.is_active).map(employee=>[employee.id,{name:employee.name,job_title:employee.job_title}]))
    setActiveAttendances(rows.map(row=>({...row,employee:byId.get(row.employee_id)||null})).filter(row=>row.employee!==null))
    setLoadingActive(false)
  },[])

  const loadSettings=useCallback(async()=>{
    if(!supabase)return
    const {data,error:loadError}=await supabase.from('restaurants').select('id,attendance_cutoff_hour').eq('is_active',true).limit(1).maybeSingle()
    if(loadError){setError(loadError.message);return}
    if(data){setRestaurantId(data.id);setCutoffHour(String(data.attendance_cutoff_hour??6))}
  },[])

  useEffect(()=>{void loadActiveAttendances();void loadSettings()},[loadActiveAttendances,loadSettings])

  const previewAction=async(missingCheckin=false)=>{
    if(!supabase||saving)return
    if(!/^[0-9]{4,8}$/.test(pin)){setError('اكتب الرقم السري من 4 إلى 8 أرقام');return}
    setSaving(true);setError('');setMessage('');setPending(null)
    const result=await supabase.rpc('employee_attendance_preview',{p_pin:pin,p_missing_checkin:missingCheckin})
    if(result.error)setError(result.error.message)
    else{
      const data=result.data as (Omit<Preview,'missingCheckin'>&{error?:string})|null
      if(!data)setError('تعذر قراءة حالة التسجيل')
      else if(data.error)setError(data.error)
      else setPending({...data,missingCheckin:data.action==='missing_checkin'})
    }
    setSaving(false)
  }

  const confirmRecord=async()=>{
    if(!supabase||!pending||saving)return
    setSaving(true);setError('')
    const result=await supabase.rpc('record_employee_attendance_confirmed',{
      p_pin:pin,
      p_missing_checkin:pending.missingCheckin
    })
    if(result.error)setError(result.error.message)
    else{
      const data=result.data as {error?:string;action:string;employee_name:string;check_in_at:string|null;check_out_at:string|null;actual_minutes:number;overtime_minutes:number;shortage_minutes:number;previous_work_date:string|null}
      if(data.error)setError(data.error)
      else if(data.action==='missing_checkin'){
        setMessage('تم تسجيل انصراف '+data.employee_name+' بدون تسجيل حضور، وتم اعتماد اليوم كغياب تسجيل حضور.')
      }else if(data.action==='check_in_after_missing_checkout'){
        setMessage('تم إغلاق يوم '+(data.previous_work_date||'السابق')+' كغياب تسجيل انصراف، وبدء حضور جديد للموظف '+data.employee_name+'.')
      }else if(data.action==='check_in_after_absence'){
        setMessage('تم تعديل سجل الغياب إلى حضور للموظف '+data.employee_name+' الساعة '+time(data.check_in_at)+'. يمكنك تسجيل الانصراف لاحقًا.')
      }else if(data.action==='check_out'){
        setMessage('تم تسجيل انصراف '+data.employee_name+' — ساعات العمل '+duration(data.actual_minutes)+' — إضافي '+duration(data.overtime_minutes)+' — عجز '+duration(data.shortage_minutes))
      }else{
        setMessage('تم تسجيل حضور '+data.employee_name+' الساعة '+time(data.check_in_at))
      }
      setPin('');setPending(null)
      await loadActiveAttendances()
    }
    setSaving(false)
  }

  const saveCutoff=async()=>{
    if(!supabase||!restaurantId||savingCutoff)return
    const value=Number(cutoffHour)
    if(!Number.isInteger(value)||value<0||value>23){setError('ساعة بداية يوم العمل لازم تكون من 0 إلى 23');return}
    setSavingCutoff(true);setError('')
    const result=await supabase.rpc('set_employee_attendance_cutoff',{p_restaurant_id:restaurantId,p_cutoff_hour:value})
    if(result.error)setError(result.error.message)
    else setMessage('تم حفظ بداية يوم العمل الساعة '+String(value).padStart(2,'0')+':00')
    setSavingCutoff(false)
  }

  return <div className="attendance-page" dir="rtl">
    <header className="attendance-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Fingerprint size={22}/> الحضور والانصراف</h1><p>تسجيل حضور وانصراف الموظفين بالرقم السري</p></div>
    </header>
    {canManage&&<section className="attendance-register">
      <div className="attendance-register-icon"><Fingerprint size={32}/></div>
      <h2>تسجيل حركة الموظف</h2>
      <p>اكتب PIN الموظف، والنظام هيحدد تلقائيًا هل الحركة حضور أو انصراف.</p>
      <div className="attendance-pin-row">
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="الرقم السري PIN" value={pin} onChange={e=>{setPin(e.target.value.replace(/[^0-9]/g,'').slice(0,8));setPending(null)}} />
        <div className="attendance-action-buttons">
          <button onClick={()=>void previewAction(false)} disabled={saving}>{saving?'جارٍ التحقق...':'متابعة تسجيل الحركة'}</button>
          <button onClick={()=>void previewAction(true)} disabled={saving}>انصراف بدون تسجيل حضور</button>
        </div>
      </div>
      {pending&&<div className="attendance-confirm-panel">
        <h3><AlertTriangle size={17}/> تأكيد الحركة قبل الحفظ</h3>
        <p>الموظف: <strong>{pending.employee_name}</strong></p>
        <p>الحركة: <strong>{actionLabel(pending.action)}</strong></p>
        <p>التاريخ: <strong>{dateLabel(pending.work_date)}</strong></p>
        <p>الوقت: <strong>{time(pending.action_at)}</strong></p>
        {pending.action==='close_previous_and_check_in'&&<p className="attendance-confirm-warning">يوجد يوم سابق مفتوح بتاريخ {pending.previous_work_date}. سيتم إغلاقه كغياب تسجيل انصراف بصفر ساعات، ثم تسجيل حضور اليوم الجديد.</p>}
        {pending.action==='missing_checkin'&&<p className="attendance-confirm-warning">سيتم تسجيل الانصراف فقط، واعتبار الحضور غير مسجل لهذا اليوم.</p>}
        <div className="attendance-confirm-actions">
          <button onClick={()=>void confirmRecord()} disabled={saving}><CheckCircle2 size={15}/>{saving?'جارٍ الحفظ...':'تأكيد وحفظ الحركة'}</button>
          <button onClick={()=>setPending(null)} disabled={saving}>إلغاء</button>
        </div>
      </div>}
      {error&&<p className="attendance-message error">{error}</p>}
      {message&&<p className="attendance-message success">{message}</p>}
      <small>بعد 5 محاولات خاطئة يتم إيقاف المحاولة لمدة 15 دقيقة.</small>
    </section>}
    {canOpen('attendance.cutoff.manage')&&<section className="attendance-register attendance-cutoff-card">
      <div className="attendance-list-head"><h2><Clock3 size={17}/> إعدادات يوم العمل</h2><small>تُطبق على المطعم بالكامل</small></div>
      <div className="attendance-cutoff-control">
        <label>بداية يوم العمل (ساعة القطع)<input type="number" min="0" max="23" value={cutoffHour} onChange={e=>setCutoffHour(e.target.value)}/></label>
        <button onClick={()=>void saveCutoff()} disabled={savingCutoff}>{savingCutoff?'جارٍ الحفظ...':'حفظ الإعداد'}</button>
        <small>الافتراضي 06:00. قبل ساعة القطع تُحسب الحركة على يوم العمل السابق. الغياب الأول بعد 16 ساعة عند عدم وجود أي حركة سابقة، وبعد الحضور ينتظر النظام 36 ساعة لإغلاق اليوم كنسيان انصراف وتسجيل غياب اليوم الجديد، وبعد الانصراف أو الغياب ينتظر 24 ساعة للحركة التالية.</small>
      </div>
    </section>}
    {canOpen('attendance.view')&&<section className="attendance-list-panel attendance-active-panel">
      <div className="attendance-list-head"><h2><UserRound size={17}/> الموظفون المسجل حضورهم حاليًا</h2><small>تظل البيانات ظاهرة حتى تسجيل الانصراف أو اعتماد تصحيح</small></div>
      {loadingActive?<p className="attendance-active-empty">جارٍ تحميل حالات الحضور...</p>:activeAttendances.length===0?<p className="attendance-active-empty">لا يوجد موظفون مسجلون حضور حاليًا.</p>:<div className="attendance-active-grid">
        {activeAttendances.map(item=><article className="attendance-active-card" key={item.id}>
          <strong>{item.employee?.name||'موظف'}</strong>
          <span>{item.employee?.job_title||'بدون وظيفة محددة'}</span>
          <p><LogIn size={14}/> حضور الساعة <b>{time(item.check_in_at)}</b></p>
          <small>مسجل حضور — في انتظار الانصراف</small>
        </article>)}
      </div>}
    </section>}
    <p className="attendance-footnote"><LogIn size={14}/> النظام يحدد الحركة من حالة السجل. ولو فيه يوم قديم مفتوح، هيطلب تأكيد إغلاقه قبل بدء يوم جديد.</p>
  </div>
}
