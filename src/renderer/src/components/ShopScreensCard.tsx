import { useEffect, useState } from 'react'
import { Monitor, Save } from 'lucide-react'
import { loadShopScreens, readShopScreens, saveShopScreens, shopScreensOn, type ShopScreens } from '../lib/shopScreens'

// شاشات المحل: مفتاح واحد للمحل كله. مقفول = المطبخ والريسيبشن والمخزن بيتقفلوا مع بعض،
// ومفتوح = بيرجعوا كلهم بنفس بياناتهم. الإعداد بيتحفظ في قاعدة البيانات عشان كل أجهزة المحل تتفق عليه.
export default function ShopScreensCard() {
  const [screens, setScreens] = useState<ShopScreens>(() => readShopScreens())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const on = shopScreensOn(screens)

  // القراءة من قاعدة البيانات عند فتح الشاشة: ممكن جهاز تاني يكون غيّر الإعداد.
  useEffect(() => { void loadShopScreens().then(setScreens) }, [])

  const toggle = async () => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    const next = !on
    const result = await saveShopScreens(next)
    if (result.error || !result.screens) setError(result.error || 'تعذر حفظ الإعداد.')
    else {
      setScreens(result.screens)
      setNotice(next ? 'شاشات المحل اتفعّلت على كل الأجهزة.' : 'شاشات المحل اتقفلت على كل الأجهزة.')
    }
    setBusy(false)
  }

  return <section className="panel devices-card shop-screens-card">
    <div className={'shop-screen-row' + (on ? '' : ' is-off')}>
      <span className="shop-screen-icon"><Monitor size={18}/></span>
      <div className="shop-screen-copy">
        <b>شاشات المحل</b>
        <small>لو قفلتها: مفيش شاشة مطبخ ولا ريسيبشن ولا مخزن، والأوردر بيكمل من الكاشير.</small>
      </div>
      <label className="shop-screen-switch">
        <input type="checkbox" checked={on} disabled={busy} onChange={() => void toggle()}/>
        <span>{busy ? 'بيتحفظ...' : on ? 'مفتوحة' : 'مقفولة'}</span>
      </label>
    </div>
    {error && <div className="devices-error">{error}</div>}
    {notice && <div className="devices-notice"><Save size={16}/>{notice}</div>}
  </section>
}
