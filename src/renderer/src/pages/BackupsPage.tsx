import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Banknote, Bike, CircleDollarSign, CreditCard, DatabaseBackup, Eye, FolderOpen, Landmark, Layers3, LockKeyhole, RefreshCw, Search, ShieldCheck, ShoppingBag, TriangleAlert, Trash2, Utensils, Wallet, X, Zap, Clock3, RotateCcw } from 'lucide-react'
import { formatBusinessDate } from '../lib/businessDay'
import { paymentKind } from '../lib/paymentKinds'
import { askConfirm } from '../lib/dialogs'

type BackupFile = { name: string; date: string; size: number }
type ClosingReport = {
  order_count?: number
  totals?: Record<string, number>
  net_sales_after_delivery_commissions?: number
  delivery_commissions_total?: number
  cancelled_payments_total?: number
}
type BackupDayRow = {
  id: string; date: string; dayNumber: number | null; status: string; openedAt: string; closedAt: string
  ordersCount: number; total: number; cancelledTotal: number; closingReport: ClosingReport | null
}
type PreviewOrder = {
  id: string; number: string; type: string; status: string; createdAt: string; total: number; paid: number; customer: string
  items: { name: string; qty: number; total: number }[]
  payments: { method: string; amount: number }[]
}
type BackupList = { enabled: boolean; folder: string; backups: BackupFile[] }
type PreviewState = { token: string; backup: BackupFile; days: BackupDayRow[]; warnings: string[] }

const money = (value: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ج.م'
const sizeLabel = (bytes: number) => {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' كيلوبايت'
  return (bytes / (1024 * 1024)).toFixed(1) + ' ميجابايت'
}
const dateTime = (value: string) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}
const clock = (value: string) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(date)
}
const weekday = (value: string) => {
  if (!value) return ''
  const date = new Date(value + 'T00:00:00')
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('ar-EG', { weekday: 'long' }).format(date)
}
// اسم النسخة اليومية تاريخ بس (egsoft-2026-12-27.dump)، والقديمة كان فيها ثانية كمان.
const backupTimeFromName = (name: string) => {
  const match = /^egsoft-\d{4}-\d{2}-\d{2}-(\d{2})(\d{2})(\d{2})\.dump$/.exec(name)
  return match ? match[1] + ':' + match[2] : ''
}
const orderTypeLabel: Record<string, string> = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }
const statusLabel: Record<string, string> = { paid: 'مدفوع', open: 'مفتوح', confirmed: 'مؤكد', cancelled: 'ملغي' }

type Totals = { all: number; cash: number; visa: number; wallet: number; instapay: number; bank: number; other: number; unpaid: number; dineIn: number; takeaway: number; delivery: number }

export default function BackupsPage({ onBack, canOpen }: { onBack: () => void; canOpen?: (permission: string) => boolean }) {
  const [list, setList] = useState<BackupList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyName, setBusyName] = useState('')
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [activeDayId, setActiveDayId] = useState('')
  const [orders, setOrders] = useState<PreviewOrder[]>([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [dayError, setDayError] = useState('')
  const [filter, setFilter] = useState('')
  // تصفير البيانات: بيتمسح كل حاجة، والمحل وحساب مدير النظام بيتعملوا من جديد.
  const [wiping, setWiping] = useState(false)
  // الاسترجاع: صلاحية لوحدها، ومعاينة قبل التأكيد، والقفل أثناء التشغيل.
  const [restoring, setRestoring] = useState('')
  const [restoreResult, setRestoreResult] = useState<{ ok: boolean; step: string; safetyPath: string; message: string } | null>(null)
  const [wiped, setWiped] = useState(false)
  // الباسورد الجديد لمدير النظام: بيتعرض مرة واحدة بعد الضبط، ومش بيتحفظ في الشاشة بعد كده.
  const [newPassword, setNewPassword] = useState('')
  // القاعدة المؤقتة بتتقفل بنفس التوكن اللي اتفتحت بيه، حتى لو الشاشة اتقفلت في النص.
  const openToken = useRef('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const result = await window.egsoft?.backupList?.()
      if (!result) { setError('شاشة النسخ مش متاحة في النسخة دي من البرنامج.'); return }
      setList(result)
    } catch (failure) {
      setError('تعذر تحميل قائمة النسخ: ' + String(failure))
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  // تغيير مجلد النسخ: النسخ اليومية ونسخة الخروج بيروحوا على المجلد اللي يختاره.
  const changeFolder = useCallback(async () => {
    try {
      const result = await window.egsoft?.chooseBackupFolder?.()
      if (!result) { setError('تغيير المجلد مش متاح في النسخة دي من البرنامج.'); return }
      if (!result.ok) { if (result.message) setError(result.message); return }
      await load()
    } catch (failure) { setError('تعذر تغيير المجلد: ' + String(failure)) }
  }, [load])

  const closePreview = useCallback(async (token: string) => {
    if (!token) return
    openToken.current = ''
    setPreview(null); setActiveDayId(''); setOrders([]); setDayError('')
    try { await window.egsoft?.backupPreviewClose?.(token) } catch { /* القاعدة المؤقتة بتتمسح مع الفتحة الجاية */ }
  }, [])

  useEffect(() => () => { if (openToken.current) void window.egsoft?.backupPreviewClose?.(openToken.current) }, [])

  const loadDay = useCallback(async (token: string, dayId: string) => {
    setActiveDayId(dayId); setOrders([]); setDayError(''); setOrdersLoading(true)
    try {
      const result = await window.egsoft?.backupPreviewDay?.(token, dayId)
      if (!result || !result.ok) { setDayError(result?.message || 'تعذر قراءة اليوم من النسخة.'); return }
      setOrders(result.orders || [])
    } catch (failure) {
      setDayError('تعذر قراءة اليوم من النسخة: ' + String(failure))
    } finally { setOrdersLoading(false) }
  }, [])

  const openBackup = async (backup: BackupFile) => {
    if (busyName) return
    setBusyName(backup.name); setError(''); setNotice('')
    try {
      if (openToken.current) await closePreview(openToken.current)
      const result = await window.egsoft?.backupPreviewOpen?.(backup.name)
      if (!result || !result.ok || !result.token) {
        setError(result?.message || 'النسخة دي ما فتحتش.')
        return
      }
      openToken.current = result.token
      const days = result.days || []
      setPreview({ token: result.token, backup: backup, days, warnings: result.warnings || [] })
      if (days.length) void loadDay(result.token, days[0].id)
      else setNotice('النسخة دي مفيهاش أيام تشغيل مسجلة.')
    } catch (failure) {
      setError('تعذر فتح النسخة: ' + String(failure))
    } finally { setBusyName('') }
  }

  // الاسترجاع بيمسح بيانات التشغيل ويرجّع نسخة قديمة: معاينة النسخة الأول، وتأكيد صريح
  // مكتوب فيه إن اللي اتعمل بعد النسخة هيتشال، وبعدها نسخة أمان والقفل أثناء التشغيل.
  const restoreBackup = async (backup: { name: string }) => {
    if (restoring) return
    if (canOpen && !canOpen('backups.restore')) { setError('الاسترجاع مش ضمن صلاحياتك.'); return }
    const preview = await askConfirm('الاسترجاع بيمسح بيانات التشغيل الحالية ويرجّع البيانات اللي في النسخة دي. تحب تشوف اللي جواها الأول؟', { title: 'قبل الاسترجاع', confirmLabel: 'اعرض النسخة الأول' })
    if (preview) {
      await openBackup(backup as never)
      setNotice('راجع اللي جوه النسخة. لما تقفلها، اضغط «استرجاع» تاني لو عايز ترجّعها.')
      return
    }
    const confirmed = await askConfirm('متأكد؟ كل حركة اتعملت بعد النسخة دي هتتشال، والبرنامج هيتقفل شوية وهو بيرجّعها. هتتاخد نسخة أمان من الوضع الحالي قبل الاسترجاع.', { title: 'تأكيد الاسترجاع', confirmLabel: 'رجّع النسخة', tone: 'danger' })
    if (!confirmed) return
    setRestoring(backup.name); setError(''); setNotice(''); setRestoreResult(null)
    try {
      const result = await window.egsoft?.restoreBackup?.(backup.name)
      if (!result) { setError('الاسترجاع مش متاح في النسخة دي من البرنامج.'); return }
      setRestoreResult(result)
      if (!result.ok) setError('الاسترجاع ما كملش: ' + (result.message || 'سبب غير معروف') + (result.safetyPath ? ' — نسخة الأمان: ' + result.safetyPath : ''))
      else { setNotice('تم الاسترجاع. البرنامج هيعيد تحميل البيانات.'); await load() }
    } catch (failure) {
      setError('الاسترجاع فشل: ' + String(failure))
    } finally { setRestoring('') }
  }

  const openFolder = async () => {
    setError('')
    const result = await window.egsoft?.openBackupsFolder?.()
    if (result && !result.ok) setError('مش قادر أفتح المجلد: ' + (result.message || ''))
  }

  // تصفير البيانات: تأكيدين، والتاني بيقول إن الخطوة دي مش بترجع. المسح وإعادة بناء المحل
  // ومدير النظام بيتموا في العملية الرئيسية في معاملة واحدة، والباسورد الجديد بيرجع هنا
  // ويتعرض على الشاشة مرة واحدة زي أول تشغيل.
  const wipeAllData = async () => {
    if (wiping) return
    setError(''); setNotice(''); setWiped(false); setNewPassword('')
    if (!await askConfirm('إعادة ضبط المصنع بتمسح كل البيانات: الأوردرات والمنيو والأقسام والأصناف والموظفين والمستخدمين والطابعات وأيام التشغيل. بعدها البرنامج بيعمل المحل من جديد، وحساب «مدير النظام» بياخد باسورد جديد. تحب نكمّل؟', { title: 'إعادة ضبط المصنع' })) return
    if (!await askConfirm('الخطوة دي مش بترجع، ومفيش استرجاع للبيانات اللي هتتمسح من البرنامج. متأكد إنك عايز تمسح كل حاجة وتبدأ من الأول؟', { title: 'تأكيد أخير', confirmLabel: 'امسح وابدأ من الأول', tone: 'danger' })) return
    setWiping(true)
    try {
      const result = await window.egsoft?.wipeData?.()
      if (!result) { setError('تصفير البيانات مش متاح في النسخة دي من البرنامج.'); return }
      if (!result.ok) { setError(result.message || 'التصفير ما تمش.'); return }
      setNotice(result.message)
      setNewPassword(result.ownerPassword || '')
      setWiped(true)
      if (openToken.current) await closePreview(openToken.current)
    } catch (failure) {
      setError('تعذر تصفير البيانات: ' + String(failure))
    } finally { setWiping(false) }
  }

  const backups = useMemo(() => {
    const all = list?.backups || []
    const needle = filter.trim()
    return needle ? all.filter(backup => backup.date.includes(needle) || formatBusinessDate(backup.date).includes(needle)) : all
  }, [list, filter])

  const activeDay = preview?.days.find(day => day.id === activeDayId) || null

  // نفس حساب الإيراد اللي في شاشة الإيراد اليومي، بس على بيانات النسخة.
  const totals = useMemo<Totals>(() => {
    const result: Totals = { all: 0, cash: 0, visa: 0, wallet: 0, instapay: 0, bank: 0, other: 0, unpaid: 0, dineIn: 0, takeaway: 0, delivery: 0 }
    const paidByOrder = new Map<string, number>()
    for (const order of orders) {
      if (order.status === 'cancelled') continue
      const total = Math.max(0, order.total)
      result.all += total
      if (order.type === 'dine_in') result.dineIn += total
      else if (order.type === 'takeaway') result.takeaway += total
      else if (order.type === 'delivery') result.delivery += total
      for (const payment of order.payments) {
        if (payment.method === 'driver_commission') continue
        const amount = Number(payment.amount || 0)
        if (!Number.isFinite(amount) || amount <= 0) continue
        const kind = paymentKind(payment.method)
        if (!kind) continue
        result[kind] += amount
        paidByOrder.set(order.id, (paidByOrder.get(order.id) || 0) + amount)
      }
    }
    for (const order of orders) {
      if (order.status === 'cancelled') continue
      result.unpaid += Math.max(0, order.total - (paidByOrder.get(order.id) || 0))
    }
    return result
  }, [orders])

  return <div className="backups-page" dir="rtl">
    <header className="backups-header">
      <button className="backups-back" onClick={onBack}><ArrowRight size={17}/> رجوع للوحة الإدارة</button>
      <div><h1>النسخ الاحتياطية</h1><p>كل نسخة بتتاخد لوحدها بعد إقفال يوم التشغيل، وبتتحفظ باسم تاريخ اليوم ده</p></div>
      <div className="backups-tools">
        <button onClick={() => void load()} disabled={loading}><RefreshCw size={15}/> تحديث</button>
        <button onClick={() => void openFolder()}><FolderOpen size={15}/> مجلد النسخ</button>
      </div>
    </header>

    <section className="backups-note">
      <ShieldCheck size={18}/>
      <div>
        <b>الشاشة دي للعرض بس</b>
        <p>النسخة بتتفتح في نسخة مؤقتة منفصلة، وبتشوف فيها أوردرات اليوم وإيراده وإقفاله، ومفيش حاجة في النسخ نفسها بتتغيّر.</p>
      </div>
    </section>

    {restoring && <div className="backups-restore-lock" role="alert"><RefreshCw size={18} className="backups-spin"/><b>بنرجّع النسخة الاحتياطية… ما تقفلش البرنامج ولا تعمل أي حركة لحد ما يخلص.</b></div>}
    {restoreResult && !restoreResult.ok && restoreResult.safetyPath && <div className="backups-notice">نسخة الأمان من الوضع الحالي: <code dir="ltr">{restoreResult.safetyPath}</code></div>}
    {error && <div className="backups-alert"><TriangleAlert size={16}/><span>{error}</span><button onClick={() => setError('')} aria-label="إغلاق"><X size={14}/></button></div>}
    {notice && <div className="backups-notice">{notice}<button onClick={() => setNotice('')} aria-label="إغلاق"><X size={14}/></button></div>}

    {list && !list.enabled && <section className="backups-empty">
      <HardDriveIcon/>
      <b>النسخ الاحتياطية على جهاز الكاشير الرئيسي</b>
      <p>النسخ ملفات على قرص الجهاز اللي شغّال عليه قاعدة البيانات. افتح الشاشة دي من الجهاز الرئيسي عشان تشوف النسخ.</p>
    </section>}

    {list?.enabled && <>
      <div className="backups-toolbar">
        <div><h2>النسخ المحفوظة</h2><small>{backups.length} نسخة · البرنامج بيحافظ على آخر 30 نسخة</small></div>
        <label className="backups-search"><Search size={14}/><input value={filter} onChange={event => setFilter(event.target.value)} placeholder="دوّر بتاريخ يوم التشغيل"/></label>
      </div>

      {loading ? <div className="backups-empty"><RefreshCw size={24} className="backups-spin"/><b>بنقرا مجلد النسخ...</b></div>
        : backups.length ? <div className="backups-list">
          {backups.map(backup => <article className="backups-row" key={backup.name}>
            <span className="backups-row-icon"><DatabaseBackup size={20}/></span>
            <div className="backups-row-date">
              <span className="backups-row-day">{weekday(backup.date)}</span>
              <b>{formatBusinessDate(backup.date)}</b>
              <small dir="ltr">{backup.date}{backupTimeFromName(backup.name) ? ' · ' + backupTimeFromName(backup.name) : ''}</small>
            </div>
            <div className="backups-row-meta">
              <span><Clock3 size={13}/>{backupTimeFromName(backup.name) ? 'نسخة قديمة بالساعة' : 'نسخة يوم التشغيل'}</span>
              <span><Layers3 size={13}/>{sizeLabel(backup.size)}</span>
            </div>
            <button className="backups-view" onClick={() => void openBackup(backup)} disabled={Boolean(busyName)}>
              <Eye size={15}/>{busyName === backup.name ? 'بنفتح النسخة...' : 'عرض'}
            </button>
            <button className="backups-restore" onClick={() => void restoreBackup(backup)} disabled={Boolean(restoring) || Boolean(busyName) || (canOpen ? !canOpen('backups.restore') : false)}>
              <RotateCcw size={15}/>{restoring === backup.name ? 'بنرجّع النسخة...' : 'استرجاع'}
            </button>
          </article>)}
        </div>
        : <div className="backups-empty">
          <Layers3 size={30}/>
          <b>{filter ? 'مفيش نسخة بالتاريخ ده' : 'لسه مفيش نسخ احتياطية'}</b>
          <p>{filter ? 'جرّب تاريخ تاني.' : 'أول نسخة بتتاخد لوحدها بعد أول إقفال ليوم تشغيل.'}</p>
        </div>}
      <p className="backups-footnote">مجلد النسخ: <code dir="ltr">{list.folder}</code>{' '}
        <button type="button" className="backups-secondary" onClick={() => void changeFolder()} disabled={canOpen ? !canOpen('backups.folder') : false}>تغيير المجلد</button>
      </p>
    </>}

    {list?.enabled && <section className="backups-wipe">
      <div className="backups-wipe-text">
        <b><Trash2 size={15}/> إعادة ضبط المصنع</b>
        <p>بيمسح كل حاجة في القاعدة: الأوردرات والمنيو والأقسام والأصناف والموظفين والمستخدمين والطابعات وأيام التشغيل. الجداول والعلاقات بتفضل، وبعدها البرنامج بيعمل المحل من جديد بنفس طريقة التنصيب: اسم المطعم والفرع من بيانات التسطيب، وحساب «مدير النظام» بباسورد جديد بيتعرض هنا مرة واحدة.</p>
        <small>مفيش استرجاع للبيانات بعد الضبط من البرنامج، ورخصة الجهاز ما بتتغيرش. لو محتاج تحتفظ بحاجة، خد نسخة احتياطية الأول.</small>
      </div>
      <div className="backups-wipe-actions">
        <button className="backups-wipe-button" onClick={() => void wipeAllData()} disabled={wiping}><Trash2 size={15}/>{wiping ? 'بنمسح البيانات...' : 'إعادة ضبط المصنع'}</button>
        {wiped && <button className="backups-wipe-reload" onClick={() => void window.egsoft?.reloadApp?.()}><RefreshCw size={14}/> إعادة تحميل الشاشات</button>}
      </div>
    </section>}

    {newPassword && <section className="backups-wipe-password">
      <div>
        <b>باسورد «مدير النظام» الجديد</b>
        <code dir="ltr">{newPassword}</code>
      </div>
      <small>اكتبه زي ما هو عشان تسجّل الدخول، وبعدها غيّره من شاشة تغيير الباسورد. الباسورد ده بيتعرض هنا مرة واحدة بس.</small>
    </section>}

    {preview && <div className="backups-preview" role="dialog" aria-modal="true" aria-label="عرض نسخة احتياطية">
      <div className="backups-preview-bar">
        <span className="backups-preview-icon"><LockKeyhole size={17}/></span>
        <div className="backups-preview-title">
          <b>بتشوف نسخة احتياطية من {dateTime(preview.backup.date + 'T00:00:00')}</b>
          <span>للقراءة فقط · البيانات دي من النسخة المحفوظة، ومفيش أي حاجة هنا بتتغيّر في بياناتك الحالية.</span>
        </div>
        <button className="backups-preview-close" onClick={() => void closePreview(preview.token)}><X size={16}/> إغلاق النسخة</button>
      </div>

      <div className="backups-preview-body">
        <aside className="backups-days">
          <h3>أيام التشغيل في النسخة</h3>
          {preview.warnings.map(warning => <p className="backups-days-warning" key={warning}>{warning}</p>)}
          <div className="backups-days-list">
            {preview.days.map(day => <button key={day.id} className={day.id === activeDayId ? 'active' : ''} onClick={() => void loadDay(preview.token, day.id)}>
              <span className="backups-days-date">{formatBusinessDate(day.date)}<small>{weekday(day.date)}</small></span>
              <span className="backups-days-meta">{day.ordersCount} أوردر · {money(day.total)}</span>
              <span className={day.status === 'closed' ? 'backups-days-status closed' : 'backups-days-status'}>{day.status === 'closed' ? 'مقفول' : 'مفتوح'}</span>
            </button>)}
            {!preview.days.length && <p className="backups-days-empty">مفيش أيام تشغيل في النسخة دي.</p>}
          </div>
        </aside>

        <section className="backups-day">
          {dayError && <div className="backups-alert"><TriangleAlert size={16}/><span>{dayError}</span></div>}
          {activeDay ? <>
            <header className="backups-day-head">
              <div>
                <small>يوم التشغيل</small>
                <h2>{formatBusinessDate(activeDay.date)}</h2>
                <p>{weekday(activeDay.date)}{activeDay.dayNumber !== null ? ' · يوم رقم ' + activeDay.dayNumber : ''} · بدأ {clock(activeDay.openedAt)}{activeDay.closedAt ? ' · اتقفل ' + clock(activeDay.closedAt) : ''}</p>
              </div>
              <span className={activeDay.status === 'closed' ? 'backups-day-badge closed' : 'backups-day-badge'}>{activeDay.status === 'closed' ? 'يوم مقفول' : 'كان لسه مفتوح وقت النسخة'}</span>
            </header>

            <div className="backups-cards">
              <article className="backups-card total"><span>إجمالي مبيعات اليوم · {orders.length} أوردر في النسخة</span><b>{money(totals.all)}</b></article>
              <article className="backups-card"><span><Banknote size={16}/> نقدي</span><b>{money(totals.cash)}</b></article>
              <article className="backups-card"><span><CreditCard size={16}/> فيزا / بطاقة</span><b>{money(totals.visa)}</b></article>
              <article className="backups-card"><span><Wallet size={16}/> محفظة</span><b>{money(totals.wallet)}</b></article>
              <article className="backups-card"><span><Zap size={16}/> إنستا باي</span><b>{money(totals.instapay)}</b></article>
              <article className="backups-card"><span><Landmark size={16}/> تحويل بنكي</span><b>{money(totals.bank)}</b></article>
              <article className="backups-card"><span><CircleDollarSign size={16}/> غير مدفوع</span><b>{money(totals.unpaid)}</b></article>
            </div>

            <div className="backups-split">
              <article className="backups-types">
                <h3>المبيعات حسب نوع الطلب</h3>
                <div><span><Utensils size={14}/> الصالة</span><b>{money(totals.dineIn)}</b></div>
                <div><span><ShoppingBag size={14}/> تيك أواي</span><b>{money(totals.takeaway)}</b></div>
                <div><span><Bike size={14}/> دليفري</span><b>{money(totals.delivery)}</b></div>
              </article>
              <article className="backups-close">
                <h3>إقفال اليوم</h3>
                {activeDay.status === 'closed'
                  ? <>
                    <div><span>وقت الإقفال</span><b>{clock(activeDay.closedAt)}</b></div>
                    <div><span>عدد الأوردرات وقت الإقفال</span><b>{activeDay.closingReport?.order_count ?? '—'}</b></div>
                    <div><span>إجمالي الإقفال</span><b>{activeDay.closingReport?.totals ? money(Number(activeDay.closingReport.totals.all || 0)) : money(activeDay.total)}</b></div>
                    {activeDay.closingReport?.delivery_commissions_total !== undefined && <div><span>عمولات الدليفري</span><b>{money(Number(activeDay.closingReport.delivery_commissions_total || 0))}</b></div>}
                  </>
                  : <p className="backups-close-empty">اليوم ده كان لسه مفتوح وقت ما النسخة اتاخدت، فمفيش تقرير إقفال فيه.</p>}
              </article>
            </div>

            <article className="backups-orders">
              <h3>أوردرات اليوم في النسخة</h3>
              {ordersLoading ? <p className="backups-orders-empty">بنقرا أوردرات اليوم من النسخة...</p>
                : orders.length ? <div className="backups-orders-scroll">
                  <table>
                    <thead><tr><th>رقم</th><th>النوع</th><th>الحالة</th><th>الساعة</th><th>الأصناف</th><th>الإجمالي</th><th>المدفوع</th></tr></thead>
                    <tbody>
                      {orders.map(order => <tr key={order.id} className={order.status === 'cancelled' ? 'cancelled' : ''}>
                        <td>{order.number ? '#' + order.number : '—'}</td>
                        <td>{orderTypeLabel[order.type] || order.type || '—'}</td>
                        <td>{statusLabel[order.status] || order.status || '—'}</td>
                        <td dir="ltr">{clock(order.createdAt)}</td>
                        <td className="items">{order.items.length ? order.items.map(item => item.name + (item.qty > 1 ? ' ×' + item.qty : '')).join('، ') : '—'}</td>
                        <td>{money(order.total)}</td>
                        <td>{money(order.paid)}</td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>
                : <p className="backups-orders-empty">مفيش أوردرات مسجلة في اليوم ده جوه النسخة.</p>}
            </article>
          </> : <div className="backups-empty"><Search size={26}/><b>اختار يوم من القايمة</b><p>هتشوف إيراد اليوم وأوردراته وإقفاله من النسخة.</p></div>}
        </section>
      </div>
    </div>}
  </div>
}

// أيقونة بسيطة بدل استيراد أيقونة إضافية للشاشة الفاضية.
function HardDriveIcon() {
  return <span className="backups-empty-icon"><Layers3 size={28}/></span>
}
