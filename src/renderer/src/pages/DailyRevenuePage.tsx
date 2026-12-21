import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, RefreshCw, Wallet, CreditCard, Banknote, Store, Utensils, Bike, ShoppingBag, Layers3, LockKeyhole, History } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props = { onBack: () => void }
type Payment = { id: string; order_id: string; payment_method: string; amount: number | string; created_at: string }
type Order = { id: string; order_type: string; status: string; total: number | string; created_at: string }
type Item = { order_id: string; product_id: string | null; line_total: number | string }
type Product = { id: string; category_id: string | null }
type Category = { id: string; partition_id: string | null }
type Partition = { id: string; name: string; is_active: boolean; sort_order: number }
type BusinessDay = { id: string; business_day_number: number; opened_at: string; closed_at: string | null; status: 'open' | 'closed'; closing_report: Record<string, unknown> | null }
type Totals = { all: number; cash: number; visa: number; other: number; dineIn: number; takeaway: number; delivery: number; unknown: number }

const money = (value: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ج.م'
const dateTime = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
const paymentKind = (method: string) => {
  const value = method.toLowerCase()
  if (value === 'cash' || value.includes('نقد')) return 'cash'
  if (['visa', 'card', 'credit_card', 'debit_card', 'bank_card'].includes(value) || value.includes('فيزا')) return 'visa'
  return 'other'
}

export default function DailyRevenuePage({ onBack }: Props) {
  const [activeTab, setActiveTab] = useState<'revenue' | 'closing'>('revenue')
  const [loading, setLoading] = useState(false)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState('')
  const [businessDay, setBusinessDay] = useState<BusinessDay | null>(null)
  const [history, setHistory] = useState<BusinessDay[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [partitions, setPartitions] = useState<Partition[]>([])

  const load = useCallback(async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة'); return }
    setLoading(true); setError('')
    const branchResult = await supabase.from('branches').select('id').eq('is_active', true).limit(1).maybeSingle()
    if (branchResult.error || !branchResult.data?.id) {
      setError(branchResult.error?.message || 'لا يوجد فرع نشط'); setLoading(false); return
    }
    const activeBranchId = branchResult.data.id as string
    let dayResult = await supabase.from('business_days')
      .select('id,business_day_number,opened_at,closed_at,status,closing_report')
      .eq('branch_id', activeBranchId).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    if (dayResult.error) { setError('تعذر تحميل يوم التشغيل: ' + dayResult.error.message); setLoading(false); return }
    if (!dayResult.data) {
      const createdDay = await supabase.from('business_days').insert({ branch_id: activeBranchId }).select('id,business_day_number,opened_at,closed_at,status,closing_report').single()
      if (createdDay.error || !createdDay.data) { setError('تعذر بدء يوم تشغيل جديد: ' + (createdDay.error?.message || 'خطأ غير معروف')); setLoading(false); return }
      dayResult = { data: createdDay.data, error: null } as typeof dayResult
    }
    const currentDay = dayResult.data as BusinessDay
    setBusinessDay(currentDay)
    const [orderResult, partitionResult, historyResult] = await Promise.all([
      supabase.from('orders').select('id,order_type,status,total,created_at').eq('business_day_id', currentDay.id).order('created_at'),
      supabase.from('menu_partitions').select('id,name,is_active,sort_order').order('sort_order').order('name'),
      supabase.from('business_days').select('id,business_day_number,opened_at,closed_at,status,closing_report').eq('branch_id', activeBranchId).eq('status', 'closed').order('business_day_number', { ascending: false }).limit(30)
    ])
    if (orderResult.error || partitionResult.error || historyResult.error) {
      setError('تعذر تحميل بيانات الإيراد: ' + (orderResult.error || partitionResult.error || historyResult.error)?.message)
      setLoading(false); return
    }
    const validOrders = ((orderResult.data || []) as Order[]).filter(o => o.status !== 'cancelled')
    const validIds = new Set(validOrders.map(o => o.id))
    const [paymentResult, itemResult, productResult, categoryResult] = await Promise.all([
      validIds.size ? supabase.from('order_payments').select('id,order_id,payment_method,amount,created_at').in('order_id', [...validIds]) : Promise.resolve({ data: [], error: null }),
      validIds.size ? supabase.from('order_items').select('order_id,product_id,line_total').in('order_id', [...validIds]) : Promise.resolve({ data: [], error: null }),
      supabase.from('products').select('id,category_id'),
      supabase.from('menu_categories').select('id,partition_id')
    ])
    if (paymentResult.error || itemResult.error || productResult.error || categoryResult.error) {
      setError('تعذر تحميل تفاصيل المبيعات: ' + (paymentResult.error || itemResult.error || productResult.error || categoryResult.error)?.message)
      setLoading(false); return
    }
    setOrders(validOrders)
    setPayments((paymentResult.data || []) as Payment[])
    setItems((itemResult.data || []) as Item[])
    setProducts((productResult.data || []) as Product[])
    setCategories((categoryResult.data || []) as Category[])
    setPartitions((partitionResult.data || []) as Partition[])
    setHistory((historyResult.data || []) as BusinessDay[])
    setLoading(false)
  }, [])

  useEffect(() => { void load() }, [load])

  const report = useMemo(() => {
    const totals: Totals = { all: 0, cash: 0, visa: 0, other: 0, dineIn: 0, takeaway: 0, delivery: 0, unknown: 0 }
    const productById = new Map(products.map(p => [p.id, p]))
    const categoryById = new Map(categories.map(c => [c.id, c]))
    const weightsByOrder = new Map<string, Map<string, number>>()
    for (const item of items) {
      const product = item.product_id ? productById.get(item.product_id) : undefined
      const category = product?.category_id ? categoryById.get(product.category_id) : undefined
      const partitionId = category?.partition_id || '__unassigned__'
      const orderWeights = weightsByOrder.get(item.order_id) || new Map<string, number>()
      orderWeights.set(partitionId, (orderWeights.get(partitionId) || 0) + Number(item.line_total || 0))
      weightsByOrder.set(item.order_id, orderWeights)
    }
    const partitionAmounts = new Map<string, number>()
    for (const order of orders) {
      const orderTotal = Math.max(0, Number(order.total || 0))
      totals.all += orderTotal
      if (order.order_type === 'dine_in') totals.dineIn += orderTotal
      else if (order.order_type === 'takeaway') totals.takeaway += orderTotal
      else if (order.order_type === 'delivery') totals.delivery += orderTotal
      else totals.unknown += orderTotal
      const weights = weightsByOrder.get(order.id)
      const weightTotal = weights ? [...weights.values()].reduce((sum, v) => sum + v, 0) : 0
      if (!weights || weightTotal <= 0) partitionAmounts.set('__unassigned__', (partitionAmounts.get('__unassigned__') || 0) + orderTotal)
      else for (const [partitionId, weight] of weights) {
        partitionAmounts.set(partitionId, (partitionAmounts.get(partitionId) || 0) + orderTotal * weight / weightTotal)
      }
    }
    for (const payment of payments) {
      const amount = Number(payment.amount || 0)
      if (!Number.isFinite(amount) || amount <= 0) continue
      totals[paymentKind(payment.payment_method)] += amount
    }
    const partitionRows = partitions
      .filter(p => p.is_active || (partitionAmounts.get(p.id) || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, amount: partitionAmounts.get(p.id) || 0 }))
    const unassigned = partitionAmounts.get('__unassigned__') || 0
    if (unassigned > 0) partitionRows.push({ id: '__unassigned__', name: 'بدون بارتشن', amount: unassigned })
    partitionRows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ar'))
    return { totals, partitionRows, orderCount: orders.length }
  }, [payments, orders, items, products, categories, partitions])

  const closeDay = async () => {
    if (!supabase || !businessDay || closing) return
    if (!window.confirm('تأكيد إقفال يوم التشغيل؟ بعد الإقفال أي أوردر جديد هيتسجل في يوم تشغيل جديد.')) return
    setClosing(true); setError('')
    const closingReport = {
      order_count: report.orderCount,
      totals: report.totals,
      partitions: report.partitionRows,
      closed_from: businessDay.opened_at
    }
    const result = await supabase.rpc('close_business_day', {
      p_business_day_id: businessDay.id,
      p_closing_report: closingReport
    })
    if (result.error) {
      setError('تعذر إقفال اليوم: ' + result.error.message)
      setClosing(false); return
    }
    await load()
    setClosing(false)
    window.alert('تم إقفال يوم التشغيل وبدء يوم جديد.')
  }

  return <div className="daily-revenue-page" dir="rtl">
    <header className="daily-revenue-header">
      <button className="daily-revenue-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Wallet size={22}/> الإيراد اليومي</h1><p>الحساب حسب يوم التشغيل، وليس تاريخ الجهاز</p></div>
      <div className="daily-revenue-tools"><span className="daily-revenue-session-label">يوم التشغيل {businessDay?.business_day_number ?? '—'}</span><button onClick={()=>void load()} disabled={loading || closing}><RefreshCw size={15}/> تحديث</button></div>
    </header>
    {error && <div className="daily-revenue-alert">{error}</div>}
    <nav className="daily-revenue-tabs">
      <button className={activeTab === 'revenue' ? 'active' : ''} onClick={() => setActiveTab('revenue')}><Wallet size={16}/> الإيراد اليومي</button>
      <button className={activeTab === 'closing' ? 'active' : ''} onClick={() => setActiveTab('closing')}><LockKeyhole size={16}/> إقفال اليوم</button>
    </nav>
    <main className="daily-revenue-content">
      {activeTab === 'revenue' && <>
      <section className="daily-revenue-total">
        <div><small>إجمالي مبيعات يوم التشغيل المفتوح</small><strong>{money(report.totals.all)}</strong><span>{report.orderCount} طلب · المدفوع وغير المدفوع</span></div>
        <div className="daily-revenue-total-icon"><Wallet size={30}/></div>
      </section>
      <section className="daily-revenue-cards">
        <article><span><Banknote size={18}/> المحصل كاش</span><b>{money(report.totals.cash)}</b></article>
        <article><span><CreditCard size={18}/> المحصل فيزا / بطاقة</span><b>{money(report.totals.visa)}</b></article>
        <article><span><Wallet size={18}/> المحصل بطرق أخرى</span><b>{money(report.totals.other)}</b></article>
      </section>
      <section className="daily-revenue-grid">
        <article className="daily-revenue-panel">
          <h2><Layers3 size={18}/> قيمة المبيعات حسب البارتشن</h2>
          {loading ? <div className="daily-revenue-empty">جارٍ تحميل الإيراد...</div> : report.partitionRows.length ? <div className="daily-revenue-rows">
            {report.partitionRows.map(partition=><div className="daily-revenue-row" key={partition.id}><span>{partition.name}</span><b>{money(partition.amount)}</b></div>)}
          </div> : <div className="daily-revenue-empty">لا توجد مبيعات مسجلة في يوم التشغيل ده</div>}
        </article>
        <article className="daily-revenue-panel">
          <h2><Store size={18}/> قيمة المبيعات حسب نوع الطلب</h2>
          <div className="daily-revenue-rows">
            <div className="daily-revenue-row"><span><Utensils size={15}/> الصالة</span><b>{money(report.totals.dineIn)}</b></div>
            <div className="daily-revenue-row"><span><ShoppingBag size={15}/> تيكاوي</span><b>{money(report.totals.takeaway)}</b></div>
            <div className="daily-revenue-row"><span><Bike size={15}/> دليفري</span><b>{money(report.totals.delivery)}</b></div>
            {report.totals.unknown > 0 && <div className="daily-revenue-row"><span>غير محدد</span><b>{money(report.totals.unknown)}</b></div>}
          </div>
        </article>
      </section>
      </>}
      {activeTab === 'closing' && <>
      <section className="daily-revenue-panel daily-revenue-close-panel">
        <h2><LockKeyhole size={18}/> إقفال يوم التشغيل</h2>
        <p>بداية اليوم: {businessDay ? dateTime(businessDay.opened_at) : 'جارٍ التحميل'}</p>
        <p>هيتم حفظ تقرير اليوم وإغلاقه، وفتح يوم تشغيل جديد تلقائيًا.</p>
        <button className="daily-revenue-close-button" onClick={()=>void closeDay()} disabled={!businessDay || loading || closing}>
          <LockKeyhole size={16}/>{closing ? 'جارٍ إقفال اليوم...' : 'إقفال اليوم وبدء يوم جديد'}
        </button>
      </section>
      <section className="daily-revenue-panel daily-revenue-history-panel">
        <h2><History size={18}/> سجل أيام التشغيل السابقة</h2>
        {history.length ? <div className="daily-revenue-rows">
          {history.map(day => {
            const saved = day.closing_report as { totals?: { all?: number }; order_count?: number } | null
            return <div className="daily-revenue-row" key={day.id}>
              <span>يوم تشغيل {day.business_day_number} · {dateTime(day.opened_at)} – {day.closed_at ? dateTime(day.closed_at) : ''}</span>
              <b>{money(Number(saved?.totals?.all || 0))} · {Number(saved?.order_count || 0)} طلب</b>
            </div>
          })}
        </div> : <div className="daily-revenue-empty">لسه مفيش أيام تشغيل مقفولة</div>}
      </section>
      </>}
      {loading && <div className="daily-revenue-loading">جارٍ تحديث البيانات...</div>}
    </main>
  </div>
}
