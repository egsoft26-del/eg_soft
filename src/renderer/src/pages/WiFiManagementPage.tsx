import { useEffect, useState } from 'react'
import { Plus, Save, Trash2, Wifi } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'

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
    if (!supabase) { setError('The database is not connected.'); setLoading(false); return }
    setLoading(true); setError('')
    const rest = await supabase.from('restaurants').select('id').order('is_active',{ascending:false}).limit(1).maybeSingle()
    if (rest.error || !rest.data) { setError(describeDbError(rest.error, 'The restaurant was not found.')); setLoading(false); return }
    setRestaurantId(rest.data.id)
    const found = await supabase.from('wifi_settings').select('id,is_enabled,charging_mode,billing_scope').eq('restaurant_id', rest.data.id).maybeSingle()
    if (found.error) { setError(describeDbError(found.error, 'The operation could not be completed.')); setLoading(false); return }
    let current = found.data as Settings | null
    if (!current) {
      const created = await supabase.from('wifi_settings').insert({ restaurant_id: rest.data.id }).select('id,is_enabled,charging_mode,billing_scope').single()
      if (created.error?.code === '23505') {
        // Another screen/session may have created the unique restaurant settings after our first read.
        const retry = await supabase.from('wifi_settings').select('id,is_enabled,charging_mode,billing_scope').eq('restaurant_id', rest.data.id).single()
        if (retry.error || !retry.data) { setError(describeDbError(retry.error, 'Could not load the current Wi-Fi settings.')); setLoading(false); return }
        current = retry.data as Settings
      } else if (created.error || !created.data) {
        setError(describeDbError(created.error, 'Could not create the Wi-Fi settings.')); setLoading(false); return
      } else {
        current = created.data as Settings
      }
    }
    setSettings(current)
    const rows = await supabase.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id', current.id).order('sort_order')
    if (rows.error) setError(describeDbError(rows.error, 'The operation could not be completed.'))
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
      setError('Check the time tiers: they must start at zero and connect with no gaps or overlaps.'); return
    }
    setSaving(true); setError(''); setNotice('')
    const updated = await supabase.from('wifi_settings').update({ is_enabled:settings.is_enabled, charging_mode:settings.charging_mode, billing_scope:settings.billing_scope, updated_at:new Date().toISOString() }).eq('id',settings.id)
    if (updated.error) { setError(describeDbError(updated.error, 'The operation could not be completed.')); setSaving(false); return }
    // بنضيف الجديد الأول وبعدين نمسح القديم: لو الإضافة فشلت المحل مايفضلش من غير شرائح.
    // والمسح بيشمل كل الشرائح اللي كانت محمّلة، فالشريحة اللي اتشالت بالزرار ما ترجعش بعد الريفريش.
    if (settings.charging_mode === 'paid') {
      const inserted = await supabase.from('wifi_price_tiers').insert(sorted.map((tier,index)=>({ settings_id:settings.id, from_minute:tier.from_minute, to_minute:tier.to_minute, price:tier.is_free?0:tier.price, is_free:tier.is_free, sort_order:index })))
      if (inserted.error) { setError(describeDbError(inserted.error, 'The operation could not be completed.')); setSaving(false); return }
    }
    const previousIds = [...new Set([...loadedTierIds, ...tiers.map(tier => tier.id).filter(Boolean)])]
    if (previousIds.length) {
      const removed = await supabase.from('wifi_price_tiers').delete().in('id',previousIds)
      if (removed.error) { setError('The new tiers were saved but the old ones could not be removed: ' + describeDbError(removed.error, 'The operation could not be completed.')); setSaving(false); await load(); return }
    }
    setNotice('تم حفظ إعدادات خدمة الواي فاي')
    setSaving(false); await load()
  }

  const updateTier = (index:number, patch:Partial<Tier>) => setTiers(old=>old.map((tier,i)=>i===index?{...tier,...patch}:tier))
  const addTier = () => {
    const sorted=[...tiers].sort((a,b)=>a.from_minute-b.from_minute)
    const last=sorted[sorted.length-1]
    if (last && last.to_minute===null) { setError('Set the end of the last tier before adding another one.'); return }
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
          <div className="wifi-tiers-head"><div><b>شرائح الوقت والأسعار</b><small>السعر المحدد للشريحة يضاف عند دخولها، والشريحة المجانية لا تضيف أي مبلغ.</small></div><button onClick={addTier}><Plus size={15}/> إضافة شريحة</button></div>
          {!tiers.length && <p className="wifi-tier-empty">أضف شرائح الوقت والأسعار التي تريدها. تقدر تخلي أي شريحة مجانية.</p>}
          {tiers.map((tier,index)=><div className="wifi-tier-row" key={tier.id || index}>
            <label>من دقيقة<input type="number" min="0" value={tier.from_minute} onChange={e=>updateTier(index,{from_minute:Number(e.target.value)})}/></label>
            <label>إلى دقيقة<input type="number" min={tier.from_minute+1} placeholder="مفتوح" value={tier.to_minute ?? ''} onChange={e=>updateTier(index,{to_minute:e.target.value===''?null:Number(e.target.value)})}/></label>
            <label className="wifi-tier-free"><input type="checkbox" checked={tier.is_free} onChange={e=>updateTier(index,{is_free:e.target.checked,price:e.target.checked?0:tier.price})}/> مجاني</label>
            <label>السعر (ج.م)<input type="number" min="0" step="0.01" disabled={tier.is_free} value={tier.price} onChange={e=>updateTier(index,{price:Number(e.target.value)})}/></label>
            <button className="wifi-tier-delete" title="حذف الشريحة" onClick={()=>setTiers(old=>old.filter((_,i)=>i!==index))}><Trash2 size={15}/></button>
          </div>)}
        </div>}
        <div className="wifi-admin-footer"><small>الوقت يبدأ عند تشغيل الخدمة من شاشة طلب جديد، ويتم حفظ بداية الجلسة في قاعدة البيانات.</small><button onClick={()=>void save()} disabled={saving||!canOpen('menu.charges.manage')}><Save size={16}/>{saving?'جارٍ الحفظ...':'حفظ الإعدادات'}</button></div>
      </>}
    </section>
  </div>
}
