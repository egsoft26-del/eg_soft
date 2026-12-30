import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Users, UserPlus, Save, Pencil, UserX, UserCheck, CalendarDays, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput, normalizeIntegerInput } from '../lib/numbers'
import { printHeaderName } from '../lib/restaurantName'
import { askConfirm } from '../lib/dialogs'

type Props = { onBack: () => void; canOpen: (permission: string) => boolean }
// بيانات الراتب وعمولة الطيار مش في جدول الموظفين نفسه للـAPI: السكيما بتقفل الأعمدة دي
// وبتفتحها بس لصاحب المحل من خلال واجهات مخصصة. فالحقول دي بتيجي اختيارية، وبتظهر
// وتتحفظ بس للمستخدم اللي معاه صلاحية الراتب.
type Employee = {
  id: string; employee_type: 'employee' | 'driver' | 'external_driver'; employee_code: string | null; name: string; job_title: string; department: string | null;
  phone: string | null; landline: string | null; address: string | null; base_salary?: number; delivery_commission_per_order?: number;
  overtime_hour_rate?: number; shortage_hour_rate?: number; shift_start?: string | null; shift_end?: string | null; shift_hours?: number;
  break_minutes?: number; grace_minutes?: number; hire_date: string | null; branch_id: string | null;
  emergency_contact_name: string | null; emergency_contact_phone: string | null; notes: string | null; is_active: boolean
}
type Branch = { id: string; name: string }
type AttendanceRow = { id:string; work_date:string; check_in_at:string|null; check_out_at:string|null; actual_minutes:number|null; overtime_minutes:number|null; shortage_minutes:number|null; status:string; scheduled_minutes:number; break_minutes:number }
type AttendanceAudit = {id:string;manager_email:string|null;old_values:Record<string,unknown>;new_values:Record<string,unknown>;created_at:string}
type AttendanceMonth = {id:string;status:'open'|'closed';month_start:string;closed_at:string|null;paid_leave_days?:number|null}
type EmployeeForm = {
  employee_code: string; name: string; job_title: string; department: string; phone: string; landline: string;
  address: string; pin: string; base_salary: string; delivery_commission_per_order: string; overtime_hour_rate: string; shortage_hour_rate: string;
  shift_start: string; shift_end: string; shift_hours: string; break_minutes: string; grace_minutes: string; hire_date: string;
  branch_id: string; emergency_contact_name: string; emergency_contact_phone: string; notes: string
}
const currentMonth=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'})
const duration=(minutes:number)=>Math.floor(minutes/60)+' س '+(minutes%60)+' د'
const attendanceTime=(value:string|null)=>value?new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(value)):'—'
const emptyForm: EmployeeForm = {
  employee_code:'', name:'', job_title:'', department:'', phone:'', landline:'', address:'', pin:'',
  base_salary:'0', delivery_commission_per_order:'0', overtime_hour_rate:'0', shortage_hour_rate:'0', shift_start:'', shift_end:'', shift_hours:'8',
  break_minutes:'0', grace_minutes:'0', hire_date:'', branch_id:'', emergency_contact_name:'',
  emergency_contact_phone:'', notes:''
}

export default function EmployeesManagementPage({ onBack, canOpen }: Props) {
  const [activeTab,setActiveTab]=useState<'employees'|'drivers'|'external'>('employees')
  const [restaurantId,setRestaurantId]=useState('')
  const [restaurantName,setRestaurantName]=useState('')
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
  // الخصومات وملخص الراتب للشهر المفتوح: كل الحساب في الدالة employee_month_summary،
  // فالشاشة ما بتحسبش بنفسها عشان الرقم ما يختلفش بين شاشة وتانية.
  type SalarySummary={employee_id:string;employee_name:string;month_start:string;month_id:string;month_status:string;present_days:number;absent_days:number;leave_days_taken:number;paid_leave_allowance:number;required_days:number;worked_days:number;extra_days:number;short_days:number;extra_days_pay:number;short_days_deduction:number;overtime_minutes:number;shortage_minutes:number;base_salary:number;day_value:number;day_value_basis:string;overtime_pay:number;shortage_pay:number;money_deductions:number;time_deduction_days:number;time_deduction_value:number;money_incentives:number;time_incentive_days:number;time_incentive_value:number;total_incentives:number;attendance_recorded:boolean;net_before_deductions:number;net_salary:number}
  type AdjustmentDirection='deduction'|'incentive'
  type DeductionRow={id:string;kind:'money'|'time';direction:AdjustmentDirection;amount:number;days:number;reason:string|null;created_at:string}
  const [salarySummary,setSalarySummary]=useState<SalarySummary|null>(null)
  const [deductions,setDeductions]=useState<DeductionRow[]>([])
  const [payrollError,setPayrollError]=useState('')
  // مواعيد فتح وإغلاق المكان: الحضور بيتسوّى عليها لوحده.
  const [placeOpen,setPlaceOpen]=useState('08:00')
  const [placeClose,setPlaceClose]=useState('01:00')
  const [windowSaving,setWindowSaving]=useState(false)
  const [windowNotice,setWindowNotice]=useState('')
  const [settleBusy,setSettleBusy]=useState(false)
  const [shiftHours,setShiftHours]=useState('8')
  const [cutoffHour,setCutoffHour]=useState('6')
  const [deductionForm,setDeductionForm]=useState<{kind:'money'|'time';direction:AdjustmentDirection;amount:string;days:string;reason:string}>({kind:'money',direction:'deduction',amount:'',days:'0.5',reason:''})
  const [deductionSaving,setDeductionSaving]=useState(false)
  // أيام الإجازة المدفوعة للشهر المفتوح: أول شهر 3 وبعدها 4، وصاحب المحل بيعدّلها من هنا.
  const [monthAllowance,setMonthAllowance]=useState('0')
  const [allowanceSaving,setAllowanceSaving]=useState(false)

  // صلاحية الراتب: مفيش مفتاح ليها في شاشة الصلاحيات، فاللي بيشوفها فعليًا صاحب المحل بس.
  // القرار ده بيطابق قاعدة البيانات: أعمدة الراتب مقفولة على الـAPI ومتاحة للمالك بس.
  const canSeeSalary=canOpen('employees.salary.view')||canOpen('employees.salary.edit')

  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');setLoading(false);return}
    const restaurant=await supabase.from('restaurants').select('id,name').eq('is_active',true).limit(1).maybeSingle()
    if(restaurant.error||!restaurant.data){setError(describeDbError(restaurant.error, 'لم يتم العثور على المطعم'));setLoading(false);return}
    setRestaurantId(restaurant.data.id)
    setRestaurantName(String(restaurant.data.name||''))
    const windowRow = await supabase.from('restaurants').select('place_open_time,place_close_time,shift_hours,attendance_cutoff_hour').eq('id', restaurant.data.id).maybeSingle()
    if (!windowRow.error && windowRow.data) {
      const row = windowRow.data as { place_open_time?: string | null; place_close_time?: string | null; shift_hours?: number | string | null; attendance_cutoff_hour?: number | null }
      setPlaceOpen(String(row.place_open_time || '08:00').slice(0, 5))
      setPlaceClose(String(row.place_close_time || '01:00').slice(0, 5))
      setShiftHours(String(row.shift_hours ?? 8))
      setCutoffHour(String(row.attendance_cutoff_hour ?? 6))
    }
    // القائمة بتتقرا من واجهات السكيما بدل جدول employees: القراءة المباشرة بـ select('*')
    // بتطلب أعمدة الراتب المقفولة على دور التطبيق، فقاعدة البيانات بترفض الطلب كله.
    const [branchResult,employeeResult]=await Promise.all([
      supabase.from('branches').select('id,name').eq('restaurant_id',restaurant.data.id).eq('is_active',true).order('name'),
      supabase.from('employee_public_directory').select('*').eq('restaurant_id',restaurant.data.id).order('name')
    ])
    if(branchResult.error)setError(describeDbError(branchResult.error, 'تعذر تنفيذ العملية'));else setBranches(branchResult.data||[])
    if(employeeResult.error){setError(describeDbError(employeeResult.error, 'تعذر تنفيذ العملية'));setEmployees([])}
    else{
      const directory=(employeeResult.data||[]) as Employee[]
      // واجهة الراتب وواجهة العمولة بيرجعوا فاضي لو المستخدم مش معاه الصلاحية، وده المقصود.
      const [salaryResult,commissionResult]=await Promise.all([
        supabase.from('employee_salary_directory').select('*'),
        supabase.from('employee_driver_commission_directory').select('*')
      ])
      const byId=<T extends {id:string}>(rows:T[]|null|undefined)=>new Map((rows||[]).map(row=>[row.id,row]))
      const salaryById=byId(salaryResult.data as (Partial<Employee>&{id:string})[]|null)
      const commissionById=byId(commissionResult.data as (Partial<Employee>&{id:string})[]|null)
      setEmployees(directory.map(employee=>({...employee,...(salaryById.get(employee.id)||{}),...(commissionById.get(employee.id)||{})})))
    }
    setLoading(false)
  }
  useEffect(()=>{void load()},[])

  const loadAttendanceReport=async(employeeId:string,month:string)=>{if(!supabase||!month)return;setReportLoading(true);setReportError('');const start=month+'-01';
    // التسوية بتحصل لوحدها على مواعيد المكان قبل ما السجل يظهر، عشان اليوم الناقص
    // يبان بحالته الحقيقية من غير ما حد يفتكر يضغط زرار.
    await supabase.rpc('settle_attendance_window',{p_employee_id:employeeId,p_month_start:start})
    // سجل الشهر بيتعمل لو مش موجود، عشان الخصم والحافز يتسجلوا على الشهر ده بالظبط
    // حتى لو لسه مفيش أي حركة حضور.
    await supabase.rpc('employee_month_ensure',{p_employee_id:employeeId,p_month_start:start})
    const monthResult=await supabase.from('employee_attendance_months').select('id,status,month_start,closed_at').eq('employee_id',employeeId).eq('month_start',start).maybeSingle();if(monthResult.error){setReportError(describeDbError(monthResult.error, 'تعذر تنفيذ العملية'));setReportMonthRecord(null);setReportRows([]);setAuditRows([]);setReportLoading(false);return}if(!monthResult.data){setReportMonthRecord(null);setReportRows([]);setAuditRows([]);setReportLoading(false);return}const monthly=monthResult.data as AttendanceMonth;setReportMonthRecord(monthly);setMonthAllowance(String(monthly.paid_leave_days??0));const result=await supabase.from('employee_attendance').select('id,work_date,check_in_at,check_out_at,actual_minutes,overtime_minutes,shortage_minutes,status,scheduled_minutes,break_minutes').eq('attendance_month_id',monthly.id).order('work_date',{ascending:true});if(result.error){setReportError(describeDbError(result.error, 'تعذر تنفيذ العملية'));setReportLoading(false);return}const rows=(result.data||[]) as AttendanceRow[];setReportRows(rows);if(rows.length){const audit=await supabase.from('employee_attendance_audit').select('id,manager_email,old_values,new_values,created_at').eq('employee_id',employeeId).in('attendance_id',rows.map(row=>row.id)).order('created_at',{ascending:false});if(audit.error)setReportError(describeDbError(audit.error, 'تعذر تنفيذ العملية'));else setAuditRows((audit.data||[]) as AttendanceAudit[])}else setAuditRows([]);setReportLoading(false)}
  const loadPayroll=async(employeeId:string,month:string)=>{
    if(!supabase||!month){setSalarySummary(null);setDeductions([]);return}
    const start=month+'-01'
    const summary=await supabase.rpc('employee_month_summary',{p_employee_id:employeeId,p_month_start:start})
    // لو الملخص رجع بخطأ بنقوله، بدل ما البلوك يختفي من غير سبب ويبان كأنه مش موجود.
    if(summary.error){setSalarySummary(null);setPayrollError(describeDbError(summary.error,'تعذر حساب ملخص الشهر'))}else{setSalarySummary((summary.data||null) as SalarySummary|null);setPayrollError('')}
    const rows=await supabase.from('employee_deductions').select('id,kind,direction,amount,days,reason,created_at').eq('employee_id',employeeId).order('created_at',{ascending:false})
    setDeductions(rows.error?[]:((rows.data||[]) as DeductionRow[]))
  }
  const savePlaceWindow=async()=>{
    if(!supabase||!restaurantId||windowSaving)return
    const hours=Number(shiftHours)
    if(!Number.isFinite(hours)||hours<=0||hours>24){setReportError('عدد ساعات الشفت لازم يكون أكبر من صفر وأقل من 24');return}
    const cutoff=Number(cutoffHour)
    if(!Number.isInteger(cutoff)||cutoff<0||cutoff>23){setReportError('بداية يوم العمل لازم تكون من 0 إلى 23');return}
    if(placeOpen===placeClose){setReportError('ميعاد الفتح وميعاد الإغلاق ما ينفعش يكونوا نفس الوقت');return}
    setWindowSaving(true);setWindowNotice('');setReportError('')
    const result=await supabase.from('restaurants').update({place_open_time:placeOpen,place_close_time:placeClose,shift_hours:hours}).eq('id',restaurantId)
    if(result.error){setWindowSaving(false);setReportError(describeDbError(result.error,'تعذر حفظ إعدادات الحضور'));return}
    const cutoffResult=await supabase.rpc('set_employee_attendance_cutoff',{p_restaurant_id:restaurantId,p_cutoff_hour:cutoff})
    setWindowSaving(false)
    if(cutoffResult.error){setReportError(describeDbError(cutoffResult.error,'تعذر حفظ بداية يوم العمل'));return}
    setWindowNotice('اتحفظت إعدادات الحضور، وهي شاملة كل الموظفين.')
  }
  const settleAttendance=async()=>{
    if(!supabase||!restaurantId||settleBusy)return
    setSettleBusy(true);setWindowNotice('');setReportError('')
    const result=await supabase.rpc('settle_attendance_windows',{p_restaurant_id:restaurantId,p_month_start:reportMonth+'-01'})
    setSettleBusy(false)
    if(result.error){setReportError(describeDbError(result.error,'تعذر تسوية الحضور'));return}
    const data=(result.data||{}) as {auto_checkout?:number;auto_checkin?:number;auto_leave?:number}
    setWindowNotice('اتسوّى حضور الشهر: '+Number(data.auto_checkout||0)+' انصراف تلقائي، و'+Number(data.auto_checkin||0)+' حضور تلقائي، و'+Number(data.auto_leave||0)+' يوم اتسجل إجازة.')
    if(reportEmployee)await loadAttendanceReport(reportEmployee.id,reportMonth)
  }
  const saveMonthAllowance=async()=>{
    if(!supabase||!reportMonthRecord||allowanceSaving)return
    const value=Math.max(0,Math.round(Number(monthAllowance||0)))
    setAllowanceSaving(true);setReportError('')
    const updated=await supabase.from('employee_attendance_months').update({paid_leave_days:value}).eq('id',reportMonthRecord.id)
    if(updated.error)setReportError(describeDbError(updated.error,'تعذر تنفيذ العملية'))
    else if(reportEmployee)await loadPayroll(reportEmployee.id,reportMonth)
    setAllowanceSaving(false)
  }
  const addDeduction=async()=>{
    if(!supabase||!reportEmployee||!reportMonthRecord||deductionSaving)return
    const kind=deductionForm.kind
    const direction=deductionForm.direction
    const word=direction==='incentive'?'الحافز':'الخصم'
    const amount=Number(deductionForm.amount||0)
    const days=Number(deductionForm.days||0)
    if(kind==='money'&&!(amount>0)){setReportError('اكتب مبلغ '+word+'.');return}
    if(kind==='time'&&!(days>0)){setReportError('حدد أيام أو جزء اليوم اللي هيتحسب '+word+'.');return}
    setDeductionSaving(true);setReportError('')
    const inserted=await supabase.from('employee_deductions').insert({restaurant_id:restaurantId,employee_id:reportEmployee.id,attendance_month_id:reportMonthRecord?.id||null,kind,direction,amount:kind==='money'?amount:0,days:kind==='time'?days:0,reason:deductionForm.reason.trim()||null})
    if(inserted.error)setReportError(describeDbError(inserted.error,'تعذر تنفيذ العملية'))
    else{setDeductionForm({kind:'money',direction:'deduction',amount:'',days:'0.5',reason:''});await loadPayroll(reportEmployee.id,reportMonth)}
    setDeductionSaving(false)
  }
  const removeDeduction=async(row:DeductionRow)=>{
    if(!supabase||!reportEmployee)return
    const result=await supabase.from('employee_deductions').delete().eq('id',row.id)
    if(result.error)setReportError(describeDbError(result.error,'تعذر تنفيذ العملية'))
    else await loadPayroll(reportEmployee.id,reportMonth)
  }
  const editAttendance=(row:AttendanceRow)=>{setEditingAttendance(row);setAttendanceEdit({checkIn:row.check_in_at?new Date(row.check_in_at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Africa/Cairo'}):'',checkOut:row.check_out_at?new Date(row.check_out_at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Africa/Cairo'}):''})}
  const saveAttendanceEdit=async()=>{if(!supabase||!editingAttendance||!reportEmployee||attendanceSaving)return;setAttendanceSaving(true);setReportError('');const result=await supabase.rpc('manager_update_employee_attendance',{p_attendance_id:editingAttendance.id,p_check_in_time:attendanceEdit.checkIn||null,p_check_out_time:attendanceEdit.checkOut||null});if(result.error)setReportError(describeDbError(result.error, 'تعذر تنفيذ العملية'));else{setEditingAttendance(null);await loadAttendanceReport(reportEmployee.id,reportMonth);await loadPayroll(reportEmployee.id,reportMonth)}setAttendanceSaving(false)}
  const openAttendanceReport=async(employee:Employee)=>{setReportEmployee(employee);setReportMonth(currentMonth());setReportMonthRecord(null);setReportRows([]);setAuditRows([]);setSalarySummary(null);setDeductions([]);await loadAttendanceReport(employee.id,currentMonth());await loadPayroll(employee.id,currentMonth())}
  const startNew=()=>{setEditingId('');setForm({...emptyForm,branch_id:branches[0]?.id||''});setShowForm(true);setError('');setMessage('')}
  const startEdit=(employee:Employee)=>{
    setEditingId(employee.id)
    setForm({
      employee_code:employee.employee_code||'',name:employee.name,job_title:employee.job_title,department:employee.department||'',
      phone:employee.phone||'',landline:employee.landline||'',address:employee.address||'',pin:'',base_salary:String(employee.base_salary??0),delivery_commission_per_order:String(employee.delivery_commission_per_order??0),
      overtime_hour_rate:String(employee.overtime_hour_rate??0),shortage_hour_rate:String(employee.shortage_hour_rate??0),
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
      const payload={restaurant_id:restaurantId,employee_type:'external_driver',branch_id:form.branch_id||null,employee_code:form.employee_code.trim()||null,name:form.name.trim(),job_title:'طيار خارجي',department:null,phone:form.phone.trim()||null,landline:form.landline.trim()||null,address:form.address.trim()||null,base_salary:0,delivery_commission_per_order:externalCommission,overtime_hour_rate:0,shortage_hour_rate:0,shift_start:null,shift_end:null,shift_hours:Number(shiftHours)||8,break_minutes:0,grace_minutes:0,hire_date:null,emergency_contact_name:null,emergency_contact_phone:null,notes:form.notes.trim()||null}
      const result=editingId?await supabase.from('employees').update(payload).eq('id',editingId):await supabase.from('employees').insert(payload)
      if(result.error)setError(describeDbError(result.error, 'تعذر تنفيذ العملية'));else{setMessage(editingId?'تم تحديث بيانات الطيار الخارجي':'تمت إضافة الطيار الخارجي');setShowForm(false);setForm(emptyForm);setEditingId('');await load()}
      setSaving(false);return
    }
    if(!form.name.trim()||!form.job_title.trim()){setError('اسم الموظف والوظيفة مطلوبين');return}
    if(!editingId && !/^[0-9]{4,8}$/.test(form.pin)){setError('حدد رقم سري للموظف من 4 إلى 8 أرقام');return}
    if(form.pin && !/^[0-9]{4,8}$/.test(form.pin)){setError('الرقم السري لازم يكون من 4 إلى 8 أرقام');return}
    const numeric=[form.base_salary,form.overtime_hour_rate,form.shortage_hour_rate,form.shift_hours].map(Number)
    const deliveryCommission=Number(form.delivery_commission_per_order||0)
    if((activeTab==='drivers'&&(!Number.isFinite(deliveryCommission)||deliveryCommission<0))){setError('عمولة الأوردر لازم تكون رقم صحيح غير سالب');return}
    if(numeric.some(v=>!Number.isFinite(v)||v<0)||numeric[3]<=0){setError('راجع قيم الراتب والإضافي والعجز، وعدد ساعات العمل المطلوبة لازم يكون أكبر من صفر');return}
    setSaving(true);setError('');setMessage('')
    const payload={
      restaurant_id:restaurantId,employee_type:activeTab==='drivers'?'driver':'employee',branch_id:form.branch_id||null,employee_code:form.employee_code.trim()||null,
      name:form.name.trim(),job_title:form.job_title.trim(),department:form.department.trim()||null,
      phone:form.phone.trim()||null,landline:form.landline.trim()||null,address:form.address.trim()||null,
      base_salary:numeric[0],delivery_commission_per_order:activeTab==='drivers'?deliveryCommission:0,overtime_hour_rate:numeric[1],shortage_hour_rate:numeric[2],
      shift_start:null,shift_end:null,shift_hours:Number(shiftHours)||8,break_minutes:0,grace_minutes:0,
      hire_date:form.hire_date||null,emergency_contact_name:form.emergency_contact_name.trim()||null,
      emergency_contact_phone:form.emergency_contact_phone.trim()||null,notes:form.notes.trim()||null
    }
    if(editingId){ delete (payload as any).shift_start; delete (payload as any).shift_end; delete (payload as any).break_minutes; delete (payload as any).grace_minutes }
    // من غير صلاحية الراتب مبنبعتش الأعمدة دي خالص، عشان الحفظ ميرفضش من حارس الحقول
    // ولا يكتب صفر مكان راتب حقيقي.
    if(!canSeeSalary){ delete (payload as any).base_salary; delete (payload as any).overtime_hour_rate; delete (payload as any).shortage_hour_rate; delete (payload as any).shift_hours }
    let employeeId=editingId
    const result=editingId
      ? await supabase.from('employees').update(payload).eq('id',editingId)
      : await supabase.from('employees').insert(payload).select('id').single()
    if(result.error)setError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else {
      if(!editingId) employeeId=result.data?.id || ''
      if(form.pin.trim()) {
        const pinResult=await supabase.rpc('set_employee_pin',{p_employee_id:employeeId,p_pin:form.pin.trim()})
        if(pinResult.error){setError('اتحفظت بيانات الموظف لكن ماقدرتش أحفظ الرقم السري: ' + describeDbError(pinResult.error, 'تعذر تنفيذ العملية'));setSaving(false);await load();return}
      }
      setMessage(editingId?(form.pin.trim()?'تم تحديث بيانات الموظف والرقم السري':'تم تحديث بيانات الموظف'):'تمت إضافة الموظف وحفظ الرقم السري')
      setShowForm(false);setForm(emptyForm);setEditingId('');await load()
    }
    setSaving(false)
  }
  const toggleActive=async(employee:Employee)=>{
    if(!supabase)return
    const result=await supabase.from('employees').update({is_active:!employee.is_active}).eq('id',employee.id)
    if(result.error)setError(describeDbError(result.error, 'تعذر تنفيذ العملية'));else await load()
  }
  const deleteEmployee=async(employee:Employee)=>{
    if(!supabase)return
    const confirmed=await askConfirm(`هل أنت متأكد من حذف الموظف «${employee.name}» نهائيًا؟ سيتم حذف سجل حضوره وانصرافه وكود PIN الخاص به، ولا يمكن التراجع عن الحذف.`)
    if(!confirmed)return
    setError('');setMessage('')
    const result=await supabase.from('employees').delete().eq('id',employee.id).eq('restaurant_id',restaurantId)
    if(result.error){setError('تعذر حذف الموظف: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'));return}
    if(reportEmployee?.id===employee.id){setReportEmployee(null);setReportRows([]);setEditingAttendance(null)}
    setMessage('تم حذف الموظف وكل البيانات المرتبطة به')
    await load()
  }
  const tabEmployees=useMemo(()=>employees.filter(e=>e.employee_type===(activeTab==='drivers'?'driver':activeTab==='external'?'external_driver':'employee')),[employees,activeTab])
  const visible=useMemo(()=>tabEmployees.filter(e=>filter==='all'||(filter==='active'?e.is_active:!e.is_active)),[tabEmployees,filter])
  // حقول الأرقام بتقبل الأرقام العربية (٠-٩): نوع number بيرفضها من لوحة المفاتيح العربية،
  // فالراتب أو الـ PIN كان بيترفض من غير ما المستخدم يفهم السبب.
  const amountFields: (keyof EmployeeForm)[]=['base_salary','delivery_commission_per_order','overtime_hour_rate','shortage_hour_rate']
  const integerFields: (keyof EmployeeForm)[]=['pin','shift_hours']
  const field=(label:string,key:keyof EmployeeForm,type='text',required=false)=>{
    const isAmount=amountFields.includes(key)
    const isInteger=integerFields.includes(key)
    // خانة الـ PIN تفضل مخفية (password) زي ما كانت، بس بتقبل الأرقام العربية كمان.
    const inputType=key==='pin'?'password':isAmount||isInteger?'text':type
    const inputMode=isAmount?'decimal':isInteger?'numeric':undefined
    return <label className="employee-field">{label}{required&&<b>*</b>}<input type={inputType} inputMode={inputMode} value={form[key]} onChange={e=>{
      const raw=e.target.value
      const value=key==='pin'?normalizeIntegerInput(raw).slice(0,8):isInteger?normalizeIntegerInput(raw):isAmount?normalizeAmountInput(raw):raw
      setForm(s=>({...s,[key]:value}))
    }}/></label>
  }

  return <div className="employees-page" dir="rtl">
    <header className="employees-header">
      <button className="employees-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Users size={22}/> إدارة الموظفين</h1><p>بيانات الموظفين والرواتب وعدد ساعات العمل وPIN الحضور والانصراف</p></div>
      <button className="employees-add" onClick={startNew} disabled={activeTab==='drivers' ? !canOpen('employees.drivers.manage') : !canOpen('employees.create')}><UserPlus size={17}/> {activeTab==='drivers'?'إضافة طيار':activeTab==='external'?'إضافة طيار خارجي':'إضافة موظف'}</button>
    </header>
    <div className="employees-tabs"><button className={activeTab==='employees'?'active':''} onClick={()=>{setActiveTab('employees');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>الموظفون العاديون ({employees.filter(e=>e.employee_type==='employee').length})</button><button className={activeTab==='drivers'?'active':''} onClick={()=>{setActiveTab('drivers');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>الطيارين ({employees.filter(e=>e.employee_type==='driver').length})</button><button className={activeTab==='external'?'active':''} onClick={()=>{setActiveTab('external');setShowForm(false);setReportEmployee(null);setFilter('active');setError('');setMessage('')}}>طيار خارجي ({employees.filter(e=>e.employee_type==='external_driver').length})</button></div>
    {error&&<p className="employees-alert error">{error}</p>}
    {message&&<p className="employees-alert success">{message}</p>}
    {windowNotice&&<p className="employees-alert ok">{windowNotice}</p>}
    {showForm&&<section className="employees-form-panel">
      <div className="employees-form-title"><h2>{editingId?(activeTab==='drivers'?'تعديل بيانات طيار':activeTab==='external'?'تعديل بيانات طيار خارجي':'تعديل بيانات موظف'):(activeTab==='drivers'?'إضافة طيار جديد':activeTab==='external'?'إضافة طيار خارجي جديد':'إضافة موظف جديد')}</h2><button onClick={()=>setShowForm(false)}>إغلاق</button></div>
      <div className="employees-form-grid">
        {activeTab==='external'?<>{field('اسم الطيار الخارجي','name','text',true)}{field('رقم الموبايل','phone','tel')}{field('رقم أرضي','landline','tel')}{field('كود / رقم تعريفي','employee_code')}{field('عمولة الطيار لكل أوردر (جنيه)','delivery_commission_per_order','number')}<label className="employee-field">الفرع<select value={form.branch_id} onChange={e=>setForm(s=>({...s,branch_id:e.target.value}))}><option value="">بدون تحديد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="employee-field employee-field-wide">العنوان<textarea rows={2} value={form.address} onChange={e=>setForm(s=>({...s,address:e.target.value}))}/></label><label className="employee-field employee-field-wide">ملاحظات<textarea rows={2} value={form.notes} onChange={e=>setForm(s=>({...s,notes:e.target.value}))}/></label></>:<>{field('اسم الموظف','name','text',true)}
        {field('الوظيفة','job_title','text',true)}
        {field('القسم','department')}
        {field('كود الموظف','employee_code')}
        {field(editingId?'PIN حضور وانصراف جديد (اختياري)':'PIN الحضور والانصراف','pin','password',!editingId)}
        {field('رقم الموبايل','phone','tel')}
        {field('رقم أرضي','landline','tel')}
        <label className="employee-field">الفرع<select value={form.branch_id} onChange={e=>setForm(s=>({...s,branch_id:e.target.value}))}><option value="">بدون تحديد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        {field('تاريخ التعيين','hire_date','date')}
        {canSeeSalary&&<>{field('الراتب الأساسي','base_salary','number')}
        {activeTab==='drivers'&&field('عمولة الطيار لكل أوردر (جنيه)','delivery_commission_per_order','number')}
        {field('سعر ساعة الإضافي','overtime_hour_rate','number')}
        {field('سعر ساعة العجز','shortage_hour_rate','number')}
        </>}
        {field('اسم شخص للطوارئ','emergency_contact_name')}
        {field('رقم شخص للطوارئ','emergency_contact_phone','tel')}
        <label className="employee-field employee-field-wide">العنوان<textarea rows={2} value={form.address} onChange={e=>setForm(s=>({...s,address:e.target.value}))}/></label>
        <label className="employee-field employee-field-wide">ملاحظات<textarea rows={2} value={form.notes} onChange={e=>setForm(s=>({...s,notes:e.target.value}))}/></label></>}
      </div>
      <div className="employees-form-actions"><button className="employees-save" onClick={()=>void save()} disabled={saving || !canOpen(editingId?'employees.edit':(activeTab==='drivers'||activeTab==='external'?'employees.drivers.manage':'employees.create'))}><Save size={16}/>{saving?'جارٍ الحفظ...':activeTab==='drivers'?'حفظ بيانات الطيار':activeTab==='external'?'حفظ بيانات الطيار الخارجي':'حفظ بيانات الموظف'}</button><button onClick={()=>setShowForm(false)}>إلغاء</button></div>
    </section>}
    {/* مواعيد المكان وعدد ساعات الشفت: إعداد واحد لكل الموظفين، مش لكل موظف لوحده. */}
    <section className="employees-form-panel employees-attendance-settings">
      <div className="employees-form-title"><h2>مواعيد المكان والحضور</h2><small>إعداد واحد لكل الموظفين</small></div>
      <div className="employees-list-head">
        <label className="employee-field">فتح المكان<input type="time" value={placeOpen} onChange={e=>setPlaceOpen(e.target.value)}/></label>
        <label className="employee-field">إغلاق المكان<input type="time" value={placeClose} onChange={e=>setPlaceClose(e.target.value)}/></label>
        <label className="employee-field">عدد ساعات الشفت<input type="number" min="1" max="24" step="0.5" value={shiftHours} onChange={e=>setShiftHours(e.target.value)}/></label>
        <label className="employee-field">بداية يوم العمل (ساعة القطع)<input type="number" min="0" max="23" step="1" value={cutoffHour} onChange={e=>setCutoffHour(e.target.value)}/></label>
        <button onClick={()=>void savePlaceWindow()} disabled={windowSaving||!canOpen('attendance.manage')}>{windowSaving?'جارٍ الحفظ...':'حفظ إعدادات الحضور'}</button>
        <button onClick={()=>void settleAttendance()} disabled={settleBusy||!canOpen('attendance.manage')}>{settleBusy?'جارٍ التسوية...':'تسوية حضور الشهر'}</button>
      </div>
      <small>الحضور بيتسوّى لوحده على المواعيد دي: اللي سجّل حضور وما سجّلش انصراف بيتقفل انصرافه بعد إغلاق المكان، واللي سجّل انصراف بس بيتفتح حضوره، واليوم اللي مفيهوش أي تسجيل بيتسجل إجازة.</small>
    </section>
    <main className="employees-list-panel">
      <div className="employees-list-head"><div><h2>{activeTab==='drivers'?'قائمة الطيارين':activeTab==='external'?'قائمة الطيارين الخارجيين':'قائمة الموظفين'}</h2><small>الإجمالي: {tabEmployees.length}</small></div><select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="active">الموظفون النشطون</option><option value="inactive">الموقوفون</option><option value="all">الكل</option></select></div>
      {loading?<p className="employees-empty">جارٍ تحميل الموظفين...</p>:visible.length===0?<p className="employees-empty">لا توجد سجلات في هذا التصنيف.</p>:
      <div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>الكود</th><th>الاسم</th>{activeTab!=='external'&&<><th>الوظيفة</th><th>القسم</th></>}<th>الموبايل</th>{activeTab!=='employees'&&<th>عمولة الأوردر</th>}{activeTab!=='external'&&canSeeSalary&&<><th>الراتب</th><th>ساعة إضافي</th><th>ساعة عجز</th></>}<th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>
        {visible.map(employee=><tr key={employee.id}><td>{employee.employee_code||'—'}</td><td>{employee.name}</td>{activeTab!=='external'&&<><td>{employee.job_title}</td><td>{employee.department||'—'}</td></>}<td>{employee.phone||'—'}</td>{activeTab!=='employees'&&<td>{Number(employee.delivery_commission_per_order||0).toFixed(2)} ج.م</td>}{activeTab!=='external'&&canSeeSalary&&<><td>{Number(employee.base_salary||0).toFixed(2)}</td><td>{Number(employee.overtime_hour_rate||0).toFixed(2)}</td><td>{Number(employee.shortage_hour_rate||0).toFixed(2)}</td></>}<td><span className={employee.is_active?'employee-status active':'employee-status inactive'}>{employee.is_active?'نشط':'موقوف'}</span></td><td><div className="employees-row-actions">{activeTab!=='external'&&<button onClick={()=>void openAttendanceReport(employee)} title="سجل الحضور والانصراف"><CalendarDays size={15}/></button>}<button onClick={()=>startEdit(employee)} disabled={!canOpen('employees.edit')} title="تعديل"><Pencil size={15}/></button><button onClick={()=>void toggleActive(employee)} disabled={!canOpen('employees.edit')} title={employee.is_active?'إيقاف':'تفعيل'}>{employee.is_active?<UserX size={15}/>:<UserCheck size={15}/>}</button><button onClick={()=>void deleteEmployee(employee)} disabled={!canOpen('employees.delete')} title="حذف الموظف نهائيًا"><Trash2 size={15}/></button></div></td></tr>)}
      </tbody></table></div>}
    </main>
    {reportEmployee&&<section className="employees-form-panel employee-attendance-month-report">
      <h1 className="print-shop-name">{printHeaderName(restaurantName)}</h1>
      <div className="employees-form-title"><h2>سجل الحضور والانصراف — {reportEmployee.name}</h2><div className="employees-report-actions"><button onClick={()=>window.print()} disabled={!reportMonthRecord}>طباعة التقرير</button><button onClick={()=>setReportEmployee(null)}>إغلاق التقرير</button></div></div>
      <div className="employees-list-head"><strong>الشهر</strong><input type="month" value={reportMonth} onChange={e=>{setReportMonth(e.target.value);void loadAttendanceReport(reportEmployee.id,e.target.value);void loadPayroll(reportEmployee.id,e.target.value)}}/>
        <label className="employee-field">أيام الإجازة المدفوعة في الشهر<input type="number" min="0" step="1" value={monthAllowance} onChange={e=>setMonthAllowance(e.target.value)} disabled={!reportMonthRecord}/></label>
        <button onClick={()=>void saveMonthAllowance()} disabled={!reportMonthRecord||allowanceSaving||!canOpen('employees.salary.edit')}>{allowanceSaving?'جارٍ الحفظ...':'حفظ أيام الإجازة'}</button>
        <strong>{reportMonthRecord?(reportMonthRecord.status==='closed'?'سجل شهري مغلق':'سجل شهري مفتوح'):'لا يوجد سجل لهذا الشهر'}</strong></div>
      {reportError&&<p className="employees-alert error">{reportError}</p>}
      {reportLoading?<p className="employees-empty">جارٍ تحميل سجل الشهر...</p>:!reportMonthRecord?<p className="employees-empty">لا يوجد سجل شهري لهذا الموظف في الشهر المحدد.</p>:reportRows.length===0?<p className="employees-empty">السجل الشهري موجود، ولم تُسجل حركات يومية حتى الآن.</p>:
      <div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>التاريخ</th><th>الحضور</th><th>الانصراف</th><th>ساعات العمل / الحالة</th><th>الأوفر</th><th>العجز</th><th>تعديل</th></tr></thead><tbody>
        {reportRows.map(row=><tr key={row.id}><td>{new Date(row.work_date+'T12:00:00').toLocaleDateString('ar-EG-u-nu-latn')}</td><td>{attendanceTime(row.check_in_at)}</td><td>{attendanceTime(row.check_out_at)}</td><td>{row.check_out_at?duration(Number(row.actual_minutes||0)):(row.status==='absent'?'غياب':row.status==='missing_checkout'?'غياب تسجيل انصراف':row.status==='missing_checkin'?'غياب تسجيل حضور':'لم ينصرف')}</td><td>{duration(Number(row.overtime_minutes||0))}</td><td>{duration(Number(row.shortage_minutes||0))}</td><td><button onClick={()=>editAttendance(row)}>تعديل</button></td></tr>)}
      </tbody></table></div>}
      {editingAttendance&&<div className="employees-form-panel">
        <div className="employees-form-title"><h3>تعديل حركة يوم {editingAttendance.work_date}</h3><button onClick={()=>setEditingAttendance(null)}>إلغاء</button></div>
        <div className="employees-form-grid">
          <label className="employee-field">وقت الحضور<input type="time" value={attendanceEdit.checkIn} onChange={e=>setAttendanceEdit(s=>({...s,checkIn:e.target.value}))}/></label>
          <label className="employee-field">وقت الانصراف<input type="time" value={attendanceEdit.checkOut} onChange={e=>setAttendanceEdit(s=>({...s,checkOut:e.target.value}))}/></label>
        </div>
        <div className="employees-form-actions"><button className="employees-save" onClick={()=>void saveAttendanceEdit()} disabled={attendanceSaving || !canOpen('attendance.manage')}>{attendanceSaving?'جارٍ الحفظ...':'اعتماد التعديل'}</button></div>
      </div>}
      {auditRows.length>0&&<div className="employees-audit-panel"><h3>سجل اعتماد التعديلات</h3><div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>وقت الاعتماد</th><th>المدير</th><th>القيم قبل التعديل</th><th>القيم بعد التعديل</th></tr></thead><tbody>{auditRows.map(audit=><tr key={audit.id}><td>{new Date(audit.created_at).toLocaleString('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo'})}</td><td>{audit.manager_email||'مدير النظام'}</td><td>{audit.old_values.check_in_at?attendanceTime(String(audit.old_values.check_in_at)):'—'} / {audit.old_values.check_out_at?attendanceTime(String(audit.old_values.check_out_at)):'—'}</td><td>{audit.new_values.check_in_at?attendanceTime(String(audit.new_values.check_in_at)):'—'} / {audit.new_values.check_out_at?attendanceTime(String(audit.new_values.check_out_at)):'—'}</td></tr>)}</tbody></table></div></div>}
      <div className="employees-payroll-panel">
        <h3>خصومات وحوافز الشهر</h3>
        {!canSeeSalary&&<p className="employees-empty">مالكش صلاحية عرض الرواتب والخصومات. محتاج «employees.salary.view» من شاشة الصلاحيات.</p>}
        {canSeeSalary&&payrollError&&<p className="employees-alert error">{payrollError}</p>}
        <div className="employees-form-grid">
          <label className="employee-field">التعديل<select value={deductionForm.direction} onChange={e=>setDeductionForm(s=>({...s,direction:e.target.value as AdjustmentDirection}))}><option value="deduction">خصم</option><option value="incentive">حافز</option></select></label>
          <label className="employee-field">النوع<select value={deductionForm.kind} onChange={e=>setDeductionForm(s=>({...s,kind:e.target.value as 'money'|'time'}))}><option value="money">{deductionForm.direction==='incentive'?'حافز مبلغ':'خصم مبلغ'}</option><option value="time">{deductionForm.direction==='incentive'?'حافز وقت':'خصم وقت'}</option></select></label>
          {deductionForm.kind==='money'
            ?<label className="employee-field">المبلغ<input type="text" inputMode="decimal" value={deductionForm.amount} onChange={e=>setDeductionForm(s=>({...s,amount:e.target.value}))}/></label>
            :<label className="employee-field">المدة<select value={deductionForm.days} onChange={e=>setDeductionForm(s=>({...s,days:e.target.value}))}><option value="0.25">ربع يوم</option><option value="0.5">نص يوم</option><option value="1">يوم</option><option value="2">يومين</option><option value="3">3 أيام</option></select></label>}
          <label className="employee-field">السبب<input value={deductionForm.reason} onChange={e=>setDeductionForm(s=>({...s,reason:e.target.value}))} placeholder="اختياري"/></label>
        </div>
        <div className="employees-form-actions"><button className="employees-save" onClick={()=>void addDeduction()} disabled={deductionSaving||!canOpen('employees.salary.edit')}>{deductionSaving?'جارٍ الحفظ...':(deductionForm.direction==='incentive'?'تسجيل الحافز':'تسجيل الخصم')}</button></div>
        {deductions.length>0&&<div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>التاريخ</th><th>التعديل</th><th>النوع</th><th>القيمة</th><th>السبب</th><th>حذف</th></tr></thead><tbody>
          {deductions.map(row=><tr key={row.id}><td>{new Date(row.created_at).toLocaleDateString('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo'})}</td><td>{row.direction==='incentive'?'حافز':'خصم'}</td><td>{row.kind==='money'?'مبلغ':'وقت'}</td><td>{row.kind==='money'?Number(row.amount).toFixed(2)+' ج.م':Number(row.days)+' يوم'+(salarySummary?` (${(Number(row.days)*salarySummary.day_value).toFixed(2)} ج.م)`:'' )}</td><td>{row.reason||'—'}</td><td><button onClick={()=>void removeDeduction(row)} disabled={!canOpen('employees.salary.edit')}>حذف</button></td></tr>)}
        </tbody></table></div>}
        {!deductions.length&&<p className="employees-empty">مفيش خصومات أو حوافز مسجلة على الشهر ده.</p>}
      </div>
      {salarySummary&&<div className="employees-payroll-panel">
        <h3>راتب الشهر</h3>
        <div className="employees-payroll-grid">
          <span>الراتب الأساسي</span><b>{Number(salarySummary.base_salary).toFixed(2)} ج.م</b>
          <span>قيمة اليوم ({salarySummary.day_value_basis})</span><b>{Number(salarySummary.day_value).toFixed(2)} ج.م</b>
          <span>أيام الإجازة المدفوعة</span><b>{salarySummary.paid_leave_allowance} يوم · متبقّي {Math.max(salarySummary.paid_leave_allowance-salarySummary.leave_days_taken,0)}</b>
          {salarySummary.attendance_recorded
            ? <><span>الأيام المطلوبة / اللي اشتغلها</span><b>{salarySummary.required_days} / {salarySummary.worked_days}</b></>
            : <><span>الأيام</span><b>مفيش حركات حضور مسجلة في الشهر ده، فالأيام مش محسوبة</b></>}
          <span>أيام زيادة (بتتحسب فوق)</span><b>{salarySummary.extra_days} يوم · {Number(salarySummary.extra_days_pay).toFixed(2)} ج.م</b>
          <span>أيام نقص (بتتخصم)</span><b>{salarySummary.short_days} يوم · {Number(salarySummary.short_days_deduction).toFixed(2)} ج.م</b>
          <span>قيمة الأوفر / العجز</span><b>{Number(salarySummary.overtime_pay).toFixed(2)} / {Number(salarySummary.shortage_pay).toFixed(2)} ج.م</b>
          <span>خصومات مبلغ / وقت</span><b>{Number(salarySummary.money_deductions).toFixed(2)} / {Number(salarySummary.time_deduction_value).toFixed(2)} ج.م</b>
          <span>حوافز مبلغ / وقت</span><b>{Number(salarySummary.money_incentives).toFixed(2)} / {Number(salarySummary.time_incentive_value).toFixed(2)} ج.م · إجمالي {Number(salarySummary.total_incentives).toFixed(2)} ج.م</b>
          <span><strong>صافي الراتب</strong></span><b><strong>{Number(salarySummary.net_salary).toFixed(2)} ج.م</strong></b>
        </div>
      </div>}
      <div className="employees-form-actions">
        <strong>إجمالي الأوفر: {duration(reportRows.reduce((sum,row)=>sum+Number(row.overtime_minutes||0),0))}</strong>
        <strong>إجمالي العجز: {duration(reportRows.reduce((sum,row)=>sum+Number(row.shortage_minutes||0),0))}</strong>
        <strong>قيمة الأوفر: {(reportRows.reduce((sum,row)=>sum+Number(row.overtime_minutes||0),0)/60*Number(reportEmployee.overtime_hour_rate||0)).toFixed(2)}</strong>
        <strong>قيمة العجز: {(reportRows.reduce((sum,row)=>sum+Number(row.shortage_minutes||0),0)/60*Number(reportEmployee.shortage_hour_rate||0)).toFixed(2)}</strong>
      </div>
    </section>}
    <p className="employees-note">يمكن فتح سجل أي موظف لمراجعة حضوره وانصرافه اليومي وإجمالي الأوفر والعجز لكل شهر.</p>
  </div>
}
