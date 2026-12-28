import { X } from 'lucide-react'
import packageInfo from '../../../../package.json'

// كل بيانات الشركة المصنعة والدعم في مكان واحد، عدّلها من هنا بس.
export const MAKER_COMPANY = 'EG SOFT'
// رقم الإصدار بييجي من package.json نفسه، فمفيش رقم مكتوب في أكتر من مكان.
// الإصدار في package.json تلات أرقام (10.1.0) لأن أدوات البناء بتطلب كده،
// واللي بيتعرض للناس رقمين (10.1) زي ما الإصدارات بتتسمى.
export const MAKER_VERSION = String(packageInfo.version).replace(/\.0$/, '')
export const MAKER_SUPPORT = ''
export type MakerContact = { name: string; role: string; phone: string; tel: string; whatsapp: string; email: string }
export const MAKER_CONTACTS: MakerContact[] = [
  { name: 'Eng. Nader Alaa Abdelwahed', role: 'Owner', phone: '01028808164', tel: '+201028808164', whatsapp: '201028808164', email: 'naderalaaabdelwahed@gmail.com' },
  { name: 'Eng. Larin Aly Hesham', role: 'فريق الدعم', phone: '01550802154', tel: '+201550802154', whatsapp: '201550802154', email: 'egsoft26@gmail.com' }
]

const openContactLink = (target: string) => {
  if (window.egsoft?.openExternal) { void window.egsoft.openExternal(target); return }
  window.open(target, '_blank')
}

export function MakerContactCard({ className = '' }: { className?: string }) {
  return <div className={'auth-maker ' + className}>
    {MAKER_CONTACTS.map(contact => <div className="auth-contact" key={contact.phone}>
      <div className="auth-contact-who"><b>{contact.name}</b><small>{contact.role}</small></div>
      <div className="auth-contact-lines"><span>{contact.phone}</span><span>{contact.email}</span></div>
      <div className="auth-contact-actions">
        <button type="button" className="auth-contact-chip" onClick={() => openContactLink('tel:' + contact.tel)}>اتصال مباشر</button>
        <button type="button" className="auth-contact-chip" onClick={() => openContactLink('https://wa.me/' + contact.whatsapp)}>واتساب</button>
        <button type="button" className="auth-contact-chip" onClick={() => openContactLink('mailto:' + contact.email)}>البريد الإلكتروني</button>
      </div>
    </div>)}
    <div className="auth-maker-credit"><span>{MAKER_COMPANY}</span><small>الإصدار {MAKER_VERSION}{MAKER_SUPPORT ? ' · ' + MAKER_SUPPORT : ''}</small></div>
  </div>
}

// نفس الكارت في نافذة، تتفتح من الإدارة أو من شريط نقاط البيع من غير ما تسيب الشاشة الحالية.
export function MakerContactDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null
  return <div className="pos-dialog-backdrop" role="presentation" onClick={onClose}>
    <section className="pos-action-dialog maker-dialog" role="dialog" aria-modal="true" aria-labelledby="maker-dialog-title" onClick={event => event.stopPropagation()}>
      <header className="maker-dialog-head"><h2 id="maker-dialog-title">الشركة المصنعة</h2><button type="button" className="maker-dialog-close" onClick={onClose} aria-label="إغلاق"><X size={16}/></button></header>
      <MakerContactCard className="maker-dialog-card" />
      <div className="pos-dialog-actions"><button type="button" onClick={onClose}>إغلاق</button></div>
    </section>
  </div>
}
