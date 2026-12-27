import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Monitor, Package, Save, UtensilsCrossed } from 'lucide-react'
import { loadShopScreens, readShopScreens, saveShopScreens, type ShopScreenKey, type ShopScreens } from '../lib/shopScreens'

// شاشات المحل: مفتاح لكل شاشة على حدة، والإعداد بيتحفظ في قاعدة البيانات عشان كل أجهزة المحل تتفق عليه.
// اللي بيتقفل بيختفي من القوائم وبيتوقف الشغل عليه، واللي بيتفتح بيرجع زي ما كان بنفس بياناته.
type ScreenRow = { key: ShopScreenKey; title: string; note: string; off: string; icon: ReactNode }

const rows: ScreenRow[] = [
  {
    key: 'kitchen', title: 'شاشة المطبخ (KDS)',
    note: 'أوامر التحضير بتوصل لأقسام المطبخ، وكل قسم بيسلّم اللي خلص.',
    off: 'مقفولة: مفيش شاشة تحضير ولا انتظار لتأكيد المطبخ، والأوردر بيكمل من الكاشير لوحده.',
    icon: <UtensilsCrossed size={18}/>
  },
  {
    key: 'reception', title: 'شاشة الريسيبشن',
    note: 'استلام الأوردرات الجاهزة من الأقسام وتأكيد تسليمها للعميل.',
    off: 'مقفولة: مفيش شاشة استلام، والأوردر مابيستناش تأكيد حد.',
    icon: <Monitor size={18}/>
  },
  {
    key: 'inventory', title: 'المخزن',
    note: 'خصم خامات الوصفات ومراجعة الأرصدة والجرد.',
    off: 'مقفول: مفيش تحذير ولا خصم من المخزن وقت الأوردر، وشاشة المخزن مش بتفتح.',
    icon: <Package size={18}/>
  },
]

export default function ShopScreensCard() {
  const [screens, setScreens] = useState<ShopScreens>(() => readShopScreens())
  const [busyKey, setBusyKey] = useState<ShopScreenKey | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // القراءة من قاعدة البيانات عند فتح الشاشة: ممكن جهاز تاني يكون غيّر الإعداد.
  useEffect(() => { void loadShopScreens().then(setScreens) }, [])

  const toggle = async (key: ShopScreenKey) => {
    if (busyKey) return
    setBusyKey(key); setError(''); setNotice('')
    const next = !screens[key]
    const result = await saveShopScreens({ [key]: next })
    if (result.error || !result.screens) setError(result.error || 'تعذر حفظ الإعداد.')
    else {
      setScreens(result.screens)
      setNotice(next ? 'الشاشة اتفعّلت على كل أجهزة المحل.' : 'الشاشة اتقفلت على كل أجهزة المحل.')
    }
    setBusyKey('')
  }

  return <section className="panel devices-card shop-screens-card">
    <h2><Monitor size={17}/> شاشات المحل</h2>
    <p className="devices-hint">كل شاشة هنا بتتقفل لوحدها. الإعداد للمحل كله وبيتطبق على كل الأجهزة، والقفل مش بيمسح أي بيانات: أول ما تفتحها تاني بترجع زي ما كانت. شاشة الكاشير (نقاط البيع) شغالة دايمًا ومش بتتقفل.</p>
    <div className="shop-screen-list">
      {rows.map(row => <div className={'shop-screen-row' + (screens[row.key] ? '' : ' is-off')} key={row.key}>
        <span className="shop-screen-icon">{row.icon}</span>
        <div className="shop-screen-copy">
          <b>{row.title}</b>
          <small>{screens[row.key] ? row.note : row.off}</small>
        </div>
        <label className="shop-screen-switch">
          <input type="checkbox" checked={screens[row.key]} disabled={busyKey !== ''} onChange={() => void toggle(row.key)}/>
          <span>{busyKey === row.key ? 'بيتحفظ...' : screens[row.key] ? 'مفعّلة' : 'مقفولة'}</span>
        </label>
      </div>)}
    </div>
    {error && <div className="devices-error">{error}</div>}
    {notice && <div className="devices-notice"><Save size={16}/>{notice}</div>}
    <small className="devices-hint">المحل اللي مش بيلمس الإعداد ده بيفضل شغال بكل الشاشات زي ما هو.</small>
  </section>
}
