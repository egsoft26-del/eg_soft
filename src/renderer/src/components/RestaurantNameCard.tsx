import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { applyWindowTitle, readRestaurant } from '../lib/restaurantName'
import { describeDbError } from '../lib/dbErrors'

// بيانات المطعم: الاسم بس، وهو اللي بيظهر على عنوان البرنامج وشريط الشاشة وهيدر الفاتورة.
// مكانه هنا لأن ده شاشة الإعدادات الوحيدة الباقية، ومالك المحل بس اللي بيدخلها.
export default function RestaurantNameCard() {
  const [restaurantId, setRestaurantId] = useState('')
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    void (async () => {
      const restaurant = await readRestaurant()
      if (!restaurant) { setError('بيانات المطعم غير متاحة.'); return }
      setRestaurantId(restaurant.id); setName(restaurant.name); setSavedName(restaurant.name)
    })()
  }, [])

  const save = async () => {
    const clean = name.trim()
    if (!clean) { setError('اسم المطعم مش ممكن يبقى فاضي.'); return }
    if (!restaurantId || !supabase) { setError('بيانات المطعم غير متاحة.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.from('restaurants').update({ name: clean, updated_at: new Date().toISOString() }).eq('id', restaurantId)
      if (result.error) { setError(describeDbError(result.error, 'تعذر حفظ اسم المطعم')); return }
      setSavedName(clean); setName(clean)
      // العنوان بيتغيّر على طول، من غير ما يقفل البرنامج ويفتحه.
      applyWindowTitle(clean)
      setNotice('اتحفظ اسم المطعم.')
    } finally { setBusy(false) }
  }

  return <section className="device-card restaurant-name-card">
    <h3>بيانات المطعم</h3>
    <p className="device-hint">الاسم ده بيظهر على عنوان البرنامج، وعلى شريط شاشة الكاشير، وعلى هيدر الفاتورة اللي بتتطبع للعميل.</p>
    <div className="restaurant-name-row">
      <input value={name} onChange={event => setName(event.target.value)} placeholder="اكتب اسم المطعم" maxLength={80} disabled={busy || !restaurantId} />
      <button type="button" className="primary-btn" onClick={() => void save()} disabled={busy || !restaurantId || name.trim() === savedName}>{busy ? 'جارٍ الحفظ...' : <><Save size={16}/> حفظ الاسم</>}</button>
    </div>
    {error && <div className="device-alert">{error}</div>}
    {notice && <div className="device-notice">{notice}</div>}
  </section>
}
