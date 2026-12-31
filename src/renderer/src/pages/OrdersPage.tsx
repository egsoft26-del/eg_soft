import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CreditCard, Banknote, Smartphone, Printer, UserRound, Phone, MapPin, Percent, Plus, Trash2, Zap, Landmark, ArrowLeftRight, RefreshCw, Bike } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { loadCashierNames } from '../lib/cashierNames'
import { deviceNameMap, nameForDevice } from '../lib/deviceNames'
import { askConfirm } from '../lib/dialogs'
import { currentDevice } from '../lib/deviceHalls'
import { printModernReceiptInBackground } from './receiptPrinter'
import { CancelOrderDialog, OrderLinesDialog, cancelOrderNow, deleteOrderLines, transferOrderLines, type ActionLine, type Destination, type QueuedLine } from '../lib/orderActions'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput } from '../lib/numbers'
import { showNotice } from '../lib/notices'

type OrderKind = 'دليفري' | 'تيك أواي'
type Order = {
  id: string; invoice_number: number; order_number: number; order_type: string; created_at: string; created_by_user_id?: string | null; settled_by_user_id?: string | null; closed_by_device_id?: string | null
  subtotal:number; delivery_fee:number; total: number; paid_amount: number; discount: number; service_amount:number; tax_amount:number; status: string
  customer_name: string | null; customer_phone: string | null; customer_address: string | null; delivery_driver_id: string | null; delivery_driver_received: boolean; delivery_driver_received_at: string | null; delivery_driver_commission_amount: number
}
type DeliveryDriver = { id:string; name:string; phone:string|null; employee_type:'driver'|'external_driver'; branch_id:string|null; delivery_commission_per_order:number }
type OrderItem = { id: string; product_name: string; variant_name: string | null; quantity: number; unit_price: number; line_total: number }
const money = (n: number) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
type PaymentMethod = 'cash' | 'card' | 'wallet' | 'instapay' | 'bank_transfer'
const paymentMethodLabels: Record<PaymentMethod, string> = { cash: 'نقدي', card: 'فيزا', wallet: 'محفظة إلكترونية', instapay: 'انستا باي', bank_transfer: 'تحويل بنكي' }
// حالة السطر: مقفولة / ملغية / «تم التسليم للطيار» (خرج مع طيار والأوردر لسه مفتوح) / مفتوحة.
const statusLabel = (order: { status: string; order_type?: string; delivery_driver_received?: boolean }) =>
  order.status === 'paid' ? 'مقفولة'
    : order.status === 'cancelled' ? 'ملغية'
    : order.order_type === 'delivery' && order.delivery_driver_received ? 'تم التسليم للطيار'
    : 'مفتوحة'
// لو القراءة رجعت نفس البيانات مش بنعيد رسم الجدول، فالصفوف والاختيار بيفضلوا زي ما هما.
const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(value => b.has(value))
// عدد السطور اللي بتترسم مرة واحدة، والباقي بينزل لوحده مع النزول.
const ROWS_PAGE_SIZE = 50
// آخر فواتير محمّلة لكل تاب (تيك أواي / دليفري)، مربوطة بيوم التشغيل اللي اتقروا منه،
// عشان التاب يفتح على طول باللي كان معروض من غير ما يورّي فواتير يوم تاني.
type CachedOrders = { dayId: string; rows: Order[] }
const ordersCache: Record<string, CachedOrders> = {}
export const clearOrdersCache = () => { for (const key of Object.keys(ordersCache)) delete ordersCache[key] }
const timeLabel = (value: number | null) => value ? new Date(value).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'

// سطر الفاتورة: مكوّن محفوظ، فالسطر اللي بياناته ماتغيرتش مابيتعادش رسمه مع أي تحديث.
const OrderTableRow = memo(function OrderTableRow({ order, selected, isDelivery, showCourier, driverName, cashierName, deviceName, onSelect }: {
  order: Order; selected: boolean; isDelivery: boolean; showCourier: boolean; driverName: string; cashierName: string; deviceName: string; onSelect: (id: string) => void
}) {
  // وقت التسليم للطيار: الساعة اللي الأوردر خرج فيها معاه، مش وقت الطلب.
  const handover = order.delivery_driver_received_at
    ? new Date(order.delivery_driver_received_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
    : ''
  return <tr onClick={() => onSelect(order.id)} className={selected ? 'selected-order-row' : ''}>
    <td>{new Date(order.created_at).toLocaleDateString('en-CA')}</td>
    <td>{'SH' + order.invoice_number}</td>
    <td>{order.order_number}</td>
    <td>{new Date(order.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</td>
    <td>{order.customer_name || '—'}</td>
    {showCourier && <td>{driverName || '—'}</td>}
    {showCourier && <td>{handover || '—'}</td>}
    <td>{cashierName || '—'}</td>
    <td>{deviceName || '—'}</td>
    <td>{money(Number(order.total))}</td>
    <td>{money(Number(order.paid_amount))}</td>
    <td>{money(Math.max(0, Number(order.total) - Number(order.paid_amount)))}</td>
    <td><span className={order.status === 'paid' ? 'status-pill closed' : 'status-pill'}>{statusLabel(order)}</span>{isDelivery && order.delivery_driver_received && <small className="delivery-assigned-pill">خرج مع {driverName || 'الطيار'}</small>}</td>
  </tr>
})

export default function OrdersPage({ kind, onAddItems, search, canOpen }: { kind: OrderKind; onAddItems: (orderId:string, kind:OrderKind)=>void; search:string; canOpen: (permission:string)=>boolean }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [items, setItems] = useState<OrderItem[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [filter, setFilter] = useState('الكل')
  // نفس فلاتر تاب الكل: كاشير التسوية، طريقة الدفع، والخصم. مفيش فلتر تاريخ —
  // القايمة هي يوم التشغيل المفتوح.
  const [cashierFilter, setCashierFilter] = useState('الكل')
  const [methodFilter, setMethodFilter] = useState('الكل')
  const [discountFilter, setDiscountFilter] = useState('الكل')
  const [methodByOrder, setMethodByOrder] = useState<Record<string, string>>({})
  // أسماء الأجهزة اللي صاحب المحل كتبها، بدل معرّف الجهاز في عمود «الجهاز اللي سدّد».
  const [deviceNames, setDeviceNames] = useState<Map<string, string>>(new Map())
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false)
  const [discountValue, setDiscountValue] = useState('')
  const [discountKind, setDiscountKind] = useState<'amount'|'percent'>('amount')
  const [discountPaymentMethod, setDiscountPaymentMethod] = useState<PaymentMethod>('cash')
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
  const [cashReceived, setCashReceived] = useState('')
  const [deliveryDrivers, setDeliveryDrivers] = useState<DeliveryDriver[]>([])
  // تحويل أوردر من طيار لطيار تاني: الفلوس والعمولة بتمشي مع الأوردر للطيار الجديد.
  const [reassignOpen, setReassignOpen] = useState(false)
  const [reassignBusy, setReassignBusy] = useState('')
  const [reassignError, setReassignError] = useState('')
  // رسوم التوصيل اللي بتتضاف لحظة تسليم الأوردر للطيار.
  const [handoverFee, setHandoverFee] = useState('')
  const [handoverDiscount, setHandoverDiscount] = useState('')
  const [handoverMode, setHandoverMode] = useState<'deliver' | 'switch'>('deliver')
  const [driverDiscountValue, setDriverDiscountValue] = useState('')
  const [driverDiscountKind, setDriverDiscountKind] = useState<'amount'|'percent'>('amount')
  const [selectedDriverId, setSelectedDriverId] = useState('')
  const [driverReceivedUnpaid, setDriverReceivedUnpaid] = useState(false)
  // رسوم التوصيل: الكاشير بيكتبها بنفسه وقت تسليم الأوردر للطيار (0 أو 30 أو 50 أو أي رقم).
  // بتتضاف على إجمالي الأوردر وبتتسجل عليه، ومفيش أي حساب تلقائي ليها.
  const [deliveryFeeValue, setDeliveryFeeValue] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [visibleRows, setVisibleRows] = useState(ROWS_PAGE_SIZE)
  const listRef = useRef<HTMLDivElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorState, setErrorState] = useState('')
  // أخطاء الأزرار بتظهر جنب الزرار اللي الكاشير داس عليه، مش في أول الصفحة.
  const setError = (message: string) => {
    setErrorState(message)
    if (message) showNotice(message, { tone: 'error' })
  }
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelPrepared, setCancelPrepared] = useState(false)
  const [linesMode, setLinesMode] = useState<'transfer'|'delete'|null>(null)
  const [linesItems, setLinesItems] = useState<ActionLine[]>([])
  const [linesError, setLinesError] = useState('')
  const [cancelItems, setCancelItems] = useState<ActionLine[]>([])
  const [ordersWithItems, setOrdersWithItems] = useState<Set<string>>(new Set())

  const printSelectedReceipt = () => {
    if (!selected) return
    setError('')
    printModernReceiptInBackground(selected.id)
    void loadOrders()
  }

  const loadInFlightRef = useRef(false)
  const loadOrders = async (silent = false) => {
    if (loadInFlightRef.current) return
    loadInFlightRef.current = true
    // نفس الحماية: لو الطلب علّق، القفل بيتفك لوحده بدل ما زرار التحديث يبقى مش شغال.
    const releaseGuard = window.setTimeout(() => { loadInFlightRef.current = false }, 20000)
    try {
    if (!supabase) { setLoadFailed(true); setLoading(false); return }
    if (!silent) { setLoading(true); setError('') }
    const branch = await supabase.from('branches').select('id,restaurant_id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    // لو حصلت مشكلة بنسيب اللي معروض زي ما هو بدل ما الشاشة تفضى.
    // لو قراءة الفرع فشلت، مالناش نقول «لا توجد فواتير» — بنقول إن التحميل فشل.
    if (branch.error || !branch.data?.id) { setLoadFailed(true); setLoading(false); return }
    // الطيارين ويوم التشغيل بيتقروا مع بعض، والفواتير بتترسم أول ما توصل.
    const [drivers, openDay] = await Promise.all([
      kind === 'دليفري'
        ? supabase.from('employee_driver_assignment_directory').select('id,name,phone,employee_type,branch_id,delivery_commission_per_order').eq('restaurant_id', branch.data.restaurant_id).eq('is_active', true).in('employee_type', ['driver','external_driver']).or('branch_id.is.null,branch_id.eq.' + branch.data.id).order('name')
        : Promise.resolve({ data: [], error: null }),
      supabase.from('business_days').select('id').eq('branch_id', branch.data.id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    ])
    if (kind === 'دليفري') {
      if (drivers.error) setError('تعذر تحميل أسماء الطيارين.')
      else {
        const driverRows = (drivers.data || []) as DeliveryDriver[]
        setDeliveryDrivers(previous => sameData(previous, driverRows) ? previous : driverRows)
      }
    } else setDeliveryDrivers([])
    if (openDay.error) { setLoadFailed(true); setLoading(false); return }
    if (!openDay.data?.id) { setLoadFailed(false); setOrders([]); setSelectedId(''); setOrdersWithItems(new Set()); setLoading(false); return }
    // الكاش بيتعرض بس لو هو من نفس يوم التشغيل، فمفيش فواتير يوم فات بتظهر لحظة.
    const cached = ordersCache[kind]
    if (cached && cached.dayId === openDay.data.id) {
      setOrders(previous => previous.length ? previous : cached.rows)
      setSelectedId(previous => previous || cached.rows[0]?.id || '')
      setLoading(false)
    } else if (cached) {
      delete ordersCache[kind]
      setOrders([]); setSelectedId(''); setOrdersWithItems(new Set()); setLoading(true)
    }
    const result = await supabase.from('orders')
      .select('id,invoice_number,order_number,order_type,created_at,created_by_user_id,settled_by_user_id,closed_by_device_id,subtotal,delivery_fee,total,paid_amount,discount,service_amount,tax_amount,status,customer_name,customer_phone,customer_address,delivery_driver_id,delivery_driver_received,delivery_driver_received_at,delivery_driver_commission_amount')
      .eq('business_day_id', openDay.data.id)
      .eq('order_type', kind === 'دليفري' ? 'delivery' : 'takeaway')
      .order('created_at', { ascending: false })
      .order('invoice_number', { ascending: false })
    if (result.error) { setLoadFailed(true) }
    else {
      const rows = (result.data || []) as Order[]
      setLoadFailed(false)
      ordersCache[kind] = { dayId: openDay.data.id, rows }
      setOrders(previous => sameData(previous, rows) ? previous : rows)
      setLoading(false)
      // طريقة الدفع لكل فاتورة، عشان فلتر طريقة الدفع يشتغل على نفس اللي بيتعرض في العمود.
      const paymentIds = rows.map(row => row.id)
      const methods: Record<string, string[]> = {}
      for (let start = 0; start < paymentIds.length; start += 100) {
        const payments = await supabase.from('order_payments').select('order_id,payment_method').in('order_id', paymentIds.slice(start, start + 100))
        if (payments.error) break
        for (const row of ((payments.data || []) as { order_id: string; payment_method: string }[])) {
          const label = ({ cash: 'كاش', card: 'فيزا', wallet: 'محفظة إلكترونية', instapay: 'انستا باي', bank_transfer: 'تحويل بنكي' } as Record<string, string>)[row.payment_method] || row.payment_method
          if (!(methods[row.order_id] || []).includes(label)) (methods[row.order_id] ||= []).push(label)
        }
      }
      setMethodByOrder(previous => {
        const next: Record<string, string> = {}
        for (const [id, labels] of Object.entries(methods)) next[id] = labels.join(' + ')
        return sameData(previous, next) ? previous : next
      })
      // الأوردر الملغي الفاضي مايظهرش في القايمة، فبنسأل على أصناف الملغي الفاضي بس
      // وعلى دفعات 100، عشان الرابط مايبقاش طويل بمئات المعرفات ويفشل الطلب.
      const zeroCancelledIds = rows.filter(row => row.status === 'cancelled' && Number(row.total) === 0).map(row => row.id)
      if (zeroCancelledIds.length) {
        const withItems = new Set<string>()
        for (let start = 0; start < zeroCancelledIds.length; start += 100) {
          const itemRows = await supabase.from('order_items').select('order_id').in('order_id', zeroCancelledIds.slice(start, start + 100))
          if (!itemRows.error) for (const row of (itemRows.data || []) as { order_id: string }[]) withItems.add(row.order_id)
        }
        setOrdersWithItems(previous => sameSet(previous, withItems) ? previous : withItems)
      } else {
        setOrdersWithItems(previous => previous.size ? new Set<string>() : previous)
      }
      setSelectedId(old => rows.some(o => o.id === old) ? old : rows[0]?.id || '')
      setLastUpdated(Date.now())
    }
    setLoading(false)
    } finally { window.clearTimeout(releaseGuard); loadInFlightRef.current = false }
  }
  // تحميل مرة واحدة عند فتح الشاشة (أو تغيير النوع). مفيش تحديث تلقائي هنا: الزر اللي تحت هو اللي بيحدّث.
  useEffect(() => {
    // تغيير النوع بيفضّي القايمة الأول، فمافيش فواتير تاب تاني بتظهر في اللحظة اللي قبل التحميل.
    setOrders([]); setSelectedId(''); setOrdersWithItems(new Set()); setLoading(true)
    void loadOrders()
  }, [kind])

  const selected = orders.find(o => o.id === selectedId)
  const requestCancel = async (prepared: boolean, reason: string) => {
    if (!supabase || !selected || busy) return
    if (Number(selected.paid_amount) > 0) { setError('الأوردر مدفوع جزء منه. سدّد أو ارجع المبلغ الأول قبل الإلغاء.'); return }
    setBusy(true); setError('')
    try {
      const outcome = await cancelOrderNow(selected.id, prepared, reason)
      if (outcome.error) { setError(outcome.error); return }
      if (outcome.notice) setError(outcome.notice)
      setCancelDialogOpen(false); setCancelReason(''); setCancelPrepared(false); setCancelItems([])
    } finally {
      await loadOrders()
      setBusy(false)
    }
  }
  const loadCancelItems = async (orderId: string) => {
    if (!supabase) return
    const result = await supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,kds_status').eq('order_id', orderId).order('created_at')
    if (!result.error) setCancelItems((result.data || []) as ActionLine[])
  }
  const loadLinesDialog = async (orderId: string) => {
    if (!supabase) return
    const state = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle()
    if (state.data && state.data.status !== 'open') { setLinesError('الأوردر بقى مقفول أو ملغي، اقفل النافذة واختار أوردر مفتوح.'); return }
    const result = await supabase.from('order_items').select('id,product_id,variant_id,product_name,variant_name,quantity,unit_price,line_total,service_rate,tax_rate,kds_status,kds_partition_id,notes,order_id').eq('order_id', orderId).order('created_at')
    if (result.error) { setLinesError(describeDbError(result.error, 'تعذر تنفيذ العملية')); return }
    setLinesError(old => old.startsWith('الأوردر بقى مقفول') ? '' : old)
    setLinesItems((result.data || []) as ActionLine[])
  }
  const linesDestinations = (): Destination[] => selected
    ? orders.filter(order => order.id !== selected.id && order.status !== 'paid' && order.status !== 'cancelled' && order.order_type === selected.order_type).map(order => ({ id: order.id, label: 'فاتورة SH' + order.invoice_number }))
    : []
  const openLinesDialog = async (mode: 'transfer' | 'delete') => {
    if (!supabase || !selected || busy) return
    setLinesMode(mode); setLinesError(''); setLinesItems([])
    await loadLinesDialog(selected.id)
  }
  const runLinesAction = async (rows: QueuedLine[], destinationId: string) => {
    if (!supabase || !selected || !linesMode || busy) return
    if (Number(selected.paid_amount) > 0) { setLinesError('لا يمكن تعديل أصناف أوردر تم تحصيل مبلغ منه'); return }
    setBusy(true); setLinesError('')
    try {
      const outcome = linesMode === 'delete'
        ? await deleteOrderLines(selected.id, rows)
        : await transferOrderLines(selected.id, destinationId, rows)
      if (outcome.error) { setLinesError(outcome.error); return }
      if (outcome.notice) setError(outcome.notice)
      setLinesMode(null); setLinesItems([])
    } finally {
      await loadOrders()
      setBusy(false)
    }
  }
  useEffect(() => {
    const loadItems = async () => {
      if (!supabase || !selectedId) { setItems([]); return }
      const result = await supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,line_total').eq('order_id', selectedId).order('created_at')
      if (result.error) setError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
      else {
        const itemRows = (result.data || []) as OrderItem[]
        setItems(previous => sameData(previous, itemRows) ? previous : itemRows)
      }
    }
    void loadItems()
  }, [selectedId])

  const [cashierNames, setCashierNames] = useState<Record<string, string>>({})
  useEffect(() => {
    let stopped = false
    const load = async () => {
      if (!supabase) return
      const map = await loadCashierNames(supabase)
      if (stopped) return
      setCashierNames(map)
    }
    void load()
    return () => { stopped = true }
  }, [])
  const filtered = useMemo(() => orders.filter(o => {
    if (o.status === 'cancelled' && !ordersWithItems.has(o.id) && Number(o.total) === 0) return false
    const label = statusLabel(o)
    const status = filter === 'الكل' || label === filter
    const term = search.trim()
    const cashierOk = cashierFilter === 'الكل' || (cashierNames[o.settled_by_user_id || ''] || '—') === cashierFilter
    const methodOk = methodFilter === 'الكل' || String(methodByOrder[o.id] || '').split(' + ').includes(methodFilter)
    const discountOk = discountFilter === 'الكل' || (discountFilter === 'فيها خصم' ? Number(o.discount) > 0 : Number(o.discount) === 0)
    return status && cashierOk && methodOk && discountOk && (!term || String(o.invoice_number).includes(term.toUpperCase().replace(/^SH/,'')) || String(o.order_number).includes(term) || (o.customer_name || '').includes(term))
  }), [orders, filter, search, ordersWithItems, cashierFilter, methodFilter, discountFilter, methodByOrder, cashierNames])
  const methodChoices = useMemo(() => {
    const seen = new Set<string>()
    for (const value of Object.values(methodByOrder)) for (const method of String(value || '').split(' + ')) if (method) seen.add(method)
    return [...seen].sort()
  }, [methodByOrder])
  const visibleOrders = filtered.slice(0, visibleRows)
  const hiddenCount = Math.max(0, filtered.length - visibleOrders.length)
  // اسم كاشير التسوية: اللي حصّل الفاتورة وقفلها (settled_by_user_id)، مش اللي أنشأها.
  useEffect(() => {
    let stopped = false
    void (async () => {
      const map = await deviceNameMap(new Map())
      if (!stopped) setDeviceNames(map)
    })()
    return () => { stopped = true }
  }, [])
  const nameOfDevice = useCallback((id: string) => nameForDevice(deviceNames, id), [deviceNames])
  const cashierById = cashierNames
  const driverNameById = useMemo(() => {
    const names: Record<string, string> = {}
    for (const driver of deliveryDrivers) names[driver.id] = driver.name
    return names
  }, [deliveryDrivers])
  useEffect(() => { setVisibleRows(ROWS_PAGE_SIZE) }, [filter, search, kind])
  // النزول لتحت بيجيب الدفعة اللي بعدها لوحده، مفيش زر.
  const loadMoreRows = () => {
    const node = listRef.current
    if (!node) return
    if (node.scrollTop + node.clientHeight < node.scrollHeight - 240) return
    setVisibleRows(value => value < filtered.length ? Math.min(value + ROWS_PAGE_SIZE, filtered.length) : value)
  }
  // لو الدفعة اللي نزلت مش مالية الشاشة، بنكمّل لوحدنا لحد ما تملأ أو تخلص.
  useEffect(() => {
    if (hiddenCount <= 0) return
    const node = listRef.current
    if (!node) return
    if (node.scrollTop + node.clientHeight < node.scrollHeight - 240) return
    const timer = window.setTimeout(() => setVisibleRows(value => Math.min(value + ROWS_PAGE_SIZE, filtered.length)), 80)
    return () => window.clearTimeout(timer)
  }, [hiddenCount, visibleRows, filtered.length])
  const remaining = selected ? Math.max(0, Number(selected.total) - Number(selected.paid_amount)) : 0
  const canMarkDriverReceived = kind === 'دليفري' && Boolean(selected) && selected?.status !== 'paid' && selected?.status !== 'cancelled' && !selected?.delivery_driver_received
  const driverDiscountNumber = Number(driverDiscountValue || 0)
  const driverDiscountAmount = driverDiscountKind === 'percent'
    ? Number(((Number(selected?.subtotal || 0) * driverDiscountNumber) / 100).toFixed(2))
    : Number(driverDiscountNumber.toFixed(2))
  // الرسوم اللي الكاشير كتبها في النافذة، والفرق بينها وبين المسجل على الأوردر.
  const deliveryFeeNumber = Math.max(0, Number(deliveryFeeValue || 0) || 0)
  const deliveryFeeExisting = Number(selected?.delivery_fee || 0)
  const deliveryFeeDelta = kind === 'دليفري' ? Number((deliveryFeeNumber - deliveryFeeExisting).toFixed(2)) : 0
  const handoffDue = selected ? Math.max(0, Number((Number(selected.total) + deliveryFeeDelta - (driverReceivedUnpaid ? driverDiscountAmount : 0) - Number(selected.paid_amount)).toFixed(2))) : 0
  const collect = () => {
    if (!selected || selected.status === 'paid' || selected.status === 'cancelled' || (remaining <= 0 && !canMarkDriverReceived) || busy) return
    setSelectedDriverId(selected.delivery_driver_id || '')
    setDriverReceivedUnpaid(Boolean(selected.delivery_driver_received))
    setDriverDiscountValue('')
    setDriverDiscountKind('amount')
    // الرسوم المسجلة على الأوردر بتظهر جاهزة، ولو مفيش بتبقى فاضية عشان الكاشير يكتبها.
    setDeliveryFeeValue(Number(selected.delivery_fee || 0) > 0 ? String(Number(selected.delivery_fee)) : '')
    setCashReceived('')
    setError('')
    setPaymentDialogOpen(true)
  }
  const confirmCollect = async () => {
    if (!supabase || !selected || selected.status === 'paid' || selected.status === 'cancelled' || busy) return
    // الطيار مطلوب بس لو المستخدم عنده صلاحية تعيين طيار. اللي مش عنده الصلاحية بيسلّم الأوردر من غير طيار.
    if (kind === 'دليفري' && !selectedDriverId && canOpen('orders.assign_driver')) { setError('اختار اسم الطيار المسؤول عن توصيل الأوردر'); return }
    if (kind === 'دليفري' && selected.delivery_driver_received &&
      (selected.delivery_driver_id !== selectedDriverId || !driverReceivedUnpaid)) {
      setError('الأوردر خرج بالفعل مع الطيار الحالي، وممنوع تسليمه لطيار تاني.')
      return
    }
    const additionalDiscount = kind === 'دليفري' && driverReceivedUnpaid ? driverDiscountAmount : 0
    if (kind === 'دليفري' && driverReceivedUnpaid && (!Number.isFinite(driverDiscountNumber) || driverDiscountNumber < 0 || (driverDiscountKind === 'percent' && driverDiscountNumber > 100))) { setError('قيمة الخصم غير صحيحة'); return }
    if (additionalDiscount > Math.max(0, Number(selected.total) - Number(selected.paid_amount))) { setError('الخصم أكبر من المبلغ المتبقي على الأوردر'); return }
    if (kind === 'دليفري' && (!Number.isFinite(deliveryFeeNumber) || deliveryFeeNumber < 0)) { setError('رسوم التوصيل غير صحيحة'); return }
    const due = Math.max(0, Number((selected.total + deliveryFeeDelta - additionalDiscount - selected.paid_amount).toFixed(2)))
    if (kind === 'دليفري' && due <= 0 && !driverReceivedUnpaid) { setError('حدد أن الطيار استلم الأوردر للتوصيل'); return }
    const received = cashReceived.trim()==='' ? due : Number(cashReceived)
    if (!Number.isFinite(received) || received < due || received < 0) { setError('المبلغ المستلم أقل من المطلوب أو غير صحيح'); return }
    const change = Number((received-due).toFixed(2))
    setBusy(true); setError('')
    // بنقرا الأوردر من جديد قبل أي كتابة: ممكن يكون اتقفل أو اتحصل من شباك تاني والنافذة لسه مفتوحة.
    const freshOrder = await supabase.from('orders').select('status,total,paid_amount').eq('id', selected.id).maybeSingle()
    if (freshOrder.error) { setError('تعذر التحقق من الأوردر قبل السداد: ' + describeDbError(freshOrder.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    if (!freshOrder.data || freshOrder.data.status !== 'open') {
      setError('الأوردر اتقفل أو اتلغى من مكان تاني، فمفيش دفع اتسجل.')
      setPaymentDialogOpen(false); setCashReceived('')
      await loadOrders(); setBusy(false); return
    }
    const freshRemaining = Math.max(0, Number((Number(freshOrder.data.total) - Number(freshOrder.data.paid_amount)).toFixed(2)))
    if (Math.abs(freshRemaining - remaining) > 0.009) {
      setError('المبلغ المتبقي على الأوردر اتغير (' + money(freshRemaining) + ' ج.م بدل ' + money(remaining) + ') فمفيش دفع اتسجل. اقفل النافذة وافتحها تاني.')
      setPaymentDialogOpen(false); setCashReceived('')
      await loadOrders(); setBusy(false); return
    }
    // بنحفظ الأرقام القديمة قبل أي كتابة، عشان لو السداد فشل نرجع الأوردر زي ما كان.
    const previousDiscount = Number(selected.discount || 0)
    const previousTotal = Number(selected.total || 0)
    const previousDeliveryFee = Number(selected.delivery_fee || 0)
    if (kind === 'دليفري') {
      const selectedDriver=deliveryDrivers.find(driver=>driver.id===selectedDriverId)
      // رسوم التوصيل بتتسجل على الأوردر وبتتضاف على إجماليه في نفس الكتابة، والخصم (لو موجود) بيتخصم كمان.
      const assigned = await supabase.from('orders').update({delivery_driver_id:selectedDriverId,delivery_driver_received:driverReceivedUnpaid,delivery_driver_received_at:driverReceivedUnpaid ? (selected.delivery_driver_received_at || new Date().toISOString()) : null,delivery_driver_commission_amount:driverReceivedUnpaid ? (selected.delivery_driver_received && selected.delivery_driver_id===selectedDriverId ? Number(selected.delivery_driver_commission_amount||0) : Number(selectedDriver?.delivery_commission_per_order||0)) : 0,delivery_fee:deliveryFeeNumber,...((deliveryFeeDelta !== 0 || additionalDiscount > 0) ? {discount:Number((Number(selected.discount)+additionalDiscount).toFixed(2)),total:Number((Number(selected.total)+deliveryFeeDelta-additionalDiscount).toFixed(2))} : {})}).eq('id',selected.id)
      if (assigned.error) { setError(describeDbError(assigned.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
      if (driverReceivedUnpaid && !selected.delivery_driver_received) {
        setPaymentDialogOpen(false); setCashReceived(''); await loadOrders()
        printModernReceiptInBackground(selected.id)
        setBusy(false); return
      }
    }
    const methodLabel = paymentMethodLabels[paymentMethod]
    const result = await supabase.rpc('add_order_payment', { p_order_id:selected.id, p_amount:due, p_method:paymentMethod, p_notes:'طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2) })
    if (result.error) {
      const reason = describeDbError(result.error, 'تعذر تنفيذ العملية')
      // خصم الطيار كان اتكتب على الأوردر قبل السداد؛ لو السداد فشل بنرجعه عشان مايتحسبش مرتين.
      if (kind === 'دليفري' && additionalDiscount > 0) {
        const revert = await supabase.from('orders').update({discount:previousDiscount,total:previousTotal,delivery_fee:previousDeliveryFee}).eq('id',selected.id)
        setError(revert.error
          ? 'تم تسجيل خصم الطيار على الأوردر لكن السداد فشل: ' + reason + ' — راجع الفاتورة قبل ما تحاول تاني.'
          : 'السداد فشل (' + reason + ') فاتلغى خصم الطيار والأوردر زي ما كان. جرب تاني.')
        await loadOrders(true)
      } else setError(reason)
    }
    else { setPaymentDialogOpen(false); setCashReceived(''); await loadOrders() }
    setBusy(false)
  }

  // الخصم هنا بيضاف على أي خصم مسجل، مش بيستبدله، عشان الفاتورة ما تتغيّرش من غير ما حد ياخد باله.
  const kindDiscountExisting = Number(selected?.discount || 0)
  const kindDiscountEntered = Number((discountKind === 'percent' ? Number(selected?.subtotal || 0) * Number(discountValue || 0) / 100 : Number(discountValue || 0)).toFixed(2))
  const kindDiscountTotal = Number((kindDiscountExisting + kindDiscountEntered).toFixed(2))
  const kindGross = Number((Number(selected?.subtotal || 0) + Number(selected?.delivery_fee || 0) + Number(selected?.service_amount || 0) + Number(selected?.tax_amount || 0)).toFixed(2))
  const kindDue = Math.max(0, Number((kindGross - kindDiscountTotal - Number(selected?.paid_amount || 0)).toFixed(2)))
  const kindReceivedNumber = cashReceived.trim() === '' ? kindDue : Number(cashReceived)
  const kindChange = Number(((Number.isFinite(kindReceivedNumber) ? kindReceivedNumber : 0) - kindDue).toFixed(2))
  // إلغاء الخصم المسجل: الخصم بيتشال والإجمالي يرجع لقيمة الأصناف + التوصيل + الخدمة + الضريبة.
  const clearKindDiscount = async () => {
    if (!supabase || !selected || busy) return
    if (!await askConfirm('إلغاء الخصم المسجل على الفاتورة؟')) return
    setBusy(true); setError('')
    const fresh = await supabase.from('orders').select('status,subtotal,delivery_fee,service_amount,tax_amount,paid_amount').eq('id', selected.id).maybeSingle()
    if (fresh.error) { setError(describeDbError(fresh.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    if (!fresh.data || fresh.data.status !== 'open') { setError('الأوردر اتقفل أو اتلغى من مكان تاني، فمفيش خصم اتلغى.'); setBusy(false); await loadOrders(); return }
    const row = fresh.data as { subtotal?: number | null; delivery_fee?: number | null; service_amount?: number | null; tax_amount?: number | null; paid_amount?: number | null }
    const gross = Number(((Number(row.subtotal || 0)) + Number(row.delivery_fee || 0) + Number(row.service_amount || 0) + Number(row.tax_amount || 0)).toFixed(2))
    if (gross < Number(row.paid_amount || 0)) { setError('مينفعش نلغي الخصم: المدفوع أكبر من إجمالي الفاتورة.'); setBusy(false); return }
    const update = await supabase.from('orders').update({ discount: 0, total: gross, updated_at: new Date().toISOString() }).eq('id', selected.id)
    setBusy(false)
    if (update.error) { setError(describeDbError(update.error, 'تعذر إلغاء الخصم')); return }
    // نتأكد إن الخصم اتشال فعلًا قبل ما نقول تم، عشان مايظهرش إنه اتلغى وهو لسه موجود.
    const check = await supabase.from('orders').select('discount').eq('id', selected.id).maybeSingle()
    if (check.error || Number((check.data as { discount?: number } | null)?.discount || 0) !== 0) {
      setError('الخصم ماتلغاش. جرّب تاني، ولو اتكرر بلّغنا.')
      return
    }
    setDiscountDialogOpen(false); await loadOrders(true)
  }
  const confirmKindDiscount = async () => {
    if (!supabase || !selected || busy) return
    const value = Number(discountValue)
    if (!Number.isFinite(value) || value < 0 || (discountKind === 'percent' && value > 100)) { setError('قيمة الخصم غير صحيحة'); return }
    setBusy(true); setError('')
    // بنقرا الأوردر من جديد قبل أي كتابة: ممكن يكون اتقفل أو اتخصم من شباك تاني والنافذة لسه مفتوحة.
    const fresh = await supabase.from('orders').select('status,discount,total,paid_amount').eq('id', selected.id).maybeSingle()
    if (fresh.error) { setError('تعذر التحقق من الأوردر قبل الخصم: ' + describeDbError(fresh.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    if (!fresh.data || fresh.data.status !== 'open') {
      setError('الأوردر اتقفل أو اتلغى من مكان تاني، فمفيش خصم اتسجل.')
      setDiscountDialogOpen(false); await loadOrders(); setBusy(false); return
    }
    const existingDiscount = Number(fresh.data.discount || 0)
    const gross = Number((Number(fresh.data.total) + existingDiscount).toFixed(2))
    const discount = Number((existingDiscount + kindDiscountEntered).toFixed(2))
    if (discount > gross) { setError('الخصم أكبر من إجمالي الفاتورة'); setBusy(false); return }
    const total = Number((gross - discount).toFixed(2))
    const paid = Number(fresh.data.paid_amount || 0)
    if (total < paid) { setError('الخصم لا يمكن أن يجعل الإجمالي أقل من المبلغ المدفوع'); setBusy(false); return }
    const due = Math.max(0, Number((total - paid).toFixed(2)))
    const received = cashReceived.trim() === '' ? due : Number(cashReceived)
    if (!Number.isFinite(received) || received < due || received < 0) { setError('المبلغ المستلم أقل من المطلوب أو غير صحيح'); setBusy(false); return }
    const change = Number((received - due).toFixed(2))
    const update = await supabase.from('orders').update({discount,total,status:due===0?'paid':undefined,updated_at:new Date().toISOString()}).eq('id',selected.id)
    if (update.error) { setError(describeDbError(update.error, 'تعذر تنفيذ العملية')); setBusy(false); return }
    if (due > 0) {
      const methodLabel = paymentMethodLabels[discountPaymentMethod]
      const payment = await supabase.rpc('add_order_payment', { p_order_id:selected.id, p_amount:due, p_method:discountPaymentMethod, p_notes:'خصم الفاتورة؛ طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2) })
      if (payment.error) {
        // الخصم كان اتكتب على الأوردر قبل السداد؛ لو السداد فشل بنرجعه عشان مايتحسبش مرتين.
        const revert = await supabase.from('orders').update({discount:existingDiscount,total:gross,updated_at:new Date().toISOString()}).eq('id',selected.id)
        const reason = describeDbError(payment.error, 'تعذر تنفيذ العملية')
        setError(revert.error
          ? 'تم تسجيل الخصم على الأوردر لكن السداد فشل: ' + reason + ' — راجع الفاتورة قبل ما تحاول تاني.'
          : 'السداد فشل (' + reason + ') فاتلغى الخصم والأوردر زي ما كان. جرب تاني.')
        setBusy(false); await loadOrders(true); return
      }
    }
    setDiscountDialogOpen(false); setCashReceived(''); await loadOrders(); setBusy(false)
  }
  // تحويل الأوردر المختار لطيار تاني: الدالة في قاعدة البيانات بتتحقق من الحالة
  // (يوم مفتوح، مش مقفول، والعمولة لسه ما اتدفعتش) وبتنقل الأوردر بفلوسه وعمولته.
  // تسليم الأوردر للطيار: بيضيف رسوم التوصيل، بيختار الطيار، بيختم وقت التسليم،
  // وبيسجّل عمولته. ولو الأوردر كان مع طيار تاني، بيتحوّل بفلوسه وعمولته.
  const handOverToCourier = async (driverId: string) => {
    if (!selected || !supabase) return
    if (selected.order_type !== 'delivery') { setReassignError('الأوردر ده مش دليفري.'); return }
    const fee = Number(handoverFee || 0)
    const discount = Number(handoverDiscount || 0)
    if (!Number.isFinite(fee) || fee < 0) { setReassignError('رسوم التوصيل لازم تكون رقم مش سالب.'); return }
    if (!Number.isFinite(discount) || discount < 0) { setReassignError('الخصم لازم يكون رقم مش سالب.'); return }
    if (discount > Number(selected.subtotal || 0) + fee) { setReassignError('الخصم أكبر من قيمة الأوردر.'); return }
    setReassignBusy(driverId); setReassignError('')
    // تبديل الطيار: الرسوم والخصم زي ما هما. تسليم: الاتنين بيتحفظوا مع بعض.
    const result = await supabase.rpc('hand_order_to_courier', {
      p_order_id: selected.id,
      p_driver_id: driverId,
      p_delivery_fee: handoverMode === 'switch' ? Number(selected.delivery_fee || 0) : fee,
      p_discount: handoverMode === 'switch' ? Number(selected.discount || 0) : discount
    })
    setReassignBusy('')
    if (result.error) { setReassignError(describeDbError(result.error, 'تعذر تسليم الأوردر للطيار')); return }
    setReassignOpen(false)
    await loadOrders(true)
  }
  // العميل جه خد الأوردر: سداد نقدي زي التيك أواي، بدون رسوم توصيل وبدون طيار.
  const settleCashAtCounter = async () => {
    if (!selected || !supabase) return
    if (selected.order_type !== 'delivery') { setError('الأوردر ده مش دليفري.'); return }
    if (!await askConfirm('تسجيل سداد نقدي للأوردر بدون رسوم توصيل؟ الفلوس هتدخل الدرج.')) return
    setBusy(true); setError('')
    const device = await currentDevice()
    const result = await supabase.rpc('settle_delivery_cash_at_counter', { p_order_id: selected.id, p_device_id: device.deviceId })
    setBusy(false)
    if (result.error) { setError(describeDbError(result.error, 'تعذر السداد النقدي')); return }
    await loadOrders(true)
  }
  return <section className="kind-page">
    <section className="panel orders-panel kind-orders-list">
      <div className="orders-heading"><div><h2>فواتير {kind}</h2></div><div className="orders-heading-tools"><span className="pos-last-updated">آخر تحديث: {timeLabel(lastUpdated)}</span><button type="button" className="pos-refresh-btn" onClick={() => void loadOrders()} disabled={loading}><RefreshCw size={15}/> تحديث</button><div className="filters orders-status-filter">
          {kind === 'دليفري' && <button type="button" className="pos-refresh-btn" disabled={!selected || selected.order_type !== 'delivery' || selected.status === 'paid' || selected.status === 'cancelled' || !canOpen('orders.pay')} title="العميل خد الأوردر بنفسه: سداد نقدي بدون رسوم توصيل" onClick={() => void settleCashAtCounter()}>سداد نقدي</button>}
          <label className="orders-filter-field">كاشير التسوية<select value={cashierFilter} onChange={e=>setCashierFilter(e.target.value)} title="كاشير التسوية"><option>الكل</option>{Object.entries(cashierNames).map(([id,name])=><option key={id} value={name||'—'}>{name||'—'}</option>)}</select></label>
          <label className="orders-filter-field">طريقة الدفع<select value={methodFilter} onChange={e=>setMethodFilter(e.target.value)} title="طريقة الدفع"><option>الكل</option>{methodChoices.map(method=><option key={method} value={method}>{method}</option>)}</select></label>
          <label className="orders-filter-field">الخصم<select value={discountFilter} onChange={e=>setDiscountFilter(e.target.value)} title="الخصم"><option>الكل</option><option>فيها خصم</option><option>من غير خصم</option></select></label>
          <label className="orders-filter-field">الحالة<select value={filter} onChange={e=>setFilter(e.target.value)}><option>الكل</option><option>مفتوحة</option><option>مقفولة</option>{kind === 'دليفري' && <option>تم التسليم للطيار</option>}</select></label>
        </div></div></div>
      {/* رسالة واحدة للتحميل الفاشل مع زرار المحاولة، ورسالة تانية لأخطاء الإجراءات بس. */}
      {loadFailed && <p className="form-error">تعذر تحميل الفواتير. <button type="button" className="pos-refresh-btn" onClick={() => void loadOrders()}>إعادة المحاولة</button></p>}
      <div className="orders-table-wrap" ref={listRef} onScroll={loadMoreRows}><table className="orders-table"><thead><tr>{(kind === 'دليفري'
          ? ['التاريخ','رقم الفاتورة','رقم الطلب','وقت الطلب','العميل','الطيار','وقت التسليم للطيار','كاشير التسوية','جهاز التسوية','القيمة المطلوبة','المدفوع','الباقي','الحالة']
          : ['التاريخ','رقم الفاتورة','رقم الطلب','وقت الطلب','العميل','كاشير التسوية','جهاز التسوية','القيمة المطلوبة','المدفوع','الباقي','الحالة']
        ).map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
        {visibleOrders.map(o=><OrderTableRow key={o.id} order={o} selected={selected?.id===o.id} isDelivery={kind==='دليفري'} showCourier={kind==='دليفري'} driverName={o.delivery_driver_id ? driverNameById[o.delivery_driver_id] || '' : ''} cashierName={cashierById[o.settled_by_user_id || ''] || ''} deviceName={o.closed_by_device_id ? nameOfDevice(o.closed_by_device_id) : ''} onSelect={setSelectedId} />)}
      </tbody></table>{hiddenCount>0 && <div className="orders-load-more"><span>بيتم عرض {visibleOrders.length} من {filtered.length} فاتورة — الباقي بينزل لوحده وانت بتنزل</span></div>}{loading && <div className="empty-order-items">جارٍ تحميل الفواتير...</div>}{!loading && !loadFailed && !filtered.length && <div className="empty-order-items">لا توجد فواتير مسجلة</div>}</div>
    </section>
    <div className="kind-order-bottom">{selected ? (<>
      <section className="panel kind-detail-panel">
        <div className="kind-customer"><span><UserRound/> {selected.customer_name || 'عميل نقدي'}</span><span><Phone/> {selected.customer_phone || '—'}</span><span><MapPin/> {selected.customer_address || 'استلام من الفرع'}</span></div>
        <div className="kind-items-scroll">
          <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
          {items.map(item=><div className="item-row" key={item.id}><span>{item.product_name}{item.variant_name ? ' - ' + item.variant_name : ''}</span><span>{item.quantity}</span><span>{money(Number(item.unit_price))}</span><span>{money(Number(item.line_total))}</span></div>)}
          {!items.length && <div className="empty-order-items">لا توجد أصناف في الفاتورة</div>}
        </div>
        <div className="totals"><div><small>قيمة الأصناف</small><b>{money(items.reduce((s,i)=>s+Number(i.line_total),0))}</b></div>{Number(selected.delivery_fee||0)>0 && <div><small>التوصيل</small><b>{money(Number(selected.delivery_fee))}</b></div>}<div><small>الخصم</small><b>{money(Number(selected.discount))}</b></div><div><small>الخدمة</small><b>{money(Number(selected.service_amount))}</b></div><div><small>الضريبة</small><b>{money(Number(selected.tax_amount))}</b></div><div className="grand-total"><small>إجمالي الفاتورة</small><b>{money(Number(selected.total))} ج.م</b></div></div>
      </section>
      <section className="panel kind-payment-panel">
        <div className="kind-payment-amount"><small>إجمالي المطلوب</small><b>{money(Number(selected.total))} <small>ج.م</small></b></div>
        <div className="kind-payment-stats"><div><small>المدفوع</small><b>{money(Number(selected.paid_amount))} ج.م</b></div><div><small>المتبقي</small><b className="remaining-amount">{money(remaining)} ج.م</b></div></div>
        <div className="kind-payment-actions">
          <button className="kind-action-square primary-square" disabled={selected.status==='paid' || selected.status==='cancelled' || (remaining<=0 && !canMarkDriverReceived) || busy || (remaining<=0 ? !canOpen('orders.receive_driver') : !canOpen('orders.pay'))} onClick={()=>void collect()}><CreditCard/><span>{busy ? 'جارٍ التحصيل...' : remaining<=0 ? 'استلام الطيار' : 'تحصيل المتبقي'}</span></button>
          <button className="kind-action-square" disabled={selected.status==='cancelled' || busy || !canOpen('orders.discount')} onClick={()=>{setDiscountValue('');setDiscountKind('amount');setDiscountPaymentMethod('cash');setCashReceived('');setError('');setDiscountDialogOpen(true)}}><Percent/><span>خصم الفاتورة</span></button>
          <button className="kind-action-square" disabled={selected.status==='cancelled' || !canOpen('orders.edit')} onClick={()=>onAddItems(selected.id,kind)}><Plus/><span>إضافة أصناف</span></button>{kind === 'دليفري' ? <button className="kind-action-square" disabled={selected.status==='paid' || selected.status==='cancelled' || !selected.delivery_driver_id || busy || !canOpen('orders.assign_driver')} onClick={()=>{ setReassignError(''); setHandoverMode('switch'); setReassignOpen(true) }}><ArrowLeftRight/><span>تبديل الطيار</span></button> : null}
          {kind === 'دليفري' ? <button className="kind-action-square primary-square" disabled={selected.status==='paid' || selected.status==='cancelled' || selected.delivery_driver_received || busy || !canOpen('orders.assign_driver')} title={selected.delivery_driver_received ? 'الأوردر اتسلّم لطيار بالفعل — استخدم تبديل الطيار' : undefined} onClick={()=>{ setReassignError(''); setHandoverMode('deliver'); setHandoverFee(String(Number(selected.delivery_fee || 0))); setHandoverDiscount(String(Number(selected.discount || 0))); setReassignOpen(true) }}><Bike/><span>تسليم الأوردر للطيار</span></button> : null}
          <button className="kind-action-square" hidden={kind === 'دليفري'} disabled={selected.status==='paid' || selected.status==='cancelled' || busy || !canOpen('orders.transfer')} onClick={()=>void openLinesDialog('transfer')}><ArrowLeftRight/><span>نقل أصناف</span></button><button className="kind-action-square" disabled={selected.status==='paid' || selected.status==='cancelled' || Number(selected.paid_amount)>0 || busy || !canOpen('orders.edit')} onClick={()=>void openLinesDialog('delete')}><Trash2/><span>حذف أصناف</span></button>
          <button className="kind-action-square" disabled={!canOpen('orders.print')} onClick={()=>void printSelectedReceipt()}><Printer/><span>طباعة الفاتورة</span></button>
          <button className="kind-action-square danger-square" disabled={selected.status==='paid' || selected.status==='cancelled' || busy || !canOpen('orders.cancel')} onClick={()=>{setCancelReason('');setCancelPrepared(false);setError('');setCancelItems([]);setCancelDialogOpen(true);void loadCancelItems(selected.id)}}><Trash2/><span>إلغاء الأوردر</span></button>
        </div>
      </section>
    </>) : (<><section className="panel kind-detail-panel"><div className="empty-order-items">{loading ? 'جارٍ تحميل بيانات الفاتورة...' : 'مفيش فاتورة لعرضها'}</div></section><section className="panel kind-payment-panel"><div className="empty-order-items">اختار فاتورة من القائمة لعرض تفاصيلها</div></section></>)}</div>
    {cancelDialogOpen && selected && <CancelOrderDialog invoiceLabel={'فاتورة SH' + selected.invoice_number} items={cancelItems} driverReceived={Boolean(selected.delivery_driver_received)} busy={busy} error={errorState} onClose={()=>setCancelDialogOpen(false)} onConfirm={(prepared, reason) => void requestCancel(prepared, reason)} />}
    {linesMode && selected && <OrderLinesDialog mode={linesMode} invoiceLabel={'فاتورة SH' + selected.invoice_number} items={linesItems} destinations={linesMode === 'transfer' ? linesDestinations() : []} busy={busy} error={linesError} onClose={()=>{setLinesMode(null);setLinesItems([]);setLinesError('')}} onConfirm={(rows, destinationId) => void runLinesAction(rows, destinationId)} onRefresh={() => loadLinesDialog(selected.id)} />}
    {discountDialogOpen && selected && <div className="pos-dialog-backdrop" role="presentation"><section className="pos-action-dialog hall-payment-dialog discount-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="kind-discount-dialog-title">
      <h2 id="kind-discount-dialog-title">الخصم والسداد</h2>
      <p className="payment-dialog-invoice">فاتورة SH{selected.invoice_number}</p>
      <div className="discount-kind-options">
        <button type="button" className={discountKind==='percent'?'selected':''} onClick={()=>setDiscountKind('percent')} disabled={busy}>نسبة مئوية %</button>
        <button type="button" className={discountKind==='amount'?'selected':''} onClick={()=>setDiscountKind('amount')} disabled={busy}>مبلغ ثابت</button>
      </div>
      <label className="discount-value-field">قيمة الخصم<input type="text" inputMode="decimal" value={discountValue} onChange={e=>setDiscountValue(normalizeAmountInput(e.target.value))} placeholder={discountKind==='percent'?'مثال: 10':'مثال: 50'} disabled={busy || selected.delivery_driver_received}/></label>
      {kindDiscountExisting > 0 && <div className="pos-dialog-change"><span>خصم مسجل على الفاتورة</span><b>{money(kindDiscountExisting)} ج.م</b></div>}
      <div className="pos-dialog-change"><span>إجمالي الخصم بعد الإضافة</span><b>{money(kindDiscountTotal)} ج.م</b></div>
      <div className="hall-payment-methods">
        <button type="button" className={discountPaymentMethod==='cash'?'selected':''} onClick={()=>setDiscountPaymentMethod('cash')} disabled={busy}><Banknote/><b>نقدي</b></button>
        <button type="button" className={discountPaymentMethod==='card'?'selected':''} onClick={()=>setDiscountPaymentMethod('card')} disabled={busy}><CreditCard/><b>فيزا</b></button>
        <button type="button" className={discountPaymentMethod==='wallet'?'selected':''} onClick={()=>setDiscountPaymentMethod('wallet')} disabled={busy}><Smartphone/><b>محفظة إلكترونية</b></button>
        <button type="button" className={discountPaymentMethod==='instapay'?'selected':''} onClick={()=>setDiscountPaymentMethod('instapay')} disabled={busy}><Zap/><b>انستا باي</b></button>
        <button type="button" className={discountPaymentMethod==='bank_transfer'?'selected':''} onClick={()=>setDiscountPaymentMethod('bank_transfer')} disabled={busy}><Landmark/><b>تحويل بنكي</b></button>
      </div>
      <div className="hall-payment-fields">
        <label>المبلغ المطلوب سداده<input value={kindDue.toFixed(2)} readOnly/></label>
        <label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(normalizeAmountInput(e.target.value))} placeholder="اتركه فارغًا للسداد بالضبط" disabled={busy}/></label>
      </div>
      <div className={cashReceived.trim() !== '' && kindChange < 0 ? 'hall-payment-balance negative' : 'hall-payment-balance'}><span>الباقي / الزيادة</span><b>{money(cashReceived.trim()===''?0:kindChange)} ج.م</b></div>
      {errorState && <p className="form-error">{errorState}</p>}
      <div className="pos-dialog-actions">
        <button onClick={()=>setDiscountDialogOpen(false)} disabled={busy}>إلغاء</button>
        <button className="primary-btn" disabled={busy || !canOpen('orders.discount') || !discountValue.trim()} onClick={() => void confirmKindDiscount()}>تأكيد الخصم والسداد</button>
      </div>
    </section></div>}
    {reassignOpen && selected && <div className="pos-dialog-backdrop" role="presentation"><section className="pos-action-dialog" role="dialog" aria-label="تغيير الطيار">
      <h2>{handoverMode === 'switch' ? 'تبديل الطيار' : 'تسليم الأوردر للطيار'}</h2>
      <p className="delivery-reassign-note">الأوردر {selected.invoice_number ? 'SH' + selected.invoice_number : ''} — {selected.customer_name || 'بدون اسم'}. رسوم التوصيل بتتضاف على الأوردر دلوقتي، ووقت التسليم بيتسجل. لو الأوردر كان مع طيار تاني، الفلوس والعمولة بتمشي معاه للطيار الجديد.</p>
      {handoverMode === 'deliver' && <div className="devices-field"><label>رسوم التوصيل</label><input type="text" inputMode="decimal" value={handoverFee} onChange={e => setHandoverFee(normalizeAmountInput(e.target.value))} placeholder="0" /></div>}
      {handoverMode === 'deliver' && <div className="devices-field"><label>خصم على الأوردر (مش على الطيار)</label><input type="text" inputMode="decimal" value={handoverDiscount} onChange={e => setHandoverDiscount(normalizeAmountInput(e.target.value))} placeholder="0" /></div>}
      {handoverMode === 'deliver' && <p className="delivery-reassign-note">الخصم بيقلّل اللي بيدفعه العميل واللي بيسلّمه الطيار، وعمولة الطيار زي ما هي. لو عايز تلغي خصم قديم، خلّي الخانة صفر.</p>}
      {reassignError && <p className="form-error">{reassignError}</p>}
      <div className="delivery-reassign-choices">{deliveryDrivers.map(driver => <button key={driver.id} type="button" className={selected.delivery_driver_id === driver.id ? 'active' : ''} disabled={Boolean(reassignBusy)} onClick={() => void handOverToCourier(driver.id)}>{driver.name}{selected.delivery_driver_id === driver.id ? ' (الحالي)' : ''}{reassignBusy === driver.id ? ' ...' : ''}</button>)}</div>
      {!deliveryDrivers.length && <p className="form-error">مفيش طيارين متسجلين في الفرع ده.</p>}
      <div className="pos-dialog-actions"><button type="button" onClick={() => setReassignOpen(false)}>إلغاء</button></div>
    </section></div>}
    {paymentDialogOpen && selected && <div className="pos-dialog-backdrop" role="presentation"><section className="pos-action-dialog hall-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="kind-cash-dialog-title"><h2 id="kind-cash-dialog-title">سداد الأوردر</h2><p className="payment-dialog-invoice">فاتورة SH{selected.invoice_number}</p>{kind === 'دليفري' && <label className="delivery-driver-select">اسم الطيار المسؤول عن التوصيل<select value={selectedDriverId} onChange={e=>setSelectedDriverId(e.target.value)} disabled={busy || selected.delivery_driver_received || !canOpen('orders.assign_driver')}><option value="">اختار الطيار</option>{deliveryDrivers.map(driver=><option key={driver.id} value={driver.id}>{driver.name}{driver.employee_type==='external_driver' ? ' (خارجي)' : ''}</option>)}</select></label>}{kind === 'دليفري' && <label className="delivery-fee-field">رسوم التوصيل (ج.م)<input type="text" inputMode="decimal" value={deliveryFeeValue} onChange={e=>setDeliveryFeeValue(normalizeAmountInput(e.target.value))} placeholder="0" disabled={busy || selected.delivery_driver_received}/><small>اكتبها بنفسك: 0 أو 30 أو 50 أو أي رقم. بتتضاف على إجمالي الأوردر وبتتسجل عليه.</small></label>}{kind === 'دليفري' && <label className="delivery-driver-unpaid"><input type="checkbox" checked={driverReceivedUnpaid} onChange={e=>setDriverReceivedUnpaid(e.target.checked)} disabled={busy || selected.delivery_driver_received || !canOpen('orders.receive_driver')}/><span>الطيار استلم الأوردر للتوصيل</span></label>}<div className="hall-payment-methods"><button type="button" className={paymentMethod==='cash'?'selected':''} onClick={()=>setPaymentMethod('cash')} disabled={busy}><Banknote/><b>نقدي</b></button><button type="button" className={paymentMethod==='card'?'selected':''} onClick={()=>setPaymentMethod('card')} disabled={busy}><CreditCard/><b>فيزا</b></button><button type="button" className={paymentMethod==='wallet'?'selected':''} onClick={()=>setPaymentMethod('wallet')} disabled={busy}><Smartphone/><b>محفظة إلكترونية</b></button><button type="button" className={paymentMethod==='instapay'?'selected':''} onClick={()=>setPaymentMethod('instapay')} disabled={busy}><Zap/><b>انستا باي</b></button><button type="button" className={paymentMethod==='bank_transfer'?'selected':''} onClick={()=>setPaymentMethod('bank_transfer')} disabled={busy}><Landmark/><b>تحويل بنكي</b></button></div>{kind === 'دليفري' && driverReceivedUnpaid && <><div className="discount-kind-options"><button type="button" className={driverDiscountKind==='percent'?'selected':''} onClick={()=>setDriverDiscountKind('percent')} disabled={busy}>نسبة مئوية %</button><button type="button" className={driverDiscountKind==='amount'?'selected':''} onClick={()=>setDriverDiscountKind('amount')} disabled={busy}>مبلغ ثابت</button></div><label className="discount-value-field">خصم عند تسليم الطيار<input type="text" inputMode="decimal" value={driverDiscountValue} onChange={e=>setDriverDiscountValue(normalizeAmountInput(e.target.value))} placeholder={driverDiscountKind==='percent'?'مثال: 10':'مثال: 50'} disabled={busy}/></label><div className="pos-dialog-change"><span>الخصم المحسوب</span><b>{money(driverDiscountAmount)} ج.م</b></div></> }<div className="hall-payment-fields"><label>المبلغ المطلوب سداده<input value={handoffDue.toFixed(2)} readOnly/></label><label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(normalizeAmountInput(e.target.value))} placeholder="اتركه فارغًا للسداد بالضبط" disabled={busy}/></label></div><div className={cashReceived.trim()!=='' && Number(cashReceived)-handoffDue<0?'hall-payment-balance negative':'hall-payment-balance'}><span>الباقي / الزيادة</span><b>{money(cashReceived.trim()===''?0:Number(cashReceived)-handoffDue)} ج.م</b></div>{errorState && <p className="form-error">{errorState}</p>}<div className="pos-dialog-actions"><button onClick={()=>setPaymentDialogOpen(false)} disabled={busy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmCollect()} disabled={busy || (!driverReceivedUnpaid && !canOpen('orders.pay')) || (handoffDue<=0 && !(kind==='دليفري' && driverReceivedUnpaid)) || (cashReceived.trim()!=='' && (!Number.isFinite(Number(cashReceived)) || Number(cashReceived)<handoffDue))}>{kind === 'دليفري' && driverReceivedUnpaid ? 'تأكيد تسليم الأوردر للطيار' : 'تأكيد السداد'}</button></div></section></div>}
  </section>
}
