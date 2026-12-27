import { useEffect, useState } from 'react'
import { ArrowRight, Calculator, Save, Settings2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { applyWindowTitle, readRestaurant } from '../lib/restaurantName'
import { describeDbError } from '../lib/dbErrors'

type Props = { onBack: () => void; onOpenMenu: () => void; canOpen: (permission: string) => boolean }

export default function BillingSettingsPage({ onBack, onOpenMenu, canOpen }: Props) {
  // اسم المطعم: بيظهر في عنوان النافذة وفي شريط الشاشة وفي هيدر الفاتورة المطبوعة.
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

  const saveName = async () => {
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

  return <div className="billing-settings-page" dir="rtl">
    <header className="billing-settings-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Calculator size={22}/> إعدادات الحسابات</h1><p>اسم المطعم والخدمة والضريبة في مكان واحد</p></div>
    </header>
    <main className="billing-settings-panel">
      <section className="billing-restaurant-card">
        <h2>اسم المطعم</h2>
        <p>الاسم ده بيظهر على عنوان البرنامج، وعلى شريط الشاشة، وعلى هيدر الفاتورة اللي بتتطبع للعميل.</p>
        <div className="billing-restaurant-row">
          <input value={name} onChange={event => setName(event.target.value)} placeholder="اكتب اسم المطعم" maxLength={80} disabled={busy || !restaurantId} />
          <button className="billing-save-btn" onClick={() => void saveName()} disabled={busy || !restaurantId || name.trim() === savedName}>{busy ? 'جارٍ الحفظ...' : <><Save size={16}/> حفظ الاسم</>}</button>
        </div>
        {error && <div className="billing-alert">{error}</div>}
        {notice && <div className="billing-notice">{notice}</div>}
      </section>
      <p className="billing-settings-intro">تم توحيد إعدادات الخدمة والضريبة في مكان واحد لمنع تعارض النسب. التحكم في النسب وقواعد تطبيقها أصبح من إدارة المنيو.</p>
      <button className="billing-save-btn" onClick={onOpenMenu}><Settings2 size={17}/> فتح إدارة المنيو وإعدادات الضريبة والخدمة</button>
    </main>
  </div>
}
