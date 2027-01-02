import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, RefreshCw, Wallet, CreditCard, Banknote, Store, Utensils, Bike, ShoppingBag, Layers3, LockKeyhole, History, Search, Printer, FileDown, Zap, Landmark, CircleDollarSign, Package, Laptop } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { CancelOrderDialog, cancelOrderNow, currentUserId, type ActionLine } from '../lib/orderActions'
import { describeDbError } from '../lib/dbErrors'
import { deviceIdNow } from '../lib/deviceId'
import { AUTO_CLOSE_DISPOSITION, autoClosePatch, autoClosePayment, blockingCloseOrders, closeBlockMessage, strandedCloseOrders } from '../lib/dayClose'
import { normalizeAmountInput } from '../lib/numbers'
import { formatBusinessDate, nextBusinessDate } from '../lib/businessDay'
import { currentDevice, hallsForDevice, listHallAssignments } from '../lib/deviceHalls'
import { deviceNameMap, myDeviceName, nameForDevice } from '../lib/deviceNames'
import { printHeaderName } from '../lib/restaurantName'
import { paymentKind } from '../lib/paymentKinds'
import { screenEnabled } from '../lib/shopScreens'
import ShiftCloseDialog from '../components/ShiftCloseDialog'
import { backupNotice, publishBackupNotice } from '../lib/backupNotice'
import { askConfirm, showMessage } from '../lib/dialogs'
import { closeDrawer, drawerHasData, expectedDrawerCash, openDrawer, readCashierName, readDrawer, saveCashierName, type DrawerRecord } from '../lib/cashDrawer'
import { ingestDrawer, ingestPurchases } from '../lib/branchSync'
import { isMainDevice } from '../lib/deviceRole'

type Props = { onBack: () => void; canOpen: (permission: string) => boolean }
type Payment = { id: string; order_id: string; payment_method: string; amount: number | string; created_at: string }
type Order = { id: string; order_number?: number | null; invoice_number?: number | null; customer_name?: string | null; customer_address?: string | null; order_type: string; status: string; total: number | string; paid_amount?: number | string; created_at: string; delivery_driver_id: string | null; delivery_driver_received: boolean; delivery_driver_received_at: string | null; delivery_driver_commission_amount: number | string; delivery_fee?: number | string; cancel_review_status?: string | null; cancel_requested_at?: string | null; cancel_reason?: string | null; cancelled_at?: string | null; discount?: number | null }
type DeliveryDriver = { id: string; name: string; employee_type: string }
type DriverSettlement = { id: string; name: string; orders: Order[]; total: number; openBalance: number; commissionTotal: number }
type ArchivedDriverSettlement = { dayDate: string; openedAt: string; driverName: string; total: number; commissionTotal: number; orders: Array<{ order_number: number | null; received_at: string; customer_name: string | null; customer_address: string | null; total: number; commission: number; status: string }> }
type Item = { order_id: string; product_id: string | null; product_name?: string; variant_name?: string | null; quantity?: number | string; unit_price?: number | string; line_total: number | string }
type Product = { id: string; category_id: string | null }
type Category = { id: string; partition_id: string | null }
type Partition = { id: string; name: string; is_active: boolean; sort_order: number }
// الطلبات اللي فيها أسماء كل أوردرات اليوم بتتقسم على دفعات، لأن الطلب الواحد الطويل بيرجع "Failed to fetch".
const IN_CHUNK = 100
const fetchInChunks = async <T,>(ids: string[], run: (batch: string[]) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>): Promise<{ data: T[]; error: { message?: string } | null }> => {
  const rows: T[] = []
  for (let start = 0; start < ids.length; start += IN_CHUNK) {
    const result = await run(ids.slice(start, start + IN_CHUNK))
    if (result.error) return { data: rows, error: result.error }
    rows.push(...((result.data || []) as T[]))
  }
  return { data: rows, error: null }
}
// رسالة مفهومة بدل نص الخطأ الخام.
const describeLoadError = (error: { message?: string } | null | undefined) => {
  const message = error?.message || ''
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(message)) return 'تعذر الاتصال بقاعدة البيانات. اتأكد من الشبكة واضغط تحديث.'
  return message || 'خطأ غير معروف'
}

type BusinessDay = { id: string; business_date: string; business_day_number: number; opened_at: string; closed_at: string | null; status: 'open' | 'closed'; closing_report: Record<string, unknown> | null }
// عمولة الدليفري بتتخصم من المبيعات: الفلوس دي من حق الطيار مش من حق المحل.
// أي أوردر خارج المبيعات (ملغي) عمولته مش بتتخصم أصلاً لأنه مش داخل في المبيعات.
const courierCommissionOf = (order: { delivery_driver_commission_amount?: number | string | null }) =>
  Math.max(0, Number(order.delivery_driver_commission_amount || 0))

type Totals = { all: number; discounts: number; cash: number; visa: number; wallet: number; instapay: number; bank: number; other: number; dineIn: number; takeaway: number; delivery: number; unknown: number; unpaidDineIn: number; unpaidTakeaway: number; unpaidDelivery: number; unpaidTotal: number }

// حالات الصنف اللي معناها إن الأكل اتعمل في المطبخ، فخاماته بتتحرق لو الأوردر اتلغى.
const madeKdsStatuses = ['preparing', 'ready', 'delivered']
const orderLabel = (order: { invoice_number?: number | null; order_number?: number | null }) => 'SH' + (order.invoice_number ?? order.order_number ?? '—')
const money = (value: number) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ج.م'
const dateTime = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
const timeOnly = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
const driverOrderRemaining = (order: Order, commissionPaid = 0) => {
  if (order.status === 'cancelled') return 0
  const unpaid = Math.max(0, Number(order.total || 0) - Number(order.paid_amount || 0))
  const commission = Math.min(unpaid, Math.max(0, Number(order.delivery_driver_commission_amount || 0) - commissionPaid))
  return Math.max(0, unpaid - commission)
}

export default function DailyRevenuePage({ onBack, canOpen }: Props) {
  const [activeTab, setActiveTab] = useState<'revenue' | 'closing' | 'drivers' | 'device'>('revenue')
  // مبيعات الجهاز ده: محلي بالكامل، ما بيترفعش ولا بيظهر لصاحب المحل.
  // إقفال اليوم: إجمالي الخصومات، وتفصيلها على الأجهزة (اسم الجهاز ومجموع خصمه).
  const [deviceDiscounts, setDeviceDiscounts] = useState<{ loading: boolean; total: number; rows: { device: string; discount: number }[] }>({ loading: false, total: 0, rows: [] })
  const [deviceSales, setDeviceSales] = useState<{ loading: boolean; deviceLabel: string; count: number; total: number; methods: { key: string; label: string; amount: number }[]; tables: { label: string; count: number; total: number }[]; discounts: number; cancelled: number }>({ loading: false, deviceLabel: '', count: 0, total: 0, methods: [], tables: [], discounts: 0, cancelled: 0 })
  const [blockedOrders, setBlockedOrders] = useState<Array<{ id: string; label: string; total: number }>>([])
  const [cancelBlockedOrder, setCancelBlockedOrder] = useState<{ id: string; label: string } | null>(null)
  const [cancelBlockedItems, setCancelBlockedItems] = useState<ActionLine[]>([])
  const [cancelBlockedBusy, setCancelBlockedBusy] = useState(false)
  const [cancelBlockedError, setCancelBlockedError] = useState('')
  // طلبات الإلغاء اللي مستنية قرار: بتتحل من هنا كمان، مش من شاشة المطبخ بس.
  const [reviewBusyId, setReviewBusyId] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [cancelledPaymentsTotal, setCancelledPaymentsTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [closing, setClosing] = useState(false)
  // إقفال يوم التشغيل بينتهي بشاشة قصيرة بتأكد الإقفال. رسالة النسخة الاحتياطية إشعار
  // بيظهر لحظة ما النسخة بتتعمل وبيختفي لوحده، فمالهاش حالة هنا.
  const [shiftClosed, setShiftClosed] = useState<{ dayDate: string } | null>(null)
  const [error, setError] = useState('')
  const [businessDay, setBusinessDay] = useState<BusinessDay | null>(null)
  // درج الكاشير: العهدة اللي الدرج اتفتح بيها والمعدود عند القفل، وبيتبعتوا لموقع المالك.
  const [drawer, setDrawer] = useState<DrawerRecord | null>(null)
  const [drawerFloat, setDrawerFloat] = useState('')
  const [drawerCounted, setDrawerCounted] = useState('')
  const [drawerCashier, setDrawerCashier] = useState('')
  const [drawerBusy, setDrawerBusy] = useState(false)
  const [drawerError, setDrawerError] = useState('')
  const [drawerNotice, setDrawerNotice] = useState('')
  // اسم المطعم من قاعدة البيانات، عشان التقارير تتغير مع تغيير الاسم.
  const [restaurantName, setRestaurantName] = useState('')
  // فلتر التاريخ: كل رقم في تاب الإيراد اليومي بيقرا من الفترة دي، مش من اليوم بس.
  const [rangeFrom, setRangeFrom] = useState('')
  const [rangeTo, setRangeTo] = useState('')
  const [rangeDays, setRangeDays] = useState<{ id: string; business_date: string }[]>([])
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [historySearched, setHistorySearched] = useState(false)
  // مشتريات الفترة: خامات (بتحرّك المخزن) وغير خامات (مصروف بس). بتتحسب من الأوامر المستلمة بس.
  const [purchases, setPurchases] = useState<{ raw: number; other: number; total: number; count: number; cashOut: number }>({ raw: 0, other: 0, total: 0, count: 0, cashOut: 0 })
  const [cancelledTotal, setCancelledTotal] = useState(0)
  // قائمة الأصناف الملغية لليوم: كل أوردر ملغي بأصنافه وقيمته، عشان الرقم يتفصّل.
  const [cancelledRows, setCancelledRows] = useState<Array<{ id: string; label: string; kind: string; reason: string; time: string; total: number; items: Array<{ name: string; qty: number; total: number }> }>>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyDays, setHistoryDays] = useState<BusinessDay[]>([])
  const [historyDrivers, setHistoryDrivers] = useState<DeliveryDriver[]>([])
  const [archiveDriverFilter, setArchiveDriverFilter] = useState('الكل')
  const [historyOrders, setHistoryOrders] = useState<Order[]>([])
  const [historyCommissionOrders, setHistoryCommissionOrders] = useState<Order[]>([])
  const [historyPayments, setHistoryPayments] = useState<Payment[]>([])
  const [historyItems, setHistoryItems] = useState<Item[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [driverOrders, setDriverOrders] = useState<Order[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [partitions, setPartitions] = useState<Partition[]>([])
  const [drivers, setDrivers] = useState<DeliveryDriver[]>([])
  const [settlingDriver, setSettlingDriver] = useState<DriverSettlement | null>(null)
  const [driverPaymentAmounts, setDriverPaymentAmounts] = useState({ wallet: '0', cash: '0', card: '0', instapay: '0' })
  const [savingDriverSettlement, setSavingDriverSettlement] = useState(false)

  const load = useCallback(async (fromArg?: string, toArg?: string) => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة'); return }
    const db = supabase
    setLoading(true); setError('')
    const branchResult = await supabase.from('branches').select('id').eq('is_active', true).limit(1).maybeSingle()
    if (branchResult.error || !branchResult.data?.id) {
      setError(describeDbError(branchResult.error, 'لا يوجد فرع نشط')); setLoading(false); return
    }
    const restaurantResult = await supabase.from('restaurants').select('name').order('is_active',{ascending:false}).limit(1).maybeSingle()
    setRestaurantName(String((restaurantResult.data as { name?: string | null } | null)?.name || ''))
    const activeBranchId = branchResult.data.id as string
    let dayResult = await supabase.from('business_days')
      .select('id,business_date,business_day_number,opened_at,closed_at,status,closing_report')
      .eq('branch_id', activeBranchId).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    if (dayResult.error) { setError('تعذر تحميل يوم التشغيل: ' + describeDbError(dayResult.error, 'تعذر تنفيذ العملية')); setLoading(false); return }
    if (!dayResult.data) {
      const createdDay = await supabase.from('business_days').insert({ branch_id: activeBranchId }).select('id,business_date,business_day_number,opened_at,closed_at,status,closing_report').single()
      if (createdDay.error || !createdDay.data) { setError('تعذر بدء يوم تشغيل جديد: ' + describeDbError(createdDay.error, 'خطأ غير معروف')); setLoading(false); return }
      dayResult = { data: createdDay.data, error: null } as typeof dayResult
    }
    const currentDay = dayResult.data as BusinessDay
    setBusinessDay(currentDay)
    // حالة الدرج بتتقرا مع اليوم نفسه: العهدة والمعدود محفوظين على الجهاز اللي فيه الدرج.
    const savedDrawer = readDrawer(currentDay.business_date)
    setDrawer(savedDrawer)
    setDrawerCashier(current => current || readCashierName())
    setDrawerFloat(current => current || (savedDrawer ? String(savedDrawer.openingFloat || '') : ''))
    // الفترة المختارة: من/إلى تاريخ يوم التشغيل. الافتراضي يوم التشغيل الحالي، وكل
    // الأرقام في التاب بتتحسب من أيام الفترة دي.
    const rangeStart = fromArg || rangeFrom || currentDay.business_date
    const rangeEnd = toArg || rangeTo || rangeStart
    setRangeFrom(rangeStart); setRangeTo(rangeEnd)
    const daysResult = await supabase.from('business_days')
      .select('id,business_date')
      .eq('branch_id', activeBranchId)
      .gte('business_date', rangeStart).lte('business_date', rangeEnd)
      .order('business_date')
    const dayRows = (daysResult.error ? [] : (daysResult.data || [])) as { id: string; business_date: string }[]
    const dayIds = dayRows.length ? dayRows.map(row => row.id) : [currentDay.id]
    setRangeDays(dayRows.length ? dayRows : [{ id: currentDay.id, business_date: currentDay.business_date }])
    const [orderResult, partitionResult] = await Promise.all([
      supabase.from('orders').select('id,order_number,invoice_number,customer_name,customer_address,order_type,status,total,paid_amount,created_at,delivery_driver_id,delivery_driver_received,delivery_driver_received_at,delivery_driver_commission_amount,delivery_fee,discount,cancel_review_status,cancel_requested_at,cancel_reason,cancelled_at').in('business_day_id', dayIds).order('created_at'),
      supabase.from('menu_partitions').select('id,name,is_active,sort_order').order('sort_order').order('name'),
    ])
    if (orderResult.error || partitionResult.error) {
      setError('تعذر تحميل بيانات الإيراد: ' + describeLoadError(orderResult.error || partitionResult.error))
      setLoading(false); return
    }
    const allOrders = (orderResult.data || []) as Order[]
    const validOrders = allOrders.filter(o => o.status !== 'cancelled')
    // إجمالي الملغي لليوم: مجموع الأوردرات والأصناف الملغية، بره رقم المبيعات.
    setCancelledTotal(Number(allOrders.filter(o => o.status === 'cancelled').reduce((sum, o) => sum + Math.max(0, Number(o.total || 0)), 0).toFixed(2)))
    const receivedDriverOrders = allOrders.filter(o => o.order_type === 'delivery' && o.delivery_driver_received && o.delivery_driver_id)
    const driverIds = [...new Set(receivedDriverOrders.map(o => o.delivery_driver_id as string))]
    const driverResult = driverIds.length ? await supabase.from('employees').select('id,name,employee_type').in('id', driverIds) : { data: [], error: null }
    if (driverResult.error) { setError('تعذر تحميل أسماء الطيارين: ' + describeDbError(driverResult.error, 'تعذر تنفيذ العملية')); setLoading(false); return }
    setDrivers((driverResult.data || []) as DeliveryDriver[])
    const validIds = new Set(validOrders.map(o => o.id))
    const cancelledDriverIds = receivedDriverOrders.filter(o => o.status === 'cancelled').map(o => o.id)
    // مدفوعات الأوردرات الملغية بتظهر في سطر لوحدها، عشان الفلوس اللي دخلت الدرج ما تختفيش من التقرير.
    const cancelledOrderIds = allOrders.filter(o => o.status === 'cancelled').map(o => o.id)
    const [paymentResult, cancelledCommissionResult, cancelledPaymentResult, itemResult, cancelledItemResult, productResult, categoryResult] = await Promise.all([
      fetchInChunks<Payment>([...validIds], batch => db.from('order_payments').select('id,order_id,payment_method,amount,created_at').in('order_id', batch)),
      fetchInChunks<Payment>(cancelledDriverIds, batch => db.from('order_payments').select('id,order_id,payment_method,amount,created_at').in('order_id', batch).eq('payment_method', 'driver_commission')),
      fetchInChunks<Payment>(cancelledOrderIds, batch => db.from('order_payments').select('id,order_id,payment_method,amount,created_at').in('order_id', batch).neq('payment_method', 'driver_commission')),
      fetchInChunks<Item>([...validIds], batch => db.from('order_items').select('order_id,product_id,product_name,variant_name,quantity,unit_price,line_total').in('order_id', batch)),
      fetchInChunks<Item>([...cancelledOrderIds], batch => db.from('order_items').select('order_id,product_id,product_name,variant_name,quantity,unit_price,line_total').in('order_id', batch)),
      supabase.from('products').select('id,category_id'),
      supabase.from('menu_categories').select('id,partition_id')
    ])
    if (paymentResult.error || cancelledCommissionResult.error || cancelledPaymentResult.error || itemResult.error || cancelledItemResult.error || productResult.error || categoryResult.error) {
      setError('تعذر تحميل تفاصيل المبيعات: ' + describeLoadError(paymentResult.error || cancelledCommissionResult.error || cancelledPaymentResult.error || itemResult.error || cancelledItemResult.error || productResult.error || categoryResult.error))
      setLoading(false); return
    }
    setOrders(validOrders)
    setDriverOrders(receivedDriverOrders)
    setPayments([...(paymentResult.data || []), ...(cancelledCommissionResult.data || [])] as Payment[])
    setCancelledPaymentsTotal(((cancelledPaymentResult.data || []) as Payment[]).reduce((sum, row) => sum + Number(row.amount || 0), 0))
    setItems((itemResult.data || []) as Item[])
    // الأصناف الملغية: كل أوردر ملغي ومعاه أصنافه. الأوردر الملغي بالكامل أصنافه كلها ملغية،
    // والأوردر اللي اتقسم من إلغاء صنف أصنافه هي الأصناف الملغية نفسها.
    const cancelledItemRows = (cancelledItemResult.data || []) as Item[]
    const typeLabel: Record<string, string> = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }
    setCancelledRows(allOrders.filter(o => o.status === 'cancelled').map(o => ({
      id: o.id,
      label: orderLabel(o),
      kind: typeLabel[o.order_type] || o.order_type || '',
      reason: o.cancel_reason || '',
      time: timeOnly(o.cancelled_at || o.created_at),
      total: Math.max(0, Number(o.total || 0)),
      items: cancelledItemRows.filter(item => item.order_id === o.id).map(item => ({
        name: (item.product_name || 'صنف') + (item.variant_name ? ' · ' + item.variant_name : ''),
        qty: Number(item.quantity || 0),
        total: Number(item.line_total || 0)
      }))
    })))
    setProducts((productResult.data || []) as Product[])
    setCategories((categoryResult.data || []) as Category[])
    setPartitions((partitionResult.data || []) as Partition[])
    setLoading(false)
  }, [rangeFrom, rangeTo])

  useEffect(() => { void load() }, [load])

  // المشتريات بتتحسب على يوم التشغيل (business_day_id) زي الأوردرات، مش على تاريخ المشترى.
  // القديم اللي مالوش يوم تشغيل بيتحسب بتاريخه عشان مايغيبش.
  const loadPurchases = useCallback(async (dayIds: string[], from: string, to: string) => {
    if (!supabase || !dayIds.length) { setPurchases({ raw: 0, other: 0, total: 0, count: 0, cashOut: 0 }); return }
    const result = await supabase.from('purchases')
      .select('id,kind,amount,paid_from_drawer,purchase_date,business_day_id')
      .or('business_day_id.in.(' + dayIds.join(',') + '),and(business_day_id.is.null,purchase_date.gte.' + from + ',purchase_date.lte.' + to + ')')
    if (result.error) { setPurchases({ raw: 0, other: 0, total: 0, count: 0, cashOut: 0 }); return }
    const rows = (result.data || []) as { kind?: string | null; amount?: number | null; paid_from_drawer?: boolean | null }[]
    let raw = 0
    let other = 0
    let cashOut = 0
    for (const row of rows) {
      const value = Number(row.amount || 0)
      if (row.kind === 'other') other += value
      else raw += value
      // كل المشتريات بتخرج من الدرج: خامات وغير خامات.
      cashOut += value
    }
    setPurchases({ raw, other, total: raw + other, count: rows.length, cashOut })
  }, [])

  // قبل أي بحث في السجل، بوكس المشتريات بيتابع يوم التشغيل الحالي زي باقي أرقام الشاشة.
  useEffect(() => {
    if (historySearched) return
    const from = rangeFrom || businessDay?.business_date
    if (!from) return
    const dayIds = rangeDays.length ? rangeDays.map(row => row.id) : (businessDay?.id ? [businessDay.id] : [])
    void loadPurchases(dayIds, from, rangeTo || from)
  }, [businessDay?.business_date, rangeFrom, rangeTo, historySearched, loadPurchases])

  // فترات سريعة: شهر / شهرين / سنة. بتحط التاريخ وتعمل البحث، والمشتريات بتمشي على نفس الفترة
  // لأنها بتتحمّل بنفس fromDate/toDate.
  const cairoDate = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
  const pickPeriod = (months: number) => {
    const to = new Date()
    const from = new Date(to)
    from.setMonth(from.getMonth() - months)
    setFromDate(cairoDate(from))
    setToDate(cairoDate(to))
    void searchHistoryFor(cairoDate(from), cairoDate(to))
  }

  const searchHistory = async () => searchHistoryFor(fromDate, toDate)

  const searchHistoryFor = async (from: string, to: string) => {
    if (!supabase || !from || !to) { setError('اختار تاريخ البداية والنهاية الأول'); return }
    if (from > to) { setError('تاريخ البداية لازم يكون قبل تاريخ النهاية'); return }
    const db = supabase
    setHistoryLoading(true); setError(''); setHistorySearched(false)
    const branchResult = await supabase.from('branches').select('id').eq('is_active', true).limit(1).maybeSingle()
    if (branchResult.error || !branchResult.data?.id) { setError(describeDbError(branchResult.error, 'لا يوجد فرع نشط')); setHistoryLoading(false); return }
    const daysResult = await supabase.from('business_days')
      .select('id,business_date,business_day_number,opened_at,closed_at,status,closing_report')
      .eq('branch_id', branchResult.data.id).gte('business_date', from).lte('business_date', to)
      .order('business_date', { ascending: true })
    if (daysResult.error) { setError('تعذر البحث عن أيام التشغيل: ' + describeDbError(daysResult.error, 'تعذر تنفيذ العملية')); setHistoryLoading(false); return }
    const days = (daysResult.data || []) as BusinessDay[]
    const dayIds = days.map(day => day.id)
    // المدة الطويلة ممكن تكون فيها مئات الأيام، والقائمة بتتبعت على دفعات عشان رابط الطلب ما يتخطاش.
    const ordersResult = await fetchInChunks<Order>(dayIds, async batch => {
      const rows = await db.from('orders')
        .select('id,business_day_id,order_number,invoice_number,customer_name,order_type,status,total,paid_amount,created_at,delivery_driver_id,delivery_driver_received,delivery_driver_received_at,delivery_driver_commission_amount,delivery_fee')
        .in('business_day_id', batch).order('created_at', { ascending: true })
      return { data: (rows.data || []) as Order[], error: rows.error }
    })
    if (ordersResult.error) { setError('تعذر تحميل أوردرات الفترة: ' + describeDbError(ordersResult.error, 'تعذر تنفيذ العملية')); setHistoryLoading(false); return }
    const validOrders = ((ordersResult.data || []) as Order[]).filter(order => order.status !== 'cancelled')
    const ids = validOrders.map(order => order.id)
    const [paymentsResult, itemsResult] = await Promise.all([
      fetchInChunks<Payment>(ids, batch => db.from('order_payments').select('id,order_id,payment_method,amount,created_at').in('order_id', batch)),
      fetchInChunks<Item>(ids, batch => db.from('order_items').select('order_id,product_id,product_name,variant_name,quantity,unit_price,line_total').in('order_id', batch))
    ])
    if (paymentsResult.error || itemsResult.error) { setError('تعذر تحميل تفاصيل الفترة: ' + describeLoadError(paymentsResult.error || itemsResult.error)); setHistoryLoading(false); return }
    const cancelledReceived = ((ordersResult.data || []) as Order[]).filter(order => order.status === 'cancelled' && order.order_type === 'delivery' && order.delivery_driver_received)
    setHistoryDays(days); setHistoryOrders(validOrders); setHistoryCommissionOrders([...validOrders, ...cancelledReceived])
    setHistoryPayments((paymentsResult.data || []) as Payment[])
    setHistoryItems((itemsResult.data || []) as Item[])
    // قايمة الطيارين في الفلتر بتيجي من إدارة الموظفين: الطيارين الداخليين والخارجيين كلهم،
    // مش بس اللي عليهم أوردرات في الفترة، عشان يقدر يختار أي طيار.
    const historyDriverResult = await supabase.from('employees').select('id,name,employee_type').in('employee_type', ['driver', 'external_driver']).order('name')
    setHistoryDrivers(historyDriverResult.error ? [] : ((historyDriverResult.data || []) as DeliveryDriver[]))
    setArchiveDriverFilter('الكل')
    setHistorySearched(true); setHistoryLoading(false)
    await loadPurchases(days.map(row => row.id), from, to)
  }

  const report = useMemo(() => {
    const totals: Totals = { all: 0, discounts: 0, cash: 0, visa: 0, wallet: 0, instapay: 0, bank: 0, other: 0, dineIn: 0, takeaway: 0, delivery: 0, unknown: 0, unpaidDineIn: 0, unpaidTakeaway: 0, unpaidDelivery: 0, unpaidTotal: 0 }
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
    let salesCommission = 0
    for (const order of orders) {
      const orderTotal = Number(Math.max(0, Math.max(0, Number(order.total || 0)) - courierCommissionOf(order)).toFixed(2))
      salesCommission += courierCommissionOf(order)
      totals.all += orderTotal
      // خصم الفاتورة (وقت الأوردر أو وقت السداد): بيتجمع في رقم واحد في الإيراد
      // اليومي، من نفس العمود اللي شاشة الأوردرات بتعرضه.
      totals.discounts += Math.max(0, Number(order.discount || 0))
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
    const paidByOrder = new Map<string, number>()
    for (const payment of payments) {
      const amount = Number(payment.amount || 0)
      if (!Number.isFinite(amount) || amount <= 0) continue
      const kind = paymentKind(payment.payment_method)
      if (kind) { totals[kind] += amount; paidByOrder.set(payment.order_id, (paidByOrder.get(payment.order_id) || 0) + amount) }
    }
    for (const order of orders) {
      const unpaid = Math.max(0, Number(order.total || 0) - (paidByOrder.get(order.id) || 0))
      totals.unpaidTotal += unpaid
      if (order.order_type === 'dine_in') totals.unpaidDineIn += unpaid
      else if (order.order_type === 'takeaway') totals.unpaidTakeaway += unpaid
      else if (order.order_type === 'delivery') totals.unpaidDelivery += unpaid
    }
    const partitionRows = partitions
      .filter(p => p.is_active || (partitionAmounts.get(p.id) || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, amount: partitionAmounts.get(p.id) || 0 }))
    const unassigned = partitionAmounts.get('__unassigned__') || 0
    if (unassigned > 0) partitionRows.push({ id: '__unassigned__', name: 'بدون بارتشن', amount: unassigned })
    partitionRows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ar'))
    return { totals, partitionRows, orderCount: orders.length, salesCommission: Number(salesCommission.toFixed(2)) }
  }, [payments, orders, items, products, categories, partitions])

  // طلبات الإلغاء اللي مستنية قرار من مسؤول: محدش بيقفل اليوم قبل ما تتقرر، والقرار هنا بدل شاشة الريسيبشن.
  const cancelRequests = useMemo(() => orders.filter(order => order.cancel_review_status === 'awaiting_response' || order.cancel_review_status === 'pending_review'), [orders])
  const cancelRequestIds = useMemo(() => new Set(cancelRequests.map(order => order.id)), [cancelRequests])

  const driverCommissionPaidByOrder = useMemo(() => {
    const result = new Map<string, number>()
    for (const payment of payments) {
      if (payment.payment_method !== 'driver_commission') continue
      result.set(payment.order_id, (result.get(payment.order_id) || 0) + Number(payment.amount || 0))
    }
    return result
  }, [payments])

  const driverSettlements = useMemo<DriverSettlement[]>(() => {
    const driverById = new Map(drivers.map(driver => [driver.id, driver]))
    const grouped = new Map<string, Order[]>()
    for (const order of driverOrders) {
      if (!order.delivery_driver_id) continue
      // الدفعة اللي اتصفت بتقفل: اللي بيفضل في الشاشة أوردرات لسه ما اتصفتش،
      // فأي أوردر جديد بعد التصفية يبدأ دفعة جديدة لوحده.
      const settled = Number(order.paid_amount || 0) >= Number(order.total || 0)
      const cancelledWithCommission = order.status === 'cancelled' && !driverCommissionPaidByOrder.has(order.id)
      if (settled && !cancelledWithCommission) continue
      grouped.set(order.delivery_driver_id, [...(grouped.get(order.delivery_driver_id) || []), order])
    }
    return [...grouped.entries()].map(([id, driverOrdersForDriver]) => {
      const commissionTotal = driverOrdersForDriver.reduce((sum, order) => sum + Math.max(0, Number(order.delivery_driver_commission_amount || 0)), 0)
      const commissionOutstandingForBalance = driverOrdersForDriver.reduce((sum, order) => {
        const outstanding = Math.max(0, Number(order.delivery_driver_commission_amount || 0) - (driverCommissionPaidByOrder.get(order.id) || 0))
        if (order.status === 'cancelled') return sum + outstanding
        if (Number(order.paid_amount || 0) >= Number(order.total || 0)) return sum
        return sum + Math.min(Math.max(0, Number(order.total || 0) - Number(order.paid_amount || 0)), outstanding)
      }, 0)
      const totalDue = driverOrdersForDriver.filter(order => order.status !== 'cancelled')
        .reduce((sum, order) => sum + Math.max(0, Number(order.total || 0) - Number(order.paid_amount || 0)), 0)
      return {
        id, name: driverById.get(id)?.name || 'طيار غير معروف', orders: driverOrdersForDriver,
        total: driverOrdersForDriver.filter(order => order.status !== 'cancelled').reduce((sum, order) => sum + Math.max(0, Number(order.total || 0)), 0),
        openBalance: Number((totalDue - commissionOutstandingForBalance).toFixed(2)),
        commissionTotal
      }
    }).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
  }, [driverOrders, drivers, driverCommissionPaidByOrder])

  // العمولة بتتحسب على نفس الأوردرات اللي دخلت في المبيعات: الأوردر الملغي بعد استلام الطيار مش من ضمن المبيعات، فكوميشنها مش بيتخصم.
  const deliveryCommissionTotal = driverSettlements.reduce((sum, driver) => sum + driver.orders.filter(order => order.status !== 'cancelled').reduce((total, order) => total + Math.max(0, Number(order.delivery_driver_commission_amount || 0)), 0), 0)

  // أرشيف إقفالات الطيارين: بيتحسب من الأوردرات نفسها، مش من كشوف إقفال اليوم،
  // فأي تصفية اتعملت النهاردة (واليوم لسه مفتوح) بتبان في الأرشيف على طول.
  const archivedDriverSettlements = useMemo<ArchivedDriverSettlement[]>(() => {
    const driverName = new Map(historyDrivers.map(driver => [driver.id, driver.name]))
    const dayByOrder = new Map(historyDays.map(day => [day.id, day]))
    const entries = new Map<string, ArchivedDriverSettlement>()
    for (const order of historyOrders as Array<Order & { business_day_id?: string | null }>) {
      if (order.order_type !== 'delivery' || !order.delivery_driver_received || !order.delivery_driver_id) continue
      const settled = order.status === 'cancelled' || Number(order.paid_amount || 0) >= Number(order.total || 0) - 0.009
      if (!settled) continue
      const day = order.business_day_id ? dayByOrder.get(order.business_day_id) : undefined
      const dayDate = day?.business_date || String(order.created_at || '').slice(0, 10)
      const key = dayDate + '|' + order.delivery_driver_id
      const name = driverName.get(order.delivery_driver_id) || 'طيار'
      const entry = entries.get(key) || { dayDate, openedAt: day?.opened_at || String(order.created_at || ''), driverName: name, total: 0, commissionTotal: 0, orders: [] }
      const total = Math.max(0, Number(order.total || 0))
      const commission = Math.max(0, Number(order.delivery_driver_commission_amount || 0))
      entry.total = Number((entry.total + total).toFixed(2))
      entry.commissionTotal = Number((entry.commissionTotal + commission).toFixed(2))
      entry.orders.push({
        order_number: order.order_number ?? null, received_at: String(order.delivery_driver_received_at || order.created_at || ''),
        customer_name: order.customer_name ?? null, customer_address: order.customer_address ?? null,
        total, commission, status: String(order.status || 'open')
      })
      entries.set(key, entry)
    }
    return [...entries.values()]
      .filter(entry => archiveDriverFilter === 'الكل' || entry.driverName === archiveDriverFilter)
      .sort((a, b) => b.dayDate.localeCompare(a.dayDate) || a.driverName.localeCompare(b.driverName, 'ar'))
  }, [historyDays, historyOrders, historyDrivers, archiveDriverFilter])

  const archiveDriverTotals = useMemo(() => ({
    orders: archivedDriverSettlements.reduce((sum, entry) => sum + entry.orders.length, 0),
    total: Number(archivedDriverSettlements.reduce((sum, entry) => sum + entry.total, 0).toFixed(2)),
    commission: Number(archivedDriverSettlements.reduce((sum, entry) => sum + entry.commissionTotal, 0).toFixed(2))
  }), [archivedDriverSettlements])

  const historyReport = useMemo(() => {
    const totals: Totals = { all: 0, discounts: 0, cash: 0, visa: 0, wallet: 0, instapay: 0, bank: 0, other: 0, dineIn: 0, takeaway: 0, delivery: 0, unknown: 0, unpaidDineIn: 0, unpaidTakeaway: 0, unpaidDelivery: 0, unpaidTotal: 0 }
    const productById = new Map(products.map(p => [p.id, p]))
    const categoryById = new Map(categories.map(c => [c.id, c]))
    const weightsByOrder = new Map<string, Map<string, number>>()
    for (const item of historyItems) {
      const product = item.product_id ? productById.get(item.product_id) : undefined
      const category = product?.category_id ? categoryById.get(product.category_id) : undefined
      const partitionId = category?.partition_id || '__unassigned__'
      const weights = weightsByOrder.get(item.order_id) || new Map<string, number>()
      weights.set(partitionId, (weights.get(partitionId) || 0) + Number(item.line_total || 0))
      weightsByOrder.set(item.order_id, weights)
    }
    const partitionAmounts = new Map<string, number>()
    for (const order of historyOrders) {
      const total = Number(Math.max(0, Math.max(0, Number(order.total || 0)) - courierCommissionOf(order)).toFixed(2)); totals.all += total
      totals.discounts += Math.max(0, Number(order.discount || 0))
      if (order.order_type === 'dine_in') totals.dineIn += total
      else if (order.order_type === 'takeaway') totals.takeaway += total
      else if (order.order_type === 'delivery') totals.delivery += total
      else totals.unknown += total
      const weights = weightsByOrder.get(order.id)
      const weightTotal = weights ? [...weights.values()].reduce((sum, value) => sum + value, 0) : 0
      if (!weights || weightTotal <= 0) partitionAmounts.set('__unassigned__', (partitionAmounts.get('__unassigned__') || 0) + total)
      else for (const [id, weight] of weights) partitionAmounts.set(id, (partitionAmounts.get(id) || 0) + total * weight / weightTotal)
    }
    const paidByOrder = new Map<string, number>()
    for (const payment of historyPayments) {
      const amount = Number(payment.amount || 0)
      if (Number.isFinite(amount) && amount > 0) {
        const kind = paymentKind(payment.payment_method)
        if (kind) { totals[kind] += amount; paidByOrder.set(payment.order_id, (paidByOrder.get(payment.order_id) || 0) + amount) }
      }
    }
    for (const order of historyOrders) {
      const unpaid = Math.max(0, Number(order.total || 0) - (paidByOrder.get(order.id) || 0))
      totals.unpaidTotal += unpaid
      if (order.order_type === 'dine_in') totals.unpaidDineIn += unpaid
      else if (order.order_type === 'takeaway') totals.unpaidTakeaway += unpaid
      else if (order.order_type === 'delivery') totals.unpaidDelivery += unpaid
    }
    const partitionRows = partitions.filter(p => p.is_active || (partitionAmounts.get(p.id) || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, amount: partitionAmounts.get(p.id) || 0 }))
    const unassigned = partitionAmounts.get('__unassigned__') || 0
    if (unassigned > 0) partitionRows.push({ id: '__unassigned__', name: 'بدون بارتشن', amount: unassigned })
    partitionRows.sort((a,b) => b.amount-a.amount || a.name.localeCompare(b.name,'ar'))
    return { totals, partitionRows, orderCount: historyOrders.length }
  }, [historyPayments, historyOrders, historyItems, products, categories, partitions])
  const historyDeliveryCommissionTotal = historyCommissionOrders.reduce((sum, order) => sum + (order.order_type === 'delivery' && order.delivery_driver_received ? Math.max(0, Number(order.delivery_driver_commission_amount || 0)) : 0), 0)
  const historyItemsByOrder = useMemo(() => {
    const map = new Map<string, Item[]>()
    for (const item of historyItems) map.set(item.order_id, [...(map.get(item.order_id) || []), item])
    return map
  }, [historyItems])

  const buildHistoryOrdersHtml = () => {
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    } as Record<string, string>)[char] || char)
    const orderSections = historyOrders.map(order => {
      const lines = (historyItemsByOrder.get(order.id) || []).map(item =>
        '<tr><td>' + escapeHtml(item.product_name || 'صنف') +
        (item.variant_name ? ' - ' + escapeHtml(item.variant_name) : '') +
        '</td><td>' + escapeHtml(Number(item.quantity || 0)) +
        '</td><td>' + escapeHtml(money(Number(item.unit_price || 0))) +
        '</td><td>' + escapeHtml(money(Number(item.line_total || 0))) + '</td></tr>'
      ).join('')
      return '<section class="order"><h3>أوردر #' + escapeHtml(order.order_number ?? order.invoice_number ?? '—') +
        ' — ' + escapeHtml(order.order_type === 'dine_in' ? 'الصالة' : order.order_type === 'takeaway' ? 'تيكاوي' : order.order_type === 'delivery' ? 'دليفري' : 'غير محدد') +
        ' — ' + escapeHtml(dateTime(order.created_at)) + '</h3>' +
        (order.customer_name ? '<p>العميل: ' + escapeHtml(order.customer_name) + '</p>' : '') +
        '<table><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead><tbody>' + lines +
        '</tbody></table><strong>إجمالي الأوردر: ' + escapeHtml(money(Number(order.total || 0))) + '</strong></section>'
    }).join('')
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير الأوردرات</title><style>' +
      'body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:24px;font-size:12px}h1{text-align:center;font-size:21px}h2{font-size:15px;margin:18px 0 10px}.meta{text-align:center;color:#555;margin-bottom:18px}.summary{display:flex;justify-content:space-between;border:1px solid #bbb;padding:12px;margin:12px 0}.order{border:1px solid #bbb;border-radius:6px;padding:10px;margin:12px 0;break-inside:avoid}.order h3{font-size:13px;margin:0 0 8px}.order p{margin:5px 0}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #bbb;padding:7px;text-align:right}.order>strong{display:block;margin-top:8px}@page{size:A4;margin:12mm}</style></head><body>' +
      '<h1>' + escapeHtml(restaurantName || 'EG SOFT') + ' | EG SOFT</h1><h2>تقرير الأوردرات من ' + escapeHtml(fromDate) + ' إلى ' + escapeHtml(toDate) + '</h2>' +
      '<div class="meta">عدد الأوردرات: ' + escapeHtml(historyOrders.length) + ' | عدد أيام التشغيل: ' + escapeHtml(historyDays.length) + '</div>' +
      '<div class="summary"><strong>صافي المبيعات بعد العمولة: ' + escapeHtml(money(historyReport.totals.all)) + '</strong><strong>عمولات مخصومة: ' + escapeHtml(money(historyDeliveryCommissionTotal)) + '</strong><strong>نقدي: ' + escapeHtml(money(historyReport.totals.cash)) +
      '</strong><strong>بطاقة / فيزا: ' + escapeHtml(money(historyReport.totals.visa)) +
      '</strong><strong>انستا باي: ' + escapeHtml(money(historyReport.totals.instapay)) +
      '</strong><strong>تحويل بنكي: ' + escapeHtml(money(historyReport.totals.bank)) + '</strong></div>' +
      '<h2>تفاصيل الأوردرات والأصناف</h2>' + (orderSections || '<p>لا توجد أوردرات في الفترة المحددة.</p>') + '</body></html>'
  }

  const exportHistoryPdf = async () => {
    const result = await window.egsoft.exportPdf(buildHistoryOrdersHtml(), 'EGSOFT-Orders-' + fromDate + '-to-' + toDate)
    if (!result.ok && !result.canceled) setError(result.message)
    else if (result.ok) await showMessage('تم حفظ تقرير الأوردرات PDF بنجاح.')
  }

  const exportHistoryExcel = async () => {
    const xmlEscape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
    } as Record<string, string>)[char] || char)
    const rows: Array<Array<{value: string | number; type: 'String' | 'Number'}>> = []
    rows.push(['رقم الأوردر','التاريخ والوقت','نوع الطلب','اسم العميل','الصنف','الإضافة / الحجم','الكمية','سعر الوحدة','إجمالي الصنف','إجمالي الأوردر'].map(value => ({value,type:'String' as const})))
    for (const order of historyOrders) {
      const lines = historyItemsByOrder.get(order.id) || []
      const orderType = order.order_type === 'dine_in' ? 'الصالة' : order.order_type === 'takeaway' ? 'تيكاوي' : order.order_type === 'delivery' ? 'دليفري' : 'غير محدد'
      if (!lines.length) {
        rows.push([
          {value:order.order_number ?? order.invoice_number ?? '',type:'Number'},
          {value:dateTime(order.created_at),type:'String'},{value:orderType,type:'String'},
          {value:order.customer_name || '',type:'String'},{value:'',type:'String'},{value:'',type:'String'},
          {value:0,type:'Number'},{value:0,type:'Number'},{value:0,type:'Number'},
          {value:Number(order.total || 0),type:'Number'}
        ])
      } else {
        lines.forEach((item,index) => rows.push([
          {value:index===0 ? (order.order_number ?? order.invoice_number ?? '') : '',type:'String'},
          {value:index===0 ? dateTime(order.created_at) : '',type:'String'},
          {value:index===0 ? orderType : '',type:'String'},
          {value:index===0 ? (order.customer_name || '') : '',type:'String'},
          {value:item.product_name || 'صنف',type:'String'},{value:item.variant_name || '',type:'String'},
          {value:Number(item.quantity || 0),type:'Number'},{value:Number(item.unit_price || 0),type:'Number'},
          {value:Number(item.line_total || 0),type:'Number'},
          {value:index===0 ? Number(order.total || 0) : 0,type:'Number'}
        ]))
      }
    }
    const rowXml = rows.map(row => '<Row>' + row.map(cell =>
      '<Cell><Data ss:Type="' + cell.type + '">' + xmlEscape(cell.value) + '</Data></Cell>'
    ).join('') + '</Row>').join('')
    const workbook = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Worksheet ss:Name="Orders"><Table>' + rowXml + '</Table></Worksheet></Workbook>'
    const result = await window.egsoft.exportExcel(workbook, 'EGSOFT-Orders-' + fromDate + '-to-' + toDate)
    if (!result.ok && !result.canceled) setError(result.message)
    else if (result.ok) await showMessage('تم حفظ شيت Excel بنجاح.')
  }

  const buildClosingHtml = () => {
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    } as Record<string, string>)[char] || char)
    const orderItems = new Map<string, Item[]>()
    for (const item of items) orderItems.set(item.order_id, [...(orderItems.get(item.order_id) || []), item])
    const orderRows = orders.map(order => {
      const lines = (orderItems.get(order.id) || []).map(item =>
        '<tr><td>' + escapeHtml(item.product_name || 'صنف') +
        (item.variant_name ? ' - ' + escapeHtml(item.variant_name) : '') +
        '</td><td>' + escapeHtml(Number(item.quantity || 0)) +
        '</td><td>' + escapeHtml(money(Number(item.line_total || 0))) + '</td></tr>'
      ).join('')
      return '<section class="order"><h3>أوردر #' + escapeHtml(order.order_number ?? order.invoice_number ?? '—') +
        ' — ' + escapeHtml(order.order_type === 'dine_in' ? 'الصالة' : order.order_type === 'takeaway' ? 'تيكاوي' : order.order_type === 'delivery' ? 'دليفري' : 'غير محدد') +
        ' — ' + escapeHtml(dateTime(order.created_at)) + '</h3>' +
        (order.customer_name ? '<p>العميل: ' + escapeHtml(order.customer_name) + '</p>' : '') +
        '<table><thead><tr><th>الصنف</th><th>الكمية</th><th>الإجمالي</th></tr></thead><tbody>' + lines +
        '</tbody></table><strong>إجمالي الأوردر: ' + escapeHtml(money(Number(order.total || 0))) + '</strong></section>'
    }).join('')
    const partitionRows = report.partitionRows.map(row =>
      '<tr><td>' + escapeHtml(row.name) + '</td><td>' + escapeHtml(money(row.amount)) + '</td></tr>'
    ).join('')
    const driverRows = driverSettlements.map(driver => '<section class="order"><h3>' + escapeHtml(driver.name) + ' — ' + escapeHtml(driver.orders.length) + ' أوردر</h3><table><thead><tr><th>رقم الأوردر</th><th>وقت الاستلام</th><th>العنوان</th><th>القيمة</th><th>العمولة</th></tr></thead><tbody>' + driver.orders.map(order => '<tr><td>#' + escapeHtml(order.order_number ?? order.invoice_number ?? '—') + (order.status === 'cancelled' ? ' · ملغي' : '') + '</td><td>' + escapeHtml(timeOnly(order.delivery_driver_received_at || order.created_at)) + '</td><td>' + escapeHtml(order.customer_address || '—') + '</td><td>' + escapeHtml(money(order.status === 'cancelled' ? 0 : Number(order.total || 0))) + '</td><td>' + escapeHtml(money(Number(order.delivery_driver_commission_amount || 0))) + '</td></tr>').join('') + '</tbody></table><strong>إجمالي الطيار: ' + escapeHtml(money(driver.total)) + ' · العمولة: ' + escapeHtml(money(driver.commissionTotal)) + ' · المطلوب بعد العمولة: ' + escapeHtml(money(driver.openBalance)) + '</strong></section>').join('')
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير إقفال يوم التشغيل</title><style>' +
      'body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:24px;font-size:12px}h1,h2{margin:0 0 12px}h1{text-align:center;font-size:22px}.meta{text-align:center;color:#555;margin-bottom:22px}.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:15px 0}.box{border:1px solid #bbb;padding:10px;border-radius:6px}.box b{display:block;font-size:16px;margin-top:6px}table{width:100%;border-collapse:collapse;margin:8px 0 18px}th,td{border:1px solid #bbb;padding:7px;text-align:right}.order{border:1px solid #bbb;border-radius:6px;padding:10px;margin:12px 0;break-inside:avoid}.order h3{font-size:13px;margin:0 0 8px}.order p{margin:5px 0}.order>strong{display:block;margin-top:8px}@page{size:A4;margin:12mm}</style></head><body>' +
      '<h1>' + escapeHtml(restaurantName || 'EG SOFT') + ' | EG SOFT</h1><h2 style="text-align:center">تقرير إقفال يوم التشغيل ' + escapeHtml(formatBusinessDate(businessDay?.business_date)) + '</h2>' +
      '<div class="meta">بداية اليوم: ' + escapeHtml(businessDay ? dateTime(businessDay.opened_at) : '—') +
      ' | تاريخ إصدار التقرير: ' + escapeHtml(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date())) + '</div>' +
      '<div class="summary"><div class="box">صافي المبيعات بعد العمولة<b>' + escapeHtml(money(report.totals.all)) + '</b></div><div class="box">عمولات الدليفري (كل أوردرات اليوم)<b>' + escapeHtml(money(report.salesCommission)) + '</b></div><div class="box">لسه مع الطيارين (من العمولة)<b>' + escapeHtml(money(deliveryCommissionTotal)) + '</b></div><div class="box">إجمالي المبيعات قبل العمولة<b>' + escapeHtml(money(report.totals.all+report.salesCommission)) +
      '</b></div><div class="box">عدد الطلبات<b>' + escapeHtml(report.orderCount) +
      '</b></div><div class="box">المحصل نقدي<b>' + escapeHtml(money(report.totals.cash)) +
      '</b></div><div class="box">المحصل بطاقة / فيزا<b>' + escapeHtml(money(report.totals.visa)) +
      '</b></div><div class="box">المحصل فودافون كاش<b>' + escapeHtml(money(report.totals.wallet)) +
      '</b></div><div class="box">المحصل انستا باي<b>' + escapeHtml(money(report.totals.instapay)) +
      '</b></div><div class="box">المحصل تحويل بنكي<b>' + escapeHtml(money(report.totals.bank)) +
      (report.totals.other > 0 ? '</b></div><div class="box">المحصل طرق أخرى<b>' + escapeHtml(money(report.totals.other)) : '') +
      '</b></div><div class="box">مبيعات الدليفري<b>' + escapeHtml(money(report.totals.delivery)) + '</b></div></div>' +
      '<h2>المبيعات حسب نوع الطلب</h2><table><tbody><tr><td>الصالة</td><td>' + escapeHtml(money(report.totals.dineIn)) +
      '</td></tr><tr><td>تيكاوي</td><td>' + escapeHtml(money(report.totals.takeaway)) +
      '</td></tr><tr><td>دليفري</td><td>' + escapeHtml(money(report.totals.delivery)) +
      '</td></tr></tbody></table><h2>المبيعات حسب البارتشن</h2><table><thead><tr><th>البارتشن</th><th>الإجمالي</th></tr></thead><tbody>' +
      partitionRows + '</tbody></table><h2>إقفال الطيارين</h2>' + (driverRows || '<p>لا توجد أوردرات مستلمة بواسطة الطيارين بدون سداد.</p>') + '<h2>تفاصيل الأوردرات</h2>' + (orderRows || '<p>لا توجد أوردرات.</p>') + '</body></html>'
  }

  // تقرير الفترة: نفس أرقام تاب الإيراد اليومي للفترة المختارة، بشكل ورقة تقرير.
  const buildRangeReportHtml = () => {
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    } as Record<string, string>)[char] || char)
    const from = rangeFrom || businessDay?.business_date || ''
    const to = rangeTo || from
    const box = (label: string, value: string) => '<div class="box">' + escapeHtml(label) + '<b>' + escapeHtml(value) + '</b></div>'
    const row = (label: string, value: string) => '<tr><td>' + escapeHtml(label) + '</td><td>' + escapeHtml(value) + '</td></tr>'
    const discountRows = deviceDiscounts.rows.map(item => row(item.device, money(item.discount))).join('')
    const partitionRows = report.partitionRows.map(item => row(item.name, money(item.amount))).join('')
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير الإيراد</title><style>' +
      'body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:24px;font-size:12px}h1{text-align:center;font-size:22px;margin:0 0 6px}' +
      '.meta{text-align:center;color:#555;margin-bottom:18px}h2{font-size:15px;margin:18px 0 8px;border-bottom:1px solid #ccd;padding-bottom:4px}' +
      '.summary{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.box{border:1px solid #ccd;border-radius:6px;padding:8px 12px;min-width:150px}' +
      '.box b{display:block;font-size:15px;margin-top:4px}table{width:100%;border-collapse:collapse;margin:6px 0}' +
      'th,td{border:1px solid #ccd;padding:5px 8px;text-align:right}th{background:#f1f4f9}</style></head><body>' +
      '<h1>' + escapeHtml(restaurantName || 'EG SOFT') + ' | EG SOFT</h1>' +
      '<div class="meta">تقرير الإيراد · الفترة: ' + escapeHtml(formatBusinessDate(from)) + (to !== from ? ' — ' + escapeHtml(formatBusinessDate(to)) : '') +
      ' · طُبع: ' + escapeHtml(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date())) + '</div>' +
      '<div class="summary">' +
        box('صافي المبيعات بعد العمولة', money(report.totals.all)) +
        box('عدد الطلبات', String(report.orderCount)) +
        box('إجمالي الخصومات', money(report.totals.discounts)) +
        box('عمولات الدليفري (كل أوردرات اليوم)', money(report.salesCommission)) +
        box('لسه مع الطيارين (من العمولة)', money(deliveryCommissionTotal)) +
      '</div>' +
      '<h2>المحصل حسب طريقة الدفع</h2><table><tbody>' +
        row('نقدي', money(report.totals.cash)) + row('بطاقة / فيزا', money(report.totals.visa)) +
        row('فودافون كاش / محفظة', money(report.totals.wallet)) + row('إنستا باي', money(report.totals.instapay)) +
        row('تحويل بنكي', money(report.totals.bank)) + row('طرق أخرى', money(report.totals.other)) +
      '</tbody></table>' +
      '<h2>المبيعات حسب النوع</h2><table><tbody>' +
        row('الصالة', money(report.totals.dineIn)) + row('تيكاوي', money(report.totals.takeaway)) + row('دليفري', money(report.totals.delivery)) +
      '</tbody></table>' +
      (partitionRows ? '<h2>المبيعات حسب البارتشن</h2><table><tbody>' + partitionRows + '</tbody></table>' : '') +
      '<h2>المشتريات</h2><table><tbody>' +
        row('مشتريات خامات', money(purchases.raw)) + row('مشتريات غير خامات', money(purchases.other)) +
        row('إجمالي المشتريات', money(purchases.total)) + row('مصروف من الدرج', money(purchases.cashOut)) +
      '</tbody></table>' +
      '<h2>خصومات الفواتير على الأجهزة</h2><table><thead><tr><th>الجهاز</th><th>إجمالي الخصم</th></tr></thead><tbody>' +
        (discountRows || row('مفيش خصومات في الفترة', '0.00')) + '</tbody></table>' +
      '<h2>مبيعات الجهاز ده</h2><table><tbody>' +
        row('الجهاز', deviceSales.deviceLabel || '—') + row('فواتير قفلها', String(deviceSales.count)) +
        row('إجمالي اللي قفله (بعد الخصم)', money(deviceSales.total)) + row('خصومات على فواتيره', money(deviceSales.discounts)) +
        row('طاولات مسؤولة عنه', String(deviceSales.tables.length)) +
      '</tbody></table>' +
      '</body></html>'
  }

  const printRangeReport = async () => {
    const result = await window.egsoft.printDocument(buildRangeReportHtml())
    if (!result.ok) setError(result.message)
  }

  const printClosingReport = async () => {
    const result = await window.egsoft.printDocument(buildClosingHtml())
    if (!result.ok) setError(result.message)
  }

  const exportClosingPdf = async () => {
    const fileName = 'EGSOFT-Closing-Day-' + (businessDay?.business_date ?? 'Report')
    const result = await window.egsoft.exportPdf(buildClosingHtml(), fileName)
    if (!result.ok && !result.canceled) setError(result.message)
    else if (result.ok) await showMessage('تم حفظ تقرير إقفال اليوم PDF بنجاح.')
  }

  const openDriverSettlement = (driver: DriverSettlement) => {
    setSettlingDriver(driver)
    setDriverPaymentAmounts({ wallet: '0', cash: '0', card: '0', instapay: '0' })
    setError('')
  }

  // نفس حماية الإقفال: دبل كليك على تصفية الطيار كان بيبعت تصفيتين ويسجل المبلغ مرتين.
  const settlingRef = useRef(false)
  const saveDriverSettlement = async () => {
    if (!supabase || !businessDay || !settlingDriver || settlingRef.current) return
    const wallet = Number(driverPaymentAmounts.wallet || 0)
    const cash = Number(driverPaymentAmounts.cash || 0)
    const card = Number(driverPaymentAmounts.card || 0)
    const instapay = Number(driverPaymentAmounts.instapay || 0)
    const total = Math.round((wallet + cash + card + instapay) * 100) / 100
    const due = Math.round(settlingDriver.openBalance * 100) / 100
    if ([wallet, cash, card, instapay].some(value => !Number.isFinite(value) || value < 0)) {
      setError('راجع مبالغ طرق السداد، لازم تكون أرقام صحيحة ومش سالبة.'); return
    }
    // المستحق لازم يتغطى بالكامل. لو الطيار سلّم أكتر، الزيادة بترجع له (الباقي) والتصفية بتكمل.
    if (Math.round(total * 100) < Math.round(due * 100)) {
      setError('المُدخل أقل من المستحق على ' + settlingDriver.name + ': المستحق ' + money(due) + ' والمُدخل ' + money(total) + '. كمّل المبلغ الناقص.'); return
    }
    const change = Math.round((total - due) * 100) / 100
    if (!await askConfirm('تأكيد تصفية حساب ' + settlingDriver.name + ' وإقفال كل الأوردرات المفتوحة؟')) return
    settlingRef.current = true
    setSavingDriverSettlement(true); setError('')
    try {
    const result = await supabase.rpc('settle_delivery_driver', {
      p_business_day_id: businessDay.id,
      p_driver_id: settlingDriver.id,
      p_wallet_amount: wallet,
      p_cash_amount: cash,
      p_card_amount: card,
      p_instapay_amount: instapay,
      p_device_id: deviceIdNow() || undefined
    })
    if (result.error) {
      setError('تعذر تصفية حساب الطيار: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
      return
    }
    const closedCount = Number((result.data as { orders_closed?: number } | null)?.orders_closed || 0)
    setSettlingDriver(null)
    await load()
    await showMessage('تمت تصفية حساب الطيار وإقفال ' + closedCount + ' أوردر بنجاح.' + (change > 0.009 ? ' الباقي اللي يترجع للطيار: ' + money(change) + '.' : ''))
    } finally {
      settlingRef.current = false
      setSavingDriverSettlement(false)
    }
  }

  const buildDriverSettlementHtml = (driver: DriverSettlement) => {
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char] || char)
    const rows = driver.orders.map(order => '<tr><td>#' + escapeHtml(order.order_number ?? order.invoice_number ?? '—') + (order.status === 'cancelled' ? ' · ملغي' : '') + '</td><td>' + escapeHtml(timeOnly(order.delivery_driver_received_at || order.created_at)) + '</td><td>' + escapeHtml(order.customer_name || '—') + '</td><td>' + escapeHtml(order.customer_address || '—') + '</td><td>' + escapeHtml(money(order.status === 'cancelled' ? 0 : Number(order.total || 0))) + '</td><td>' + escapeHtml(money(Number(order.delivery_driver_commission_amount || 0))) + '</td></tr>').join('')
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف إقفال الطيار</title><style>body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:24px;font-size:12px}h1{text-align:center;font-size:21px}h2{font-size:16px}.meta{text-align:center;color:#555;margin:12px 0 20px}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #bbb;padding:9px;text-align:right}.total{margin-top:18px;padding:14px;border:1px solid #bbb;font-size:17px;font-weight:bold}@page{size:A4;margin:12mm}</style></head><body><h1>' + escapeHtml(restaurantName || 'EG SOFT') + ' | EG SOFT</h1><h2>كشف إقفال الطيار: ' + escapeHtml(driver.name) + '</h2><div class="meta">يوم التشغيل ' + escapeHtml(formatBusinessDate(businessDay?.business_date)) + ' · ' + escapeHtml(businessDay ? dateTime(businessDay.opened_at) : '') + '</div><table><thead><tr><th>رقم الأوردر</th><th>ساعة الاستلام</th><th>العميل</th><th>العنوان</th><th>قيمة الأوردر</th><th>العمولة</th></tr></thead><tbody>' + rows + '</tbody></table><div class="total">إجمالي الأوردرات: ' + escapeHtml(money(driver.total)) + ' ج.م · العمولة: ' + escapeHtml(money(driver.commissionTotal)) + ' ج.م · المطلوب من الطيار: ' + escapeHtml(money(driver.openBalance)) + ' ج.م</div></body></html>'
  }

  const printDriverSettlement = async (driver: DriverSettlement) => {
    const result = await window.egsoft.printDocument(buildDriverSettlementHtml(driver))
    if (!result.ok) setError(result.message)
  }

  const exportDriverSettlementPdf = async (driver: DriverSettlement) => {
    const result = await window.egsoft.exportPdf(buildDriverSettlementHtml(driver), 'EGSOFT-Driver-' + driver.name.replace(/[^a-zA-Z0-9ء-ي]+/g, '-') + '-Day-' + (businessDay?.business_date ?? 'Report'))
    if (!result.ok && !result.canceled) setError(result.message)
    else if (result.ok) await showMessage('تم حفظ كشف الطيار PDF بنجاح.')
  }

  const buildArchivedDriverHtml = (entry: ArchivedDriverSettlement) => {
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char] || char)
    const rows = entry.orders.map(order => '<tr><td>#' + escapeHtml(order.order_number ?? '—') + (order.status === 'cancelled' ? ' · ملغي' : '') + '</td><td>' + escapeHtml(timeOnly(order.received_at)) + '</td><td>' + escapeHtml(order.customer_name || '—') + '</td><td>' + escapeHtml(order.customer_address || '—') + '</td><td>' + escapeHtml(money(order.total)) + '</td></tr>').join('')
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف إقفال الطيار</title><style>body{font-family:Arial,Tahoma,sans-serif;color:#172033;margin:24px;font-size:12px}h1{text-align:center;font-size:21px}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border:1px solid #bbb;padding:9px;text-align:right}.total{margin-top:18px;padding:14px;border:1px solid #bbb;font-size:17px;font-weight:bold}@page{size:A4;margin:12mm}</style></head><body><h1>' + escapeHtml(restaurantName || 'EG SOFT') + ' | EG SOFT</h1><h2>كشف إقفال الطيار: ' + escapeHtml(entry.driverName) + '</h2><p>يوم التشغيل ' + escapeHtml(formatBusinessDate(entry.dayDate)) + ' · ' + escapeHtml(dateTime(entry.openedAt)) + '</p><table><thead><tr><th>رقم الأوردر</th><th>ساعة الاستلام</th><th>العميل</th><th>العنوان</th><th>القيمة</th></tr></thead><tbody>' + rows + '</tbody></table><div class="total">إجمالي الأوردرات: ' + escapeHtml(money(entry.total)) + ' ج.م</div></body></html>'
  }
  const printArchivedDriverSettlement = async (entry: ArchivedDriverSettlement) => {
    const result = await window.egsoft.printDocument(buildArchivedDriverHtml(entry))
    if (!result.ok) setError(result.message)
  }
  const exportArchivedDriverSettlementPdf = async (entry: ArchivedDriverSettlement) => {
    const result = await window.egsoft.exportPdf(buildArchivedDriverHtml(entry), 'EGSOFT-Driver-' + entry.dayDate + '-' + entry.driverName.replace(/[^a-zA-Z0-9ء-ي]+/g, '-'))
    if (!result.ok && !result.canceled) setError(result.message)
    else if (result.ok) await showMessage('تم حفظ كشف الطيار PDF بنجاح.')
  }

  // إقفال أوردر مفتوح مانع للإقفال: بيتحصل نقدي زي أي سداد كاش، مش بيتلغى.
  // الفلوس بتدخل الدرج والأوردر بيبقى مدفوع.
  const settleBlockedAsCash = async (order: { id: string; label: string }) => {
    if (!supabase) return ''
    const fresh = await supabase.from('orders').select('status,total,paid_amount').eq('id', order.id).maybeSingle()
    if (fresh.error || !fresh.data) return describeDbError(fresh.error, 'تعذر قراءة الأوردر')
    if (fresh.data.status !== 'open') return ''
    const due = Math.max(0, Number((Number(fresh.data.total) - Number(fresh.data.paid_amount)).toFixed(2)))
    if (due > 0) {
      const pay = await supabase.rpc('add_order_payment', { p_order_id: order.id, p_amount: due, p_method: 'cash', p_device_id: deviceIdNow() || undefined, p_notes: 'إقفال الأوردر نقدي من شاشة إقفال اليوم' })
      if (pay.error) return describeDbError(pay.error, 'تعذر إقفال الأوردر')
    }
    return ''
  }
  const closeBlockedOrder = async (order: { id: string; label: string }) => {
    if (!supabase || cancelBlockedBusy) return
    setCancelBlockedBusy(true); setError('')
    try {
      const problem = await settleBlockedAsCash(order)
      if (problem) { setError(problem); return }
      setBlockedOrders(old => { const next = old.filter(item => item.id !== order.id); if (!next.length) setError(''); return next })
      await load()
    } finally { setCancelBlockedBusy(false) }
  }
  const closeAllBlockedOrders = async () => {
    if (!supabase || cancelBlockedBusy) return
    if (!await askConfirm('إقفال كل الأوردرات المفتوحة نقدي؟')) return
    setCancelBlockedBusy(true); setError('')
    try {
      for (const order of blockedOrders.filter(item => !cancelRequestIds.has(item.id))) {
        const problem = await settleBlockedAsCash(order)
        if (problem) { setError('وقف عند ' + order.label + ': ' + problem); break }
        setBlockedOrders(old => old.filter(item => item.id !== order.id))
      }
      await load()
    } finally { setCancelBlockedBusy(false) }
  }
  const openCancelBlocked = async (order: { id: string; label: string }) => {
    if (!supabase) return
    setCancelBlockedOrder(order); setCancelBlockedItems([]); setCancelBlockedError('')
    const result = await supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,kds_status').eq('order_id', order.id).order('created_at')
    if (!result.error) setCancelBlockedItems((result.data || []) as ActionLine[])
  }
  const runCancelBlocked = async (prepared: boolean, reason: string) => {
    if (!supabase || !cancelBlockedOrder || cancelBlockedBusy) return
    const paidRow = await supabase.from('orders').select('paid_amount').eq('id', cancelBlockedOrder.id).maybeSingle()
    if (paidRow.error) { setCancelBlockedError(describeDbError(paidRow.error, 'تعذر قراءة الأوردر.')); return }
    if (Number(paidRow.data?.paid_amount || 0) > 0) { setCancelBlockedError('الأوردر مدفوع جزء منه. سدّد أو ارجع المبلغ الأول قبل الإلغاء.'); return }
    setCancelBlockedBusy(true); setCancelBlockedError('')
    try {
      const outcome = await cancelOrderNow(cancelBlockedOrder.id, prepared, reason)
      if (outcome.error) { setCancelBlockedError(outcome.error); return }
      setBlockedOrders(old => {
        const next = old.filter(order => order.id !== cancelBlockedOrder.id)
        if (!next.length) setError('')
        return next
      })
      setCancelBlockedOrder(null); setCancelBlockedItems([])
      await load()
    } finally {
      setCancelBlockedBusy(false)
    }
  }
  // قرار طلب الإلغاء من غير شاشة مطبخ: بنسجل حالة كل صنف (اتحرق ولا رجع للمخزن) وبعدها الأوردر بيتلغى،
  // أو بنرفض الطلب والأوردر بيفضل مفتوح عادي. الشاشتين (المطبخ والريسيبشن) مش شرط، فاليوم مايتعلقش أبدًا.
  const approveCancelRequest = async (order: Order) => {
    if (!supabase || reviewBusyId) return
    const label = orderLabel(order)
    if (!await askConfirm('قبول إلغاء أوردر ' + label + '؟ الأوردر هيتلغى، والأصناف اللي اتحضرت خاماتها بتتحرق.')) return
    setReviewBusyId(order.id); setReviewError('')
    try {
      const itemsResult = await supabase.from('order_items').select('id,kds_status').eq('order_id', order.id)
      if (itemsResult.error) { setReviewError('تعذر قراءة أصناف أوردر ' + label + ': ' + describeDbError(itemsResult.error, 'تعذر تنفيذ العملية')); return }
      const rows = (itemsResult.data || []) as Array<{ id: string; kds_status: string | null }>
      // المخزن مقفول: مفيش خامات اتخصمت وقت البيع، فمفيش حاجة ترجع للمخزن.
      // المطبخ مقفول: مفيش صنف اتحضر، فكله بيرجع للمخزن (لو المخزن مفتوح).
      const inventoryOn = screenEnabled('inventory')
      const kitchenOn = screenEnabled('kitchen')
      // مين بيراجع الطلب دلوقتي: بيتسجل مع الإلغاء عشان المالك يشوفه من الموقع.
      const actor = await currentUserId()
      const now = new Date().toISOString()
      if (!rows.length) {
        const closed = await supabase.from('orders').update({ status: 'cancelled', cancel_review_status: 'reviewed', cancel_reviewed_at: now, cancelled_by_user_id: actor, cancelled_at: now, updated_at: now }).eq('id', order.id)
        if (closed.error) { setReviewError('تعذر إلغاء أوردر ' + label + ': ' + describeDbError(closed.error, 'تعذر تنفيذ العملية')); return }
        setBlockedOrders(old => old.filter(row => row.id !== order.id))
        await load(); return
      }
      let cancelled = false
      for (const row of rows) {
        const burned = !inventoryOn || (kitchenOn && madeKdsStatuses.includes(String(row.kds_status || '')))
        const result = await supabase.rpc('review_hall_order_cancel_item', { p_order_item_id: row.id, p_burned: burned })
        if (result.error) { setReviewError('تعذر تسجيل قرار أصناف أوردر ' + label + ': ' + describeDbError(result.error, 'تعذر تنفيذ العملية')); return }
        if ((result.data as { completed?: boolean } | null)?.completed) cancelled = true
      }
      // الدالة بتلغي الأوردر لما آخر صنف يتقرر، وما عندهاوش المستخدم اللي عمل كده.
      // بنكتبه هنا مرة واحدة بعد ما الإلغاء يتم، عشان «مين ألغى» ما يبقاش تخمين.
      if (cancelled) {
        const stamped = await supabase.from('orders').update({ cancelled_by_user_id: actor, cancelled_at: now }).eq('id', order.id)
        if (stamped.error) setReviewError('الأوردر اتلغى، بس اسم اللي ألغاه مااتسجلش: ' + describeDbError(stamped.error, 'تعذر تنفيذ العملية'))
      }
      setBlockedOrders(old => old.filter(row => row.id !== order.id))
      await load()
    } finally {
      setReviewBusyId('')
    }
  }
  const rejectCancelRequest = async (order: Order) => {
    if (!supabase || reviewBusyId) return
    const label = orderLabel(order)
    if (!await askConfirm('رفض طلب إلغاء أوردر ' + label + '؟ الأوردر هيفضل مفتوح وبيتكمل عادي.')) return
    setReviewBusyId(order.id); setReviewError('')
    try {
      const now = new Date().toISOString()
      const result = await supabase.from('orders').update({
        status: Number(order.paid_amount || 0) > 0 ? 'confirmed' : 'open',
        cancel_review_status: null, cancel_requested_at: null, cancel_reason: null,
        cancel_reviewed_at: now, updated_at: now
      }).eq('id', order.id)
      if (result.error) { setReviewError('تعذر رفض طلب الإلغاء: ' + describeDbError(result.error, 'تعذر تنفيذ العملية')); return }
      const cleared = await supabase.from('order_items').update({ cancel_burned: null, cancel_reviewed_at: null, cancel_reviewed_by: null }).eq('order_id', order.id)
      if (cleared.error) setReviewError('اترفض الطلب، بس حالات الأصناف مااتمسحتش: ' + describeDbError(cleared.error, 'تعذر تنفيذ العملية'))
      setBlockedOrders(old => old.filter(row => row.id !== order.id))
      await load()
    } finally {
      setReviewBusyId('')
    }
  }

  // ---- درج الكاشير
  // الفتح بيسجل العهدة، والقفل بيسجل المتوقع والمعدود مع بعض. الاتنين بيتبعتوا لموقع المالك
  // على طول، واللوحة بتعرض الفرق بين المتوقع والمعدود.
  // فلوس مع الطيارين: أوردرات دليفري خرجت معاهم ولسه ما وصلتش للدرج. دي مبيعات
  // محققة في الإيراد، لكنها مش في الدرج لحد ما تتصفى حساب الطيار.
  // فلوس مع الطيارين: صافي اللي هيسلّمه للدرج (الإجمالي − المدفوع − عمولته)، والعمولة بتظهر جنبه.
  const courierHeld = useMemo(() => Math.round(driverOrders
    .filter(order => order.status !== 'cancelled' && Number(order.paid_amount || 0) < Number(order.total || 0))
    .reduce((sum, order) => sum + Math.max(0, Number(order.total || 0) - Number(order.paid_amount || 0) - courierCommissionOf(order)), 0) * 100) / 100,
  [driverOrders])
  const courierHeldCommission = useMemo(() => Math.round(driverOrders
    .filter(order => order.status !== 'cancelled' && Number(order.paid_amount || 0) < Number(order.total || 0))
    .reduce((sum, order) => sum + courierCommissionOf(order), 0) * 100) / 100,
  [driverOrders])
  // عرض كل نوع في شريط التوزيع بنسبة من أكبر نوع (مش من الإجمالي) عشان الفروق الصغيرة تبان
  const share = (amount: number) => {
    const biggest = Math.max(report.totals.dineIn, report.totals.takeaway, report.totals.delivery, 1)
    return String(Math.max(6, Math.round((Number(amount || 0) / biggest) * 100))) + '%'
  }
  const expectedCash = () => expectedDrawerCash({ sales: report.totals.all, purchases: purchases.total })

  const openCashDrawer = async () => {
    if (!businessDay || drawerBusy) return
    const value = Number(drawerFloat)
    if (!Number.isFinite(value) || value < 0) { setDrawerError('اكتب مبلغ العهدة اللي الدرج بدأ بيه (ممكن يكون صفر).'); return }
    setDrawerBusy(true); setDrawerError(''); setDrawerNotice('')
    const record = openDrawer(businessDay.business_date, { by: drawerCashier, openingFloat: value })
    saveCashierName(drawerCashier)
    setDrawer(record)
    const pushed = await ingestDrawer(businessDay.business_date, undefined, record)
    setDrawerNotice(pushed.ok ? 'اتفتح الدرج، ووصل لموقع المالك.' : 'الدرج اتفتح على الجهاز، لكن مش وصل لموقع المالك: ' + pushed.message)
    setDrawerBusy(false)
  }

  const closeCashDrawer = async () => {
    if (!businessDay || !drawer || drawerBusy) return
    const counted = Number(drawerCounted)
    if (!Number.isFinite(counted) || counted < 0) { setDrawerError('اكتب المبلغ اللي عدّيته في الدرج (ممكن يكون صفر).'); return }
    setDrawerBusy(true); setDrawerError(''); setDrawerNotice('')
    const record = closeDrawer(drawer, { by: drawerCashier, counted, expected: expectedCash() })
    saveCashierName(drawerCashier)
    setDrawer(record)
    setDrawerCounted('')
    const pushed = await ingestDrawer(businessDay.business_date, undefined, record)
    setDrawerNotice(pushed.ok ? 'اتقفل الدرج، والفرق وصل لموقع المالك.' : 'الدرج اتقفل على الجهاز، لكن مش وصل لموقع المالك: ' + pushed.message)
    setDrawerBusy(false)
  }

  // قفل بالمرجع مش بالحالة بس: دبل كليك على زرار الإقفال كان بيبعت إقفالين قبل ما الحالة تتحدث.
  const closingRef = useRef(false)
  const closeDay = async () => {
    if (!supabase || !businessDay || closingRef.current) return
    const db = supabase
    if (!await askConfirm('تأكيد إقفال يوم التشغيل ' + formatBusinessDate(businessDay.business_date) + '؟ بعد الإقفال أي أوردر جديد هيتسجل في يوم تشغيل ' + formatBusinessDate(nextBusinessDate(businessDay.business_date)) + '.')) return
    closingRef.current = true
    setClosing(true); setError('')
    try {
    // بنقرا اليوم من جديد: ممكن يكون اتقفل من شباك تاني والشاشة دي لسه فاتحة.
    const freshDay = await db.from('business_days').select('status').eq('id', businessDay.id).maybeSingle()
    if (freshDay.error) {
      setError('تعذر التحقق من يوم التشغيل قبل الإقفال: ' + describeDbError(freshDay.error, 'تعذر تنفيذ العملية'))
      return
    }
    if (!freshDay.data || freshDay.data.status !== 'open') {
      setError('يوم التشغيل ده اتقفل بالفعل من مكان تاني، فمفيش إقفال تاني اتسجل.')
      await load()
      return
    }
    const openOrdersResult = await supabase.from('orders')
      .select('id,invoice_number,order_number,total,paid_amount,order_type,delivery_driver_received')
      .eq('business_day_id', businessDay.id)
      .neq('status', 'paid')
      .neq('status', 'cancelled')
    if (openOrdersResult.error) {
      setError('تعذر التحقق من حالة الأوردرات قبل الإقفال: ' + describeDbError(openOrdersResult.error, 'تعذر تنفيذ العملية'))
      setClosing(false); return
    }
    let openOrders = openOrdersResult.data || []
    if (openOrders.length) {
      const zeroTotal = openOrders.filter(order => Number(order.total) <= 0)
      if (zeroTotal.length) {
        const zeroIds = zeroTotal.map(order => order.id)
        // كل قوائم المعرفات هنا بتتبعت على دفعات 100، عشان الرابط مايطولش والسيرفر يرفض الطلب.
        // الجلسة المتوقفة مؤقتًا لسه مفتوحة على الطاولة، فالأوردر مش فاضي وهي موجودة.
        const runningWifi = await fetchInChunks<{ order_id: string | null }>(zeroIds, batch => db.from('wifi_sessions').select('order_id').in('order_id', batch).in('status',['running','paused']))
        const busyWithWifi = new Set((runningWifi.data || []).map(row => row.order_id).filter(Boolean) as string[])
        const itemRows = await fetchInChunks<{ order_id: string }>(zeroIds, batch => db.from('order_items').select('order_id').in('order_id', batch))
        const idsWithItems = new Set((itemRows.data || []).map(row => row.order_id))
        const closableIds = zeroIds.filter(id => !busyWithWifi.has(id) && !idsWithItems.has(id))
        if (closableIds.length) {
          let cancelError: { message?: string } | null = null
          for (let start = 0; start < closableIds.length; start += IN_CHUNK) {
            const cancelled = await supabase.from('orders').update({status:'cancelled', updated_at:new Date().toISOString()}).in('id', closableIds.slice(start, start + IN_CHUNK))
            if (cancelled.error) { cancelError = cancelled.error; break }
          }
          if (cancelError) { setError('تعذر إغلاق الأوردرات الفارغة قبل الإقفال: ' + cancelError.message); setClosing(false); return }
          openOrders = openOrders.filter(order => !closableIds.includes(order.id))
        }
      }
    }
    // اللي بيمنع الإقفال بس: أوردر صالة لسه مفتوح، أو أوردر دليفري استلمه الطيار ولسه مفتوح.
    // التيك أواي وأي حاجة تانية مابتوقفش الإقفال، وجلسات الواي فاي وطلبات الإلغاء مابقوش يمنعوه.
    const blockingOrders = blockingCloseOrders(openOrders)
    if (blockingOrders.length) {
      // بنعرض الأوردرات اللي واقفة في طريق الإقفال، وكل واحد منها بيتلغي من هنا على طول.
      setBlockedOrders(blockingOrders.map(order => ({
        id: order.id,
        label: orderLabel(order),
        total: Number(order.total || 0)
      })))
      setError(closeBlockMessage(blockingOrders))
      setClosing(false); return
    }
    setBlockedOrders([])
    // الأوردرات اللي القاعدة بتسيبها مفتوحة (تيك أواي، ودليفري لسه ما اداّش لطيار) بتتقفل
    // مع اليوم، عشان مايفضلش أوردر عالق في يوم مقفول ومش بيظهر في أي شاشة تانية.
    const stranded = strandedCloseOrders(openOrders)
    let autoClosed = { count: 0, how: AUTO_CLOSE_DISPOSITION, orders: [] as Array<{ id: string; order_number: number; order_type: string; total: number }> }
    if (stranded.length) {
      const now = new Date().toISOString()
      // كل أوردر بيتقفل بقيمته هو: المدفوع لازم ياخد paid_amount = إجمالي أوردره، مش صفر.
      for (const order of stranded) {
        const closed = await supabase.from('orders').update({ ...autoClosePatch(AUTO_CLOSE_DISPOSITION, Number(order.total || 0)), updated_at: now }).eq('id', order.id)
        if (closed.error) { setError('تعذر إغلاق الأوردرات المفتوحة قبل الإقفال: ' + describeDbError(closed.error, 'تعذر تنفيذ العملية')); setClosing(false); return }
      }
      // لو الاختيار «مدفوع»: كل أوردر بياخد سداده المسجل بنفس قيمته، وإلا الدرج مايتفقش.
      const payments = stranded.map(order => autoClosePayment(AUTO_CLOSE_DISPOSITION, Number(order.total || 0), order.id, Number(order.paid_amount || 0))).filter((row): row is NonNullable<typeof row> => Boolean(row))
      for (let start = 0; start < payments.length; start += IN_CHUNK) {
        const inserted = await supabase.from('order_payments').insert(payments.slice(start, start + IN_CHUNK))
        if (inserted.error) { setError('تعذر تسجيل سداد الأوردرات اللي اتقفلت مع اليوم: ' + describeDbError(inserted.error, 'تعذر تنفيذ العملية')); setClosing(false); return }
      }
      autoClosed = { count: stranded.length, how: AUTO_CLOSE_DISPOSITION, orders: stranded.map(order => ({ id: order.id, order_number: order.order_number, order_type: order.order_type, total: Number(order.total || 0) })) }
    }
    // النسخة الاحتياطية جزء من إقفال اليوم: بتتاخد قبل ما اليوم يقفل، ولو فشلت ما بنقفلش
    // في السكوت. بنسيب له يغيّر مجلد النسخ ويعيد المحاولة، ومايقفلش من غير نسخة إلا لو
    // أكّد هو بنفسه بعد ما شاف الخطأ — ووقتها بنسجلها في تقرير الإقفال.
    const takeCloseBackup = async (): Promise<{ ok: boolean; message: string; skipped?: boolean; notApplicable?: boolean }> => {
      try {
        const result = await window.egsoft?.backupDayClose?.(businessDay.business_date, businessDay.business_day_number)
        if (!result) return { ok: true, message: '', notApplicable: true }
        if (result.enabled === false) return { ok: true, message: '', notApplicable: true }
        if (result.skipped) return { ok: true, message: '', skipped: true }
        return { ok: !result.error, message: result.error || '' }
      } catch (failure) {
        return { ok: false, message: String(failure) }
      }
    }
    let closedWithoutBackup = false
    if (isMainDevice()) {
      let backup = await takeCloseBackup()
      while (!backup.ok) {
        const changeFolder = await askConfirm(
          'النسخة الاحتياطية فشلت: ' + (backup.message || 'السبب غير معروف') + ' — اليوم ما اتقفلش. تحب تغيّر مجلد النسخ وتحاول تاني؟',
          { title: 'النسخة الاحتياطية', confirmLabel: 'تغيير المجلد والمحاولة' }
        )
        if (changeFolder) {
          const picked = await window.egsoft?.chooseBackupFolder?.()
          if (picked?.ok) { backup = await takeCloseBackup(); continue }
          if (picked?.message) setError(picked.message)
        }
        const closeAnyway = await askConfirm(
          'مفيش نسخة احتياطية. تقفل اليوم من غير نسخة؟ الحكاية دي بتتسجل في تقرير الإقفال.',
          { title: 'إقفال من غير نسخة', confirmLabel: 'اقفل من غير نسخة', tone: 'danger' }
        )
        if (!closeAnyway) { setClosing(false); return }
        closedWithoutBackup = true
        break
      }
      // الإشعار بيقول الحقيقة: اتعملت، أو كانت موجودة بالفعل، أو مفيش نسخة (وقتها اليوم بيتقفل بموافقته).
      if (closedWithoutBackup) publishBackupNotice(backupNotice({ enabled: true, error: 'اتقفل اليوم من غير نسخة احتياطية بموافقة الكاشير.' }))
      else publishBackupNotice(backupNotice({ enabled: true, skipped: Boolean(backup.skipped) }))
    }

    const closingReport = {
      order_count: report.orderCount,
      totals: report.totals,
      partitions: report.partitionRows,
      closed_from: businessDay.opened_at,
      closed_without_backup: closedWithoutBackup,
      auto_closed_orders: autoClosed,
      delivery_commissions_total: report.salesCommission,
      courier_pending_commission: deliveryCommissionTotal,
      cancelled_payments_total: cancelledPaymentsTotal,
      net_sales_after_delivery_commissions: report.totals.all,
      driver_settlements: driverSettlements.map(driver => ({
        driver_id: driver.id, driver_name: driver.name, order_count: driver.orders.length, total: driver.total, commission_total: driver.commissionTotal,
        orders: driver.orders.map(order => ({ order_id: order.id, order_number: order.order_number, received_at: order.delivery_driver_received_at || order.created_at, customer_name: order.customer_name, customer_address: order.customer_address, total: order.status === 'cancelled' ? 0 : Number(order.total || 0), commission: Number(order.delivery_driver_commission_amount || 0), status: order.status }))
      }))
    }
    const result = await supabase.rpc('close_business_day', {
      p_business_day_id: businessDay.id,
      p_closing_report: closingReport
    })
    if (result.error) {
      setError('تعذر إقفال اليوم: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
      setClosing(false); return
    }
    await load()
    setClosing(false)
    // مشتريات اليوم بتترفع «نهائي» مع الإقفال، فالموقع يقفل اليوم على أرقامه.
    void ingestPurchases(businessDay.business_date, undefined, { final: true }).catch(() => {})
    // اليوم المقفول بيترفع للوحة المالك على طول، مش مستني رفعة الساعة.
    window.dispatchEvent(new CustomEvent('egsoft:sync-now', { detail: { reason: 'close', businessDayId: businessDay.id } }))
    // النسخة الاحتياطية بتبدأ على طول بعد الإقفال. لما تخلص بنطلع إشعار بيقول إنها اتعملت
    // وبيختفي لوحده، ومش بيتحفظ على الجهاز فمابيظهرش تاني لما البرنامج يفتح.
    setShiftClosed({ dayDate: formatBusinessDate(businessDay.business_date) })
    } finally {
      closingRef.current = false
    }
  }

  // كارت الدرج بيظهر في تاب الإيراد وتاب الإقفال: الكاشير بيفتح الدرج أول اليوم
  // (وهو على تاب الإيراد) وبيقفله آخر اليوم (وهو على تاب الإقفال)، فمكان واحد يبقى مخفي.
  // درج الكاشير بيتسجل لكل يوم على حدة؛ لو الفترة أكتر من يوم بنعرض مجموع الأيام
  // اللي عليها تسجيل (عهدة/متوقع/معدود/فرق) بدون أزرار، لأن الفتح والقفل بيتموا في يومهم.
  const drawerRange = useMemo(() => {
    if (rangeDays.length <= 1) return null
    let floats = 0, counted = 0, expected = 0, days = 0
    for (const day of rangeDays) {
      const record = readDrawer(day.business_date)
      if (!record) continue
      days += 1
      floats += Number(record.openingFloat || 0)
      if (record.counted !== null && record.counted !== undefined) counted += Number(record.counted || 0)
      if (record.expected !== null && record.expected !== undefined) expected += Number(record.expected || 0)
    }
    return { days, floats, counted, expected, difference: counted - expected }
  }, [rangeDays])

  const drawerCard = (
    <section className="daily-revenue-panel">
        <h2><Banknote size={18}/> درج الكاشير</h2>
        {drawerRange ? <div className="daily-revenue-rows">
          <div className="daily-revenue-row"><span>أيام عليها تسجيل درج</span><b>{drawerRange.days}</b></div>
          <div className="daily-revenue-row"><span>إجمالي العُهد</span><b>{money(drawerRange.floats)}</b></div>
          <div className="daily-revenue-row"><span>المحصل نقدي في الفترة</span><b>{money(report.totals.cash)}</b></div>
          <div className="daily-revenue-row"><span>إجمالي المعدود</span><b>{money(drawerRange.counted)}</b></div>
          <div className="daily-revenue-row"><span>إجمالي الفرق</span><b>{money(drawerRange.difference)}</b></div>
        </div> : !isMainDevice() ? <p>الدرج بيتسجل من الجهاز الرئيسي اللي فيه الدرج، ومابيتسجلش من جهاز فرعي.</p> : <>
        {drawerError && <div className="daily-revenue-alert">{drawerError}</div>}
        {!drawerHasData(drawer) ? <>
          <p>سجّل العهدة اللي الدرج بدأ بيها يوم {formatBusinessDate(businessDay?.business_date)}، عشان موقع المالك يحسب المتوقع في الدرج.</p>
          <div className="revenue-history-filters">
            <label>العهدة (ج.م) <input type="text" inputMode="decimal" value={drawerFloat} onChange={event => setDrawerFloat(normalizeAmountInput(event.target.value))}/></label>
            <label>الكاشير <input type="text" value={drawerCashier} onChange={event => setDrawerCashier(event.target.value)}/></label>
            <button onClick={() => void openCashDrawer()} disabled={drawerBusy || !businessDay}>{drawerBusy ? 'جارٍ التسجيل...' : 'فتح الدرج'}</button>
          </div>
        </> : <div className="daily-revenue-rows">
          <div className="daily-revenue-row"><span>اتفتح</span><b>{dateTime(drawer.openedAt)}{drawer.openedBy ? ' · ' + drawer.openedBy : ''}</b></div>
          <div className="daily-revenue-row"><span>العهدة</span><b>{money(drawer.openingFloat)}</b></div>
          <div className="daily-revenue-row"><span>المحصل نقدي</span><b>{money(report.totals.cash)}</b></div>
          <div className="daily-revenue-row"><span>مع الطيارين (صافي اللي هيسلّموه للدرج)</span><b>{money(courierHeld)}</b></div>
          {courierHeldCommission > 0 && <div className="daily-revenue-row"><span>عمولتهم المستحقة (من حقهم)</span><b>{money(courierHeldCommission)}</b></div>}
          <div className="daily-revenue-row"><span>المبيعات المحققة (كل الأوردرات ما عدا الملغي)</span><b>{money(report.totals.all)}</b></div>
          {drawer.closedAt && drawer.counted !== null && drawer.expected !== null ? <>
            <div className="daily-revenue-row"><span>المتوقع في الدرج</span><b>{money(drawer.expected)}</b></div>
            <div className="daily-revenue-row"><span>المعدود فعليًا</span><b>{money(drawer.counted)}</b></div>
            <div className="daily-revenue-row"><span>الفرق</span><b>{money(drawer.counted - drawer.expected)}</b></div>
            <div className="daily-revenue-row"><span>اتقفل</span><b>{dateTime(drawer.closedAt)}{drawer.closedBy ? ' · ' + drawer.closedBy : ''}</b></div>
          </> : <>
            <div className="daily-revenue-row"><span>المتوقع في الدرج</span><b>{money(expectedCash())}</b></div>
            <div className="daily-revenue-row"><span>الفرق بين المتوقع والمعدود</span><b>{drawerCounted.trim() ? money(Number(drawerCounted) - expectedCash()) : '—'}</b></div>
            <div className="revenue-history-filters">
              <label>المعدود فعليًا (ج.م) <input type="text" inputMode="decimal" value={drawerCounted} onChange={event => setDrawerCounted(normalizeAmountInput(event.target.value))}/></label>
              <label>الكاشير <input type="text" value={drawerCashier} onChange={event => setDrawerCashier(event.target.value)}/></label>
              <button onClick={() => void closeCashDrawer()} disabled={drawerBusy}>{drawerBusy ? 'جارٍ التسجيل...' : 'قفل الدرج'}</button>
            </div>
          </>}
        </div>}
        {drawerNotice && <small>{drawerNotice}</small>}
        </>}
    </section>
  )

  // خصومات اليوم على الأجهزة: الجهاز اللي قفل الفاتورة هو اللي بيتحسب عليه خصمها.
  const loadDeviceDiscounts = useCallback(async () => {
    if (!supabase || !businessDay?.id) return
    setDeviceDiscounts(previous => ({ ...previous, loading: true }))
    const dayIds = rangeDays.length ? rangeDays.map(row => row.id) : [businessDay.id]
    const result = await supabase.from('orders')
      .select('discount,closed_by_device_id,status')
      .in('business_day_id', dayIds)
    const rows = (result.error ? [] : (result.data || [])) as { discount: number | null; closed_by_device_id: string | null; status: string }[]
    const assignments = await listHallAssignments()
    const nameOf = await deviceNameMap(new Map(assignments.map(item => [item.device_id, item.device_name])))
    const mine = await currentDevice()
    if (!nameOf.has(mine.deviceId)) nameOf.set(mine.deviceId, await myDeviceName())
    const sums = new Map<string, number>()
    for (const row of rows) {
      const value = Number(row.discount || 0)
      if (value <= 0) continue
      const key = String(row.closed_by_device_id || '')
      sums.set(key, (sums.get(key) || 0) + value)
    }
    setDeviceDiscounts({
      loading: false,
      total: rows.reduce((sum, row) => sum + Number(row.discount || 0), 0),
      rows: [...sums.entries()].map(([device, discount]) => ({ device: nameForDevice(nameOf, device), discount })).sort((a, b) => b.discount - a.discount),
    })
  }, [businessDay?.id, rangeDays])

  // مبيعات الجهاز ده: نفس تفصيل الإيراد اليومي، بس على الفواتير اللي الجهاز ده قفلها،
  // وطاولات الصالات المتعلمة عليه. كل الحساب محلي ومن جداول الجهاز.
  const loadDeviceSales = useCallback(async () => {
    if (!supabase || !businessDay?.id) return
    setDeviceSales(previous => ({ ...previous, loading: true }))
    const device = await currentDevice()
    const ownName = await myDeviceName()
    const assignments = await listHallAssignments()
    const myHalls = new Set(hallsForDevice(assignments, device.deviceId))
    const dayIds = rangeDays.length ? rangeDays.map(row => row.id) : [businessDay.id]
    const ordersResult = await supabase.from('orders')
      .select('id,total,status,table_id,closed_by_device_id,discount,delivery_driver_commission_amount')
      .in('business_day_id', dayIds)
    if (ordersResult.error) {
      setDeviceSales({ loading: false, deviceLabel: ownName, count: 0, total: 0, methods: [], tables: [], discounts: 0, cancelled: 0 })
      return
    }
    const rows = (ordersResult.data || []) as { id: string; total: number; status: string; table_id: string | null; closed_by_device_id: string | null; discount: number | null; delivery_driver_commission_amount: number | string | null }[]
    const mine = rows.filter(row => row.status === 'paid' && String(row.closed_by_device_id || '') === device.deviceId)
    // تفصيل طرق السداد لنفس الفواتير
    let methods: { key: string; label: string; amount: number }[] = []
    if (mine.length) {
      const paymentsResult = await supabase.from('order_payments').select('order_id,payment_method,amount').in('order_id', mine.map(row => row.id))
      const sums = new Map<string, number>()
      for (const payment of ((paymentsResult.error ? [] : paymentsResult.data) || []) as { payment_method: string; amount: number }[]) {
        const kind = paymentKind(payment.payment_method)
        if (!kind) continue
        sums.set(kind, (sums.get(kind) || 0) + Number(payment.amount || 0))
      }
      methods = ([['cash', 'المحصّل النقدي'], ['visa', 'بطاقة/فيزا'], ['wallet', 'فودافون كاش/محفظة'], ['instapay', 'إنستا باي'], ['bank', 'تحويل بنكي'], ['other', 'طرق تانية']] as [string, string][])
        .map(([key, label]) => ({ key, label, amount: sums.get(key) || 0 }))
        .filter(row => row.amount > 0)
    }
    const tablesResult = await supabase.from('tables').select('id,label,hall_id')
    const tableRows = (tablesResult.error ? [] : (tablesResult.data || [])) as { id: string; label: string; hall_id: string | null }[]
    // نفس قاعدة شاشة الطاولات: الجهاز اللي مفيش صالة متعلمة عليه مسؤول عن كل
    // الطاولات (زي ما الشاشة بتعرضها له)، والجهاز اللي عليه صالات بيشوف صالاته بس.
    const myTables = myHalls.size ? tableRows.filter(table => table.hall_id && myHalls.has(table.hall_id)) : tableRows
    const tables = myTables.map(table => {
      const own = rows.filter(row => row.table_id === table.id)
      return { label: String(table.label || ''), count: own.length, total: own.reduce((sum, row) => sum + Math.max(0, Number(row.total || 0) - courierCommissionOf(row)), 0) }
    })
    setDeviceSales({
      loading: false,
      deviceLabel: ownName,
      count: mine.length,
      total: mine.reduce((sum, row) => sum + Math.max(0, Number(row.total || 0) - courierCommissionOf(row)), 0),
      methods,
      tables,
      discounts: mine.reduce((sum, row) => sum + Number(row.discount || 0), 0),
      cancelled: rows.filter(row => row.status === 'cancelled').length,
    })
  }, [businessDay?.id, rangeDays])

  useEffect(() => { if (activeTab === 'device') void loadDeviceSales() }, [activeTab, loadDeviceSales])
  useEffect(() => { if (activeTab === 'revenue') void loadDeviceDiscounts() }, [activeTab, loadDeviceDiscounts])

  return <div className="daily-revenue-page" dir="rtl">
    <header className="daily-revenue-header">
      <button className="daily-revenue-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><h1><Wallet size={22}/> الإيراد اليومي</h1><p>الحساب حسب يوم التشغيل، مش تاريخ الجهاز · اختار فترة لعرض أكتر من يوم</p></div>
      <div className="daily-revenue-tools">
        <label className="daily-revenue-range">من <input type="date" value={rangeFrom} onChange={event => setRangeFrom(event.target.value)}/></label>
        <label className="daily-revenue-range">إلى <input type="date" value={rangeTo} onChange={event => setRangeTo(event.target.value)}/></label>
        <button type="button" onClick={() => void load(rangeFrom || undefined, rangeTo || undefined)}>تطبيق الفترة</button>
        <button type="button" onClick={() => void load(businessDay?.business_date, businessDay?.business_date)}>اليوم الحالي</button>
        <button type="button" onClick={() => void printRangeReport()}><Printer size={15}/> طباعة تقرير الفترة</button>
        <span className="daily-revenue-session-label">الفترة: {formatBusinessDate(rangeFrom || businessDay?.business_date)}{rangeTo && rangeTo !== rangeFrom ? ' — ' + formatBusinessDate(rangeTo) : ''}</span><button onClick={()=>void load()} disabled={loading || closing}><RefreshCw size={15}/> تحديث</button></div>
    </header>
    {error && <div className="daily-revenue-alert">{error}</div>}
    <nav className="daily-revenue-tabs">
      <button className={activeTab === 'revenue' ? 'active' : ''} onClick={() => setActiveTab('revenue')}><Wallet size={16}/> الإيراد اليومي</button>
      <button className={activeTab === 'closing' ? 'active' : ''} onClick={() => setActiveTab('closing')}><LockKeyhole size={16}/> إقفال اليوم</button>
      <button className={activeTab === 'drivers' ? 'active' : ''} onClick={() => setActiveTab('drivers')}><Bike size={16}/> إقفال الطيارين</button>
      <button className={activeTab === 'device' ? 'active' : ''} onClick={() => setActiveTab('device')}><Laptop size={16}/> مبيعات الجهاز ده</button>
    </nav>
    <main className="daily-revenue-content">
      {activeTab === 'revenue' && <>
      <section className="daily-revenue-total daily-revenue-hero">
        <div><small>صافي مبيعات يوم التشغيل بعد خصم عمولات الدليفري</small><strong>{money(report.totals.all)}</strong><span>{report.orderCount} طلب · قبل العمولة {money(report.totals.all+report.salesCommission)} · عمولة {money(report.salesCommission)} · خصومات {money(report.totals.discounts)}</span></div>
        <div className="daily-revenue-hero-cash"><small>في الدرج نقدي</small><strong>{money(report.totals.cash)}</strong><span>المتوقع في الدرج {money(expectedCash())}</span></div>
      </section>
      <section className="daily-revenue-split">
        <h2><Store size={17}/> توزيع المبيعات على أنواع الطلب</h2>
        <div className="daily-revenue-split-bar">
          <span style={{width: share(report.totals.dineIn)}}>{money(report.totals.dineIn)}</span>
          <span style={{width: share(report.totals.takeaway)}}>{money(report.totals.takeaway)}</span>
          <span style={{width: share(report.totals.delivery)}}>{money(report.totals.delivery)}</span>
        </div>
        <div className="daily-revenue-split-legend">
          <span><Utensils size={14}/> صالة <b>{money(report.totals.dineIn)}</b></span>
          <span><ShoppingBag size={14}/> تيك أواي <b>{money(report.totals.takeaway)}</b></span>
          <span><Bike size={14}/> دليفري <b>{money(report.totals.delivery)}</b></span>
        </div>
      </section>
      <section className="daily-revenue-cards">
        <article><span><Banknote size={18}/> المحصل نقدي</span><b>{money(report.totals.cash)}</b></article>
        <article><span><CreditCard size={18}/> المحصل بطاقة / فيزا</span><b>{money(report.totals.visa)}</b></article>
        <article><span><Wallet size={18}/> المحصل فودافون كاش</span><b>{money(report.totals.wallet)}</b></article>
        <article><span><Zap size={18}/> المحصل انستا باي</span><b>{money(report.totals.instapay)}</b></article>
        <article><span><Landmark size={18}/> المحصل تحويل بنكي</span><b>{money(report.totals.bank)}</b></article>
        {report.totals.other > 0 && <article><span><CircleDollarSign size={18}/> المحصل طرق أخرى</span><b>{money(report.totals.other)}</b></article>}
      </section>
      <section className="daily-revenue-cards">
        <article><span><Utensils size={18}/> المتبقي على طاولات الصالة</span><b>{money(report.totals.unpaidDineIn)}</b></article>
        <article><span><ShoppingBag size={18}/> المتبقي على التيكاوي</span><b>{money(report.totals.unpaidTakeaway)}</b></article>
        <article><span><Bike size={18}/> المتبقي على الدليفري</span><b>{money(report.totals.unpaidDelivery)}</b></article>
      </section>
      <details className="daily-revenue-more">
        <summary>خصومات وعمولات ومشتريات</summary>
        <section className="daily-revenue-cards">
          <article><span><CreditCard size={18}/> إجمالي الخصومات على الفواتير</span><b>{money(report.totals.discounts)}</b><small>مجموع خصم كل فاتورة في يوم التشغيل ده</small></article>
          <article><span><CreditCard size={18}/> إجمالي الملغي</span><b>{money(cancelledTotal)}</b><small>مجموع الأصناف والأوردرات الملغية في يوم التشغيل ده، مش داخل في المبيعات</small></article>
          <article><span><Bike size={18}/> عمولات الدليفري المخصومة</span><b>{money(report.salesCommission)}</b><small>اتخصمت من المبيعات وقت التسليم للطيار</small></article>
          <article><span><Bike size={18}/> لسه على الطيارين</span><b>{money(deliveryCommissionTotal)}</b><small>عمولات أوردرات لسه ما اتصفّتش</small></article>
          <article><span><Package size={18}/> مشتريات خامات</span><b>{money(purchases.raw)}</b></article>
          <article><span><Package size={18}/> مشتريات غير خامات</span><b>{money(purchases.other)}</b></article>
          <article><span><Package size={18}/> إجمالي المشتريات</span><b>{money(purchases.total)}</b><small>{purchases.count} سجل مشتريات</small></article>
          <article><span><Banknote size={18}/> مصروف من الدرج</span><b>{money(purchases.cashOut)}</b><small>جزء من المشتريات اللي بتتخصم من متوقع الدرج</small></article>
        </section>
        <div className="daily-revenue-panel-head"><h2><CreditCard size={17}/> أصناف ملغية</h2><small>كل صنف ملغي برقم أوردره وقيمته وسببه — الإجمالي مش داخل في المبيعات</small></div>
        {cancelledRows.length ? <table className="daily-revenue-table">
          <thead><tr><th>رقم الأوردر</th><th>الصنف</th><th>الكمية</th><th>القيمة</th><th>السبب</th></tr></thead>
          <tbody>{cancelledRows.flatMap(row => row.items.length
            ? row.items.map((item, index) => <tr key={row.id + '-' + index}>
              <td>{row.label} · {row.kind} · {row.time}</td>
              <td>{item.name}</td>
              <td>{item.qty}</td>
              <td>{money(item.total)}</td>
              <td>{row.reason || '—'}</td>
            </tr>)
            : [<tr key={row.id}>
              <td>{row.label} · {row.kind} · {row.time}</td>
              <td>—</td>
              <td>—</td>
              <td>{money(row.total)}</td>
              <td>{row.reason || '—'}</td>
            </tr>])}</tbody>
        </table> : <p className="daily-revenue-empty">مفيش أصناف أو أوردرات ملغية في يوم التشغيل ده.</p>}
      </details>
      <details className="daily-revenue-more">
        <summary>البارتشنات وخصومات الأجهزة</summary>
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
            {cancelledPaymentsTotal > 0 && <div className="daily-revenue-row"><span>مدفوعات أوردرات ملغية (مش محسوبة في الدرج)</span><b>{money(cancelledPaymentsTotal)}</b></div>}
            {report.totals.unknown > 0 && <div className="daily-revenue-row"><span>غير محدد</span><b>{money(report.totals.unknown)}</b></div>}
          </div>
        </article>
      </section>
      <section className="daily-revenue-panel">
        <div className="daily-revenue-panel-head"><h2><CreditCard size={17}/> خصومات الفواتير على الأجهزة</h2><small>الجهاز اللي قفل الفاتورة هو اللي بيتحسب عليه خصمها</small></div>
        {deviceDiscounts.rows.length ? <table className="daily-revenue-table"><thead><tr><th>الجهاز</th><th>إجمالي الخصم</th></tr></thead>
          <tbody>{deviceDiscounts.rows.map(row => <tr key={row.device}><td>{row.device}</td><td>{money(row.discount)}</td></tr>)}</tbody>
        </table> : <p className="daily-revenue-empty">مفيش خصومات متسجلة في يوم التشغيل ده.</p>}
      </section>
      </details>
      </>}
      {activeTab === 'closing' && <>
      <section className="daily-revenue-panel daily-revenue-close-panel">
        <h2><LockKeyhole size={18}/> إقفال يوم التشغيل</h2>
        <p>يوم التشغيل الحالي: {formatBusinessDate(businessDay?.business_date)} · بداية اليوم: {businessDay ? dateTime(businessDay.opened_at) : 'جارٍ التحميل'}</p>
        <p>هيتم حفظ تقرير اليوم وإغلاقه، وفتح يوم تشغيل جديد بتاريخ {formatBusinessDate(nextBusinessDate(businessDay?.business_date))}.</p>
        <button className="daily-revenue-close-button" onClick={()=>void closeDay()} disabled={!businessDay || loading || closing || !canOpen('revenue.close_day')}>
          <LockKeyhole size={16}/>{closing ? 'جارٍ إقفال اليوم...' : 'إقفال اليوم وبدء يوم جديد'}
        </button>
        {cancelRequests.length > 0 && <div className="close-cancel-requests">
          <b>طلبات إلغاء محتاجة قرار</b>
          <small>أوردرات عملاؤها طلبوا إلغاء وهي واقفة تستنى قرار. اليوم مايتقفلش قبل ما تتقرر، والقرار من هنا مش من شاشة المطبخ أو الريسيبشن.</small>
          {cancelRequests.map(order => <div className="close-review-row" key={order.id}>
            <span>{orderLabel(order)} · {money(Number(order.total || 0))}{order.cancel_requested_at ? ' · ' + timeOnly(order.cancel_requested_at) : ''}{order.cancel_reason ? ' · السبب: ' + order.cancel_reason : ''}</span>
            <span className="close-review-actions">
              <button onClick={() => void approveCancelRequest(order)} disabled={reviewBusyId !== '' || !canOpen('orders.cancel')}>{reviewBusyId === order.id ? 'بيتحفظ...' : 'قبول الإلغاء'}</button>
              <button className="secondary" onClick={() => void rejectCancelRequest(order)} disabled={reviewBusyId !== '' || !canOpen('orders.cancel')}>رفض الطلب</button>
            </span>
          </div>)}
          {reviewError && <small className="close-review-error">{reviewError}</small>}
        </div>}
        {blockedOrders.filter(order => !cancelRequestIds.has(order.id)).length > 0 && <div className="close-blocking-orders">
          <b>أوردرات مفتوحة مانعة الإقفال</b>
          <div className="close-blocking-row"><span>إقفال الكل نقدي: {money(blockedOrders.filter(order => !cancelRequestIds.has(order.id)).reduce((sum, order) => sum + Number(order.total || 0), 0))} ج.م</span><button onClick={() => void closeAllBlockedOrders()} disabled={cancelBlockedBusy || !canOpen('orders.pay')}>إقفال كل الأوردرات نقدي</button></div>
          {blockedOrders.filter(order => !cancelRequestIds.has(order.id)).map(order => <div className="close-blocking-row" key={order.id}>
            <span>{order.label} · {money(order.total)} ج.م</span>
            <button onClick={() => void closeBlockedOrder(order)} disabled={cancelBlockedBusy || !canOpen('orders.pay')}>إقفال الأوردر نقدي</button>
          </div>)}
        </div>}
        {cancelBlockedOrder && <CancelOrderDialog
          invoiceLabel={'فاتورة ' + cancelBlockedOrder.label}
          items={cancelBlockedItems}
          busy={cancelBlockedBusy}
          error={cancelBlockedError}
          onClose={() => { setCancelBlockedOrder(null); setCancelBlockedItems([]) }}
          onConfirm={(prepared, reason) => void runCancelBlocked(prepared, reason)}
        />}
        <div className="history-print-toolbar">
          <button onClick={() => void printClosingReport()} disabled={!businessDay || loading || closing || !canOpen('revenue.print')}><Printer size={15}/> طباعة تقرير الإقفال</button>
          <button onClick={() => void exportClosingPdf()} disabled={!businessDay || loading || closing}><FileDown size={15}/> تصدير PDF</button>
        </div>
      </section>
      <section className="daily-revenue-panel daily-revenue-history-panel">
        <h2><History size={18}/> البحث في الإيراد السابق</h2>
        <div className="revenue-history-filters">
          <label>من تاريخ <input type="date" value={fromDate} onChange={event=>setFromDate(event.target.value)}/></label>
          <label>إلى تاريخ <input type="date" value={toDate} onChange={event=>setToDate(event.target.value)}/></label>
          <button onClick={()=>void searchHistory()} disabled={historyLoading}><Search size={15}/>{historyLoading ? 'جارٍ البحث...' : 'بحث'}</button>
          <div className="revenue-period-quick">
            <button type="button" onClick={()=>pickPeriod(1)} disabled={historyLoading}>شهر</button>
            <button type="button" onClick={()=>pickPeriod(2)} disabled={historyLoading}>شهرين</button>
            <button type="button" onClick={()=>pickPeriod(12)} disabled={historyLoading}>سنة</button>
          </div>
        </div>
        {!historySearched ? <div className="daily-revenue-empty">اختار فترة زمنية واضغط بحث لعرض أيام التشغيل والأوردرات.</div> : <>
          <div className="daily-revenue-total history-report-total">
            <div><small>صافي مبيعات الفترة بعد خصم عمولات الدليفري</small><strong>{money(historyReport.totals.all)}</strong><span>{historyReport.orderCount} طلب · {historyDays.length} يوم تشغيل</span></div>
          </div>
          <section className="daily-revenue-cards daily-revenue-purchases">
            <article><span><Package size={18}/> مشتريات خامات</span><b>{money(purchases.raw)}</b></article>
            <article><span><Package size={18}/> مشتريات غير خامات</span><b>{money(purchases.other)}</b></article>
            <article><span><Package size={18}/> إجمالي المشتريات</span><b>{money(purchases.total)}</b><small>{purchases.count} سجل مشتريات</small></article>
          </section>
          <section className="daily-revenue-cards">
            <article><span><Banknote size={18}/> المحصل نقدي</span><b>{money(historyReport.totals.cash)}</b></article>
            <article><span><CreditCard size={18}/> المحصل بطاقة / فيزا</span><b>{money(historyReport.totals.visa)}</b></article>
            <article><span><Wallet size={18}/> المحصل فودافون كاش</span><b>{money(historyReport.totals.wallet)}</b></article>
            <article><span><Zap size={18}/> المحصل انستا باي</span><b>{money(historyReport.totals.instapay)}</b></article>
            <article><span><Landmark size={18}/> المحصل تحويل بنكي</span><b>{money(historyReport.totals.bank)}</b></article>
            {historyReport.totals.other > 0 && <article><span><CircleDollarSign size={18}/> المحصل طرق أخرى</span><b>{money(historyReport.totals.other)}</b></article>}
            <article><span><Bike size={18}/> عمولات الدليفري (مخصومة من الفترة)</span><b>{money(historyDeliveryCommissionTotal)}</b></article>
          </section>
          <section className="daily-revenue-cards">
            <article><span><Utensils size={18}/> المتبقي على طاولات الصالة</span><b>{money(historyReport.totals.unpaidDineIn)}</b></article>
            <article><span><ShoppingBag size={18}/> المتبقي على التيكاوي</span><b>{money(historyReport.totals.unpaidTakeaway)}</b></article>
            <article><span><Bike size={18}/> المتبقي على الدليفري</span><b>{money(historyReport.totals.unpaidDelivery)}</b></article>
          </section>
          <section className="daily-revenue-grid">
            <article className="daily-revenue-panel"><h2><Layers3 size={18}/> المبيعات حسب البارتشن</h2>
              {historyReport.partitionRows.map(row=><div className="daily-revenue-row" key={row.id}><span>{row.name}</span><b>{money(row.amount)}</b></div>)}
            </article>
            <article className="daily-revenue-panel"><h2><Store size={18}/> المبيعات حسب نوع الطلب</h2>
              <div className="daily-revenue-row"><span>الصالة</span><b>{money(historyReport.totals.dineIn)}</b></div>
              <div className="daily-revenue-row"><span>تيكاوي</span><b>{money(historyReport.totals.takeaway)}</b></div>
              <div className="daily-revenue-row"><span>دليفري</span><b>{money(historyReport.totals.delivery)}</b></div>
              {historyReport.totals.unknown>0 && <div className="daily-revenue-row"><span>غير محدد</span><b>{money(historyReport.totals.unknown)}</b></div>}
            </article>
          </section>
          <div className="history-print-toolbar">
            <button onClick={()=>window.print()}><Printer size={15}/> طباعة التقرير</button>
            <button onClick={()=>void exportHistoryPdf()} disabled={!historySearched || historyLoading}><FileDown size={15}/> تصدير PDF</button>
            <button onClick={()=>void exportHistoryExcel()} disabled={!historySearched || historyLoading}><FileDown size={15}/> تصدير Excel</button>
          </div>
          <div className="history-print-area">
            <h1 className="print-shop-name">{printHeaderName(restaurantName)}</h1>
            <h2>تفاصيل أوردرات الفترة من {fromDate} إلى {toDate}</h2>
            {historyDays.map(day=><div className="daily-revenue-row" key={day.id}><span>يوم تشغيل {formatBusinessDate(day.business_date)} · {dateTime(day.opened_at)} {day.closed_at ? '– '+dateTime(day.closed_at) : '(مفتوح)'}</span><b>{day.status==='closed'?'مقفل':'مفتوح'}</b></div>)}
            {historyOrders.map(order=><article className="history-order-card" key={order.id}>
              <header><strong>أوردر #{order.order_number ?? order.invoice_number ?? '—'}</strong><span>{dateTime(order.created_at)} · {order.order_type==='dine_in'?'الصالة':order.order_type==='takeaway'?'تيكاوي':order.order_type==='delivery'?'دليفري':'غير محدد'}</span><b>{money(Number(order.total||0))}</b></header>
              {order.customer_name && <p>العميل: {order.customer_name}</p>}
              {Number(order.delivery_fee || 0) > 0 && <p>قيمة التوصيل: {money(Number(order.delivery_fee || 0))}</p>}
              {(historyItemsByOrder.get(order.id)||[]).map((item,index)=><div className="history-order-item" key={index}><span>{item.product_name}{item.variant_name ? ' - '+item.variant_name : ''} × {Number(item.quantity||0)}</span><b>{money(Number(item.line_total||0))}</b></div>)}
            </article>)}
            {!historyOrders.length && <div className="daily-revenue-empty">مفيش أوردرات في الفترة دي.</div>}
          </div>
        </>}
      </section>
      </>}
      {activeTab === 'drivers' && <section className="daily-revenue-panel daily-driver-settlements">
        <h2><Bike size={18}/> إقفال الطيارين — يوم التشغيل {formatBusinessDate(businessDay?.business_date)}</h2>
        <p>الأوردرات اللي الطيار استلمها، والعمولة بتتخصم من المبلغ المطلوب من الطيار عند التصفية.</p>
        {driverSettlements.length ? driverSettlements.map(driver => <article className="daily-driver-card" key={driver.id}>
          <header><strong>{driver.name}</strong><span>{driver.orders.filter(order => order.status !== 'cancelled').length} أوردر · العمولة {money(driver.commissionTotal)} ج.م</span></header>
          <div className="daily-driver-table-wrap"><table><thead><tr><th>رقم الأوردر</th><th>ساعة الاستلام</th><th>العميل</th><th>العنوان</th><th>القيمة</th><th>العمولة</th><th>المتبقي</th></tr></thead><tbody>
            {driver.orders.map(order => <tr key={order.id}><td>#{order.order_number ?? order.invoice_number ?? '—'}{order.status === 'cancelled' ? ' · ملغي' : ''}</td><td>{timeOnly(order.delivery_driver_received_at || order.created_at)}</td><td>{order.customer_name || '—'}</td><td>{order.customer_address || '—'}</td><td>{money(order.status === 'cancelled' ? 0 : Number(order.total || 0))}</td><td>{money(Number(order.delivery_driver_commission_amount || 0))}</td><td>{money(driverOrderRemaining(order, driverCommissionPaidByOrder.get(order.id) || 0))}</td></tr>)}
          </tbody></table></div>
          <footer><strong>إجمالي الطيار: {money(driver.total)} ج.م · العمولة: {money(driver.commissionTotal)} ج.م · المتبقي: {money(driver.openBalance)}</strong><div className="history-print-toolbar">{Math.abs(driver.openBalance) > 0.009 && canOpen('revenue.driver_settlement') && <button className="daily-driver-settle-button" onClick={()=>openDriverSettlement(driver)}>تصفية حساب الطيار وإقفال الأوردرات</button>}<button onClick={()=>void printDriverSettlement(driver)}><Printer size={15}/> طباعة كشف الطيار</button><button onClick={()=>void exportDriverSettlementPdf(driver)}><FileDown size={15}/> تصدير PDF</button></div></footer>
        </article>) : <div className="daily-revenue-empty">مفيش أوردرات متسجلة على إنها اتسلمت لطيار ولسه غير مسددة في يوم التشغيل ده.</div>}
        {settlingDriver && <div className="daily-driver-settle-overlay"><section className="daily-driver-settle-dialog" dir="rtl">
          <h3>تصفية حساب الطيار: {settlingDriver.name}</h3>
          <p>إجمالي الأوردرات: {money(settlingDriver.total)} · عمولة الطيار: {money(settlingDriver.commissionTotal)} · المطلوب تسليمه للمطعم بعد خصم العمولة: <strong>{money(settlingDriver.openBalance)}</strong></p>
          {settlingDriver.openBalance < -0.009 && <p className="daily-driver-settle-negative">المطعم مدين للطيار بمبلغ {money(Math.abs(settlingDriver.openBalance))} ج.م. سجّل المبلغ اللي اتدفع له في الخانات تحت.</p>}
          <div className="daily-driver-settle-fields">
            <label>محفظة <input type="text" inputMode="decimal" value={driverPaymentAmounts.wallet} onChange={event=>setDriverPaymentAmounts(current=>({...current,wallet:normalizeAmountInput(event.target.value)}))}/></label>
            <label>نقدي <input type="text" inputMode="decimal" value={driverPaymentAmounts.cash} onChange={event=>setDriverPaymentAmounts(current=>({...current,cash:normalizeAmountInput(event.target.value)}))}/></label>
            <label>فيزا <input type="text" inputMode="decimal" value={driverPaymentAmounts.card} onChange={event=>setDriverPaymentAmounts(current=>({...current,card:normalizeAmountInput(event.target.value)}))}/></label>
            <label>انستا باي <input type="text" inputMode="decimal" value={driverPaymentAmounts.instapay} onChange={event=>setDriverPaymentAmounts(current=>({...current,instapay:normalizeAmountInput(event.target.value)}))}/></label>
          </div>
          <div className="daily-driver-settle-total">إجمالي السداد: {money(Number(driverPaymentAmounts.wallet || 0)+Number(driverPaymentAmounts.cash || 0)+Number(driverPaymentAmounts.card || 0)+Number(driverPaymentAmounts.instapay || 0))} من {money(settlingDriver.openBalance)}</div>
          <div className="daily-driver-settle-remaining">{settlingDriver.openBalance - (Number(driverPaymentAmounts.wallet || 0)+Number(driverPaymentAmounts.cash || 0)+Number(driverPaymentAmounts.card || 0)+Number(driverPaymentAmounts.instapay || 0)) > 0.009
            ? <>الباقي: <strong>{money(settlingDriver.openBalance - (Number(driverPaymentAmounts.wallet || 0)+Number(driverPaymentAmounts.cash || 0)+Number(driverPaymentAmounts.card || 0)+Number(driverPaymentAmounts.instapay || 0)))}</strong></>
            : settlingDriver.openBalance - (Number(driverPaymentAmounts.wallet || 0)+Number(driverPaymentAmounts.cash || 0)+Number(driverPaymentAmounts.card || 0)+Number(driverPaymentAmounts.instapay || 0)) < -0.009
              ? <>الباقي اللي يترجع للطيار: <strong>{money(Math.abs(settlingDriver.openBalance - (Number(driverPaymentAmounts.wallet || 0)+Number(driverPaymentAmounts.cash || 0)+Number(driverPaymentAmounts.card || 0)+Number(driverPaymentAmounts.instapay || 0))))}</strong></>
              : <strong>المبلغ اكتمل، جاهز للتصفية</strong>}</div>
          <p>تقدر تستخدم طريقة واحدة أو تقسّم المبلغ بين المحفظة والنقدي والفيزا. المبالغ هتتوزع على الأوردرات المفتوحة بالترتيب.</p>
          <div className="daily-driver-settle-actions"><button onClick={()=>void saveDriverSettlement()} disabled={savingDriverSettlement}>{savingDriverSettlement ? 'جارٍ التصفية...' : 'تأكيد التصفية وإقفال الأوردرات'}</button><button onClick={()=>setSettlingDriver(null)} disabled={savingDriverSettlement}>إلغاء</button></div>
        </section></div>}
        <div className="daily-driver-archive">
          <h2><History size={17}/> أرشيف إقفالات الطيارين</h2>
          <small className="daily-revenue-note">البحث بيوم التشغيل زي باقي التقارير، مش بتاريخ الجهاز.</small>
          <div className="revenue-history-filters">
            <label>من يوم تشغيل <input type="date" value={fromDate} onChange={event=>setFromDate(event.target.value)}/></label>
            <label>إلى يوم تشغيل <input type="date" value={toDate} onChange={event=>setToDate(event.target.value)}/></label>
            <label>الطيار <select value={archiveDriverFilter} onChange={event=>setArchiveDriverFilter(event.target.value)}><option value="الكل">الكل</option>{historyDrivers.map(driver => <option key={driver.id} value={driver.name}>{driver.name}</option>)}</select></label>
            <button onClick={()=>void searchHistory()} disabled={historyLoading}><Search size={15}/>{historyLoading ? 'جارٍ البحث...' : 'بحث في الكشوف السابقة'}</button>
          </div>
          {historySearched ? archivedDriverSettlements.length ? <><div className="daily-driver-archive-totals"><span>عدد الأوردرات: <strong>{archiveDriverTotals.orders}</strong></span><span>إجمالي الفلوس: <strong>{money(archiveDriverTotals.total)}</strong></span><span>إجمالي العمولة: <strong>{money(archiveDriverTotals.commission)}</strong></span></div>{archivedDriverSettlements.map((entry,index) => <article className="daily-driver-card" key={entry.dayDate + '-' + entry.driverName + '-' + index}>
            <header><strong>{entry.driverName}</strong><span>يوم تشغيل {formatBusinessDate(entry.dayDate)} · {dateTime(entry.openedAt)}</span></header>
            <div className="daily-driver-table-wrap"><table><thead><tr><th>رقم الأوردر</th><th>ساعة الاستلام</th><th>العميل</th><th>العنوان</th><th>القيمة</th><th>العمولة</th></tr></thead><tbody>
              {entry.orders.map((order,index2)=><tr key={index2}><td>#{order.order_number ?? '—'}{order.status === 'cancelled' ? ' · ملغي' : ''}</td><td>{timeOnly(order.received_at)}</td><td>{order.customer_name || '—'}</td><td>{order.customer_address || '—'}</td><td>{money(order.total)}</td><td>{money(order.commission)}</td></tr>)}
            </tbody></table></div>
            <footer><strong>إجمالي الطيار: {money(entry.total)} · العمولة: {money(entry.commissionTotal)}</strong><div className="history-print-toolbar"><button onClick={()=>void printArchivedDriverSettlement(entry)}><Printer size={15}/> طباعة الكشف</button><button onClick={()=>void exportArchivedDriverSettlementPdf(entry)}><FileDown size={15}/> تصدير PDF</button></div></footer>
          </article>)}</> : <div className="daily-revenue-empty">مفيش كشوف طيارين محفوظة في الفترة دي.</div> : <div className="daily-revenue-empty">اختار فترة واضغط بحث لعرض كشوف الطيارين السابقة.</div>}
        </div>
      </section>}
      {activeTab === 'device' && <section className="daily-revenue-panel">
        <div className="daily-revenue-panel-head"><h2><Laptop size={17}/> مبيعات الجهاز ده</h2><small>{deviceSales.deviceLabel || 'الجهاز الحالي'} · محلي على الجهاز، ما بيترفعش للموقع</small></div>
        {deviceSales.loading ? <p className="daily-revenue-empty">جارٍ الحساب...</p> : <>
          <div className="daily-revenue-cards">
            <article><span><Wallet size={18}/> فواتير قفلها الجهاز ده</span><b>{deviceSales.count}</b></article>
            <article><span><Wallet size={18}/> إجمالي اللي قفله (بعد الخصم)</span><b>{money(deviceSales.total)}</b><small>صافي الإجماليات بعد خصم كل فاتورة</small></article>
            <article><span><CreditCard size={18}/> خصومات على فواتير الجهاز</span><b>{money(deviceSales.discounts)}</b></article>
            <article><span><Laptop size={18}/> طاولات مسؤولة عنك</span><b>{deviceSales.tables.length}</b></article>
          </div>
          {deviceSales.methods.length > 0 && <div className="daily-revenue-cards">
            {deviceSales.methods.map(method => <article key={method.key}><span><CreditCard size={18}/> {method.label}</span><b>{money(method.amount)}</b></article>)}
          </div>}
          <p className="daily-revenue-empty">أوردرات ملغية في يوم التشغيل ده: {deviceSales.cancelled} (الإلغاء مش متسجل على جهاز، فالعدد للمحل كله).</p>
          {deviceSales.count === 0 && <p className="daily-revenue-empty">مفيش فواتير اتقفلت من الجهاز ده في يوم التشغيل ده لحد دلوقتي.</p>}
          {deviceSales.tables.length ? <table className="daily-revenue-table"><thead><tr><th>الطاولة</th><th>عدد الأوردرات</th><th>الإجمالي</th></tr></thead>
            <tbody>{deviceSales.tables.map(table => <tr key={table.label}><td>{table.label}</td><td>{table.count}</td><td>{money(table.total)}</td></tr>)}</tbody>
          </table> : <p className="daily-revenue-empty">مفيش طاولات متسجلة على الجهاز ده. توزيع الصالات على الأجهزة من إعدادات الجهاز.</p>}
        </>}
      </section>}
      {loading && <div className="daily-revenue-loading">جارٍ تحديث البيانات...</div>}
    </main>
    {shiftClosed && <ShiftCloseDialog dayDate={shiftClosed.dayDate} onClose={() => setShiftClosed(null)} />}
  </div>
}
