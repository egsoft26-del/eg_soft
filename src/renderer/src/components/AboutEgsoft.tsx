import { Mail, MessageCircle, Phone, X } from 'lucide-react'
import egsoftLogo from '../../egsoft-logo.svg'

export default function AboutEgsoft({ onClose }: { onClose: () => void }) {
  const contacts = [
    { name: 'Nader Alaa Abdelwahed', phone: '01028808164', email: 'naderalaaabdelwahed@gmail.com' },
    { name: 'Larin Ali Hesham', phone: '01550802154', email: 'egsoft26@gmail.com' },
  ]
  return <div className="egsoft-about-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="egsoft-about-dialog" role="dialog" aria-modal="true" dir="ltr">
      <button className="egsoft-about-close" onClick={onClose} aria-label="Close"><X size={18}/></button>
      <img src={egsoftLogo} alt="EGSOFT POS SYSTEM" />
      <h2>About EGSOFT</h2><b className="egsoft-about-version">Version 9.4.7</b>
      <div className="egsoft-about-contacts">{contacts.map(person => <article key={person.email}>
        <h3>{person.name}</h3><small>Owner</small>
        <nav><a href={'tel:' + person.phone}><Phone size={15}/> Phone</a><a href={'https://wa.me/2' + person.phone.slice(1)} target="_blank" rel="noreferrer"><MessageCircle size={15}/> WhatsApp</a><a href={'mailto:' + person.email}><Mail size={15}/> Email</a></nav>
        <p>{person.phone}</p><p>{person.email}</p>
      </article>)}</div><footer>EGSOFT · POS SYSTEM</footer>
    </section>
  </div>
}
