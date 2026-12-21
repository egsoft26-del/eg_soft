import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, CalendarDays, RefreshCw, Wallet, CreditCard, Banknote, Store, Utensils, Bike, ShoppingBag, Layers3 } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Props = { onBack: () => void }
type Payment = { id: string; order_id: string; payment_method: string; amount: number | string; created_at: string }
type Order = { id: string; order_type: string; status: string }
type Item = { order_id: string; product_id: string | null; line_total: number | string }
type Product = { id: string; category_id: string | null }
type Category = { id: string; partition_id: string | null }
type Partition = { id: string; name: string; is_active: boolean; sort_order: number }
type Totals = { all: number; cash: number; visa: number; other: number; dineIn: number; takeaway: number; delivery: number; unknown: number }

const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

function cairoDateBounds(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  const utcAtCairoMidnight = (y: number, m: number, d: number) => {
    const guess = Date.UTC(y, m - 1, d, 0, 0, 0)
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess))
    const part = (type: string) => Number(parts.find(p => p.type === type)?.value || 0)
    const displayedAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
    return new Date(guess - (displayedAsUtc - guess)).toISOString()
  }
  const next = new Date(Date.UTC(year, month - 1, day + 1))
  return { start: utcAtCairoMidnight(year, month, day), end: utcAtCairoMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) }
}

const money = (value: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ج.م'
const paymentKind = (method: string) => {
  const value = method.toLowerCase()
  if (value === 'cash' || value.includes('نقد')) return 'cash'
  if (['visa', 'card', 'credit_card', 'debit_card', 'bank_card'].includes(value) || value.includes('فيزا')) return 'visa'
  return 'other'
}

export default function DailyRevenuePage({ onBack }: Props) {
  const [date, setDate] = useState(cairoToday)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [partitions, setPartitions] = useState<Partition[]>([])

  const load = useCallback(async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة'); return }
    setLoading(true); setError('')
    const bounds = cairoDateBounds(date)
    const paymentResult = await supabase.from('order_payments').select('id,order_id,payment_method,amount,created_at').gte('created_at', bounds.start).lt('created_at', bounds.end).order('created_at')
    if (paymentResult.error) { setError('تعذر تحميل المدفوعات: ' + paymentResult.error.message); setLoading(false); return }
    const paymentRows = (paymentResult.data || []) as Payment[]
    const orderIds = [...new Set(paymentRows.map(p => p.order_id))]
    const [orderResult, partitionResult] = await Promise.all([
      orderIds.length ? supabase.from('orders').select('id,order_type,status').in('id', orderIds) : Promise.resolve({ data: [], error: null }),
      supabase.from('menu_partitions').select('id,name,is_active,sort_order').order('sort_order').order('name')
    ])
    if (orderResult.error) { setError('تعذر تحميل الطلبات: ' + orderResult.error.message); setLoading(false); return }
    if (partitionResult.error) { setError('تعذر تحميل البارتشنات: ' + partitionResult.error.message); setLoading(false); return }
    const validOrders = ((orderResult.data || []) as Order[]).filter(o => o.status !== 'cancelled')
    const validIds = new Set(validOrders.map(o => o.id))
    const validPayments = paymentRows.filter(p => validIds.has(p.order_id))
    const [itemResult, productResult, categoryResult] = await Promise.all([
      validIds.size ? supabase.from('order_items').select('order_id,product_id,line_total').in('order_id', [...validIds]) : Promise.resolve({ data: [], error: null }),
      supabase.from('products').select('id,category_id'),
      supabase.from('menu_categories').select('id,partition_id')
    ])
    if (itemResult.error || productResult.error || categoryResult.error) {
      setError('تعذر تحميل تفاصيل المبيعات: ' + (itemResult.error || productResult.error || categoryResult.error)?.message)
      setLoading(false); return
    }
    setPayments(validPayments)
    setOrders(validOrders)
    setItems((itemResult.data || []) as Item[])
    setProducts((productResult.data || []) as Product[])
    setCategories((categoryResult.data || []) as Category[])
    setPartitions((partitionResult.data || []) as Partition[])
    setLoading(false)
  }, [date])

  useEffect(() => { void load() }, [load])

  const report = useMemo(() => {
    const totals: Totals = { all: 0, cash: 0, visa: 0, other: 0, dineIn: 0, takeaway: 0, delivery: 0, unknown: 0 }
    const orderById = new Map(orders.map(o => [o.id, o]))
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
    for (const payment of payments) {
      const amount = Number(payment.amount || 0)
      if (!Number.isFinite(amount) || amount <= 0) continue
      totals.all += amount
      const kind = paymentKind(payment.payment_method)
      totals[kind] += amount
      const order = orderById.get(payment.order_id)
      if (order?.order_type === 'dine_in') totals.dineIn += amount
      else if (order?.order_type === 'takeaway') totals.takeaway += amount
      else if (order?.order_type === 'delivery') totals.delivery += amount
      else totals.unknown += amount
      const weights = weightsByOrder.get(payment.order_id)
      const weightTotal = weights ? [...weights.values()].reduce((sum, v) => sum + v, 0) : 0
      if (!weights || weightTotal <= 0) partitionAmounts.set('__unassigned__', (partitionAmounts.get('__unassigned__') || 0) + amount)
      else for (const [partitionId, weight] of weights) {
        partitionAmounts.set(partitionId, (partitionAmounts.get(partitionId) || 0) + amount * weight / weightTotal)
      }
    }
    const partitionRows = partitions
      .filter(p => p.is_active || (partitionAmounts.get(p.id) || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, amount: partitionAmounts.get(p.id) || 0 }))
    const unassigned = partitionAmounts.get('__unassigned__') || 0
    if (unassigned > 0) partitionRows.push({ id: '__unassigned__', name: 'بدون بارتشن', amount: unassigned })
    partitionRows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ar'))
    return { totals, partitionRows, paymentCount: payments.length, orderCount: new Set(payments.map(p => p.order_id)).size }
  }, [payments, orders, items, products, categories, partitions])

  return <div className="daily-revenue-page" dir="rtl">
    <header className="daily-revenue-header">
      <button className="daily-revenue-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Wallet size={22}/> الإيراد اليومي</h1><p>تجميع المدفوعات الفعلية وتقسيمها حسب طريقة الدفع والبارتشن ونوع الطلب</p></div>
      <div className="daily-revenue-tools"><label><CalendarDays size={16}/><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><button onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/> تحديث</button></div>
    </header>
    {error && <div className="daily-revenue-alert">{error}</div>}
    <main className="daily-revenue-content">
      <section className="daily-revenue-total">
        <div><small>إجمالي الإيراد المحصل في اليوم</small><strong>{money(report.totals.all)}</strong><span>{report.orderCount} طلب · {report.paymentCount} عملية سداد</span></div>
        <div className="daily-revenue-total-icon"><Wallet size={30}/></div>
      </section>
      <section className="daily-revenue-cards">
        <article><span><Banknote size={18}/> كاش</span><b>{money(report.totals.cash)}</b></article>
        <article><span><CreditCard size={18}/> فيزا / بطاقة</span><b>{money(report.totals.visa)}</b></article>
        <article><span><Wallet size={18}/> طرق دفع أخرى</span><b>{money(report.totals.other)}</b></article>
      </section>
      <section className="daily-revenue-grid">
        <article className="daily-revenue-panel">
          <h2><Layers3 size={18}/> الإيراد حسب البارتشن</h2>
          {loading ? <div className="daily-revenue-empty">جارٍ تحميل الإيراد...</div> : report.partitionRows.length ? <div className="daily-revenue-rows">
            {report.partitionRows.map(partition=><div className="daily-revenue-row" key={partition.id}><span>{partition.name}</span><b>{money(partition.amount)}</b></div>)}
          </div> : <div className="daily-revenue-empty">لا توجد مبيعات مسجلة في هذا اليوم</div>}
        </article>
        <article className="daily-revenue-panel">
          <h2><Store size={18}/> الإيراد حسب نوع الطلب</h2>
          <div className="daily-revenue-rows">
            <div className="daily-revenue-row"><span><Utensils size={15}/> الصالة</span><b>{money(report.totals.dineIn)}</b></div>
            <div className="daily-revenue-row"><span><ShoppingBag size={15}/> تيكاوي</span><b>{money(report.totals.takeaway)}</b></div>
            <div className="daily-revenue-row"><span><Bike size={15}/> دليفري</span><b>{money(report.totals.delivery)}</b></div>
            {report.totals.unknown > 0 && <div className="daily-revenue-row"><span>غير محدد</span><b>{money(report.totals.unknown)}</b></div>}
          </div>
        </article>
      </section>
      {loading && <div className="daily-revenue-loading">جارٍ تحديث البيانات...</div>}
    </main>
  </div>
}
