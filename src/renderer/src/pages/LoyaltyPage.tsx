import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, RefreshCw, Gift, Send, Settings as SettingsIcon, IdCard } from 'lucide-react'
import {
  findMember, listMembers, loadSettings, prettyCode, recentOffers, redeemReward, rewardText, sendOffer, updateSettings,
  DEFAULT_SETTINGS,
  type LoyaltyMember, type LoyaltyOffer, type LoyaltySettings, type OfferAudience, type RewardType
} from '../lib/loyalty'

type Props = { onBack: () => void }
type Tab = 'cashier' | 'offers' | 'settings'

const num = (value: number) => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
const dt = (value: string | null) => value ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—'
const parseAmount = (text: string) => {
  const cleaned = String(text || '').replace(/[^\d.]/g, '')
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : 0
}

export default function LoyaltyPage({ onBack }: Props) {
  const [tab, setTab] = useState<Tab>('cashier')
  const [settings, setSettings] = useState<LoyaltySettings>(DEFAULT_SETTINGS)
  const [members, setMembers] = useState<LoyaltyMember[]>([])
  const [offers, setOffers] = useState<LoyaltyOffer[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [loadDetail, setLoadDetail] = useState('')
  const [repairing, setRepairing] = useState(false)

  const [code, setCode] = useState('')
  const [member, setMember] = useState<LoyaltyMember | null>(null)
  const [status, setStatus] = useState<{ text: string; error: boolean }>({ text: '', error: false })
  const [busy, setBusy] = useState(false)

  const [audience, setAudience] = useState<OfferAudience>('all')
  const [audienceValue, setAudienceValue] = useState('5')
  const [offerText, setOfferText] = useState('')
  const [offerStatus, setOfferStatus] = useState<{ text: string; error: boolean }>({ text: '', error: false })

  const [minOrder, setMinOrder] = useState('')
  const [stampsPerCard, setStampsPerCard] = useState('')
  const [rewardType, setRewardType] = useState<RewardType>('freeItem')
  const [rewardCap, setRewardCap] = useState('')
  const [rewardLabel, setRewardLabel] = useState('')
  const [maxMessages, setMaxMessages] = useState('')
  const [validHours, setValidHours] = useState('')
  const [receiptCodeEnabled, setReceiptCodeEnabled] = useState(true)
  const [cardTitle, setCardTitle] = useState('')
  const [cardSubtitle, setCardSubtitle] = useState('')
  const [cardBg, setCardBg] = useState('')
  const [cardFg, setCardFg] = useState('')
  const [cardAccent, setCardAccent] = useState('')
  const [cardLogo, setCardLogo] = useState('')
  const [cardBgImage, setCardBgImage] = useState('')
  const [imageBusy, setImageBusy] = useState(false)
  const [rewardBanner, setRewardBanner] = useState('')
  const [joinMessage, setJoinMessage] = useState('')
  const [posterTitle, setPosterTitle] = useState('')
  const [posterText, setPosterText] = useState('')
  const [settingsStatus, setSettingsStatus] = useState<{ text: string; error: boolean }>({ text: '', error: false })

  const refresh = useCallback(async () => {
    setLoading(true); setLoadError(''); setLoadDetail('')
    try {
      const [nextSettings, nextMembers, nextOffers] = await Promise.all([loadSettings(), listMembers(200), recentOffers(20)])
      setSettings(nextSettings)
      setMembers(nextMembers)
      setOffers(nextOffers)
      setMinOrder(String(nextSettings.min_order_egp))
      setStampsPerCard(String(nextSettings.stamps_per_card))
      setRewardType(nextSettings.reward_type)
      setRewardCap(String(nextSettings.reward_cap_egp))
      setRewardLabel(nextSettings.reward_label || '')
      setMaxMessages(String(nextSettings.max_messages_per_day))
      setValidHours(String(nextSettings.claim_code_valid_hours))
      setReceiptCodeEnabled(nextSettings.receipt_code_enabled)
      setCardTitle(nextSettings.card_title); setCardSubtitle(nextSettings.card_subtitle)
      setCardBg(nextSettings.card_bg_color); setCardFg(nextSettings.card_fg_color); setCardAccent(nextSettings.card_accent_color)
      setCardLogo(nextSettings.card_logo_url); setCardBgImage(nextSettings.card_bg_image); setRewardBanner(nextSettings.reward_banner_text)
      setJoinMessage(nextSettings.join_message); setPosterTitle(nextSettings.qr_poster_title); setPosterText(nextSettings.qr_poster_text)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // الجداول لسه ما اتعملتش: نقولها بصراحة بدل رسالة قاعدة بيانات مبهمة.
      setLoadError(/loyalty_settings|loyalty_members|does not exist|42P01|schema cache/i.test(message)
        ? 'جداول كارت الولاء لسه ما اتعملتش على قاعدة البيانات. اضغط «إصلاح» وبعدين تحديث.'
        : message)
      setLoadDetail(String((error as Error & { raw?: string })?.raw || ''))
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  // صورة خلفية الكارت: بتتصغّر لـ 900 بكسل عرض وبتتحفظ JPEG جوه الإعدادات (نص data URL)
  // عشان ترفع مع الإعدادات وتظهر على صفحة الزبون من غير أي ملف على الجهاز.
  const pickCardImage = async (file: File | null) => {
    if (!file) return
    setImageBusy(true)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('تعذر قراءة الصورة'))
        reader.readAsDataURL(file)
      })
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('الصورة مش مقروءة'))
        image.src = dataUrl
      })
      const maxWidth = 900
      const scale = Math.min(1, maxWidth / (img.width || maxWidth))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round((img.width || maxWidth) * scale)
      canvas.height = Math.round((img.height || maxWidth) * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('تعذر تجهيز الصورة')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      setCardBgImage(canvas.toDataURL('image/jpeg', 0.85))
    } catch (error) { setSettingsStatus({ text: error instanceof Error ? error.message : String(error), error: true }) }
    finally { setImageBusy(false) }
  }

  const repair = async () => {
    setRepairing(true)
    try {
      const result = await window.egsoft?.repairLoyalty?.()
      if (result && !result.ok) setLoadDetail(String(result.message || ''))
    } catch (error) { setLoadDetail(error instanceof Error ? error.message : String(error)) }
    finally { setRepairing(false) }
    await refresh()
  }

  const openCard = async () => {
    if (!code.trim()) return
    setBusy(true)
    try {
      const found = await findMember(code)
      if (!found) { setMember(null); setStatus({ text: 'الكود مش موجود', error: true }) }
      else { setMember(found); setStatus({ text: '', error: false }) }
    } catch (error) { setStatus({ text: error instanceof Error ? error.message : String(error), error: true }) }
    finally { setBusy(false) }
  }

  const redeem = async () => {
    setBusy(true)
    try {
      const result = await redeemReward(code)
      if (!result.ok || !result.member) { setStatus({ text: 'مفيش هدية على الكارت ده', error: true }); return }
      setMember(result.member)
      setStatus({ text: 'اتقبلت الهدية والكارت اتصفر', error: false })
      void refresh()
    } catch (error) { setStatus({ text: error instanceof Error ? error.message : String(error), error: true }) }
    finally { setBusy(false) }
  }

  const send = async () => {
    if (!offerText.trim()) { setOfferStatus({ text: 'اكتب نص العرض', error: true }); return }
    setBusy(true)
    try {
      const result = await sendOffer(offerText, audience, parseAmount(audienceValue))
      if (!result.ok) { setOfferStatus({ text: 'اكتب نص العرض', error: true }); return }
      const skipped = result.skipped > 0 ? `، و${result.skipped} كارت وصلهم ${settings.max_messages_per_day} رسايل النهارده` : ''
      setOfferStatus({ text: `هيوصل لـ ${result.delivered} كارت${skipped}`, error: false })
      setOfferText('')
      void refresh()
    } catch (error) { setOfferStatus({ text: error instanceof Error ? error.message : String(error), error: true }) }
    finally { setBusy(false) }
  }

  const saveSettings = async () => {
    setBusy(true)
    try {
      await updateSettings({
        min_order_egp: parseAmount(minOrder), stamps_per_card: parseAmount(stampsPerCard), reward_type: rewardType,
        reward_cap_egp: parseAmount(rewardCap), reward_label: rewardLabel, max_messages_per_day: parseAmount(maxMessages),
        claim_code_valid_hours: parseAmount(validHours), receipt_code_enabled: receiptCodeEnabled,
        card_title: cardTitle, card_subtitle: cardSubtitle, card_bg_color: cardBg, card_fg_color: cardFg,
        card_accent_color: cardAccent, card_logo_url: cardLogo, card_bg_image: cardBgImage, reward_banner_text: rewardBanner,
        join_message: joinMessage, qr_poster_title: posterTitle, qr_poster_text: posterText
      })
      setSettingsStatus({ text: 'اتحفظت', error: false })
      void refresh()
    } catch (error) { setSettingsStatus({ text: error instanceof Error ? error.message : String(error), error: true }) }
    finally { setBusy(false) }
  }

  const total = settings.stamps_per_card
  const filled = member ? Math.min(member.stamps, total) : 0
  const hint = `ختمة على كل أوردر ${num(settings.min_order_egp)} جنيه أو أكتر، ${settings.stamps_per_card} ختمة تفتح: ${rewardText(settings)}`
  const statsLine = `أعضاء: ${members.length}   •   زيارات: ${members.reduce((s, m) => s + m.visits, 0)}   •   مشتريات: ${num(members.reduce((s, m) => s + Number(m.total_spend || 0), 0))} جنيه   •   هدايا مستنية: ${members.filter(m => m.reward_pending).length}`
  const audienceLabels: Array<{ key: OfferAudience; label: string }> = [
    { key: 'all', label: 'الكل' }, { key: 'minStamps', label: 'اللي معاهم ختمات أو أكتر' },
    { key: 'minSpend', label: 'اللي صرف أكتر من (جنيه)' }, { key: 'inactiveDays', label: 'اللي ما جاش من (أيام)' },
    { key: 'hasReward', label: 'اللي عندهم هدية' }
  ]

  return (
    <div className="loyalty-page" dir="rtl">
      <header className="loyalty-head">
        <button type="button" className="loyalty-back" onClick={onBack}><ArrowRight size={16}/> رجوع</button>
        <div className="loyalty-title"><h2><IdCard size={20}/> كارت الولاء</h2><small>{hint}</small></div>
        <button type="button" className="loyalty-refresh" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15}/> {loading ? 'جارٍ التحديث...' : 'تحديث'}</button>
      </header>
      {loadError && <div className="loyalty-error-box">
        <p className="loyalty-error">{loadError}</p>
        {loadDetail && <p className="loyalty-error-detail" dir="ltr">{loadDetail}</p>}
        <button type="button" className="loyalty-btn" disabled={repairing} onClick={() => void repair()}>{repairing ? '…' : 'إصلاح'}</button>
      </div>}
      <nav className="loyalty-tabs">
        <button type="button" className={tab === 'cashier' ? 'active' : ''} onClick={() => setTab('cashier')}>الكاشير</button>
        <button type="button" className={tab === 'offers' ? 'active' : ''} onClick={() => setTab('offers')}>العروض</button>
        <button type="button" className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}><SettingsIcon size={14}/> الإعدادات</button>
      </nav>

      {tab === 'cashier' && <div className="loyalty-grid">
        <section className="loyalty-card">
          <label className="loyalty-label">كود الكارت</label>
          <div className="loyalty-row">
            <input className="loyalty-input loyalty-code" value={code} autoFocus placeholder="امسح الباركود أو اكتب الكود" onChange={e => setCode(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter') void openCard() }} />
            <button type="button" className="loyalty-btn primary" onClick={() => void openCard()} disabled={busy}>افتح الكارت</button>
            <button type="button" className="loyalty-btn" onClick={() => void redeem()} disabled={busy || !member?.reward_pending}>اقبل الهدية</button>
          </div>
          <p className="loyalty-label">الختمات بتيجي من كود الفاتورة اللي الزبون بيدخله في صفحته. هنا بتفتح الكارت وتسلم الهدية.</p>
          {status.text && <p className={status.error ? 'loyalty-status error' : 'loyalty-status'}>{status.text}</p>}
        </section>
        {member && <section className="loyalty-card loyalty-member">
          <b className="loyalty-member-name">{member.name || 'عميل'}</b>
          <span className="loyalty-member-code">{prettyCode(member.code)}</span>
          <div className="loyalty-stamps" aria-label="الختمات">{'●'.repeat(filled)}{'○'.repeat(Math.max(0, total - filled))}</div>
          {member.reward_pending && <div className="loyalty-reward"><Gift size={16}/> عندك هدية: {rewardText(settings)}</div>}
          <div className="loyalty-stats">
            <span>الختمات: <b>{member.stamps}</b></span>
            <span>إجمالي المشتريات: <b>{num(Number(member.total_spend))} جنيه</b></span>
            <span>زيارات: <b>{member.visits}</b></span>
          </div>
          {member.last_message && <p className="loyalty-label">آخر عرض: {member.last_message}</p>}
        </section>}
        <section className="loyalty-card">
          <h3>آخر الأعضاء</h3>
          {members.length ? <table className="loyalty-table"><thead><tr><th>الكود</th><th>الاسم</th><th>الختمات</th><th>المشتريات</th><th>آخر زيارة</th></tr></thead>
            <tbody>{members.slice(0, 20).map(row => <tr key={row.id}><td dir="ltr">{prettyCode(row.code)}</td><td>{row.name || '—'}</td><td>{row.stamps}</td><td>{num(Number(row.total_spend))}</td><td>{dt(row.last_visit_at)}</td></tr>)}</tbody>
          </table> : <p className="loyalty-empty">مفيش أعضاء لسه.</p>}
        </section>
      </div>}

      {tab === 'offers' && <div className="loyalty-grid">
        <section className="loyalty-card">
          <label className="loyalty-label">مين يستقبل العرض</label>
          <div className="loyalty-row">
            <select className="loyalty-input" value={audience} onChange={e => setAudience(e.target.value as OfferAudience)}>
              {audienceLabels.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
            <input className="loyalty-input loyalty-small" value={audienceValue} disabled={audience === 'all' || audience === 'hasReward'} inputMode="decimal" onChange={e => setAudienceValue(e.target.value)} />
          </div>
          <label className="loyalty-label">نص العرض</label>
          <textarea className="loyalty-input loyalty-textarea" maxLength={220} value={offerText} onChange={e => setOfferText(e.target.value)} />
          <div className="loyalty-row">
            <button type="button" className="loyalty-btn primary" onClick={() => void send()} disabled={busy}><Send size={14}/> إرسال</button>
            {offerStatus.text && <span className={offerStatus.error ? 'loyalty-status error' : 'loyalty-status'}>{offerStatus.text}</span>}
          </div>
          <p className="loyalty-label">جوجل بتسمح بـ3 رسايل للكارت في اليوم، والزايد بيتخطى تلقائي.</p>
        </section>
        <section className="loyalty-card">
          <h3>آخر العروض</h3>
          {offers.length ? <ul className="loyalty-offers">{offers.map(offer => <li key={offer.id}><span>{offer.text}</span><small>{dt(offer.sent_at)} — {offer.delivered} كارت</small></li>)}</ul> : <p className="loyalty-empty">مفيش عروض لسه.</p>}
        </section>
      </div>}

      {tab === 'settings' && <div className="loyalty-settings">
        <p className="loyalty-label loyalty-statsline">{statsLine}</p>
        <section className="loyalty-card">
          <h3>القواعد</h3>
          <div className="loyalty-form-grid">
            <label className="loyalty-field"><span>أقل قيمة أوردر تاخد ختمة (جنيه)</span><input className="loyalty-input" value={minOrder} inputMode="decimal" onChange={e => setMinOrder(e.target.value)} /></label>
            <label className="loyalty-field"><span>عدد الختمات اللي تفتح الهدية (2 إلى 20)</span><input className="loyalty-input" value={stampsPerCard} inputMode="numeric" onChange={e => setStampsPerCard(e.target.value)} /></label>
            <label className="loyalty-field"><span>نوع الهدية</span><select className="loyalty-input" value={rewardType} onChange={e => setRewardType(e.target.value as RewardType)}>
              <option value="freeItem">صنف مجاني</option><option value="freeOrder">طلب مجاني</option><option value="discount">خصم</option>
            </select></label>
            <label className="loyalty-field"><span>الهدية بتغطي لحد (جنيه)</span><input className="loyalty-input" value={rewardCap} inputMode="decimal" onChange={e => setRewardCap(e.target.value)} /></label>
            <label className="loyalty-field loyalty-field-wide"><span>نص الهدية اللي الزبون بيشوفه</span><input className="loyalty-input" value={rewardLabel} onChange={e => setRewardLabel(e.target.value)} /></label>
          </div>
        </section>
        <section className="loyalty-card">
          <h3>الكود والفاتورة</h3>
          <div className="loyalty-form-grid">
            <label className="loyalty-field"><span>صلاحية كود الفاتورة (بالساعات، 1 إلى 720)</span><input className="loyalty-input" value={validHours} inputMode="numeric" onChange={e => setValidHours(e.target.value)} /></label>
            <label className="loyalty-field"><span>أقصى عدد رسايل للكارت في اليوم (1 إلى 3)</span><input className="loyalty-input" value={maxMessages} inputMode="numeric" onChange={e => setMaxMessages(e.target.value)} /></label>
            <label className="loyalty-field loyalty-check"><input type="checkbox" checked={receiptCodeEnabled} onChange={e => setReceiptCodeEnabled(e.target.checked)} /> طباعة كود النقاط على الفاتورة</label>
          </div>
        </section>
        <section className="loyalty-card">
          <h3>شكل الكارت ونصوصه</h3>
          <div className="loyalty-form-grid">
            <label className="loyalty-field"><span>عنوان الكارت</span><input className="loyalty-input" value={cardTitle} onChange={e => setCardTitle(e.target.value)} /></label>
            <label className="loyalty-field"><span>سطر تحت العنوان</span><input className="loyalty-input" value={cardSubtitle} onChange={e => setCardSubtitle(e.target.value)} /></label>
            <label className="loyalty-field"><span>لون خلفية الكارت</span><div className="loyalty-color"><input type="color" value={/^#[0-9a-fA-F]{6}$/.test(cardBg) ? cardBg : '#ffffff'} onChange={e => setCardBg(e.target.value)} /><input className="loyalty-input" value={cardBg} onChange={e => setCardBg(e.target.value)} /></div></label>
            <label className="loyalty-field"><span>لون الكلام</span><div className="loyalty-color"><input type="color" value={/^#[0-9a-fA-F]{6}$/.test(cardFg) ? cardFg : '#263244'} onChange={e => setCardFg(e.target.value)} /><input className="loyalty-input" value={cardFg} onChange={e => setCardFg(e.target.value)} /></div></label>
            <label className="loyalty-field"><span>لون الختمات والزر</span><div className="loyalty-color"><input type="color" value={/^#[0-9a-fA-F]{6}$/.test(cardAccent) ? cardAccent : '#1478d4'} onChange={e => setCardAccent(e.target.value)} /><input className="loyalty-input" value={cardAccent} onChange={e => setCardAccent(e.target.value)} /></div></label>
            <label className="loyalty-field"><span>رابط اللوجو</span><input className="loyalty-input" value={cardLogo} onChange={e => setCardLogo(e.target.value)} /></label>
            <div className="loyalty-field loyalty-field-wide">
              <span>صورة خلفية الكارت (بدل الألوان)</span>
              <div className="loyalty-row">
                <input type="file" accept="image/*" onChange={e => void pickCardImage(e.target.files?.[0] || null)} disabled={imageBusy} />
                {cardBgImage && <button type="button" className="loyalty-btn" onClick={() => setCardBgImage('')}>شيل الصورة</button>}
              </div>
              {imageBusy && <small className="loyalty-label">جارٍ تجهيز الصورة...</small>}
              {cardBgImage && <div className="loyalty-bg-preview" style={{ backgroundImage: `url(${cardBgImage})`, color: cardFg }}><b>{cardTitle || 'كارت الولاء'}</b><span dir="ltr">AB2C-4DEF</span><em style={{ color: cardAccent }}>●●●●●○○○○○</em></div>}
            </div>
            <label className="loyalty-field"><span>نص بانر الهدية</span><input className="loyalty-input" value={rewardBanner} onChange={e => setRewardBanner(e.target.value)} /></label>
            <label className="loyalty-field"><span>كلام صفحة الانضمام</span><input className="loyalty-input" value={joinMessage} onChange={e => setJoinMessage(e.target.value)} /></label>
            <label className="loyalty-field"><span>عنوان ورقة QR</span><input className="loyalty-input" value={posterTitle} onChange={e => setPosterTitle(e.target.value)} /></label>
            <label className="loyalty-field"><span>كلام ورقة QR</span><input className="loyalty-input" value={posterText} onChange={e => setPosterText(e.target.value)} /></label>
          </div>
        </section>
        <section className="loyalty-card loyalty-save">
          <div className="loyalty-row">
            <button type="button" className="loyalty-btn primary" onClick={() => void saveSettings()} disabled={busy}>حفظ الإعدادات</button>
            {settingsStatus.text && <span className={settingsStatus.error ? 'loyalty-status error' : 'loyalty-status'}>{settingsStatus.text}</span>}
          </div>
          <p className="loyalty-label">تغيير الأرقام مش بيمسح الختمات اللي الزبون كسبها. القاعدة الجديدة بتمشي من الأوردر اللي بعده.</p>
        </section>
      </div>}

    </div>
  )
}
