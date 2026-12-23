import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Users, UserPlus, Save, Pencil, UserX, UserCheck, CalendarDays, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props = { onBack: () => void; canOpen: (permission: string) => boolean }
type Employee = {
  id: string; employee_type: 'employee' | 'driver' | 'external_driver'; employee_code: string | null; name: string; job_title: string; department: string | null;
  phone: string | null; landline: string | null; address: string | null; base_salary: number; delivery_commission_per_order: number;
  overtime_hour_rate: number; shortage_hour_rate: number; paid_leave_days: number; shift_start: string | null; shift_end: string | null; shift_hours: number;
  break_minutes: number; grace_minutes: number; hire_date: string | null; branch_id: string | null;
  emergency_contact_name: string | null; emergency_contact_phone: string | null; notes: string | null; is_active: boolean
}
type Branch = { id: string; name: string }
type AttendanceRow = { id:string; work_date:string; check_in_at:string|null; check_out_at:string|null; actual_minutes:number|null; overtime_minutes:number|null; shortage_minutes:number|null; status:string; scheduled_minutes:number; break_minutes:number }
type AttendanceAudit = {id:string;manager_email:string|null;old_values:Record<string,unknown>;new_values:Record<string,unknown>;created_at:string}
type AttendanceMonth = {id:string;status:'open'|'closed';month_start:string;closed_at:string|null}
type EmployeeForm = {
  employee_code: string; name: string; job_title: string; department: string; phone: string; landline: string;
  address: string; pin: string; base_salary: string; delivery_commission_per_order: string; overtime_hour_rate: string; shortage_hour_rate: string; paid_leave_days: string;
  shift_start: string; shift_end: string; shift_hours: string; break_minutes: string; grace_minutes: string; hire_date: string;
  branch_id: string; emergency_contact_name: string; emergency_contact_phone: string; notes: string
}
const currentMonth=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'})
const duration=(minutes:number)=>Math.floor(minutes/60)+' س '+(minutes%60)+' د'
const attendanceTime=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const emptyForm: EmployeeForm = {
  employee_code:'', name:'', job_title:'', department:'', phone:'', landline:'', address:'', pin:'',
  base_salary:'0', delivery_commission_per_order:'0', overtime_hour_rate:'0', shortage_hour_rate:'0', paid_leave_days:'0', shift_start:'', shift_end:'', shift_hours:'8',
  break_minutes:'0', grace_minutes:'0', hire_date:'', branch_id:'', emergency_contact_name:'',
  emergency_contact_phone:'', notes:''
}

export default function EmployeesManagementPage({ onBack, canOpen }: Props) {
  const [activeTab,setActiveTab]=useState<'employees'|'drivers'|'external'>(()=>canOpen('employees.view')||canOpen('employees.salary.view')||canOpen('employees.salary.edit')||canOpen('employees.payroll.view')||canOpen('employees.payroll.print')?'employees':canOpen('employees.drivers.manage')?'drivers':'employees')
  const [restaurantId,setRestaurantId]=useState('')
  const [branches,setBranches]=useState<Branch[]>([])
  const [employees,setEmployees]=useState<Employee[]>([])
  const [form,setForm]=useState<EmployeeForm>(emptyForm)
  const [editingId,setEditingId]=useState('')
  const [showForm,setShowForm]=useState(false)
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [filter,setFilter]=useState<'all'|'active'|'inactive'>('active')
  const [reportEmployee,setReportEmployee]=useState<Employee|null>(null)
  const [reportMonth,setReportMonth]=useState(currentMonth())
  const [reportRows,setReportRows]=useState<AttendanceRow[]>([])
  const [reportMonthRecord,setReportMonthRecord]=useState<AttendanceMonth|null>(null)
  const [auditRows,setAuditRows]=useState<AttendanceAudit[]>([])
  const [reportLoading,setReportLoading]=useState(false)
  const [reportError,setReportError]=useState('')
  const [editingAttendance,setEditingAttendance]=useState<AttendanceRow|null>(null)
  const [attendanceEdit,setAttendanceEdit]=useState({checkIn:'',checkOut:''})
  const [attendanceSaving,setAttendanceSaving]=useState(false)

  const canViewEmployeeDetails=canOpen('employees.view')

  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');setLoading(false);return}
    const restaurant=await supabase.from('restaurants').select('id').eq('is_active',true).limit(1).maybeSingle()
    if(restaurant.error||!restaurant.data){setError(restaurant.error?.message||'لم يتم العثور على المطعم');setLoading(false);return}
    setRestaurantId(restaurant.data.id)
    const [branchResult,employeeResult]=await Promise.all([
      supabase.from('branches').select('id,name').eq('restaurant_id',restaurant.data.id).eq('is_active',true).order('name'),
      canViewEmployeeDetails
        ? supabase.from('employee_public_directory').select('*').eq('restaurant_id',restaurant.data.id).order('name')
        : canViewSalary
          ? supabase.from('employee_payroll_directory').select('id,restaurant_id,employee_type,name,job_title,is_active').eq('restaurant_id',restaurant.data.id).order('name')
          : canOpen('employees.drivers.manage')
            ? supabase.from('employee_driver_management_directory').select('id,restaurant_id,branch_id,employee_type,name,job_title,is_active').eq('restaurant_id',restaurant.data.id).order('name')
            : supabase.from('employee_attendance_directory').select('id,restaurant_id,employee_type,name,job_title,is_active').eq('restaurant_id',restaurant.data.id).order('name')
    ])
    if(branchResult.error)setError(branchResult.error.message);else setBranches(branchResult.data||[])
    if(employeeResult.error)setError(employeeResult.error.message)
    else {
      const publicRows=(employeeResult.data||[]) as Array<Partial<Employee>&{id:string}>
      const ids=publicRows.map(employee=>employee.id)
      let salaryRows:any[]=[]
      let commissionRows:any[]=[]
      if(canViewSalary&&ids.length){
        const salaryResult=await supabase.from('employee_salary_directory').select('*').in('id',ids)
        if(salaryResult.error)setError(salaryResult.error.message);else salaryRows=salaryResult.data||[]
      }
      if(canOpen('employees.drivers.manage')&&ids.length){
        const commissionResult=await supabase.from('employee_driver_commission_directory').select('*').in('id',ids)
        if(commissionResult.error)setError(commissionResult.error.message);else commissionRows=commissionResult.data||[]
      }
      const salaryById=new Map(salaryRows.map(row=>[row.id,row]))
      const commissionById=new Map(commissionRows.map(row=>[row.id,row]))
      setEmployees(publicRows.map(employee=>{
        const salary=salaryById.get(employee.id)
        const commission=commissionById.get(employee.id)
        return {...employee,
          employee_type:employee.employee_type||'employee',
          employee_code:canViewEmployeeDetails?employee.employee_code||'':'',
          department:canViewEmployeeDetails?employee.department||null:null,
          phone:canViewEmployeeDetails?employee.phone||null:null,
          landline:canViewEmployeeDetails?employee.landline||null:null,
          address:canViewEmployeeDetails?employee.address||null:null,
          hire_date:canViewEmployeeDetails?employee.hire_date||null:null,
          emergency_contact_name:canViewEmployeeDetails?employee.emergency_contact_name||null:null,
          emergency_contact_phone:canViewEmployeeDetails?employee.emergency_contact_phone||null:null,
          notes:canViewEmployeeDetails?employee.notes||null:null,
          base_salary:Number(salary?.base_salary||0),
          overtime_hour_rate:Number(salary?.overtime_hour_rate||0),
          shortage_hour_rate:Number(salary?.shortage_hour_rate||0),
          paid_leave_days:Number(salary?.paid_leave_days||0),
          shift_start:salary?.shift_start||null,shift_end:salary?.shift_end||null,
          shift_hours:Number(salary?.shift_hours??8),break_minutes:Number(salary?.break_minutes||0),
          grace_minutes:Number(salary?.grace_minutes||0),
          delivery_commission_per_order:Number(commission?.delivery_commission_per_order||0)
        } as Employee
      }))
    }
    setLoading(false)
  }
  useEffect(()=>{void load()},[])

  const loadAttendanceReport=async(employeeId:string,month:string)=>{if(!supabase||!month)return;setReportLoading(true);setReportError('');const start=month+'-01';const monthResult=await supabase.from('employee_attendance_months').select('id,status,month_start,closed_at').eq('employee_id',employeeId).eq('month_start',start).maybeSingle();if(monthResult.error){setReportError(monthResult.error.message);setReportMonthRecord(null);setReportRows([]);setAuditRows([]);setReportLoading(false);return}if(!monthResult.data){setReportMonthRecord(null);setReportRows([]);setAuditRows([]);setReportLoading(false);return}const monthly=monthResult.data as AttendanceMonth;setReportMonthRecord(monthly);const result=await supabase.from('employee_attendance').select('id,work_date,check_in_at,check_out_at,actual_minutes,overtime_minutes,shortage_minutes,status,scheduled_minutes,break_minutes').eq('attendance_month_id',monthly.id).order('work_date',{ascending:true});if(result.error){setReportError(result.error.message);setReportLoading(false);return}const rows=(result.data||[]) as AttendanceRow[];setReportRows(rows);if(rows.length&&(canOpen('attendance.audit.view')||canOpen('attendance.manage'))){const audit=await supabase.from('employee_attendance_audit').select('id,manager_email,old_values,new_values,created_at').eq('employee_id',employeeId).in('attendance_id',rows.map(row=>row.id)).order('created_at',{ascending:false});if(audit.error)setReportError(audit.error.message);else setAuditRows((audit.data||[]) as AttendanceAudit[])}else setAuditRows([]);setReportLoading(false)}
  const editAttendance=(row:AttendanceRow)=>{setEditingAttendance(row);setAttendanceEdit({checkIn:row.check_in_at?new Date(row.check_in_at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Africa/Cairo'}):'',checkOut:row.check_out_at?new Date(row.check_out_at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Africa/Cairo'}):''})}
  const saveAttendanceEdit=async()=>{if(!supabase||!editingAttendance||!reportEmployee||attendanceSaving)return;setAttendanceSaving(true);setReportError('');const result=await supabase.rpc('manager_update_employee_attendance',{p_attendance_id:editingAttendance.id,p_check_in_time:attendanceEdit.checkIn||null,p_check_out_time:attendanceEdit.checkOut||null});if(result.error)setReportError(result.error.message);else{setEditingAttendance(null);await loadAttendanceReport(reportEmployee.id,reportMonth)}setAttendanceSaving(false)}
  const openAttendanceReport=async(employee:Employee)=>{setReportEmployee(employee);setReportMonth(currentMonth());setReportMonthRecord(null);setReportRows([]);setAuditRows([]);await loadAttendanceReport(employee.id,currentMonth())}
  const startNew=()=>{setEditingId('');setForm({...emptyForm,branch_id:branches[0]?.id||''});setShowForm(true);setError('');setMessage('')}
  const startEdit=(employee:Employee)=>{
    setEditingId(employee.id)
    setForm({
      employee_code:employee.employee_code||'',name:employee.name,job_title:employee.job_title,department:employee.department||'',
      phone:employee.phone||'',landline:employee.landline||'',address:employee.address||'',pin:'',base_salary:String(employee.base_salary??0),delivery_commission_per_order:String(employee.delivery_commission_per_order??0),
      overtime_hour_rate:String(employee.overtime_hour_rate??0),shortage_hour_rate:String(employee.shortage_hour_rate??0),paid_leave_days:String(employee.paid_leave_days??0),
      shift_start:employee.shift_start?.slice(0,5)||'',shift_end:employee.shift_end?.slice(0,5)||'',shift_hours:String(employee.shift_hours??8),
      break_minutes:String(employee.break_minutes??0),grace_minutes:String(employee.grace_minutes??0),
      hire_date:employee.hire_date||'',branch_id:employee.branch_id||'',emergency_contact_name:employee.emergency_contact_name||'',
      emergency_contact_phone:employee.emergency_contact_phone||'',notes:employee.notes||''
    })
    setShowForm(true);setError('');setMessage('')
  }
  const save=async()=>{
    if(!supabase||!restaurantId||saving)return
    if(activeTab==='external'){
      if(!form.name.trim()){setError('اسم الطيار الخارجي مطلوب');return}
      const externalCommission=Number(form.delivery_commission_per_order||0)
      if(!Number.isFinite(externalCommission)||externalCommission<0){setError('عمولة الأوردر لازم تكون رقم صحيح غير سالب');return}
      setSaving(true);setError('');setMessage('')
      const externalFields={branch_id:form.branch_id||null,employee_code:form.employee_code.trim()||null,name:form.name.trim(),job_title:'طيار خارجي',department:null,phone:form.phone.trim()||null,landline:form.landline.trim()||null,address:form.address.trim()||null,notes:form.notes.trim()||null}
      const payload={...(editingId?(canOpen('employees.edit')?externalFields:{}):{restaurant_id:restaurantId,employee_type:'external_driver',...externalFields,base_salary:0,overtime_hour_rate:0,shortage_hour_rate:0,shift_start:null,shift_end:null,shift_hours:8,break_minutes:0,grace_minutes:0,hire_date:null,emergency_contact_name:null,emergency_contact_phone:null}),...(canOpen('employees.drivers.manage')?{delivery_commission_per_order:externalCommission}:{})}
      const result=editingId?await supabase.from('employees').update(payload).eq('id',editingId):await supabase.from('employees').insert(payload)
      if(result.error)setError(result.error.message);else{setMessage(editingId?'تم تحديث بيانات الطيار الخارجي':'تمت إضافة الطيار الخارجي');setShowForm(false);setForm(emptyForm);setEditingId('');await load()}
      setSaving(false);return
    }
    if(!form.name.trim()||!form.job_title.trim()){setError('اسم الموظف والوظيفة مطلوبين');return}
    if(!editingId && !/^[0-9]{4,8}$/.test(form.pin)){setError('حدد رقم سري للموظف من 4 إلى 8 أرقام');return}
    if(form.pin && !/^[0-9]{4,8}$/.test(form.pin)){setError('الرقم السري لازم يكون من 4 إلى 8 أرقام');return}
    const numeric=[form.base_salary,form.overtime_hour_rate,form.shortage_hour_rate,form.shift_hours].map(Number)
    const paidLeaveDays=Number(form.paid_leave_days||0)
    const breakMinutes=Number(form.break_minutes||0)
    const graceMinutes=Number(form.grace_minutes||0)
    const deliveryCommission=Number(form.delivery_commission_per_order||0)
    if((activeTab==='drivers'&&(!Number.isFinite(deliveryCommission)||deliveryCommission<0))){setError('عمولة الأوردر لازم تكون رقم صحيح غير سالب');return}
    if(numeric.some(v=>!Number.isFinite(v)||v<0)||numeric[3]<=0||!Number.isInteger(paidLeaveDays)||paidLeaveDays<0||!Number.isInteger(breakMinutes)||breakMinutes<0||!Number.isInteger(graceMinutes)||graceMinutes<0){setError('راجع قيم الراتب والساعات والإجازات المدفوعة');return}
    if(Boolean(form.shift_start)!==Boolean(form.shift_end)){setError('حدد موعد الحضور والانصراف معًا أو اتركهما فارغين');return}
    setSaving(true);setError('');setMessage('')
    const employeeFields={employee_type:activeTab==='drivers'?'driver':'employee',branch_id:form.branch_id||null,employee_code:form.employee_code.trim()||null,
      name:form.name.trim(),job_title:form.job_title.trim(),department:form.department.trim()||null,
      phone:form.phone.trim()||null,landline:form.landline.trim()||null,address:form.address.trim()||null,
      hire_date:form.hire_date||null,emergency_contact_name:form.emergency_contact_name.trim()||null,
      emergency_contact_phone:form.emergency_contact_phone.trim()||null,notes:form.notes.trim()||null}
    const salaryFields={base_salary:numeric[0],overtime_hour_rate:numeric[1],shortage_hour_rate:numeric[2],paid_leave_days:paidLeaveDays,shift_start:form.shift_start||null,shift_end:form.shift_end||null,shift_hours:numeric[3],break_minutes:breakMinutes,grace_minutes:graceMinutes}
    const payload={...(editingId?(canOpen('employees.edit')?employeeFields:{}):{restaurant_id:restaurantId,...employeeFields}),
      ...(canOpen('employees.salary.edit')?salaryFields:{}),
      ...(canOpen('employees.drivers.manage')&&activeTab==='drivers'?{delivery_commission_per_order:deliveryCommission}:{})}
    let employeeId=editingId
    const result=editingId
      ? await supabase.from('employees').update(payload).eq('id',editingId)
      : await supabase.from('employees').insert(payload).select('id').single()
    if(result.error)setError(result.error.message)
    else {
      if(!editingId && result.data) employeeId=result.data.id
      if(form.pin.trim()) {
        const pinResult=await supabase.rpc('set_employee_pin',{p_employee_id:employeeId,p_pin:form.pin.trim()})
        if(pinResult.error){setError('تم حفظ بيانات الموظف لكن تعذر حفظ الرقم السري: '+pinResult.error.message);setSaving(false);await load();return}
      }
      setMessage(editingId?(form.pin.trim()?'تم تحديث بيانات الموظف والرقم السري':'تم تحديث بيانات الموظف'):'تمت إضافة الموظف وحفظ الرقم السري')
      setShowForm(false);setForm(emptyForm);setEditingId('');await load()
    }
    setSaving(false)
  }
  const toggleActive=async(employee:Employee)=>{
    if(!supabase)return
    const result=await supabase.from('employees').update({is_active:!employee.is_active}).eq('id',employee.id)
    if(result.error)setError(result.error.message);else await load()
  }
  const deleteEmployee=async(employee:Employee)=>{
    if(!supabase)return
    const confirmed=window.confirm(`هل أنت متأكد من حذف الموظف «${employee.name}» نهائيًا؟ سيتم حذف سجل حضوره وانصرافه وكود PIN الخاص به، ولا يمكن التراجع عن الحذف.`)
    if(!confirmed)return
    setError('');setMessage('')
    const result=await supabase.from('employees').delete().eq('id',employee.id).eq('restaurant_id',restaurantId)
    if(result.error){setError('تعذر حذف الموظف: '+result.error.message);return}
    if(reportEmployee?.id===employee.id){setReportEmployee(null);setReportRows([]);setEditingAttendance(null)}
    setMessage('تم حذف الموظف وكل البيانات المرتبطة به')
    await load()
  }
  const tabEmployees=useMemo(()=>employees.filter(e=>e.employee_type===(activeTab==='drivers'?'driver':activeTab==='external'?'external_driver':'employee')),[employees,activeTab])
  const visible=useMemo(()=>tabEmployees.filter(e=>filter==='all'||(filter==='active'?e.is_active:!e.is_active)),[tabEmployees,filter])
  const field=(label:string,key:keyof EmployeeForm,type='text',required=false,permission='employees.edit')=><label className="employee-field">{label}{required&&<b>*</b>}<input type={type} value={form[key]} disabled={permission==='employees.salary.edit'||permission==='employees.drivers.manage'?!canOpen(permission):!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,[key]:e.target.value}))}/></label>
  const canViewSalary=canOpen('employees.salary.view')||canOpen('employees.salary.edit')||canOpen('employees.payroll.view')||canOpen('employees.payroll.print')

  return <div className="employees-page" dir="rtl">
    <header className="employees-header">
      <button className="employees-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Users size={22}/> إدارة الموظفين</h1><p>بيانات الموظفين والرواتب وعدد ساعات العمل وPIN الحضور والانصراف</p></div>
      {canOpen('employees.create')&&<button className="employees-add" onClick={startNew}><UserPlus size={17}/> {activeTab==='drivers'?'إضافة طيار':activeTab==='external'?'إضافة طيار خارجي':'إضافة موظف'}</button>}
    </header>
    {(canViewEmployeeDetails||canViewSalary||canOpen('employees.drivers.manage'))&&<div className="employees-tabs">{(canViewEmployeeDetails||canViewSalary)&&<button className={activeTab==='employees'?'active':''} onClick={()=>{setActiveTab('employees');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>الموظفون العاديون ({employees.filter(e=>e.employee_type==='employee').length})</button>}{(canViewEmployeeDetails||canViewSalary||canOpen('employees.drivers.manage'))&&<button className={activeTab==='drivers'?'active':''} onClick={()=>{setActiveTab('drivers');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>الطيارين ({employees.filter(e=>e.employee_type==='driver').length})</button>}{(canViewEmployeeDetails||canOpen('employees.drivers.manage'))&&<button className={activeTab==='external'?'active':''} onClick={()=>{setActiveTab('external');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>طيار خارجي ({employees.filter(e=>e.employee_type==='external_driver').length})</button>}</div>}
    {error&&<p className="employees-alert error">{error}</p>}
    {message&&<p className="employees-alert success">{message}</p>}
    {showForm&&<section className="employees-form-panel">
      <div className="employees-form-title"><h2>{editingId?(activeTab==='drivers'?'تعديل بيانات طيار':activeTab==='external'?'تعديل بيانات طيار خارجي':'تعديل بيانات موظف'):(activeTab==='drivers'?'إضافة طيار جديد':activeTab==='external'?'إضافة طيار خارجي جديد':'إضافة موظف جديد')}</h2><button onClick={()=>setShowForm(false)}>إغلاق</button></div>
      <div className="employees-form-grid">
        {activeTab==='external'?<>{field('اسم الطيار الخارجي','name','text',true)}{field('رقم الموبايل','phone','tel')}{field('رقم أرضي','landline','tel')}{field('كود / رقم تعريفي','employee_code')}{field('عمولة الطيار لكل أوردر (جنيه)','delivery_commission_per_order','number',false,'employees.drivers.manage')}<label className="employee-field">الفرع<select value={form.branch_id} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,branch_id:e.target.value}))}><option value="">بدون تحديد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="employee-field employee-field-wide">العنوان<textarea rows={2} value={form.address} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,address:e.target.value}))}/></label><label className="employee-field employee-field-wide">ملاحظات<textarea rows={2} value={form.notes} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,notes:e.target.value}))}/></label></>:<>{field('اسم الموظف','name','text',true)}
        {field('الوظيفة','job_title','text',true)}
        {field('القسم','department')}
        {field('كود الموظف','employee_code')}
        {field(editingId?'PIN حضور وانصراف جديد (اختياري)':'PIN الحضور والانصراف','pin','password',!editingId)}
        {field('رقم الموبايل','phone','tel')}
        {field('رقم أرضي','landline','tel')}
        <label className="employee-field">الفرع<select value={form.branch_id} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,branch_id:e.target.value}))}><option value="">بدون تحديد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        {field('تاريخ التعيين','hire_date','date')}
        {canViewSalary&&field('الراتب الأساسي','base_salary','number',false,'employees.salary.edit')}
        {canViewSalary&&field('عدد الإجازات المدفوعة','paid_leave_days','number',false,'employees.salary.edit')}
        {activeTab==='drivers'&&canOpen('employees.drivers.manage')&&field('عمولة الطيار لكل أوردر (جنيه)','delivery_commission_per_order','number',false,'employees.drivers.manage')}
        {canViewSalary&&field('سعر ساعة الإضافي','overtime_hour_rate','number',false,'employees.salary.edit')}
        {canViewSalary&&field('سعر ساعة العجز','shortage_hour_rate','number',false,'employees.salary.edit')}
        {canViewSalary&&field('عدد ساعات العمل المطلوبة يوميًا','shift_hours','number',false,'employees.salary.edit')}
        {canViewSalary&&field('موعد الحضور (اختياري)','shift_start','time',false,'employees.salary.edit')}
        {canViewSalary&&field('موعد الانصراف (اختياري)','shift_end','time',false,'employees.salary.edit')}
        {canViewSalary&&field('مدة الراحة بالدقائق','break_minutes','number',false,'employees.salary.edit')}
        {canViewSalary&&field('سماح التأخير بالدقائق','grace_minutes','number',false,'employees.salary.edit')}
        {field('اسم شخص للطوارئ','emergency_contact_name')}
        {field('رقم شخص للطوارئ','emergency_contact_phone','tel')}
        <label className="employee-field employee-field-wide">العنوان<textarea rows={2} value={form.address} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,address:e.target.value}))}/></label>
        <label className="employee-field employee-field-wide">ملاحظات<textarea rows={2} value={form.notes} disabled={!(editingId?canOpen('employees.edit'):canOpen('employees.create'))} onChange={e=>setForm(s=>({...s,notes:e.target.value}))}/></label></>}
      </div>
      <div className="employees-form-actions"><button className="employees-save" onClick={()=>void save()} disabled={saving}><Save size={16}/>{saving?'جارٍ الحفظ...':activeTab==='drivers'?'حفظ بيانات الطيار':activeTab==='external'?'حفظ بيانات الطيار الخارجي':'حفظ بيانات الموظف'}</button><button onClick={()=>setShowForm(false)}>إلغاء</button></div>
    </section>}
    <main className="employees-list-panel">
      <div className="employees-list-head"><div><h2>{activeTab==='drivers'?'قائمة الطيارين':activeTab==='external'?'قائمة الطيارين الخارجيين':'قائمة الموظفين'}</h2><small>الإجمالي: {tabEmployees.length}</small></div><select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="active">الموظفون النشطون</option><option value="inactive">الموقوفون</option><option value="all">الكل</option></select></div>
      {loading?<p className="employees-empty">جارٍ تحميل الموظفين...</p>:visible.length===0?<p className="employees-empty">لا توجد سجلات في هذا التصنيف.</p>:
      <div className="employees-table-wrap"><table className="employees-table"><thead><tr>{canViewEmployeeDetails&&<th>الكود</th>}<th>الاسم</th>{activeTab!=='external'&&<th>الوظيفة</th>}{canViewEmployeeDetails&&activeTab!=='external'&&<th>القسم</th>}{canViewEmployeeDetails&&<th>الموبايل</th>}{canViewEmployeeDetails&&activeTab!=='employees'&&canOpen('employees.drivers.manage')&&<th>عمولة الأوردر</th>}{canViewSalary&&activeTab!=='external'&&<><th>الراتب</th><th>ساعة إضافي</th><th>ساعة عجز</th></>}<th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>
        {visible.map(employee=><tr key={employee.id}>{canViewEmployeeDetails&&<td>{employee.employee_code||'—'}</td>}<td>{employee.name}</td>{activeTab!=='external'&&<td>{employee.job_title||'—'}</td>}{canViewEmployeeDetails&&activeTab!=='external'&&<td>{employee.department||'—'}</td>}{canViewEmployeeDetails&&<td>{employee.phone||'—'}</td>}{activeTab!=='employees'&&canOpen('employees.drivers.manage')&&<td>{Number(employee.delivery_commission_per_order||0).toFixed(2)} ج.م</td>}{activeTab!=='external'&&canViewSalary&&<><td>{Number(employee.base_salary).toFixed(2)}</td><td>{Number(employee.overtime_hour_rate).toFixed(2)}</td><td>{Number(employee.shortage_hour_rate).toFixed(2)}</td></>}<td><span className={employee.is_active?'employee-status active':'employee-status inactive'}>{employee.is_active?'نشط':'موقوف'}</span></td><td><div className="employees-row-actions">{employee.employee_type!=='external_driver'&&(canOpen('attendance.view')||canOpen('employees.payroll.view')||canOpen('employees.payroll.print'))&&<button onClick={()=>void openAttendanceReport(employee)} title="سجل الحضور والانصراف والمرتب"><CalendarDays size={15}/></button>}{(canOpen('employees.edit')||canOpen('employees.salary.edit')||canOpen('employees.drivers.manage'))&&<button onClick={()=>startEdit(employee)} title="تعديل"><Pencil size={15}/></button>}{canOpen('employees.edit')&&<button onClick={()=>void toggleActive(employee)} title={employee.is_active?'إيقاف':'تفعيل'}>{employee.is_active?<UserX size={15}/>:<UserCheck size={15}/>}</button>}{canOpen('employees.delete')&&<button onClick={()=>void deleteEmployee(employee)} title="حذف الموظف نهائيًا"><Trash2 size={15}/></button>}</div></td></tr>)}
      </tbody></table></div>}
    </main>
    {reportEmployee&&<section className="employees-form-panel employee-attendance-month-report">
      <div className="employees-form-title"><h2>سجل الحضور والانصراف — {reportEmployee.name}</h2><div className="employees-report-actions">{canOpen('employees.payroll.print')&&<button onClick={()=>window.print()} disabled={!reportMonthRecord}>طباعة التقرير</button>}<button onClick={()=>setReportEmployee(null)}>إغلاق التقرير</button></div></div>
      <div className="employees-list-head"><strong>الشهر</strong><input type="month" value={reportMonth} onChange={e=>{setReportMonth(e.target.value);void loadAttendanceReport(reportEmployee.id,e.target.value)}}/><strong>{reportMonthRecord?(reportMonthRecord.status==='closed'?'سجل شهري مغلق':'سجل شهري مفتوح'):'لا يوجد سجل لهذا الشهر'}</strong></div>
      {reportError&&<p className="employees-alert error">{reportError}</p>}
      {reportLoading?<p className="employees-empty">جارٍ تحميل سجل الشهر...</p>:!reportMonthRecord?<p className="employees-empty">لا يوجد سجل شهري لهذا الموظف في الشهر المحدد.</p>:reportRows.length===0?<p className="employees-empty">السجل الشهري موجود، ولم تُسجل حركات يومية حتى الآن.</p>:
      <div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>التاريخ</th><th>الحضور</th><th>الانصراف</th><th>ساعات العمل / الحالة</th><th>الأوفر</th><th>العجز</th><th>تعديل</th></tr></thead><tbody>
        {reportRows.map(row=><tr key={row.id}><td>{new Date(row.work_date+'T12:00:00').toLocaleDateString('ar-EG-u-nu-latn')}</td><td>{attendanceTime(row.check_in_at)}</td><td>{attendanceTime(row.check_out_at)}</td><td>{row.check_in_at&&row.check_out_at?duration(Number(row.actual_minutes||0)):(row.status==='absent'?'غياب':row.status==='missing_checkout'||(row.check_in_at&&!row.check_out_at)?'غياب - بدون انصراف':row.status==='missing_checkin'?'غياب تسجيل حضور':'لم يكتمل التسجيل')}</td><td>{row.check_in_at&&row.check_out_at?duration(Number(row.overtime_minutes||0)):'0 س 0 د'}</td><td>{duration(row.check_in_at&&row.check_out_at?Number(row.shortage_minutes||0):Math.max(Number(row.shortage_minutes||0),Number(row.scheduled_minutes||0)))}</td><td>{canOpen('attendance.manage')&&<button onClick={()=>editAttendance(row)}>تعديل</button>}</td></tr>)}
      </tbody></table></div>}
      {editingAttendance&&canOpen('attendance.manage')&&<div className="employees-form-panel">
        <div className="employees-form-title"><h3>تعديل حركة يوم {editingAttendance.work_date}</h3><button onClick={()=>setEditingAttendance(null)}>إلغاء</button></div>
        <div className="employees-form-grid">
          <label className="employee-field">وقت الحضور<input type="time" value={attendanceEdit.checkIn} onChange={e=>setAttendanceEdit(s=>({...s,checkIn:e.target.value}))}/></label>
          <label className="employee-field">وقت الانصراف<input type="time" value={attendanceEdit.checkOut} onChange={e=>setAttendanceEdit(s=>({...s,checkOut:e.target.value}))}/></label>
        </div>
        <div className="employees-form-actions"><button className="employees-save" onClick={()=>void saveAttendanceEdit()} disabled={attendanceSaving}>{attendanceSaving?'جارٍ الحفظ...':'اعتماد التعديل'}</button></div>
      </div>}
      {(canOpen('attendance.audit.view')||canOpen('attendance.manage'))&&auditRows.length>0&&<div className="employees-audit-panel"><h3>سجل اعتماد التعديلات</h3><div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>وقت الاعتماد</th><th>المدير</th><th>القيم قبل التعديل</th><th>القيم بعد التعديل</th></tr></thead><tbody>{auditRows.map(audit=><tr key={audit.id}><td>{new Date(audit.created_at).toLocaleString('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo'})}</td><td>{audit.manager_email||'مدير النظام'}</td><td>{audit.old_values.check_in_at?attendanceTime(String(audit.old_values.check_in_at)):'—'} / {audit.old_values.check_out_at?attendanceTime(String(audit.old_values.check_out_at)):'—'}</td><td>{audit.new_values.check_in_at?attendanceTime(String(audit.new_values.check_in_at)):'—'} / {audit.new_values.check_out_at?attendanceTime(String(audit.new_values.check_out_at)):'—'}</td></tr>)}</tbody></table></div></div>}
      {canViewSalary&&(canOpen('employees.payroll.view')||canOpen('employees.payroll.print'))&&(() => {
        const completedRows=reportRows.filter(row=>Boolean(row.check_in_at&&row.check_out_at))
        const workedDays=completedRows.length
        const dailyRate=Number(reportEmployee.base_salary||0)/30
        const workedPay=workedDays*dailyRate
        const paidLeaveDays=Number(reportEmployee.paid_leave_days||0)
        const paidLeavePay=paidLeaveDays*dailyRate
        const overtimeMinutes=completedRows.reduce((sum,row)=>sum+Number(row.overtime_minutes||0),0)
        const shortageMinutes=completedRows.reduce((sum,row)=>sum+Number(row.shortage_minutes||0),0)
        const netMinutes=overtimeMinutes-shortageMinutes
        const adjustment=netMinutes>=0?netMinutes/60*Number(reportEmployee.overtime_hour_rate||0):netMinutes/60*Number(reportEmployee.shortage_hour_rate||0)
        const totalSalary=workedPay+paidLeavePay+adjustment
        return <div className="employees-form-actions">
          <strong>أيام العمل الفعلية: {workedDays} يوم</strong>
          <strong>سعر اليوم: {dailyRate.toFixed(2)} ج.م</strong>
          <strong>أجر أيام العمل: {workedPay.toFixed(2)} ج.م</strong>
          <strong>الإجازات المدفوعة: {paidLeaveDays} يوم = {paidLeavePay.toFixed(2)} ج.م</strong>
          <strong>إجمالي الأوفر في أيام العمل: {duration(overtimeMinutes)}</strong>
          <strong>إجمالي العجز في أيام العمل: {duration(shortageMinutes)}</strong>
          <strong>صافي الساعات (الأوفر − العجز): {duration(Math.abs(netMinutes))} {netMinutes>0?'أوفر':netMinutes<0?'عجز':'متساوي'}</strong>
          <strong>تسوية الساعات: {adjustment>=0?'+':''}{adjustment.toFixed(2)} ج.م</strong>
          <strong>إجمالي المرتب: {totalSalary.toFixed(2)} ج.م</strong>
        </div>
      })()}
    </section>}
    <p className="employees-note">يمكن فتح سجل أي موظف لمراجعة حضوره وانصرافه اليومي وإجمالي الأوفر والعجز لكل شهر.</p>
  </div>
}
