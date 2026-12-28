import { useEffect, useState } from 'react'
import { Plus, Save, Trash2, Wifi } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput, normalizeIntegerInput } from '../lib/numbers'
import { wifiSlices } from '../lib/wifiSlices'

type Tier = { id?: string; from_minute: number; to_minute: number | null; price: number; is_free: boolean; sort_order: number }
type Settings = { id: string; is_enabled: boolean; charging_mode: 'free' | 'paid'; billing_scope: 'table' | 'device' }

const defaultTiers: Tier[] = []

export default function WiFiManagementPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [restaurantId, setRestaurantId] = useState('')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tiers, setTiers] = useState<Tier[]>(defaultTiers)
  const [loadedTierIds, setLoadedTierIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة.'); setLoading(false); return }
    setLoading(true); setError('')
    const rest = await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).maybeSingle()
    if (rest.error || !rest.data) { setError(describeDbError(rest.error, 'لم يتم العثور على المطعم')); setLoading(false); return }
    setRestaurantId(rest.data.id)
    const found = await supabase.from('wifi_settings').select('id,is_enabled,charging_mode,billing_scope').eq('restaurant_id', rest.data.id).maybeSingle()
    if (found.error) { setError(describeDbError(found.error, 'تعذر تنفيذ العملية')); setLoading(false); return }
    let current = found.data as Settings | null
    if (!current) {
      const created = await supabase.from('wifi_settings').insert({ restaurant_id: rest.data.id }).select('id,is_enabled,charging_mode,billing_scope').single()
      if (created.error?.code === '23505') {
        // Another screen/session may have created the unique restaurant settings after our first read.
        const retry = await supabase.from('wifi_settings').select('id,is_enabled,charging_mode,billing_scope').eq('restaurant_id', rest.data.id).single()
        if (retry.error || !retry.data) { setError(describeDbError(retry.error, 'تعذر تحميل إعدادات الواي فاي الموجودة')); setLoading(false); return }
        current = retry.data as Settings
      } else if (created.error || !created.data) {
        setError(describeDbError(created.error, 'تعذر إنشاء إعدادات الواي فاي')); setLoading(false); return
      } else {
        current = created.data as Settings
      }
    }
    setSettings(current)
    const rows = await supabase.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id', current.id).order('sort_order')
    if (rows.error) setError(describeDbError(rows.error, 'تعذر تنفيذ العملية'))
    else if (rows.data?.length) {
      setTiers(rows.data.map((row:any)=>({ id:row.id, from_minute:Number(row.from_minute), to_minute:row.to_minute===null?null:Number(row.to_minute), price:Number(row.price), is_free:Boolean(row.is_free), sort_order:Number(row.sort_order) })))
      setLoadedTierIds(rows.data.map((row:any)=>String(row.id)))
    } else { setTiers(defaultTiers); setLoadedTierIds([]) }
    setLoading(false)
  }
  useEffect(() => { void load() }, [])

  const save = async () => {
    if (!supabase || !settings || !restaurantId) return
    const sorted = [...tiers].sort((a,b)=>a.from_minute-b.from_minute)
    if (settings.charging_mode === 'paid' && (!sorted.length || sorted[0].from_minute !== 0 || sorted.some((tier,index)=>tier.from_minute < 0 || (tier.to_minute !== null && tier.to_minute <= tier.from_minute) || (index>0 && sorted[index-1].to_minute !== tier.from_minute)))) {
      setError('راجع شرائح الوقت: لازم تبدأ من صفر، وتكون متصلة من غير تداخل أو فجوات.'); return
    }
    setSaving(true); setError(''); setNotice('')
    const updated = await supabase.from('wifi_settings').update({ is_enabled:settings.is_enabled, charging_mode:settings.charging_mode, billing_scope:settings.billing_scope, updated_at:new Date().toISOString() }).eq('id',settings.id)
    if (updated.error) { setError(describeDbError(updated.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
    // بنضيف الجديد الأول وبعدين نمسح القديم: لو الإضافة فشلت المحل مايفضلش من غير شرائح.
    // والمسح بيشمل كل الشرائح اللي كانت محمّلة، فالشريحة اللي اتشالت بالزرار ما ترجعش بعد الريفريش.
    if (settings.charging_mode === 'paid') {
      const inserted = await supabase.from('wifi_price_tiers').insert(sorted.map((tier,index)=>({ settings_id:settings.id, from_minute:tier.from_minute, to_minute:tier.to_minute, price:tier.is_free?0:tier.price, is_free:tier.is_free, sort_order:index })))
      if (inserted.error) { setError(describeDbError(inserted.error, 'تعذر تنفيذ العملية')); setSaving(false); return }
    }
    const previousIds = [...new Set([...loadedTierIds, ...tiers.map(tier => tier.id).filter(Boolean)])]
    if (previousIds.length) {
      const removed = await supabase.from('wifi_price_tiers').delete().in('id',previousIds)
      if (removed.error) { setError('الشرائح الجديدة اتحفظت لكن تعذر مسح القديمة: ' + describeDbError(removed.error, 'تعذر تنفيذ العملية')); setSaving(false); await load(); return }
    }
    setNotice('تم حفظ إعدادات خدمة الواي فاي')
    setSaving(false); await load()
  }

  // كل شريحة سعرها بيتقسم على عدد دقايقها، فالعميل بيدفع الدقايق اللي استخدمها جوه الشريحة بس.
  const sliceInfo = (tier:Tier) => wifiSlices(tiers, settings?.charging_mode === 'free' ? 'free' : 'paid')
    .find(slice => slice.fromMinute === Number(tier.from_minute) && slice.toMinute === (tier.to_minute === null ? null : Number(tier.to_minute)))
  const updateTier = (index:number, patch:Partial<Tier>) => setTiers(old=>old.map((tier,i)=>i===index?{...tier,...patch}:tier))
  const addTier = () => {
    const sorted=[...tiers].sort((a,b)=>a.from_minute-b.from_minute)
    const last=sorted[sorted.length-1]
    if (last && last.to_minute===null) { setError('حدد نهاية الشريحة الأخيرة قبل إضافة شريحة بعدها.'); return }
    setTiers(old=>[...old,{from_minute:last?.to_minute ?? 0,to_minute:null,price:0,is_free:false,sort_order:old.length}])
  }

  if (loading) return <div className="wifi-admin-page" dir="rtl">جاري تحميل إعدادات الواي فاي...</div>
  return <div className="wifi-admin-page" dir="rtl">
    <section className="wifi-admin-card">
      <header><div><h2><Wifi size={18}/> التحكم في خدمة الواي فاي</h2><p>تشغيل الخدمة وتحديد طريقة الحساب وشرائح الأسعار.</p></div></header>
      {error && <div className="wifi-message error">{error}</div>}
      {notice && <div className="wifi-message success">{notice}</div>}
      {settings && <>
        <div className="wifi-settings-grid">
          <label className="wifi-check"><input type="checkbox" checked={settings.is_enabled} onChange={e=>setSettings({...settings,is_enabled:e.target.checked})}/> تفعيل خدمة الواي فاي وإظهارها في شاشة طلب جديد</label>
          <label>نوع الخدمة<select value={settings.charging_mode} onChange={e=>setSettings({...settings,charging_mode:e.target.value as Settings['charging_mode']})}><option value="paid">مدفوعة حسب الوقت</option><option value="free">مجانية</option></select></label>
          <label>طريقة الحساب<select value={settings.billing_scope} onChange={e=>setSettings({...settings,billing_scope:e.target.value as Settings['billing_scope']})}><option value="table">على الطاولة كلها</option><option value="device">على عدد الأجهزة</option></select></label>
        </div>
        {settings.charging_mode==='paid' && <div className="wifi-tiers">
          <div className="wifi-tiers-head"><div><b>شرائح الوقت والأسعار</b><small>كل شريحة ليها وقتها وسعرها، وسعر الدقيقة = سعر الشريحة ÷ عدد دقايقها. العميل بيدفع الدقايق اللي استخدمها جوه الشريحة، والشريحة المجانية سعرها صفر.</small></div><button onClick={addTier}><Plus size={15}/> إضافة شريحة</button></div>
          {!tiers.length && <p className="wifi-tier-empty">أضف شرائح الوقت والأسعار التي تريدها. تقدر تخلي أي شريحة مجانية.</p>}
          {tiers.map((tier,index)=><div className="wifi-tier-row" key={tier.id || index}>
            <label>من دقيقة<input type="text" inputMode="numeric" value={tier.from_minute} onChange={e=>updateTier(index,{from_minute:Number(normalizeIntegerInput(e.target.value))||0})}/></label>
            <label>إلى دقيقة<input type="text" inputMode="numeric" placeholder="مفتوح" value={tier.to_minute ?? ''} onChange={e=>{const next=normalizeIntegerInput(e.target.value);updateTier(index,{to_minute:next===''?null:Number(next)})}}/></label>
            <label className="wifi-tier-free"><input type="checkbox" checked={tier.is_free} onChange={e=>updateTier(index,{is_free:e.target.checked,price:e.target.checked?0:tier.price})}/> مجاني</label>
            <label>السعر (ج.م)<input type="text" inputMode="decimal" disabled={tier.is_free} value={tier.price} onChange={e=>updateTier(index,{price:Number(normalizeAmountInput(e.target.value))||0})}/></label>
            {(() => { const info = sliceInfo(tier); if (!info) return null; return <small className="wifi-tier-rate">{info.isFree ? 'مجانية لكل مدتها' : (info.toMinute === null ? 'شريحة مفتوحة' : (info.toMinute - info.fromMinute) + ' دقيقة') + ' · ' + Number(info.perMinute.toFixed(4)) + ' ج.م/دقيقة'}</small> })()}
            <button className="wifi-tier-delete" title="حذف الشريحة" onClick={()=>setTiers(old=>old.filter((_,i)=>i!==index))}><Trash2 size={15}/></button>
          </div>)}
        </div>}
        <div className="wifi-admin-footer"><small>الوقت يبدأ عند تشغيل الخدمة من شاشة طلب جديد، ويتم حفظ بداية الجلسة في قاعدة البيانات.</small><button onClick={()=>void save()} disabled={saving||!canOpen('menu.charges.manage')}><Save size={16}/>{saving?'جارٍ الحفظ...':'حفظ الإعدادات'}</button></div>
      </>}
    </section>
  </div>
}
