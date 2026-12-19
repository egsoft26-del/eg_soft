import { useEffect, useState } from 'react'
import { ArrowRight, Save, Calculator } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props = { onBack: () => void }
type BillingSettings = { service_enabled: boolean; service_rate: number; tax_enabled: boolean; tax_rate: number }

export default function BillingSettingsPage({ onBack }: Props) {
  const [restaurantId, setRestaurantId] = useState('')
  const [restaurantName, setRestaurantName] = useState('')
  const [settings, setSettings] = useState<BillingSettings>({ service_enabled: true, service_rate: 12, tax_enabled: true, tax_rate: 14 })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const load = async () => {
      if (!supabase) { setError('قاعدة البيانات غير متصلة'); setLoading(false); return }
      const restaurant = await supabase.from('restaurants').select('id,name').eq('is_active', true).limit(1).maybeSingle()
      if (restaurant.error || !restaurant.data) { setError(restaurant.error?.message || 'لم يتم العثور على المطعم'); setLoading(false); return }
      setRestaurantId(restaurant.data.id)
      setRestaurantName(restaurant.data.name)
      const result = await supabase.from('restaurant_billing_settings').select('service_enabled,service_rate,tax_enabled,tax_rate').eq('restaurant_id', restaurant.data.id).maybeSingle()
      if (result.error) setError(result.error.message)
      else if (result.data) setSettings({
        service_enabled: result.data.service_enabled,
        service_rate: Number(result.data.service_rate),
        tax_enabled: result.data.tax_enabled,
        tax_rate: Number(result.data.tax_rate)
      })
      setLoading(false)
    }
    void load()
  }, [])

  const save = async () => {
    if (!supabase || !restaurantId || saving) return
    if (!Number.isFinite(settings.service_rate) || settings.service_rate < 0 || settings.service_rate > 100 ||
        !Number.isFinite(settings.tax_rate) || settings.tax_rate < 0 || settings.tax_rate > 100) {
      setError('النسبة لازم تكون من 0 إلى 100'); return
    }
    setSaving(true); setError(''); setMessage('')
    const result = await supabase.from('restaurant_billing_settings').upsert({
      restaurant_id: restaurantId,
      service_enabled: settings.service_enabled,
      service_rate: settings.service_rate,
      tax_enabled: settings.tax_enabled,
      tax_rate: settings.tax_rate,
      updated_at: new Date().toISOString()
    }, { onConflict: 'restaurant_id' })
    if (result.error) setError(result.error.message)
    else setMessage('تم حفظ إعدادات الحساب بنجاح')
    setSaving(false)
  }

  return <div className="billing-settings-page" dir="rtl">
    <header className="billing-settings-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Calculator size={22}/> إعدادات الحسابات</h1><p>{restaurantName || 'إعدادات الخدمة والضريبة'}</p></div>
    </header>
    {loading ? <div className="billing-settings-panel">جارٍ تحميل الإعدادات...</div> : <main className="billing-settings-panel">
      <p className="billing-settings-intro">حدد إذا كانت الخدمة والضريبة تُضافان إلى الفاتورة، واكتب النسبة التي تريد تطبيقها على الطلبات الجديدة.</p>
      <section className="billing-setting-row">
        <div><b>الخدمة</b><small>نسبة الخدمة التي تضاف على قيمة الأصناف</small></div>
        <label className="billing-toggle"><input type="checkbox" checked={settings.service_enabled} onChange={e=>setSettings(s=>({...s,service_enabled:e.target.checked}))}/> مفعلة</label>
        <label className="billing-rate">النسبة %<input type="number" min="0" max="100" step="0.01" value={settings.service_rate} onChange={e=>setSettings(s=>({...s,service_rate:Number(e.target.value)}))} disabled={!settings.service_enabled}/></label>
      </section>
      <section className="billing-setting-row">
        <div><b>الضريبة</b><small>نسبة الضريبة التي تضاف على قيمة الأصناف</small></div>
        <label className="billing-toggle"><input type="checkbox" checked={settings.tax_enabled} onChange={e=>setSettings(s=>({...s,tax_enabled:e.target.checked}))}/> مفعلة</label>
        <label className="billing-rate">النسبة %<input type="number" min="0" max="100" step="0.01" value={settings.tax_rate} onChange={e=>setSettings(s=>({...s,tax_rate:Number(e.target.value)}))} disabled={!settings.tax_enabled}/></label>
      </section>
      {error && <p className="billing-error">{error}</p>}
      {message && <p className="billing-success">{message}</p>}
      <button className="billing-save-btn" onClick={()=>void save()} disabled={saving || loading}><Save size={17}/>{saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</button>
    </main>}
  </div>
}
