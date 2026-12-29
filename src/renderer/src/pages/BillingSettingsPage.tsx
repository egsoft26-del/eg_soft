import { ArrowRight, Calculator, Settings2 } from 'lucide-react'

type Props = { onBack: () => void; onOpenMenu: () => void; canOpen: (permission: string) => boolean }

export default function BillingSettingsPage({ onBack, onOpenMenu, canOpen }: Props) {
  return <div className="billing-settings-page" dir="rtl">
    <header className="billing-settings-header">
      <button onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Calculator size={22}/> إعدادات الحسابات</h1><p>الخدمة والضريبة في مكان واحد</p></div>
    </header>
    <main className="billing-settings-panel">
      <p className="billing-settings-intro">تم توحيد إعدادات الخدمة والضريبة في مكان واحد لمنع تعارض النسب. التحكم في النسب وقواعد تطبيقها أصبح من إدارة المنيو.</p>
      <button className="billing-save-btn" disabled={!canOpen('billing.update')} onClick={onOpenMenu}><Settings2 size={17}/> فتح إدارة المنيو وإعدادات الضريبة والخدمة</button>
    </main>
  </div>
}
