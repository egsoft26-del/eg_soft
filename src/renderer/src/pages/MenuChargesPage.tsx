import { useEffect, useMemo, useState } from 'react'
import { Save, Trash2, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput } from '../lib/numbers'
import { markMenuDirty } from '../lib/menuPush'
import { askConfirm } from '../lib/dialogs'

type ChargeType = 'service' | 'tax'
type ScopeType = 'all' | 'order_type' | 'partition' | 'category' | 'product'
type Rule = { id:string; charge_type:ChargeType; scope_type:ScopeType; scope_id:string|null; order_type:string|null; is_enabled:boolean; rate:number }
type Choice = { id:string; name:string; category_id?:string; partition_id?:string }
const orderTypes = [{value:'dine_in',label:'الصالة'},{value:'takeaway',label:'التيكاوي'},{value:'delivery',label:'الدليفري'}]

export default function MenuChargesPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [restaurantId,setRestaurantId]=useState('')
  const [partitions,setPartitions]=useState<Choice[]>([])
  const [categories,setCategories]=useState<Choice[]>([])
  const [products,setProducts]=useState<Choice[]>([])
  const [rules,setRules]=useState<Rule[]>([])
  const [chargeType,setChargeType]=useState<ChargeType>('service')
  const [scopeType,setScopeType]=useState<ScopeType>('all')
  const [scopeId,setScopeId]=useState('')
  const [orderType,setOrderType]=useState('')
  const [rate,setRate]=useState('0')
  const [enabled,setEnabled]=useState(true)
  const [editingId,setEditingId]=useState('')
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')

  const load=async()=>{
    if(!supabase){setError('قاعدة البيانات غير متصلة');setLoading(false);return}
    setLoading(true);setError('')
    const [restaurant,parts,cats,items]=await Promise.all([
      supabase.from('restaurants').select('id').eq('is_active',true).limit(1).maybeSingle(),
      supabase.from('menu_partitions').select('id,name').order('name'),
      supabase.from('menu_categories').select('id,name,partition_id').order('name'),
      supabase.from('products').select('id,name,category_id').order('name')
    ])
    if(restaurant.error||!restaurant.data){setError(describeDbError(restaurant.error, 'لم يتم العثور على المطعم'))}
    else { setRestaurantId(restaurant.data.id); const ruleRows=await supabase.from('restaurant_charge_rules').select('id,charge_type,scope_type,scope_id,order_type,is_enabled,rate').eq('restaurant_id',restaurant.data.id).order('created_at'); if(ruleRows.error)setError(describeDbError(ruleRows.error, 'تعذر تنفيذ العملية'));else setRules((ruleRows.data||[]) as Rule[]) }
    if(parts.error)setError(describeDbError(parts.error, 'تعذر تنفيذ العملية'));else setPartitions((parts.data||[]) as Choice[])
    if(cats.error)setError(describeDbError(cats.error, 'تعذر تنفيذ العملية'));else setCategories((cats.data||[]) as Choice[])
    if(items.error)setError(describeDbError(items.error, 'تعذر تنفيذ العملية'));else setProducts((items.data||[]) as Choice[])
    setLoading(false)
  }
  useEffect(()=>{void load()},[])
  const targets=useMemo(()=>{
    if(scopeType==='partition')return partitions
    if(scopeType==='category')return categories
    if(scopeType==='product')return products
    return []
  },[scopeType,partitions,categories,products])
  const labelFor=(rule:Rule)=>{
    if(rule.scope_type==='all')return 'كل الطلبات'
    if(rule.scope_type==='order_type')return orderTypes.find(x=>x.value===rule.order_type)?.label||'نوع طلب'
    const list=rule.scope_type==='partition'?partitions:rule.scope_type==='category'?categories:products
    return list.find(x=>x.id===rule.scope_id)?.name||'عنصر غير موجود'
  }
  const reset=()=>{setScopeType('all');setScopeId('');setOrderType('');setRate('0');setEnabled(true);setEditingId('')}
  const save=async()=>{
    if(!supabase||!restaurantId||saving)return
    const numericRate=Number(rate)
    if(!Number.isFinite(numericRate)||numericRate<0||numericRate>100){setError('النسبة لازم تكون من 0 إلى 100');return}
    if(['partition','category','product'].includes(scopeType)&&!scopeId){setError('اختار البارتشن أو القسم أو الصنف');return}
    if(scopeType==='order_type'&&!orderType){setError('اختار نوع الطلب');return}
    setSaving(true);setError('');setMessage('')
    const targetOrderType=scopeType==='order_type'?orderType:(orderType||null)
    const payload={restaurant_id:restaurantId,charge_type:chargeType,scope_type:scopeType,scope_id:['partition','category','product'].includes(scopeType)?scopeId:null,order_type:targetOrderType,is_enabled:enabled,rate:numericRate,updated_at:new Date().toISOString()}
    // رسالة الخطأ بتتكتب بالعربي، مش نص قاعدة البيانات الخام.
    let resultError: string | null = null
    if(editingId) {
      const result=await supabase.from('restaurant_charge_rules').update(payload).eq('id',editingId)
      resultError=result.error ? describeDbError(result.error, 'تعذر حفظ قاعدة النسبة') : null
    } else {
      const existing=rules.find(r=>r.charge_type===chargeType&&r.scope_type===scopeType&&r.scope_id===(payload.scope_id||null)&&r.order_type===targetOrderType)
      const result=existing
        ? await supabase.from('restaurant_charge_rules').update(payload).eq('id',existing.id)
        : await supabase.from('restaurant_charge_rules').insert(payload)
      resultError=result.error ? describeDbError(result.error, 'تعذر حفظ قاعدة النسبة') : null
    }
    if(resultError)setError(resultError)
    // النسب بترفع للموقع مع المنيو (كل صنف بياخد نسبته)، فتغيير القاعدة لازم يعيد رفع المنيو
    // عشان صفحة العميل ما تفضلش شايلة نسبة قديمة المحل ما بقاش بياخدها.
    else{setMessage('تم حفظ القاعدة بنجاح');markMenuDirty();reset();await load()}
    setSaving(false)
  }
  const edit=(rule:Rule)=>{
    setChargeType(rule.charge_type);setScopeType(rule.scope_type);setScopeId(rule.scope_id||'')
    setOrderType(rule.order_type||'');setRate(String(rule.rate));setEnabled(rule.is_enabled);setEditingId(rule.id)
  }
  const remove=async(rule:Rule)=>{
    if(!supabase||!await askConfirm('حذف قاعدة النسبة المحددة؟'))return
    const result=await supabase.from('restaurant_charge_rules').delete().eq('id',rule.id)
    if(result.error)setError(describeDbError(result.error, 'تعذر تنفيذ العملية'));else{setMessage('تم حذف القاعدة');markMenuDirty();await load()}
  }
  const filtered=rules.filter(r=>r.charge_type===chargeType)
  return <section className="menu-charges-page">
    <div className="menu-charges-head"><div><h2>إعدادات الخدمة والضريبة</h2><p>حدد النسبة ومكان تطبيقها. كل صنف يتحاسب حسب القاعدة المطابقة له.</p></div><button onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/> تحديث</button></div>
    <div className="menu-charge-type-tabs">
      <button className={chargeType==='service'?'active':''} onClick={()=>{setChargeType('service');reset()}}>الخدمة</button>
      <button className={chargeType==='tax'?'active':''} onClick={()=>{setChargeType('tax');reset()}}>الضريبة</button>
    </div>
    <div className="menu-charge-editor">
      <div className="menu-charge-fields">
        <label>مكان التطبيق<select value={scopeType} onChange={e=>{setScopeType(e.target.value as ScopeType);setScopeId('');setOrderType('')}}>
          <option value="all">كل الطلبات</option><option value="order_type">نوع طلب محدد</option><option value="partition">بارتشن محدد</option><option value="category">قسم محدد</option><option value="product">صنف محدد</option>
        </select></label>
        {scopeType==='order_type'?<label>نوع الطلب<select value={orderType} onChange={e=>setOrderType(e.target.value)}><option value="">اختار نوع الطلب</option>{orderTypes.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>:null}
        {['partition','category','product'].includes(scopeType)?<label>{scopeType==='partition'?'البارتشن':scopeType==='category'?'القسم':'الصنف'}<select value={scopeId} onChange={e=>setScopeId(e.target.value)}><option value="">اختار</option>{targets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>:null}
        {scopeType!=='order_type'?<label>تطبيق على نوع طلب<select value={orderType} onChange={e=>setOrderType(e.target.value)}><option value="">كل الأنواع</option>{orderTypes.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>:null}
        <label>النسبة %<input type="text" inputMode="decimal" value={rate} onChange={e=>setRate(normalizeAmountInput(e.target.value))}/></label>
        <label className="menu-charge-enabled"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> مفعلة</label>
      </div>
      <div className="menu-charge-actions"><button className="menu-charge-save" onClick={()=>void save()} disabled={saving||loading||!canOpen('menu.charges.manage')}><Save size={15}/>{saving?'جارٍ الحفظ...':editingId?'حفظ التعديل':'إضافة القاعدة'}</button>{editingId?<button onClick={reset}>إلغاء التعديل</button>:null}</div>
    </div>
    {error?<p className="menu-charge-error">{error}</p>:null}{message?<p className="menu-charge-success">{message}</p>:null}
    <div className="menu-charge-rules"><h3>قواعد {chargeType==='service'?'الخدمة':'الضريبة'}</h3>
      {loading?<p>جارٍ تحميل القواعد...</p>:filtered.length?<table><thead><tr><th>مكان التطبيق</th><th>نوع الطلب</th><th>النسبة</th><th>الحالة</th><th>الإجراءات</th></tr></thead><tbody>{filtered.map(rule=><tr key={rule.id}><td>{labelFor(rule)}</td><td>{rule.scope_type==='order_type'?'—':orderTypes.find(x=>x.value===rule.order_type)?.label||'كل الأنواع'}</td><td>{Number(rule.rate).toFixed(2)}%</td><td>{rule.is_enabled?'مفعلة':'متوقفة'}</td><td><button onClick={()=>edit(rule)} disabled={!canOpen('menu.charges.manage')}>تعديل</button><button onClick={()=>void remove(rule)} disabled={!canOpen('menu.charges.manage')}><Trash2 size={14}/> حذف</button></td></tr>)}</tbody></table>:<p>لا توجد قواعد مضافة لهذا النوع.</p>}
    </div>
  </section>
}
