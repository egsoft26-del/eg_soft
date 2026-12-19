import { useEffect, useState } from 'react'
import { ArrowRight, Users, UserPlus, Save, Pencil, UserX, UserCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props = { onBack: () => void }
type Employee = {
  id: string; employee_code: string | null; name: string; job_title: string; department: string | null;
  phone: string | null; landline: string | null; address: string | null; base_salary: number;
  overtime_hour_rate: number; shortage_hour_rate: number; shift_start: string | null; shift_end: string | null;
  break_minutes: number; grace_minutes: number; hire_date: string | null; branch_id: string | null;
  emergency_contact_name: string | null; emergency_contact_phone: string | null; notes: string | null; is_active: boolean
}
type Branch = { id: string; name: string }
type EmployeeForm = {
  employee_code: string; name: string; job_title: string; department: string; phone: string; landline: string;
  address: string; pin: string; base_salary: string; overtime_hour_rate: string; shortage_hour_rate: string;
  shift_start: string; shift_end: string; break_minutes: string; grace_minutes: string; hire_date: string;
  branch_id: string; emergency_contact_name: string; emergency_contact_phone: string; notes: string
}
const emptyForm: EmployeeForm = {
  employee_code:'', name:'', job_title:'', department:'', phone:'', landline:'', address:'',
  base_salary:'0', overtime_hour_rate:'0', shortage_hour_rate:'0', shift_start:'', shift_end:'',
  break_minutes:'0', grace_minutes:'0', hire_date:'', branch_id:'', emergency_contact_name:'',
  emergency_contact_phone:'', notes:''
}

export default function EmployeesManagementPage({ onBack }: Props) {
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

  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');setLoading(false);return}
    const restaurant=await supabase.from('restaurants').select('id').eq('is_active',true).limit(1).maybeSingle()
    if(restaurant.error||!restaurant.data){setError(restaurant.error?.message||'لم يتم العثور على المطعم');setLoading(false);return}
    setRestaurantId(restaurant.data.id)
    const [branchResult,employeeResult]=await Promise.all([
      supabase.from('branches').select('id,name').eq('restaurant_id',restaurant.data.id).eq('is_active',true).order('name'),
      supabase.from('employees').select('*').eq('restaurant_id',restaurant.data.id).order('name')
    ])
    if(branchResult.error)setError(branchResult.error.message);else setBranches(branchResult.data||[])
    if(employeeResult.error)setError(employeeResult.error.message);else setEmployees((employeeResult.data||[]) as Employee[])
    setLoading(false)
  }
  useEffect(()=>{void load()},[])

  const startNew=()=>{setEditingId('');setForm({...emptyForm,branch_id:branches[0]?.id||''});setShowForm(true);setError('');setMessage('')}
  const startEdit=(employee:Employee)=>{
    setEditingId(employee.id)
    setForm({
      employee_code:employee.employee_code||'',name:employee.name,job_title:employee.job_title,department:employee.department||'',
      phone:employee.phone||'',landline:employee.landline||'',address:employee.address||'',pin:'',base_salary:String(employee.base_salary??0),
      overtime_hour_rate:String(employee.overtime_hour_rate??0),shortage_hour_rate:String(employee.shortage_hour_rate??0),
      shift_start:employee.shift_start?.slice(0,5)||'',shift_end:employee.shift_end?.slice(0,5)||'',
      break_minutes:String(employee.break_minutes??0),grace_minutes:String(employee.grace_minutes??0),
      hire_date:employee.hire_date||'',branch_id:employee.branch_id||'',emergency_contact_name:employee.emergency_contact_name||'',
      emergency_contact_phone:employee.emergency_contact_phone||'',notes:employee.notes||''
    })
    setShowForm(true);setError('');setMessage('')
  }
  const save=async()=>{
    if(!supabase||!restaurantId||saving)return
    if(!form.name.trim()||!form.job_title.trim()){setError('اسم الموظف والوظيفة مطلوبين');return}
    if(!editingId && !/^[0-9]{4,8}$/.test(form.pin)){setError('حدد رقم سري للموظف من 4 إلى 8 أرقام');return}
    if(form.pin && !/^[0-9]{4,8}$/.test(form.pin)){setError('الرقم السري لازم يكون من 4 إلى 8 أرقام');return}
    const numeric=[form.base_salary,form.overtime_hour_rate,form.shortage_hour_rate,form.break_minutes,form.grace_minutes].map(Number)
    if(numeric.some(v=>!Number.isFinite(v)||v<0)){setError('راجع قيم الراتب والإضافي والعجز والدقائق');return}
    setSaving(true);setError('');setMessage('')
    const payload={
      restaurant_id:restaurantId,branch_id:form.branch_id||null,employee_code:form.employee_code.trim()||null,
      name:form.name.trim(),job_title:form.job_title.trim(),department:form.department.trim()||null,
      phone:form.phone.trim()||null,landline:form.landline.trim()||null,address:form.address.trim()||null,
      base_salary:numeric[0],overtime_hour_rate:numeric[1],shortage_hour_rate:numeric[2],
      shift_start:form.shift_start||null,shift_end:form.shift_end||null,break_minutes:numeric[3],grace_minutes:numeric[4],
      hire_date:form.hire_date||null,emergency_contact_name:form.emergency_contact_name.trim()||null,
      emergency_contact_phone:form.emergency_contact_phone.trim()||null,notes:form.notes.trim()||null
    }
    let employeeId=editingId
    const result=editingId
      ? await supabase.from('employees').update(payload).eq('id',editingId)
      : await supabase.from('employees').insert(payload).select('id').single()
    if(result.error)setError(result.error.message)
    else {
      if(!editingId) employeeId=result.data.id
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
  const visible=employees.filter(e=>filter==='all'||(filter==='active'?e.is_active:!e.is_active))
  const field=(label:string,key:keyof EmployeeForm,type='text',required=false)=><label className="employee-field">{label}{required&&<b>*</b>}<input type={type} value={form[key]} onChange={e=>setForm(s=>({...s,[key]:e.target.value}))}/></label>

  return <div className="employees-page" dir="rtl">
    <header className="employees-header">
      <button className="employees-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Users size={22}/> إدارة الموظفين</h1><p>بيانات الموظفين والرواتب ومواعيد العمل وPIN الحضور والانصراف</p></div>
      <button className="employees-add" onClick={startNew}><UserPlus size={17}/> إضافة موظف</button>
    </header>
    {error&&<p className="employees-alert error">{error}</p>}
    {message&&<p className="employees-alert success">{message}</p>}
    {showForm&&<section className="employees-form-panel">
      <div className="employees-form-title"><h2>{editingId?'تعديل بيانات موظف':'إضافة موظف جديد'}</h2><button onClick={()=>setShowForm(false)}>إغلاق</button></div>
      <div className="employees-form-grid">
        {field('اسم الموظف','name','text',true)}
        {field('الوظيفة','job_title','text',true)}
        {field('القسم','department')}
        {field('كود الموظف','employee_code')}
        {field(editingId?'PIN حضور وانصراف جديد (اختياري)':'PIN الحضور والانصراف','pin','password',!editingId)}
        {field('رقم الموبايل','phone','tel')}
        {field('رقم أرضي','landline','tel')}
        <label className="employee-field">الفرع<select value={form.branch_id} onChange={e=>setForm(s=>({...s,branch_id:e.target.value}))}><option value="">بدون تحديد</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        {field('تاريخ التعيين','hire_date','date')}
        {field('الراتب الأساسي','base_salary','number')}
        {field('سعر ساعة الإضافي','overtime_hour_rate','number')}
        {field('سعر ساعة العجز','shortage_hour_rate','number')}
        {field('بداية الوردية','shift_start','time')}
        {field('نهاية الوردية','shift_end','time')}
        {field('مدة الراحة بالدقائق','break_minutes','number')}
        {field('سماح التأخير بالدقائق','grace_minutes','number')}
        {field('اسم شخص للطوارئ','emergency_contact_name')}
        {field('رقم شخص للطوارئ','emergency_contact_phone','tel')}
        <label className="employee-field employee-field-wide">العنوان<textarea rows={2} value={form.address} onChange={e=>setForm(s=>({...s,address:e.target.value}))}/></label>
        <label className="employee-field employee-field-wide">ملاحظات<textarea rows={2} value={form.notes} onChange={e=>setForm(s=>({...s,notes:e.target.value}))}/></label>
      </div>
      <div className="employees-form-actions"><button className="employees-save" onClick={()=>void save()} disabled={saving}><Save size={16}/>{saving?'جارٍ الحفظ...':'حفظ بيانات الموظف'}</button><button onClick={()=>setShowForm(false)}>إلغاء</button></div>
    </section>}
    <main className="employees-list-panel">
      <div className="employees-list-head"><div><h2>قائمة الموظفين</h2><small>إجمالي الموظفين: {employees.length}</small></div><select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="active">الموظفون النشطون</option><option value="inactive">الموقوفون</option><option value="all">الكل</option></select></div>
      {loading?<p className="employees-empty">جارٍ تحميل الموظفين...</p>:visible.length===0?<p className="employees-empty">لا يوجد موظفون في هذا التصنيف.</p>:
      <div className="employees-table-wrap"><table className="employees-table"><thead><tr><th>الكود</th><th>الاسم</th><th>الوظيفة</th><th>القسم</th><th>الموبايل</th><th>الراتب</th><th>ساعة إضافي</th><th>ساعة عجز</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>
        {visible.map(employee=><tr key={employee.id}><td>{employee.employee_code||'—'}</td><td>{employee.name}</td><td>{employee.job_title}</td><td>{employee.department||'—'}</td><td>{employee.phone||'—'}</td><td>{Number(employee.base_salary).toFixed(2)}</td><td>{Number(employee.overtime_hour_rate).toFixed(2)}</td><td>{Number(employee.shortage_hour_rate).toFixed(2)}</td><td><span className={employee.is_active?'employee-status active':'employee-status inactive'}>{employee.is_active?'نشط':'موقوف'}</span></td><td><div className="employees-row-actions"><button onClick={()=>startEdit(employee)} title="تعديل"><Pencil size={15}/></button><button onClick={()=>void toggleActive(employee)} title={employee.is_active?'إيقاف':'تفعيل'}>{employee.is_active?<UserX size={15}/>:<UserCheck size={15}/>}</button></div></td></tr>)}
      </tbody></table></div>}
    </main>
    <p className="employees-note">مواعيد الوردية وسماح التأخير وسعر ساعة الإضافي والعجز هي الأساس لحساب الحضور والانصراف. لا يتم حذف الموظف من السجلات؛ يمكن إيقافه مع الاحتفاظ ببياناته.</p>
  </div>
}
