import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search, Clock3, RefreshCw, ClipboardList, LayoutGrid, ReceiptText, Printer, CreditCard, Banknote, Smartphone, Trash2, Merge, ArrowLeftRight, Zap, Landmark, UserRound, ChevronDown, Filter, CalendarDays } from 'lucide-react'
import type { PosSection } from '../App'
import DeliveryPage from './DeliveryPage'
import TakeawayPage from './TakeawayPage'
import { supabase } from '../lib/supabase'
import { loadCashierNames } from '../lib/cashierNames'
import { deviceNameMap, nameForDevice } from '../lib/deviceNames'
import { syncNow } from '../lib/branchSync'
import { canUsePosTab } from '../lib/posTabs'
import { printModernReceiptInBackground } from './receiptPrinter'
import { MakerContactDialog } from '../components/MakerContact'
import { LiveClock } from '../components/LiveClock'
import ConnectionStatus from '../components/ConnectionStatus'
import { CancelOrderDialog, OrderLinesDialog, cancelOrderNow, deleteOrderLines, transferOrderLines, type ActionLine, type Destination, type QueuedLine } from '../lib/orderActions'
import { describeDbError } from '../lib/dbErrors'
import { askConfirm } from '../lib/dialogs'
import { normalizeAmountInput } from '../lib/numbers'
import TableOrderPanel from '../components/TableOrderPanel'
import { decideTableOrder, releaseTableOrder, startTableOrderPoll, type TableOrder } from '../lib/tableOrders'
import { acceptTableOrderDirect } from '../lib/tableOrderAccept'
import { tableOrderNotice } from '../lib/tableOrderNotice'
import { currentDevice, devicesForChannel, hallsForDevice, listDeviceChannels, listHallAssignments, routeForDevice, tablesForDevice, type ChannelAssignment, type HallAssignment } from '../lib/deviceHalls'
import { claimDeviceMenuOrder, dropDeviceMenuOrder, queueMenuOrder, recordDeviceMenuDecision, relayMenuDecisionNow, startDeviceMenuInboxPoll } from '../lib/menuOrderInbox'
import { noteMenuOrderArrived } from '../lib/orderAlertWatcher'
import { dropDeviceOrder, handOffTableOrder, recordDeviceDecision, startDeviceInboxPoll } from '../lib/tableOrderInbox'
import MenuOrderPanel from '../components/MenuOrderPanel'
import { decideMenuOrder, releaseMenuOrder, startMenuOrderPoll, type MenuOrder } from '../lib/menuOrders'
import { acceptMenuOrderDirect } from '../lib/menuOrderAccept'
import { isMainDevice } from '../lib/deviceRole'
import { useShopScreens } from '../lib/shopScreens'
import logoUrl from '../assets/egsoft-logo.png'
import {
  closeWifiForOrder,
  formatWifiElapsed,
  formatWifiClock,
  recalcWifiLinesForOrder,
  wifiElapsedMinutesOf,
  wifiSessionActive,
  type WifiChargingMode,
  type WifiSession,
  type WifiTier
} from '../lib/wifiSlices'

type Props = {
  section: PosSection
  onSectionChange: (section: PosSection) => void
  onNewOrder: (tableId?: string, existingOrderId?: string, orderType?: 'صالة'|'تيك أواي'|'دليفري') => void
  onBackToAdmin: () => void
  onOpenInventory: () => void
  canOpen: (permission: string) => boolean
}

type DiningTableCard = { id: string; number: number; hallId: string; hallName: string; name: string | null; seats: number; occupied: boolean; amount: number; guests: number }
type PosWifiSession = WifiSession & { charged_amount:number }
type PosWifiTier = WifiTier

type PosOrder = { id:string; created_by?:string; settled_by?:string; closed_device?:string; delivery_driver_received?:boolean; wifi_amount:number; invoice:number; order:number; type:string; time:string; created_at:string; total:number; paid:number; discount:number; subtotal:number; delivery_fee:number; service_amount:number; tax_amount:number; service_enabled:boolean; service_rate:number; tax_enabled:boolean; tax_rate:number; status:string; table_id:string|null; customer_name:string|null; printed_at:string|null; cancel_requested_at:string|null; }
type PosOrderItem = { id:string; product_name:string; quantity:number; unit_price:number; line_total:number; product_id?:string|null; variant_id?:string|null; variant_name?:string|null; printer_id?:string|null; service_rate?:number; service_amount?:number; tax_rate?:number; tax_amount?:number; notes?:string|null; kds_status?:string|null; wifi_session_id?:string|null; wifi_slice_index?:number|null }


const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// مقارنة بسيطة قبل أي setState: لو الاستعلام رجع نفس البيانات مش بنعمل إعادة رسم للصفحة كلها.
// صفحة القايمة التاريخية في تاب الكل. الأوردرات المفتوحة مش داخلة تحت أي حد.
const HISTORY_PAGE_SIZE = 300
// عدد السطور اللي بتترسم مرة واحدة في القوايم الطويلة؛ الباقي بيظهر بزر «عرض المزيد».
const ROWS_PAGE_SIZE = 50
const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(value => b.has(value))
// التاريخ الفاضي أو غير الصالح معناه مفيش حد للمدة، مش خطأ يوقف التحميل أو التصدير.
const isoBound = (value: string, edge: 'start' | 'end') => {
  if (!value) return null
  const parsed = new Date(value + (edge === 'start' ? 'T00:00:00' : 'T23:59:59.999'))
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}
const timeLabel = (value: number | null) => value ? new Date(value).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'

// سطر الفاتورة في تاب الكل: مكوّن مستقل ومحفوظ، فالسطر اللي بياناته ماتغيرتش مابيتعادش رسمه مع أي تحديث.
const AllInvoiceRow = memo(function AllInvoiceRow({ order, selected, tableLabel, paymentLabel, settledName, deviceNameFor, onSelect }: {
  order: PosOrder; selected: boolean; tableLabel: string; paymentLabel: string; settledName: string; deviceNameFor: (id: string) => string; onSelect: (invoice: string) => void
}) {
  return <tr className={selected ? 'selected-order-row' : ''} onClick={() => onSelect(String(order.invoice))}>
    <td>{new Date(order.created_at).toLocaleDateString('en-CA')}</td>
    <td>{'SH' + order.invoice}</td>
    <td>{order.order}</td>
    <td>{order.type}</td>
    <td>{tableLabel}</td>
    <td>{paymentLabel}</td>
    <td>{settledName || '—'}</td>
    <td>{order.closed_device ? deviceNameFor(order.closed_device) : '—'}</td>
    <td>{order.time}</td>
    <td className={order.status === 'ملغية' ? 'cancelled-amount' : ''}>{order.status === 'ملغية' ? '−' + money(order.total) : money(order.total)}</td>
    <td>{money(order.discount)}</td>
    <td>{money(order.paid)}</td>
    <td>{money(Math.max(0, order.total - order.paid))}</td>
    <td><span className={order.status === 'مفتوحة' ? 'invoice-open' : 'invoice-closed'}>{order.status}</span></td>
  </tr>
})

type PaymentMethod = 'cash' | 'card' | 'wallet' | 'instapay' | 'bank_transfer'
const paymentMethodLabels: Record<PaymentMethod, string> = { cash: 'نقدي', card: 'فيزا', wallet: 'محفظة إلكترونية', instapay: 'انستا باي', bank_transfer: 'تحويل بنكي' }

export default function PosPage({ section, onSectionChange, onNewOrder, onBackToAdmin, onOpenInventory, canOpen }: Props) {
  // المخزن لو مقفول من إعدادات المحل، مدخله مابيبانش من الكاشير.
  const screens = useShopScreens()
  const [diningTables, setDiningTables] = useState<DiningTableCard[]>([])
  const [selectedTable, setSelectedTable] = useState('')
  const [diningLoading, setDiningLoading] = useState(false)
  const [diningError, setDiningError] = useState('')
  const [selectedInvoice, setSelectedInvoice] = useState('')
  const [orders, setOrders] = useState<PosOrder[]>([])
  // اسم كاشير التسوية: حساب البرنامج اللي حصّل الفاتورة وقفلها (settled_by_user_id)،
  // وده ممكن يكون غير اللي أنشأ الأوردر. الجهاز اللي قفلها هو closed_by_device_id.
  const [cashierNames, setCashierNames] = useState<Record<string, string>>({})
  // اسم الجهاز اللي بيكتبه صاحب المحل، بدل ما عمود «الجهاز اللي سدّد» يوري معرّف الجهاز.
  const [deviceNames, setDeviceNames] = useState<Map<string, string>>(new Map())
  const [wifiSessions, setWifiSessions] = useState<PosWifiSession[]>([])
  const [wifiTiers, setWifiTiers] = useState<PosWifiTier[]>([])
  const [wifiChargingMode, setWifiChargingMode] = useState<WifiChargingMode>('paid')
  const [wifiNow, setWifiNow] = useState(Date.now())
  const [hallItems, setHallItems] = useState<PosOrderItem[]>([])
  const [allItems, setAllItems] = useState<PosOrderItem[]>([])
  const [selectedAllItemId, setSelectedAllItemId] = useState('')
  const [selectedHallItemId, setSelectedHallItemId] = useState('')
  const [hallBusy, setHallBusy] = useState(false)
  const [hallActionError, setHallActionErrorState] = useState('')
  const setHallActionError = (message: string) => {
    setHallActionErrorState(message)
    if (message) window.dispatchEvent(new CustomEvent('egsoft:app-error', { detail: message }))
  }
  const [orderTypeFilter, setOrderTypeFilter] = useState('الكل')
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [cashDialogOpen, setCashDialogOpen] = useState(false)
  const [paymentOrderId, setPaymentOrderId] = useState('')
  const [allPaymentSummary, setAllPaymentSummary] = useState('غير مسدد')
  const [paymentMethodsByOrder, setPaymentMethodsByOrder] = useState<Record<string,string>>({})
  const [paymentMethodLabelsByOrder, setPaymentMethodLabelsByOrder] = useState<Record<string,string>>({})
  const [hallPaymentMethod, setHallPaymentMethod] = useState<PaymentMethod>('cash')
  const [cashReceived, setCashReceived] = useState('')
  const [cashDue, setCashDue] = useState(0)
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null)
  // اسم المطعم والفرع بيتقروا من قاعدة البيانات، مش مكتوبين في الكود.
  const [restaurantName, setRestaurantName] = useState('')
  const [branchName, setBranchName] = useState('')
  // null = لسه مابنعرفش. الفشل مايتحولش لـ«مقفولة» أبدًا.
  const [shiftOpen, setShiftOpen] = useState<boolean | null>(null)
  // لما عدد الأوردرات المقفولة يعدي الصفحة، بنقول للمستخدم بدل ما نخبي أوردرات من غير ما يعرف.
  const [historyTruncated, setHistoryTruncated] = useState(false)
  // رسالة واحدة لأي فشل في التحميل، بدل ما الشاشة تفضل كاتبة «جارٍ التحميل» للأبد.
  const [loadError, setLoadError] = useState('')
  const [exportBusy, setExportBusy] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const lastLoadErrorRef = useRef('')
  // كام سطر من قايمة الكل مرسوم دلوقتي. القايمة الطويلة بترسم أول 60 بس والباقي بزر.
  const [allVisibleRows, setAllVisibleRows] = useState(ROWS_PAGE_SIZE)
  const allListRef = useRef<HTMLDivElement | null>(null)
  const [dayMissing, setDayMissing] = useState(false)
  // فلاتر تاب الكل: النوع، اليوزر، طريقة الدفع، الخصم، والحالة. مفيش فلتر تاريخ:
  // القايمة هي يوم التشغيل المفتوح، وبعد إقفال اليوم تبقى فاضية.
  const [cashierFilter, setCashierFilter] = useState('الكل')
  const [methodFilter, setMethodFilter] = useState('الكل')
  const [discountFilter, setDiscountFilter] = useState('الكل')
  const [statusFilter, setStatusFilter] = useState('الكل')
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false)
  // الأوردر اللي نافذة الخصم/النقل/الدمج مفتوحة عليه (صالة أو تاب الكل).
  const [dialogOrderId, setDialogOrderId] = useState('')
  const [discountValue, setDiscountValue] = useState('')
  const [discountKind, setDiscountKind] = useState<'amount'|'percent'>('amount')
  const [tablePickerMode, setTablePickerMode] = useState<'move'|'merge'|'transfer-items'|null>(null)
  // الأصناف المختارة اللي مستنية تختار لها طاولة (نقل أصناف من أوردر لطاولة تانية).
  const [pendingTransferRows, setPendingTransferRows] = useState<QueuedLine[]>([])
  const [targetTableId, setTargetTableId] = useState('')
  const [itemDialogMode, setItemDialogMode] = useState<'transfer'|'delete'|null>(null)
  const [itemDialogError, setItemDialogError] = useState('')
  const [itemDialogOrderId, setItemDialogOrderId] = useState('')
  const [itemDialogItems, setItemDialogItems] = useState<ActionLine[]>([])
  const [cancelItems, setCancelItems] = useState<ActionLine[]>([])
  const [makerOpen, setMakerOpen] = useState(false)
  const [ordersWithItems, setOrdersWithItems] = useState<Set<string>>(new Set())
  // ارتفاع الشريط السفلي بيتحفظ في المتصفح، فبيفضل زي ما ظبطه على أي شاشة وبعد إعادة التشغيل.
  const [bottomStripHeight, setBottomStripHeight] = useState(() => {
    const saved = Number(window.localStorage.getItem('egsoft.pos.bottomStrip'))
    return Number.isFinite(saved) && saved >= 210 ? saved : 250
  })
  const stripRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const clampStrip = (value: number) => {
    const container = stripRef.current?.parentElement
    const available = container ? container.getBoundingClientRect().height : 600
    const max = Math.max(220, available - 180)
    return Math.max(210, Math.min(value, max))
  }
  const startStripDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    dragRef.current = { startY: event.clientY, startHeight: bottomStripHeight }
    document.body.classList.add('pos-strip-dragging')
    const move = (moveEvent: PointerEvent) => {
      if (!dragRef.current) return
      const next = clampStrip(dragRef.current.startHeight + (dragRef.current.startY - moveEvent.clientY))
      setBottomStripHeight(next)
    }
    const up = () => {
      dragRef.current = null
      document.body.classList.remove('pos-strip-dragging')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setBottomStripHeight(current => { window.localStorage.setItem('egsoft.pos.bottomStrip', String(Math.round(current))); return current })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // طلبات الطاولات من QR: طلب واحد في المرة، والقرار قبل اللي بعده.
  const [tableOrder, setTableOrder] = useState<TableOrder | null>(null)
  const [tableOrderPending, setTableOrderPending] = useState(0)
  const [tableOrderBusy, setTableOrderBusy] = useState(false)
  const [tableOrderError, setTableOrderError] = useState('')
  const [tableOrderBlocked, setTableOrderBlocked] = useState('')
  const [tableOrderUnreachable, setTableOrderUnreachable] = useState(false)
  // الربط بحساب صاحب المطعم: الرئيسي بس بيسأل الموقع، ولو لسه مش مربوط دي حالة إعداد مش انقطاع.
  const [tableOrderLinked, setTableOrderLinked] = useState(true)
  // أوردر اتحفظ من طلب طاولة وقررنا نبلغ عنه للكاشير بعد ما النافذة تتقفل.
  const [tableOrderSaved, setTableOrderSaved] = useState('')
  // طلب اتحفظ محليًا والقرار ماوصلش للموقع: بنعيد القرار بس، من غير أوردر تاني.
  const tableOrderSavedRef = useRef<{ orderId: string; invoiceNumber: number } | null>(null)
  // الصالات على الأجهزة: الطلب بيظهر على الجهاز المسؤول عن صالة الطاولة بس.
  // الاختيار والجهاز بيتقروا من قاعدة البرنامج (اللي كل الأجهزة بتشترك فيها).
  const [deviceIdentity, setDeviceIdentity] = useState<{ deviceId: string; label: string } | null>(null)
  // الصالات المتعلمة على الجهاز ده: شاشة الصالات بتعرض طاولاتها بس.
  const [hallAccess, setHallAccess] = useState<HallAssignment[]>([])
  // الدليفري والتيك أواي على الأجهزة: الجهاز اللي عليه العلامة هو اللي بيستقبل النوع ده.
  const [channelAccess, setChannelAccess] = useState<ChannelAssignment[]>([])
  const channelAccessRef = useRef<ChannelAssignment[]>([])
  const diningTablesRef = useRef<DiningTableCard[]>([])
  diningTablesRef.current = diningTables
  const hallAssignmentsRef = useRef<HallAssignment[]>([])
  const deviceIdRef = useRef('')
  // طلبات المنيو (دليفري/تيك أواي) من كود QR: نفس الفكرة، بس الطلب مالوش طاولة
  // وفيه اسم ورقم وعنوان العميل، والكاشير بيحدد وقت الجاهزية مع القبول.
  const [menuOrder, setMenuOrder] = useState<MenuOrder | null>(null)
  const [menuOrderPending, setMenuOrderPending] = useState(0)
  const [menuOrderBusy, setMenuOrderBusy] = useState(false)
  const [menuOrderError, setMenuOrderError] = useState('')
  const [menuOrderBlocked, setMenuOrderBlocked] = useState('')
  const [menuOrderUnreachable, setMenuOrderUnreachable] = useState(false)
  const [menuOrderLinked, setMenuOrderLinked] = useState(true)
  const [menuOrderSaved, setMenuOrderSaved] = useState('')
  // طلب اتحفظ محليًا والقرار ماوصلش للموقع: بنعيد القرار بس، من غير أوردر تاني.
  const menuOrderSavedRef = useRef<{ orderId: string; invoiceNumber: number } | null>(null)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelTargetId, setCancelTargetId] = useState('')
  // طلب واحد بس في الهوا لكل مورد، وفشل قريب مايعملش محاولة جديدة على طول.
  const priceSnapshotRef = useRef(true)
  const ordersInFlightRef = useRef(false)
  const ordersFailedAtRef = useRef(0)
  const orderQueryRef = useRef({ section })
  orderQueryRef.current = { section }
  const diningInFlightRef = useRef(false)
  const loadDining = async () => {
    if (!supabase || diningInFlightRef.current) return
    diningInFlightRef.current = true
    try {
    setDiningLoading(true); setDiningError('')
    const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    if (branch.error || !branch.data?.id) { setDiningError(branch.error ? describeDbError(branch.error, 'تعذر تحميل بيانات الفرع.') : 'لم يتم إعداد فرع للمطعم بعد.'); setDiningLoading(false); return }
    const hallsResult = await supabase.from('dining_halls').select('id,name').eq('branch_id', branch.data.id).eq('is_active', true).order('sort_order').order('name')
    if (hallsResult.error) { setDiningError(describeDbError(hallsResult.error, 'تعذر تحميل الصالات.')); setDiningLoading(false); return }
    const halls = hallsResult.data || []
    if (!halls.length) { setDiningTables([]); setSelectedTable(''); setDiningLoading(false); return }
    const hallNames = new Map(halls.map(h => [h.id, h.name]))
    const tablesResult = await supabase.from('dining_tables').select('id,hall_id,table_number,table_name,seats').in('hall_id', halls.map(h => h.id)).eq('is_active', true).order('table_number')
    if (tablesResult.error) setDiningError(describeDbError(tablesResult.error, 'تعذر تحميل الطاولات.'))
    else {
      const hallOrder = new Map(halls.map((h, index) => [h.id, index]))
      const rows = (tablesResult.data || []).map(t => ({ id:t.id, hallId:t.hall_id, number:t.table_number, hallName:hallNames.get(t.hall_id) || '', name:t.table_name, seats:t.seats, occupied:false, amount:0, guests:0 })).sort((x, y) => (hallOrder.get(x.hallId) ?? 0) - (hallOrder.get(y.hallId) ?? 0) || x.number - y.number)
      setDiningTables(previous => sameData(previous, rows) ? previous : rows)
      // الطاولة المختارة تفضل مختارة بعد أي تحديث، طالما لسه موجودة.
      setSelectedTable(previous => rows.some(table => table.id === previous) ? previous : '')
    }
    // الصالات وأنواع الطلبات على الأجهزة: بتتقري مع الطاولات، فأي تعديل من جهاز
    // تاني بيبان بعد التحديث.
    const [assignments, channels] = await Promise.all([listHallAssignments(), listDeviceChannels()])
    hallAssignmentsRef.current = assignments
    setHallAccess(assignments)
    channelAccessRef.current = channels
    setChannelAccess(channels)
    } catch (error) {
      // أي خطأ غير متوقع لازم يظهر على الشاشة، ومش يسيب "جارٍ تحميل الطاولات" شغالة للأبد.
      setDiningError('تعذر تحميل الطاولات، جرب تحديث الشاشة.')
    } finally {
      setDiningLoading(false)
      diningInFlightRef.current = false
    }
  }
  // نفس الرسالة ما تتكررش كل 4 ثواني؛ بنطلعها أول مرة بس.
  const reportLoadError = (message: string) => {
    if (lastLoadErrorRef.current === message) return
    lastLoadErrorRef.current = message
    setLoadError(message)
  }
  // بصمة سريعة لشاشة الصالات: الأوردرات المفتوحة في يوم التشغيل، من غير التحميل الكامل.
  // الشاشة بتسأل البصمة دي كل ثانية، والتحميل الكامل بيحصل بس لما البصمة تتغيّر، فالأوردر
  // اللي بيتعمل على جهاز تاني بيظهر هنا في حدود ثانية من غير ما نضرب القاعدة بتحميل كل ثانية.
  const openDayIdRef = useRef('')
  const openOrdersStampRef = useRef<string | null>(null)
  const readOpenOrdersStamp = async (dayId: string): Promise<string | null> => {
    if (!supabase) return null
    try {
      const result = await supabase.from('orders').select('id,table_id,total,paid_amount,printed_at').eq('business_day_id', dayId).eq('status', 'open')
      if (result.error) return null
      const rows = (result.data || []) as { id: string; table_id: string | null; total: number; paid_amount: number; printed_at: string | null }[]
      return rows.map(row => [row.id, row.table_id || '', Number(row.total || 0).toFixed(2), Number(row.paid_amount || 0).toFixed(2), row.printed_at || ''].join('|')).sort().join(';')
    } catch { return null }
  }

  const loadOrders = async (options?: { heal?: boolean; force?: boolean }) => {
    if (!supabase) return
    if (ordersInFlightRef.current) return
    // زرار «إعادة المحاولة» بيعدّي المهلة، فمايبقاش فيه ضغطة من غير أي نتيجة.
    if (!options?.force && Date.now() - ordersFailedAtRef.current < 4000) return
    ordersInFlightRef.current = true
    // لو الطلب علّق ومردش خالص، بنفك القفل بعد 20 ثانية عشان الشاشة ماتقفلش على التحديث للأبد.
    const releaseOrdersGuard = window.setTimeout(() => { ordersInFlightRef.current = false }, 20000)
    try {
    const heal = options?.heal === true
    const branch = await supabase.from('branches').select('id,name').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    // لو القراءة فشلت بنسيب اللي معروض زي ما هو، الشاشة مابتتفضاش عشان تحديث فاشل.
    if (branch.error || !branch.data?.id) {
      ordersFailedAtRef.current = Date.now()
      reportLoadError('تعذر تحميل بيانات الفرع، واللي معروض ممكن يكون قديم.')
      return
    }
    const branchLabel = String(branch.data.name || '')
    setBranchName(previous => previous === branchLabel ? previous : branchLabel)
    const openDay = await supabase.from('business_days').select('id').eq('branch_id', branch.data.id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    // تاب الكل بيقرا التاريخ، مش محتاج يوم تشغيل مفتوح، ففشل قراءة اليوم مايوقفش قايمته.
    const wantsHistory = orderQueryRef.current.section === 'all'
    // لو قراءة يوم التشغيل نفسها فشلت، مالناش نعلن «مفيش وردية».
    if (openDay.error) {
      setShiftOpen(previous => previous === null ? previous : null)
      reportLoadError('تعذر قراءة يوم التشغيل، واللي معروض ممكن يكون قديم.')
      if (!wantsHistory) { ordersFailedAtRef.current = Date.now(); return }
    } else {
      const dayIsOpen = Boolean(openDay.data?.id)
      setShiftOpen(previous => previous === dayIsOpen ? previous : dayIsOpen)
      setLoadError('')
    }
    // يوم التشغيل بتاع البصمة السريعة. يوم جديد = بصمة جديدة من الأول.
    const openDayId = String(openDay.data?.id || '')
    if (openDayId !== openDayIdRef.current) { openDayIdRef.current = openDayId; openOrdersStampRef.current = null }
    const wifiColumns = 'id,restaurant_id,branch_id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount,paused_at,paused_ms'
    const db2 = supabase
    const readWifiSessions = async (build: (columns: string) => any) => {
      const first = await build(priceSnapshotRef.current ? wifiColumns + ',price_snapshot' : wifiColumns)
      if (first.error && /price_snapshot/i.test(first.error.message || '')) {
        priceSnapshotRef.current = false
        return await build(wifiColumns)
      }
      return first
    }
    // الجلسة المتوقفة مؤقتًا لسه محتلة الطاولة، فبتتقري مع الشغالة في نفس القايمة.
    const activeWifi = await readWifiSessions(columns => db2.from('wifi_sessions').select(columns).eq('branch_id', branch.data!.id).in('status',['running','paused']))
    let wifiReadFailed = false
    if (activeWifi.error) { wifiReadFailed = true; ordersFailedAtRef.current = Date.now(); reportLoadError('تعذر تحديث جلسات الواي فاي، واللي معروض ممكن يكون قديم.') }
    else {
      const runningSessions = (activeWifi.data || []) as any[]
      const healedOff = new Set<string>()
      // الجلسة المتوقفة مؤقتًا بتتقفل عند لحظة الإيقاف، مش عند اللحظة اللي بنقفلها فيها.
      const stopSession = async (session: { id: string; status?: string; paused_at?: string | null }) => {
        const db = supabase
        if (!db) return
        const endedAt = session.status === 'paused' && session.paused_at ? session.paused_at : new Date().toISOString()
        const closed = await db.from('wifi_sessions').update({status:'stopped', ended_at:endedAt, charged_amount:0}).eq('id', session.id).eq('status', session.status || 'running')
        if (!closed.error) healedOff.add(session.id)
      }
      if (heal) for (const session of runningSessions) {
        // الأول بنثق في الأوردر اللي الجلسة مربوطة بيه: لو لسه مفتوح مفيش أي إصلاح مطلوب.
        const linked = session.order_id ? await supabase.from('orders').select('id,status').eq('id', session.order_id).maybeSingle() : null
        if (linked?.data?.status === 'open') continue
        if (linked?.data?.status === 'cancelled') { await stopSession(session); continue }
        // مفيش أوردر مربوط أو الأوردر بتاعها مش مفتوح: بندور على أحدث أوردر على نفس الطاولة في نفس يوم التشغيل.
        let tableQuery = supabase.from('orders').select('id,status').eq('table_id', session.table_id).order('created_at',{ascending:false}).limit(1)
        if (openDay.data?.id) tableQuery = tableQuery.eq('business_day_id', openDay.data.id)
        const latestOnTable = await tableQuery.maybeSingle()
        if (latestOnTable.data?.status === 'cancelled') { await stopSession(session); continue }
        let healedOrderId = latestOnTable.data?.status === 'open' ? latestOnTable.data.id : ''
        if (!healedOrderId) {
          const opened = await supabase.from('orders').insert({ restaurant_id: session.restaurant_id, branch_id: session.branch_id, business_day_id: openDay.data?.id || null, order_type:'dine_in', table_id: session.table_id, subtotal:0, discount:0, service_amount:0, tax_amount:0, wifi_amount:0, total:0, paid_amount:0, status:'open' }).select('id').single()
          healedOrderId = opened.data?.id || ''
        }
        if (healedOrderId && session.order_id !== healedOrderId) {
          await supabase.from('wifi_sessions').update({order_id: healedOrderId}).eq('id', session.id)
          session.order_id = healedOrderId
        }
      }
      const runningRows = ((activeWifi.data || []) as PosWifiSession[]).filter(session => !healedOff.has(session.id))
      setWifiSessions(previous => sameData(previous, runningRows) ? previous : runningRows)
    }
    const wifiOrderIds = new Set(((activeWifi.data || []) as PosWifiSession[]).map(session => session.order_id).filter(Boolean) as string[])
    // بنفضّل المطعم المفعّل لو فيه أكتر من صف.
    const restaurant = await supabase.from('restaurants').select('id,name').order('is_active', { ascending: false }).limit(1).maybeSingle()
    if (restaurant.data) {
      const restaurantLabel = String((restaurant.data as { name?: string | null }).name || '')
      setRestaurantName(previous => previous === restaurantLabel ? previous : restaurantLabel)
    }
    if (restaurant.data?.id) {
      const settings = await supabase.from('wifi_settings').select('id,charging_mode').eq('restaurant_id',restaurant.data.id).maybeSingle()
      if (settings.data?.id) {
        setWifiChargingMode(settings.data.charging_mode === 'free' ? 'free' : 'paid')
        const tiers = await supabase.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id',settings.data.id).order('sort_order')
        if (!tiers.error) {
          const tierRows = (tiers.data || []) as PosWifiTier[]
          setWifiTiers(previous => sameData(previous, tierRows) ? previous : tierRows)
        }
      }
    }
    // تاب الكل = أوردرات يوم التشغيل المفتوح، من أي جهاز ومن أي صالة.
    const dayList = orderQueryRef.current.section === 'all'
    if (!openDay.data?.id) {
      setDayMissing(true)
      if (dayList) { setOrders([]); setSelectedInvoice('') }
      return
    }
    setDayMissing(false)
    const orderColumns = 'id,invoice_number,order_number,order_type,created_at,created_by_user_id,settled_by_user_id,closed_by_device_id,subtotal,delivery_fee,wifi_amount,delivery_driver_received,service_amount,tax_amount,service_enabled,service_rate,tax_enabled,tax_rate,total,paid_amount,discount,status,table_id,customer_name,printed_at,cancel_requested_at'
    const db = supabase
    if (!db) return
    // الأوردرات المفتوحة بتتجاب كلها من غير أي حد أقصى، عشان مفيش أوردر مفتوح يختفي أبدًا.
    const openColumns = orderColumns
    const runOpenQuery = (columns: string) => db.from('orders').select(columns).eq('business_day_id', openDay.data!.id).eq('status','open').order('created_at',{ascending:false}).order('invoice_number',{ascending:false})
    // يوم التشغيل كله في قراءة واحدة. الدالة بتقرا بصلاحية المستخدم الداخل مش بصلاحية
    // الأوردر، عشان الكاشير اللي معاه صلاحية صالة بس يشوف التيك أواي والدليفري كمان.
    const runDayQuery = async (columns: string) => {
      const viaFunction = await db.rpc('pos_all_orders', { p_business_day_id: openDay.data!.id })
      if (!viaFunction.error) return { data: (viaFunction.data || []) as any[], error: null as any }
      // قاعدة قديمة من غير الدالة: بنقرا مباشر بنفس شرط يوم التشغيل.
      const direct = db.from('orders').select(columns).eq('business_day_id', openDay.data!.id)
      return await direct.order('created_at',{ascending:false}).order('invoice_number',{ascending:false})
    }
    let result: { data: any[] | null; error: any } = { data: null, error: null }
    if (dayList) {
      result = await runDayQuery(orderColumns)
      // عمود لسه مش موجود على قاعدة البيانات بيكسر الاستعلام كله، فبنجرب من غيره.
      if (result.error && /delivery_driver_received/i.test(result.error.message || '')) result = await runDayQuery(orderColumns.replace(',delivery_driver_received', ''))
      if (result.error && /settled_by_user_id|closed_by_device_id/i.test(result.error.message || '')) result = await runDayQuery(orderColumns.replace(',settled_by_user_id', '').replace(',closed_by_device_id', ''))
    } else {
      result = await runOpenQuery(openColumns)
      if (result.error && /delivery_driver_received/i.test(result.error.message || '')) result = await runOpenQuery(openColumns.replace(',delivery_driver_received', ''))
    }
    setHistoryTruncated(previous => previous ? false : previous)
    if (result.error) { ordersFailedAtRef.current = Date.now(); reportLoadError('تعذر تحديث الأوردرات، واللي معروض ممكن يكون قديم.') }
    else {
      const orderRows = (result.data || []) as any[]
      const zeroCandidates = heal ? orderRows.filter((o:any) => o.status === 'open' && Number(o.total) <= 0 && !wifiOrderIds.has(o.id)) : []
      if (zeroCandidates.length) {
        const candidateIds = zeroCandidates.map((o:any) => o.id)
        // على دفعات 100، عشان رابط الطلب مايبقاش فيه مئات المعرفات والسيرفر يرفضه.
        const idsWithItems = new Set<string>()
        for (let start = 0; start < candidateIds.length; start += 100) {
          const itemRows = await supabase.from('order_items').select('order_id').in('order_id', candidateIds.slice(start, start + 100))
          if (!itemRows.error) for (const row of (itemRows.data || []) as { order_id: string }[]) idsWithItems.add(row.order_id)
        }
        const staleOpen = zeroCandidates.filter((o:any) => !idsWithItems.has(o.id))
        if (staleOpen.length) {
          const staleIds = staleOpen.map((o:any) => o.id)
          for (let start = 0; start < staleIds.length; start += 100) {
            await supabase.from('orders').update({status:'cancelled', updated_at:new Date().toISOString()}).in('id', staleIds.slice(start, start + 100))
          }
          for (const stale of staleOpen) stale.status = 'cancelled'
        }
      }
      const loaded = orderRows.map((o:any) => ({
      id:o.id, invoice:Number(o.invoice_number), order:Number(o.order_number),
      type:o.order_type==='dine_in'?'صالة':o.order_type==='takeaway'?'تيك أواي':'دليفري',
      time:new Date(o.created_at).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}),
      created_at:o.created_at,wifi_amount:Number(o.wifi_amount||0),subtotal:Number(o.subtotal),delivery_fee:Number(o.delivery_fee||0),service_amount:Number(o.service_amount),tax_amount:Number(o.tax_amount),service_enabled:o.service_enabled,service_rate:Number(o.service_rate),tax_enabled:o.tax_enabled,tax_rate:Number(o.tax_rate),total:Number(o.total),paid:Number(o.paid_amount),discount:Number(o.discount),
      status:o.status==='paid'?'مقفولة':o.status==='cancelled'?'ملغية':(o.order_type==='delivery'&&o.delivery_driver_received)?'تم التسليم للطيار':'مفتوحة',
      created_by:String(o.created_by_user_id||''), settled_by:String(o.settled_by_user_id||''), closed_device:String(o.closed_by_device_id||''),
      table_id:o.table_id,delivery_driver_received:Boolean(o.delivery_driver_received),customer_name:o.customer_name,printed_at:o.printed_at,cancel_requested_at:o.cancel_requested_at
    } as PosOrder))
      // نفس البيانات؟ مفيش إعادة رسم خالص، فالأوردرات والطاولات مش بتتحرك من مكانها ولا الحقول بتتمسح.
      setOrders(previous => sameData(previous, loaded) ? previous : loaded)
      setSelectedInvoice(old => old || (loaded[0] ? String(loaded[0].invoice) : ''))
      // الأصناف بتتجاب للملغي بس، لأن ده اللي بنستخدمها فيه (إخفاء الأوردر الملغي الفاضي).
      // مفيش أي قراءة أصناف لأوردرات مقفولة مدفوعة، وده اللي كان بيعلّق تاب الكل مع 300 أوردر.
      if (dayList) {
        const cancelledIds = loaded.filter(order => order.status === 'ملغية').map(order => order.id)
        if (cancelledIds.length) {
          const withItems = new Set<string>()
          for (let start = 0; start < cancelledIds.length; start += 100) {
            const itemRows = await supabase.from('order_items').select('order_id').in('order_id', cancelledIds.slice(start, start + 100))
            if (!itemRows.error) for (const row of (itemRows.data || []) as { order_id: string }[]) withItems.add(row.order_id)
          }
          setOrdersWithItems(previous => sameSet(previous, withItems) ? previous : withItems)
        } else {
          setOrdersWithItems(previous => previous.size ? new Set<string>() : previous)
        }
      }
      // لو أي دفعة من المدفوعات أو جلسات الويفي فشلت، مالناش نكتب «آخر تحديث» كأن كل حاجة تمام.
      let stoppedFailed = false
      let paymentsFailed = false
      const openOrderIds = loaded.filter(order=>order.status==='مفتوحة').map(order=>order.id)
      if (openOrderIds.length) {
        // جلسات الواي فاي المقفولة بتتجاب على دفعات كمان، عشان الطلب مايبقاش ضخم في يوم فيه أوردرات كتير.
        const stoppedRows: PosWifiSession[] = []
        for (let start = 0; start < openOrderIds.length; start += 100) {
          const batch = openOrderIds.slice(start, start + 100)
          const stoppedWifi = await readWifiSessions(columns => db2.from('wifi_sessions').select(columns).eq('branch_id',branch.data!.id).eq('status','stopped').in('order_id',batch))
          if (stoppedWifi.error) { stoppedFailed = true; reportLoadError('تعذر تحديث جلسات الواي فاي، واللي معروض ممكن يكون قديم.'); break }
          stoppedRows.push(...((stoppedWifi.data || []) as PosWifiSession[]))
        }
        if (!stoppedFailed) {
          const sessionRows = [...(activeWifi.data || []), ...stoppedRows] as PosWifiSession[]
          setWifiSessions(previous => sameData(previous, sessionRows) ? previous : sessionRows)
        }
      } else if (!activeWifi.error) {
        const sessionRows = (activeWifi.data || []) as PosWifiSession[]
        setWifiSessions(previous => sameData(previous, sessionRows) ? previous : sessionRows)
      }
      if (loaded.length) {
        // المدفوعات بتتجاب على دفعات، عشان الطلب مايبقاش ضخم لما يكون في اليوم 300 أوردر.
        const paymentIds = loaded.map(order => order.id)
        const paymentRows: { order_id: string; payment_method: string; amount: number }[] = []
        for (let start = 0; start < paymentIds.length; start += 100) {
          const payments = await supabase.from('order_payments').select('order_id,payment_method,amount').in('order_id', paymentIds.slice(start, start + 100)).order('created_at')
          if (payments.error) { paymentsFailed = true; break }
          paymentRows.push(...((payments.data || []) as { order_id: string; payment_method: string; amount: number }[]))
        }
        if (!paymentsFailed) {
          const labels:Record<string,string>={cash:'كاش',card:'فيزا',wallet:'محفظة إلكترونية',instapay:'انستا باي',bank_transfer:'تحويل بنكي'}
          const grouped:Record<string,string[]>={}
          const methodNames:Record<string,string[]>={}
          for (const payment of paymentRows) {
            const label=labels[payment.payment_method]||payment.payment_method
            ;(grouped[payment.order_id] ||= []).push(`${label} ${money(Number(payment.amount))} ج.م`)
            if (!(methodNames[payment.order_id] || []).includes(label)) (methodNames[payment.order_id] ||= []).push(label)
          }
          const paymentText = Object.fromEntries(Object.entries(grouped).map(([id,values])=>[id,values.join(' + ')]))
          const methodText = Object.fromEntries(Object.entries(methodNames).map(([id,values])=>[id,values.join(' + ')]))
          setPaymentMethodsByOrder(previous => sameData(previous, paymentText) ? previous : paymentText)
          setPaymentMethodLabelsByOrder(previous => sameData(previous, methodText) ? previous : methodText)
        }
      } else {
        setPaymentMethodsByOrder(previous => Object.keys(previous).length ? {} : previous)
        setPaymentMethodLabelsByOrder(previous => Object.keys(previous).length ? {} : previous)
      }
      // بنكتب «آخر تحديث» بس لو كل الأجزاء (المدفوعات وجلسات الويفي) رجعت سليمة.
      if (!paymentsFailed && !stoppedFailed && !wifiReadFailed) { lastLoadErrorRef.current = ''; setLastSyncAt(Date.now()) }
      else reportLoadError('تعذر تحديث المدفوعات أو جلسات الواي فاي، واللي معروض ممكن يكون قديم.')
    }
    } catch (error) {
      ordersFailedAtRef.current = Date.now()
      setHallActionError('تعذر تحديث الشاشة، جرب تحديث الشاشة تاني.')
    } finally {
      window.clearTimeout(releaseOrdersGuard)
      ordersInFlightRef.current = false
    }
  }
  // هوية الجهاز والصالات اللي هو مسؤول عنها: بتتقري مرة عند فتح الشاشة، وبتتحدّث مع التحديث.
  // الجهاز اللي مش مختار عليه أي صالة ما بياخدش أي طلب طاولة، والصالة اللي على جهاز تاني
  // بتتبعت للجهاز ده. صالة من غير جهاز مسؤول بتفضل على الرئيسي زي الأول.
  useEffect(() => {
    let stopped = false
    const load = async () => {
      const identity = await currentDevice()
      const assignments = await listHallAssignments()
      if (stopped) return
      deviceIdRef.current = identity.deviceId
      hallAssignmentsRef.current = assignments
      setDeviceIdentity(previous => previous?.deviceId === identity.deviceId && previous?.label === identity.label ? previous : identity)
    }
    void load()
    return () => { stopped = true }
  }, [])

  // شاشة الصالات على الجهاز ده: طاولات الصالات المتعلمة عليه بس. مفيش صالة متعلمة
  // = مفيش طاولات، والرئيسي زي الفرعي بالظبط.
  const myHallIds = useMemo(() => new Set(hallsForDevice(hallAccess, deviceIdentity?.deviceId || '')), [hallAccess, deviceIdentity])
  const visibleTables = useMemo(() => tablesForDevice(diningTables, hallAccess, deviceIdentity?.deviceId || ''), [diningTables, hallAccess, deviceIdentity])
  // إجمالي فلوس الطاولات المشغولة على الجهاز ده بس: طاولات الصالات المتعلمة عليه،
  // مش كل طاولات المحل. جهاز من غير صالة متعلمة عليه بيفضل يحسب الكل زي الأول.
  const busyTablesTotal = useMemo(() => {
    const mine = new Set(visibleTables.map(table => table.id))
    return orders
      .filter(order => order.status === 'مفتوحة' && order.table_id && mine.has(order.table_id))
      .reduce((sum, order) => sum + Number(order.total || 0), 0)
  }, [orders, visibleTables])
  // الطاولة المختارة لو بقت بره صالات الجهاز، الاختيار بيتشال بدل ما يفضل مخفي ومحدد.
  useEffect(() => {
    if (!selectedTable) return
    if (visibleTables.some(table => table.id === selectedTable)) return
    setSelectedTable('')
  }, [visibleTables, selectedTable])

  // الطلب اللي جاي من اللوحة بيتعرض هنا إلا لو صالة الطاولة على جهاز تاني: وقتها بيتسجّل
  // للجهاز ده، وهو اللي بيعرضه ويقرر، والرئيسي هو اللي بيوصّل القرار للوحة.
  const routeIncomingTableOrder = useCallback(async (order: TableOrder) => {
    const label = String(order.table_label).trim()
    const table = diningTablesRef.current.find(row => String(row.number) === label || String(row.name || '').trim() === label)
    const target = routeForDevice({ hallId: table?.hallId || '', assignments: hallAssignmentsRef.current, myDeviceId: deviceIdRef.current })
    if (target.route === 'handoff' && target.deviceId) {
      const result = await handOffTableOrder(order, target.deviceId)
      if (result.ok) return
      // التحويل فشل: بنعرضه هنا بدل ما يضيع الطلب، وبنقول السبب للكاشير.
      setTableOrderError(result.message || 'تعذر تحويل الطلب للجهاز المسؤول، بيتعرض هنا.')
    }
    setTableOrder(current => current || order)
  }, [])

  // سؤال اللوحة عن طلب طاولة مستني: الجهاز الرئيسي بس هو اللي بيسأل، والفرعي بياخد الطلبات
  // من قاعدة الرئيسي فمايبدأش سؤال خالص. والسؤال بيقف لوحده لو الجهاز مش معتمد.
  useEffect(() => {
    if (!isMainDevice()) return
    if (tableOrderBlocked) return
    // نافذة طلب مفتوحة: ما بنسألش عن طلب تاني. السؤال كان بيسحب الطلب الجاي
    // والكاشير مشغول باللي قدامه، فالطلب كان بيتحجز على الجهاز ومحدش شايفه
    // لحد ما مهلة الحجز (90 ثانية) تخلص — يعني الطلب يتأخر دقيقة ونص من غير سبب.
    if (tableOrder) return
    const stop = startTableOrderPoll(
      (order, pending) => { setTableOrderPending(pending); void routeIncomingTableOrder(order) },
      (reason) => setTableOrderBlocked(reason),
      (reachable) => setTableOrderUnreachable(!reachable),
      (link) => setTableOrderLinked(link === 'linked'),
    )
    return stop
  }, [tableOrderBlocked, tableOrder, routeIncomingTableOrder])

  // جهاز الموقع رفضه (DVC01) أو مش معتمد: السؤال بيقف، لكن مش للأبد — صاحب المحل
  // ممكن يعتمد الجهاز من اللوحة بعدين، فالبرنامج بيرجع يسأل لوحده بعد دقيقة بدل ما
  // يفضل واقف لحد ما حد يقفل البرنامج ويفتحه.
  useEffect(() => {
    if (!tableOrderBlocked) return
    const timer = window.setTimeout(() => setTableOrderBlocked(''), 60_000)
    return () => window.clearTimeout(timer)
  }, [tableOrderBlocked])

  // نفس الشيء لطلبات المنيو: الرفض مش حكم نهائي، والبرنامج بيعيد السؤال بعد دقيقة.
  useEffect(() => {
    if (!menuOrderBlocked) return
    const timer = window.setTimeout(() => setMenuOrderBlocked(''), 60_000)
    return () => window.clearTimeout(timer)
  }, [menuOrderBlocked])

  // الجهاز الفرعي: طلبات صالاته بتيجي من قاعدة الرئيسي (الطابور اللي الرئيسي بيسجّلها فيه)،
  // لأنه مالوش مفتاح رفع على اللوحة. ما بيسألش اللوحة خالص.
  useEffect(() => {
    if (isMainDevice()) return
    const deviceId = deviceIdentity?.deviceId || ''
    if (!deviceId) return
    const stop = startDeviceInboxPoll(deviceId, (row) => { setTableOrder(current => current || row.order) })
    return stop
  }, [deviceIdentity])

  // طلب المنيو اللي جاي من اللوحة: بيتعرض على الأجهزة اللي عليها علامة نوعه بس.
  // الجهاز ده لو مش متعلم على النوع، الطلب بيتسجل لباقي الأجهزة المتعلمة عليه؛
  // ولو مفيش أي جهاز متعلم على النوع، الطلب بيفضل مستني في الطابور لحد ما حد يتعلم
  // عليه. الرئيسي مالوش استثناء: مش بياخد كل حاجة لمجرد إنه الرئيسي.
  const routeIncomingMenuOrder = useCallback(async (order: MenuOrder) => {
    const targets = devicesForChannel(channelAccessRef.current, order.kind)
    const mine = deviceIdRef.current
    const iTakeIt = Boolean(mine) && targets.includes(mine)
    if (!targets.length) {
      setMenuOrderError('طلب ' + (order.kind === 'delivery' ? 'دليفري' : 'تيك أواي') + ' وصل، ومفيش أي جهاز متعلم على النوع ده. علّم جهاز من إدارة الصالات.')
      return
    }
    if (!iTakeIt) {
      const queued = await queueMenuOrder(order, targets.filter(id => id !== mine))
      if (!queued.ok) setMenuOrderError(queued.message || 'تعذر تحويل الطلب للأجهزة المسؤولة.')
      return
    }
    if (targets.length > 1) {
      const queued = await queueMenuOrder(order, targets.filter(id => id !== mine))
      if (!queued.ok) setMenuOrderError(queued.message || 'تعذر تحويل الطلب للأجهزة المسؤولة.')
    }
    setMenuOrder(current => current || order)
  }, [])

  // نفس السؤال لطلبات المنيو، وبيقف وهو فيه نافذة طاولة مفتوحة عشان الكاشير
  // يقرر طلب واحد في المرة. الطلب اللي اتساب بيرجع للطابور لوحده بعد 90 ثانية.
  useEffect(() => {
    if (!isMainDevice()) return
    if (menuOrderBlocked) return
    if (tableOrder) return
    const stop = startMenuOrderPoll(
      (order, pending) => { setMenuOrderPending(pending); noteMenuOrderArrived(order, 'board'); void routeIncomingMenuOrder(order) },
      (reason) => setMenuOrderBlocked(reason),
      (reachable) => setMenuOrderUnreachable(!reachable),
      (link) => setMenuOrderLinked(link === 'linked'),
    )
    return stop
  }, [menuOrderBlocked, tableOrder, routeIncomingMenuOrder])

  // طلبات المنيو المتسجلة للجهاز ده (دليفري/تيك أواي): بتتقري من قاعدة الرئيسي،
  // لأن الفرعي مالوش مفتاح رفع على اللوحة. الرئيسي بيقراها كمان لو هو واحد من
  // الأجهزة المسؤولة، عشان مايفوتوش طلب لو سؤال اللوحة واقف.
  useEffect(() => {
    const deviceId = deviceIdentity?.deviceId || ''
    if (!deviceId) return
    if (tableOrder) return
    // التنبيه الصوتي بقى على مستوى البرنامج كله (orderAlertWatcher)، عشان يرن حتى لو
    // الكاشير على شاشة تانية؛ هنا بنعرض الطلب بس.
    // العرض بيرن كمان: أي طلب بيظهر على الشاشة دي لازم يتسمع، مش بس اللي المشغّل
    // العام بيقراه (نفس علامة «شفت» بتمنع الرنة المكررة).
    const stop = startDeviceMenuInboxPoll(deviceId, (row) => { noteMenuOrderArrived(row.order, 'queue'); setMenuOrder(current => current || row.order) })
    return stop
  }, [deviceIdentity, tableOrder])

  useEffect(() => {
    // الصالة بس هي الشاشة اللحظية. السؤال بقى كل ثانية على بصمة صغيرة (الأوردرات المفتوحة)،
    // والتحميل الكامل بيحصل لما البصمة تتغيّر بس، فالأوردر اللي بيتعمل على جهاز تاني بيبان
    // هنا في حدود ثانية. وفي تحميل كامل كل 8 ثواني كشبكة أمان لحاجات مش في الأوردرات نفسها
    // (مدفوعات، جلسات واي فاي). والتحديث بيقف لما النافذة تكون مش ظاهرة، ويرجع بتحميل واحد.
    if (!supabase || section !== 'hall') return
    let stopped = false
    let probing = false
    const probe = async () => {
      if (stopped || document.hidden || probing || ordersInFlightRef.current) return
      const dayId = openDayIdRef.current
      if (!dayId) { void loadOrders(); return }
      probing = true
      try {
        const stamp = await readOpenOrdersStamp(dayId)
        // قراءة فشلت: التحميل الكامل الدوري هو اللي هيصلح، مش هنعمل تحميل على كل فشل.
        if (stamp === null) return
        // أول قراءة بعد تحميل كامل: بناخد البصمة زي ما هي بدل ما نعمل تحميل زيادة على الفاضي.
        if (openOrdersStampRef.current === null) { openOrdersStampRef.current = stamp; return }
        if (stamp === openOrdersStampRef.current) return
        openOrdersStampRef.current = stamp
        void loadOrders()
      } finally { probing = false }
    }
    const probeTimer = window.setInterval(() => { void probe() }, 1000)
    const fullTimer = window.setInterval(() => { if (!document.hidden) void loadOrders() }, 8000)
    const onVisibility = () => { if (!document.hidden) { openOrdersStampRef.current = null; void loadOrders() } }
    document.addEventListener('visibilitychange', onVisibility)
    return () => { stopped = true; window.clearInterval(probeTimer); window.clearInterval(fullTimer); document.removeEventListener('visibilitychange', onVisibility) }
  }, [section])
  useEffect(() => { void loadDining(); void loadOrders({ heal: true }) }, [])
  const sectionHealReadyRef = useRef(false)
  useEffect(() => {
    if (!sectionHealReadyRef.current) { sectionHealReadyRef.current = true; return }
    // سطر «أكتر من 300» بيمسح مع تغيير التاب، فمايظهرش من زيارة قديمة.
    setHistoryTruncated(false)
    void loadOrders({ heal: true })
  }, [section])
  const refreshPos = async () => {
    if (diningLoading) return
    setDiningLoading(true)
    await Promise.all([loadDining(), loadOrders({ heal: true })])
    setRefreshVersion(value => value + 1)
    // زرار التحديث بيرفع برضه: المبيعات والمشتريات والدرج بيطلعوا للسايت في اللحظة
    // اللي بيدوس فيها، من غير ما يستنى نبضة الساعة. الفشل ما بيوقفش الشاشة.
    void syncNow('manual').catch(() => undefined)
  }
  const refreshCurrentSection = async () => {
    await loadOrders({ heal: true, force: true })
    setRefreshVersion(value => value + 1)
  }
  // العداد بيمشي بس على الجلسة الشغالة: المتوقفة مؤقتًا عدادها ثابت أصلًا.
  const hasRunningWifi = wifiSessions.some(session => session.status === 'running')
  useEffect(() => {
    // عداد الواي فاي بيشتغل بس لما تكون فيه جلسة شغالة، عشان الصفحة ماتعملش إعادة رسم كل ثانية من غير داعي.
    if (!hasRunningWifi) return
    const timer=window.setInterval(()=>setWifiNow(Date.now()),1000)
    return ()=>window.clearInterval(timer)
  },[hasRunningWifi])
  useEffect(() => {
    setDiningTables(old => {
      const updated = old.map(t => {
        const active = orders.find(o => o.table_id===t.id && o.status==='مفتوحة')
        const wifi = wifiSessions.some(session => session.table_id===t.id && wifiSessionActive(session))
        return {...t,occupied:!!active || wifi,amount:active ? active.total : 0}
      })
      return updated.every((table,index) => table.occupied===old[index]?.occupied && table.amount===old[index]?.amount) ? old : updated
    })
  }, [orders, wifiSessions, diningTables.length])
  const selectedHallOrder = orders.find(o => o.table_id===selectedTable && o.status==='مفتوحة')
  // جلسة الواي فاي بتاعة الطاولة المختارة (شغالة أو خلصت): سطر معلومات تحت الأصناف،
  // والسطور نفسها بقت أصناف عادية في الأوردر.
  const selectedWifiSession = (selectedHallOrder
    ? wifiSessions.find(session => session.order_id === selectedHallOrder.id) || wifiSessions.find(session => session.table_id === selectedTable && wifiSessionActive(session))
    : wifiSessions.find(session => session.table_id === selectedTable && wifiSessionActive(session))) || null
  // الدقايق المعروضة هي المحسوبة على العميل: الوقت اللي كانت الجلسة واقفة فيه مش داخل فيها.
  const selectedWifiElapsed = selectedWifiSession ? wifiElapsedMinutesOf(selectedWifiSession, wifiNow) : 0
  const selectedWifiRunning = Boolean(selectedHallOrder && wifiSessions.some(session => session.order_id === selectedHallOrder.id && session.status === 'running'))
  const selectedAllOrder = orders.find(o => String(o.invoice)===selectedInvoice)
  const selectedAllWifiRunning = Boolean(selectedAllOrder && wifiSessions.some(session => session.order_id === selectedAllOrder.id && session.status === 'running'))
  const invoiceTerm=invoiceSearch.trim().toUpperCase().replace(/^SH/,'')
  // أوردر ملغي من غير أصناف ومن غير فلوس مش بيتعرض: مفيش حاجة على الطاولة أصلًا.
  const isHiddenEmptyCancelled = (order: PosOrder) => order.status === 'ملغية' && !ordersWithItems.has(order.id) && Number(order.total) === 0
  const paymentMethodChoices = useMemo(() => {
    const seen = new Set<string>()
    for (const order of orders) for (const method of String(paymentMethodLabelsByOrder[order.id] || '').split(' + ')) if (method) seen.add(method)
    return [...seen].sort()
  }, [orders, paymentMethodLabelsByOrder])
  const allFilteredOrders = orders.filter(o=>!isHiddenEmptyCancelled(o)
    &&(orderTypeFilter==='الكل'||o.type===orderTypeFilter)
    &&(cashierFilter==='الكل'||(cashierNames[o.settled_by||'']||'—')===cashierFilter)
    &&(methodFilter==='الكل'||String(paymentMethodLabelsByOrder[o.id]||'').split(' + ').includes(methodFilter))
    &&(discountFilter==='الكل'||(discountFilter==='فيها خصم' ? Number(o.discount)>0 : Number(o.discount)===0))
    &&(statusFilter==='الكل'||o.status===statusFilter)
    &&(!invoiceSearch||String(o.invoice).includes(invoiceTerm)||String(o.order).includes(invoiceTerm)))
  const allVisibleOrders = allFilteredOrders.slice(0, allVisibleRows)
  const allHiddenCount = Math.max(0, allFilteredOrders.length - allVisibleOrders.length)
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
  useEffect(() => {
    let stopped = false
    const known = new Map<string, string>()
    for (const row of hallAccess) if (row.device_id && row.device_name) known.set(row.device_id, row.device_name)
    void (async () => {
      const map = await deviceNameMap(known)
      if (!stopped) setDeviceNames(map)
    })()
    return () => { stopped = true }
  }, [hallAccess])

  const nameOfDevice = useCallback((id: string) => nameForDevice(deviceNames, id), [deviceNames])
  const selectInvoice = useCallback((invoice: string) => setSelectedInvoice(invoice), [])
  // اسم الطاولة لكل سطر بيتحسب مرة واحدة، فالسطر نفسه بياخد نص جاهز ومابيتأثرش بأي تحديث تاني.
  const tableLabelsByOrderId = useMemo(() => {
    const labels: Record<string, string> = {}
    for (const order of allVisibleOrders) {
      if (order.type !== 'صالة') { labels[order.id] = '—'; continue }
      const table = diningTables.find(row => row.id === order.table_id)
      labels[order.id] = table ? `طاولة ${table.number} - ${table.hallName}` : '—'
    }
    return labels
  }, [allVisibleOrders, diningTables])
  // أي تغيير في الفلتر أو البحث أو المدة بيرجّع القايمة لأول صفحة.
  useEffect(() => {
    setAllVisibleRows(ROWS_PAGE_SIZE)
    // أي تغيير في الفلتر بيرجّع القايمة لأولها، مش بيسيب الشاشة تحت.
    allListRef.current?.scrollTo({ top: 0 })
  }, [orderTypeFilter, invoiceSearch, cashierFilter, methodFilter, discountFilter, statusFilter, section])
  // الفاتورة المختارة لو برّه الصفحة المرسومة، بنوسّع الصفحة لحدها وبعدين ننزل عليها.
  // ده بيحصل مرة واحدة لما الاختيار يتغير، مش مع كل رسم، عشان القايمة ماترجعش لوحدها وانت بتنزل.
  const allFilteredRef = useRef(allFilteredOrders)
  allFilteredRef.current = allFilteredOrders
  const lastScrolledInvoiceRef = useRef('')
  const pendingScrollRef = useRef(false)
  useEffect(() => {
    if (section !== 'all' || !selectedInvoice) return
    if (lastScrolledInvoiceRef.current === selectedInvoice) return
    const index = allFilteredRef.current.findIndex(order => String(order.invoice) === selectedInvoice)
    if (index < 0) return
    lastScrolledInvoiceRef.current = selectedInvoice
    if (index >= allVisibleRows) { pendingScrollRef.current = true; setAllVisibleRows(index + 1); return }
    const row = allListRef.current?.querySelector('.selected-order-row')
    if (row) (row as HTMLElement).scrollIntoView({ block: 'nearest' })
  }, [selectedInvoice, section])
  // بعد ما الصفحة تتوسّع، بننزل على السطر المختار مرة واحدة.
  useEffect(() => {
    if (!pendingScrollRef.current) return
    const row = allListRef.current?.querySelector('.selected-order-row')
    if (!row) return
    pendingScrollRef.current = false
    ;(row as HTMLElement).scrollIntoView({ block: 'nearest' })
  }, [allVisibleRows])
  // القايمة بتكمّل تحميل لوحدها لحد ما تملأ الشاشة أو توصل لآخرها.
  useEffect(() => {
    if (section !== 'all' || allHiddenCount <= 0) return
    const node = allListRef.current
    if (!node) return
    if (node.scrollTop + node.clientHeight < node.scrollHeight - 240) return
    const timer = window.setTimeout(() => setAllVisibleRows(value => Math.min(value + ROWS_PAGE_SIZE, allFilteredOrders.length)), 80)
    return () => window.clearTimeout(timer)
  }, [section, allHiddenCount, allVisibleRows, allFilteredOrders.length])
  // أول ما ينزل تحت، الدفعة اللي بعدها بتتضاف لوحدها من غير أي زر.
  const loadMoreAllRows = () => {
    const node = allListRef.current
    if (!node) return
    if (node.scrollTop + node.clientHeight < node.scrollHeight - 240) return
    setAllVisibleRows(value => value < allFilteredOrders.length ? Math.min(value + ROWS_PAGE_SIZE, allFilteredOrders.length) : value)
  }
  useEffect(() => {
    setAllPaymentSummary(selectedAllOrder ? (paymentMethodsByOrder[selectedAllOrder.id] || 'غير مسدد') : 'غير مسدد')
  }, [selectedAllOrder?.id, paymentMethodsByOrder])
  useEffect(() => {
    const loadAllItems = async () => {
      if (!supabase || !selectedAllOrder) { setAllItems([]); return }
      // تاب الكل بيعرض الفاتورة بنفس أرقام اللحظة: بنعيد حساب سطور الواي فاي قبل القراءة.
      await recalcWifiLinesForOrder(supabase, selectedAllOrder.id, { tiers: wifiTiers, chargingMode: wifiChargingMode })
      const result = await supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,line_total,kds_status,wifi_session_id,wifi_slice_index').eq('order_id',selectedAllOrder.id).order('created_at')
      if (!result.error) setAllItems((result.data || []) as PosOrderItem[])
    }
    void loadAllItems()
    if (!selectedAllWifiRunning) return
    const timer = window.setInterval(() => { if (!document.hidden) void loadAllItems() }, 15000)
    return () => window.clearInterval(timer)
  }, [selectedAllOrder?.id, refreshVersion, selectedAllWifiRunning])
  useEffect(() => { setSelectedHallItemId('') }, [selectedHallOrder?.id])
  useEffect(() => {
    const loadItems = async () => {
      if (!supabase || !selectedHallOrder) { setHallItems([]); setSelectedHallItemId(''); return }
      // الأرقام بتتحسب من جديد قبل العرض، فسطور الواي فاي بتظهر بدقايق اللحظة دي.
      await recalcWifiLinesForOrder(supabase, selectedHallOrder.id, { tiers: wifiTiers, chargingMode: wifiChargingMode })
      const result = await supabase.from('order_items').select('id,product_id,variant_id,product_name,variant_name,quantity,unit_price,line_total,service_rate,service_amount,tax_rate,tax_amount,printer_id,notes,kds_status,kds_partition_id,wifi_session_id,wifi_slice_index').eq('order_id',selectedHallOrder.id).order('created_at')
      if (!result.error) setHallItems((result.data || []) as PosOrderItem[])
    }
    void loadItems()
    // جلسة واي فاي شغالة على الطاولة المختارة: الأصناف بتتقرا تاني كل شوية عشان الدقايق تفضل محدّثة.
    if (!selectedWifiRunning) return
    const timer = window.setInterval(() => { if (!document.hidden) void loadItems() }, 15000)
    return () => window.clearInterval(timer)
  }, [selectedHallOrder?.id, refreshVersion, selectedWifiRunning])
  const selected = diningTables.find(t => t.id === selectedTable) || { id:'', number:0, hallName:'', name:null, seats:0, occupied:false, amount:0, guests:0 }
  // نافذة الخصم/النقل/الدمج بتشتغل على الأوردر المحدد في الصالة أو في تاب الكل.
  const dialogOrder = (dialogOrderId ? orders.find(order => order.id === dialogOrderId) : selectedHallOrder) || null
  // إجمالي الأوردر بقى بيشمل سطور الواي فاي، فمفيش حاجة تتضاف عليه هنا.
  const discountGross = dialogOrder ? Number(dialogOrder.total || 0) : 0
  const dialogExistingDiscount = Number(dialogOrder?.discount || 0)
  const dialogEnteredDiscount = Number((discountKind === 'percent' ? Number(dialogOrder?.subtotal || 0) * Number(discountValue || 0) / 100 : Number(discountValue || 0)).toFixed(2))
  // الخصم الجديد بيضاف على المسجل على الأوردر، مش بيستبدله.
  const dialogTotalDiscount = Number((dialogExistingDiscount + dialogEnteredDiscount).toFixed(2))
  const discountPreview = dialogEnteredDiscount
  const discountDialogDue = Math.max(0, Number((discountGross - dialogTotalDiscount - Number(dialogOrder?.paid || 0)).toFixed(2)))


  // ختم الجهاز على الفاتورة المقفولة: القراءة من orders بتتحقق إنها «مدفوعة» فعلاً
  // قبل ما نكتب، عشان ما نوسمش فاتورة لسه مفتوحة.
  const markClosedByThisDevice = async (orderId: string) => {
    if (!supabase || !orderId) return
    const deviceId = deviceIdRef.current || (await currentDevice()).deviceId
    if (!deviceId) return
    await supabase.rpc('mark_order_closed_by_device', { p_order_id: orderId, p_device_id: deviceId })
  }
  const orderExtras = async (orderId: string) => {
    if (!supabase) return { deliveryFee: 0, wifiAmount: 0 }
    const row = await supabase.from('orders').select('delivery_fee,wifi_amount').eq('id', orderId).single()
    return { deliveryFee: Number(row.data?.delivery_fee || 0), wifiAmount: Number(row.data?.wifi_amount || 0) }
  }
  // قفل جلسة الواي فاي: بيحسب السطور على الدقايق اللي عدّت ويوقف الجلسة.
  // الفشل هنا مش بيمنع قفل الطاولة ولا السداد — بنقول السبب ونكمل.
  const closeWifi = async (orderId: string) => {
    if (!supabase) return { error: undefined as string | undefined, total: 0 }
    return closeWifiForOrder(supabase, orderId, { tiers: wifiTiers, chargingMode: wifiChargingMode })
  }
  const settleTableDirect = async (order: PosOrder) => {
    if (!supabase || hallBusy) return
    setHallBusy(true); setHallActionError('')
    const closed = await closeWifi(order.id)
    if (closed.error) setHallActionError('الواي فاي: ' + closed.error + ' — الطاولة هتتقفل عادي.')
    const update = await supabase.from('orders').update({status:'paid', updated_at:new Date().toISOString()}).eq('id', order.id)
    if (update.error) setHallActionError(describeDbError(update.error, 'تعذر تنفيذ العملية'))
    else {
      await markClosedByThisDevice(order.id)
      if (order.table_id) setSelectedTable('')
      await loadOrders(); await loadDining()
    }
    setHallBusy(false)
  }
  const openPaymentDialog = (order: PosOrder | undefined, method: PaymentMethod = 'cash') => {
    if (!order || hallBusy || order.status !== 'مفتوحة') return
    const remaining = Math.max(0, Number((order.total-order.paid).toFixed(2)))
    if (!remaining) return
    setPaymentOrderId(order.id)
    setHallPaymentMethod(method)
    setCashDue(remaining)
    setCashReceived('')
    setHallActionError('')
    setCashDialogOpen(true)
  }
  // السداد: بنقفل الواي فاي الأول (بيسجل الدقايق اللي عدّت)، وبعدها بنقرا الأوردر من جديد
  // عشان المطلوب في النافذة يطابق إجمالي الفاتورة النهائي.
  const collectHallOrder = async (method: PaymentMethod = 'cash') => {
    if (!selectedHallOrder || hallBusy) return
    setHallBusy(true); setHallActionError('')
    const closed = await closeWifi(selectedHallOrder.id)
    if (closed.error) setHallActionError('الواي فاي: ' + closed.error + ' — السداد هيكمل بالإجمالي الحالي.')
    const fresh = await supabase!.from('orders').select('total,paid_amount,status').eq('id', selectedHallOrder.id).maybeSingle()
    setHallBusy(false)
    if (fresh.error || !fresh.data) { setHallActionError('تعذر قراءة الأوردر قبل السداد. جرب تاني.'); return }
    const patched: PosOrder = { ...selectedHallOrder, total: Number(fresh.data.total || 0), paid: Number(fresh.data.paid_amount || 0), wifi_amount: 0 }
    if (Number((patched.total - patched.paid).toFixed(2)) <= 0) { await settleTableDirect(patched); return }
    openPaymentDialog(patched, method)
  }
  const confirmCashPayment = async () => {
    const paymentOrder = orders.find(order => order.id === paymentOrderId)
    if (!supabase || !paymentOrder || hallBusy) return
    const due = Math.max(0, Number(cashDue || 0))
    const received = cashReceived.trim()==='' ? due : Number(cashReceived)
    if (!Number.isFinite(received) || received < 0) {
      setHallActionError('اكتب مبلغًا صحيحًا استلمه العميل')
      return
    }
    const change = Number((received-due).toFixed(2))
    if (change < 0) {
      setHallActionError('المبلغ المستلم أقل من المطلوب، لا يمكن إغلاق الطاولة')
      return
    }
    setHallBusy(true); setHallActionError('')
    // بنقرا الأوردر من جديد قبل أي كتابة: ممكن يكون اتقفل أو اتحصل من شباك تاني والنافذة لسه مفتوحة.
    const freshOrder = await supabase.from('orders').select('status,total,paid_amount').eq('id', paymentOrder.id).maybeSingle()
    if (freshOrder.error) { setHallActionError('تعذر التحقق من الأوردر قبل السداد: ' + describeDbError(freshOrder.error, 'تعذر تنفيذ العملية')); setHallBusy(false); return }
    if (!freshOrder.data || freshOrder.data.status !== 'open') {
      setHallActionError('الأوردر اتقفل أو اتلغى من مكان تاني، فمفيش دفع اتسجل.')
      setCashDialogOpen(false); setPaymentOrderId(''); setCashReceived('')
      await loadOrders()
      setHallBusy(false); return
    }
    const freshRemaining = Math.max(0, Number((Number(freshOrder.data.total) - Number(freshOrder.data.paid_amount)).toFixed(2)))
    if (Math.abs(freshRemaining - due) > 0.009) {
      setHallActionError('المبلغ المتبقي على الأوردر اتغير (' + money(freshRemaining) + ' ج.م بدل ' + money(due) + ') فمفيش دفع اتسجل. اقفل النافذة وافتحها تاني.')
      setCashDialogOpen(false); setPaymentOrderId(''); setCashReceived('')
      await loadOrders()
      setHallBusy(false); return
    }
    const methodLabel = paymentMethodLabels[hallPaymentMethod]
    const result = await supabase.rpc('add_order_payment',{p_order_id:paymentOrder.id,p_amount:due,p_method:hallPaymentMethod,p_device_id: deviceIdRef.current || undefined, p_notes:'طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
    if (result.error) setHallActionError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else {
      // الجهاز اللي قفل الفاتورة هو اللي بيمسك فلوسها (محلي بس، ما بيترفعش للموقع).
      await markClosedByThisDevice(paymentOrder.id)
      setCashDialogOpen(false)
      setCashReceived('')
      setPaymentOrderId('')
      if (paymentOrder.table_id) setSelectedTable('')
      await loadOrders()
      await loadDining()
    }
    setHallBusy(false)
  }
  // نفس نافذة الخصم بتفتح من الصالة ومن تاب الكل على الأوردر المحدد.
  // الخصم بيتقفل خلاص على الأوردر المحسوم، وعلى الدليفري اللي اتسلم لطيار (قبل كده مسموح).
  const discountLockedReason = (order: PosOrder | null | undefined): string => {
    if (!order) return ''
    if (order.status === 'cancelled') return 'الأوردر ملغي.'
    if (order.status !== 'open' || Number(order.paid || 0) > 0) return 'الأوردر اتحسم، فمفيش خصم يتضاف أو يتلغى.'
    if (order.delivery_driver_received) return 'الأوردر اتسلم للطيار، فالخصم بقى نهائي.'
    return ''
  }
  const openDiscountDialog = (order: PosOrder | null | undefined) => {
    if (!order || hallBusy) return
    const locked = discountLockedReason(order)
    if (locked) { setHallActionError(locked); return }
    setDialogOrderId(order.id)
    setDiscountValue('')
    setDiscountKind('amount')
    setHallPaymentMethod('cash')
    setCashReceived('')
    setHallActionError('')
    setDiscountDialogOpen(true)
  }
  // إلغاء الخصم المسجل في الصالة: نفس قاعدة القاعدة — بس للأوردر اللي لسه متحسمش.
  const clearHallDiscount = async () => {
    if (!supabase || !dialogOrder || hallBusy) return
    if (!await askConfirm('إلغاء الخصم المسجل على الفاتورة؟')) return
    setHallBusy(true); setHallActionError('')
    const result = await supabase.rpc('clear_order_discount', { p_order_id: dialogOrder.id, p_device_id: deviceIdRef.current || undefined })
    if (result.error) { setHallBusy(false); setHallActionError(describeDbError(result.error, 'تعذر إلغاء الخصم')); return }
    setHallBusy(false); setDiscountDialogOpen(false); await loadOrders()
  }
  const confirmDiscount = async () => {
    const order = dialogOrder
    if (!supabase || !order || hallBusy) return
    const value = Number(discountValue)
    if (!Number.isFinite(value) || value < 0 || (discountKind === 'percent' && value > 100)) { setHallActionError('قيمة الخصم غير صحيحة'); return }
    setHallBusy(true); setHallActionError('')
    try {
    // الخصم والسداد معناهم إن الجلسة خلصت: بنقفل الواي فاي الأول عشان الأرقام تثبت.
    const closed = await closeWifi(order.id)
    if (closed.error) setHallActionError('الواي فاي: ' + closed.error + ' — الخصم والسداد هيكملوا بالإجمالي الحالي.')
    // بنقرا الخصم والمدفوع والإجمالي والحالة من جديد بعد قفل الواي فاي.
    const freshOrder = await supabase.from('orders').select('status,discount,paid_amount,total,subtotal').eq('id', order.id).maybeSingle()
    if (freshOrder.error) { setHallActionError('تعذر التحقق من الأوردر قبل الخصم: ' + describeDbError(freshOrder.error, 'تعذر تنفيذ العملية')); return }
    if (!freshOrder.data || freshOrder.data.status !== 'open') {
      setHallActionError('الأوردر اتقفل أو اتلغى من مكان تاني، فمفيش خصم اتسجل.')
      setDiscountDialogOpen(false); setDialogOrderId('')
      await loadOrders(); return
    }
    const existingDiscount = Number(freshOrder.data.discount || 0)
    const paidAmount = Number(freshOrder.data.paid_amount || 0)
    const gross = Number(freshOrder.data.total || 0)
    const enteredDiscount = Number((discountKind === 'percent' ? Number(freshOrder.data.subtotal || 0) * value / 100 : value).toFixed(2))
    const discount = Number((existingDiscount + enteredDiscount).toFixed(2))
    if (discount > gross) { setHallActionError('الخصم أكبر من إجمالي الفاتورة (' + money(gross) + ' ج.م)'); return }
    const total = Number((gross-discount).toFixed(2))
    if (total < paidAmount) { setHallActionError('الخصم لا يمكن أن يجعل الإجمالي أقل من المبلغ المدفوع'); return }
    const due = Math.max(0, Number((total-paidAmount).toFixed(2)))
    const received = cashReceived.trim()==='' ? due : Number(cashReceived)
    if (!Number.isFinite(received) || received < due || received < 0) { setHallActionError('المبلغ المستلم أقل من المطلوب أو غير صحيح'); return }
    const change = Number((received-due).toFixed(2))
    const update = await supabase.from('orders').update({discount,total,status:due===0?'paid':undefined,updated_at:new Date().toISOString()}).eq('id',order.id)
    if (update.error) { setHallActionError(describeDbError(update.error, 'تعذر تنفيذ العملية')); return }
    // خصم غطّى الفاتورة كلها: مفيش سداد، فالسداد مش هيسجّل الجهاز. بنسجّله هنا
    // عشان الفاتورة تتحسب على الجهاز اللي قفلها زي أي فاتورة تانية.
    if (due === 0 && deviceIdRef.current) {
      const stamp = await supabase.rpc('mark_order_closed_by_device', { p_order_id: order.id, p_device_id: deviceIdRef.current })
      if (stamp.error) setHallActionError('الخصم اتسجل، لكن تعذر تسجيل الجهاز على الفاتورة: ' + describeDbError(stamp.error, 'تعذر تنفيذ العملية'))
    }
    if (due > 0) {
      const methodLabel = paymentMethodLabels[hallPaymentMethod]
      const payment = await supabase.rpc('add_order_payment',{p_order_id:order.id,p_amount:due,p_method:hallPaymentMethod,p_device_id: deviceIdRef.current || undefined,p_notes:'خصم الفاتورة؛ طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
      if (payment.error) {
        // الخصم كان اتكتب على الأوردر قبل السداد؛ لو السداد فشل بنرجعه عشان مايتحسبش مرتين لو الكاشير جرب تاني.
        const revert = await supabase.from('orders').update({discount:existingDiscount,total:gross,updated_at:new Date().toISOString()}).eq('id',order.id)
        const reason = describeDbError(payment.error, 'تعذر تنفيذ العملية')
        setHallActionError(revert.error
          ? 'تم تسجيل الخصم على الأوردر لكن السداد فشل: ' + reason + ' — راجع الفاتورة قبل ما تحاول تاني.'
          : 'السداد فشل (' + reason + ') فاتلغى الخصم والأوردر زي ما كان. جرب تاني.')
        return
      }
    }
    setDiscountDialogOpen(false)
    setDialogOrderId('')
    setCashReceived('')
    if (order.table_id && order.id === selectedHallOrder?.id) setSelectedTable('')
    } finally {
      await loadOrders()
      await loadDining()
      setHallBusy(false)
    }
  }
  const clearHallTableAsPaid = async () => {
    if (!supabase || !selectedHallOrder || hallBusy) return
    await collectHallOrder('cash')
  }
  const cancelTarget = orders.find(order => order.id === cancelTargetId) || null
  const itemDialogOrder = orders.find(order => order.id === itemDialogOrderId) || null
  const openCancelOrder = async (order: PosOrder | undefined) => {
    if (!supabase || !order || hallBusy || !canOpen('orders.cancel')) return
    setCancelTargetId(order.id)
    setHallActionError('')
    setCancelItems([])
    setCancelDialogOpen(true)
    const result = await supabase.from('order_items').select('id,product_name,variant_name,quantity,unit_price,kds_status').eq('order_id', order.id).order('created_at')
    if (!result.error) setCancelItems((result.data || []) as ActionLine[])
  }
  const runCancel = async (order: PosOrder, prepared: boolean, reason: string) => {
    if (!supabase || hallBusy) return
    if (order.paid > 0) { setHallActionError('الأوردر مدفوع جزء منه. سدّد أو ارجع المبلغ الأول قبل الإلغاء.'); return }
    setHallBusy(true); setHallActionError('')
    try {
      const outcome = await cancelOrderNow(order.id, prepared, reason)
      if (outcome.error) { setHallActionError(outcome.error); return }
      if (outcome.notice) setHallActionError(outcome.notice)
      setCancelDialogOpen(false); setCancelTargetId(''); setCancelItems([])
      if (order.table_id) setSelectedTable('')
    } finally {
      await loadOrders()
      setHallBusy(false)
    }
  }
  const buildDestinations = (order: PosOrder): Destination[] => {
    const open = orders.filter(row => row.id !== order.id && row.status === 'مفتوحة')
    if (order.table_id) return open.filter(row => row.table_id)
      .map(row => { const table = diningTables.find(t => t.id === row.table_id); return { id: row.id, number: table?.number ?? 0, label: (table ? 'طاولة ' + table.number : 'أوردر') + ' — فاتورة SH' + row.invoice } })
      .sort((a, b) => a.number - b.number)
      .map(({ id, label }) => ({ id, label }))
    return open.filter(row => row.type === order.type).map(row => ({ id: row.id, label: 'فاتورة SH' + row.invoice }))
  }
  const loadItemDialogLines = async (orderId: string) => {
    if (!supabase) return
    const state = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle()
    if (state.data && state.data.status !== 'open') { setItemDialogError('الأوردر بقى مقفول أو ملغي، اقفل النافذة واختار أوردر مفتوح.'); return }
    const result = await supabase.from('order_items').select('id,product_id,variant_id,product_name,variant_name,quantity,unit_price,line_total,service_rate,tax_rate,kds_status,kds_partition_id,notes,order_id,wifi_session_id,wifi_slice_index').eq('order_id', orderId).order('created_at')
    if (result.error) { setItemDialogError(describeDbError(result.error, 'تعذر تحميل أصناف الأوردر.')); return }
    setItemDialogError(old => old.startsWith('الأوردر بقى مقفول') ? '' : old)
    setItemDialogItems(((result.data || []) as PosOrderItem[]).map(row => ({ ...row, quantity: Number(row.quantity || 0) })) as ActionLine[])
  }
  const openItemDialog = async (mode: 'transfer' | 'delete', order: PosOrder | undefined) => {
    if (!supabase || !order || hallBusy || order.status !== 'مفتوحة') return
    if (!canOpen(mode === 'delete' ? 'orders.edit' : 'orders.move_items')) return
    setItemDialogMode(mode); setItemDialogOrderId(order.id); setItemDialogError(''); setItemDialogItems([])
    await loadItemDialogLines(order.id)
  }
  const runItemAction = async (rows: QueuedLine[], destinationId: string) => {
    const order = orders.find(row => row.id === itemDialogOrderId)
    if (!supabase || !order || !itemDialogMode || hallBusy) return
    if (order.paid > 0) { setItemDialogError('لا يمكن تعديل أصناف أوردر تم تحصيل مبلغ منه'); return }
    setHallBusy(true); setItemDialogError('')
    try {
      const outcome = itemDialogMode === 'delete'
        ? await deleteOrderLines(order.id, rows)
        : await transferOrderLines(order.id, destinationId, rows)
      if (outcome.error) { setItemDialogError(outcome.error); return }
      if (outcome.notice) setHallActionError(outcome.notice)
      setItemDialogMode(null); setItemDialogOrderId(''); setItemDialogItems([])
      setSelectedHallItemId(''); setSelectedAllItemId('')
    } finally {
      await loadOrders()
      setRefreshVersion(v => v + 1)
      setHallBusy(false)
    }
  }
  // نفس نافذة اختيار الطاولة بتفتح من الصالة ومن تاب الكل، وبتشتغل على الأوردر اللي اتبعتلها.
  const openTablePicker = (mode:'move'|'merge'|'transfer-items', order?: PosOrder | null) => {
    const source = order || selectedHallOrder
    if (!source) return
    if (mode === 'move' && source.type !== 'صالة') { setHallActionError('نقل الطاولة متاح لأوردرات الصالة بس. التيك أواي والدليفري بيتنقلوا من تابهم.'); return }
    setDialogOrderId(source.id)
    setTargetTableId('')
    setTablePickerMode(mode)
  }
  const confirmTableAction = async () => {
    const sourceOrder = dialogOrder
    if (!supabase || !sourceOrder || !targetTableId || hallBusy || !tablePickerMode) return
    const target = diningTables.find(t=>t.id===targetTableId)
    if (!target) return
    const targetOrder = orders.find(o=>o.table_id===target.id && o.status==='مفتوحة')
    if (tablePickerMode==='move' && targetOrder) { setHallActionError('لا يمكن نقل الطلب إلى طاولة مشغولة'); return }
    if (tablePickerMode==='merge' && !targetOrder) { setHallActionError('لا يمكن الدمج مع طاولة فارغة'); return }
    if (targetOrder?.id===sourceOrder.id) return
    setHallBusy(true); setHallActionError('')
    if (tablePickerMode==='move') {
      // النقل بيغيّر الطاولة بس؛ نوع الأوردر بيفضل زي ما هو.
      const result = await supabase.from('orders').update({table_id:target.id,updated_at:new Date().toISOString()}).eq('id',sourceOrder.id)
      if (result.error) setHallActionError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
      else {
        // جلسات الواي فاي بتمشي مع الأوردر للطاولة الجديدة، وإلا الطاولة القديمة تفضل مشغولة للأبد.
        const movedWifi = await supabase.from('wifi_sessions').update({table_id:target.id}).eq('order_id',sourceOrder.id)
        if (movedWifi.error) setHallActionError('اتنقل الأوردر لكن ماقدرتش أنقل جلسة الواي فاي: ' + describeDbError(movedWifi.error, 'تعذر تنفيذ العملية'))
        setSelectedTable(target.id); setTablePickerMode(null); setDialogOrderId(''); await loadOrders()
      }
      setHallBusy(false); return
    }
    if (tablePickerMode === 'transfer-items') {
      // نقل أصناف لطاولة: لو عليها أوردر مفتوح بننقل عليه، ولو فاضية بنعمل أوردر جديد عليها
      // الأول وبعدين ننقل. الطاولة المصدر مش هدف، والطاولة الفاضية هدف صالح زي المشغولة.
      let destinationOrderId = targetOrder?.id || ''
      if (!destinationOrderId) {
        const source = await supabase.from('orders').select('restaurant_id,branch_id,business_day_id').eq('id', sourceOrder.id).maybeSingle()
        if (source.error || !source.data) { setHallActionError('تعذر قراءة الأوردر الأصلي قبل النقل.'); setHallBusy(false); return }
        const created = await supabase.from('orders').insert({
          restaurant_id: source.data.restaurant_id, branch_id: source.data.branch_id, business_day_id: source.data.business_day_id,
          order_type: 'dine_in', table_id: target.id, subtotal: 0, delivery_fee: 0, wifi_amount: 0, discount: 0,
          service_amount: 0, tax_amount: 0, total: 0, paid_amount: 0, status: 'open',
        }).select('id').single()
        if (created.error || !created.data?.id) { setHallActionError(describeDbError(created.error, 'تعذر فتح أوردر على الطاولة دي')); setHallBusy(false); return }
        destinationOrderId = String(created.data.id)
      }
      const moved = await transferOrderLines(sourceOrder.id, destinationOrderId, pendingTransferRows)
      if (moved.error) setHallActionError(moved.error)
      else setHallActionError(moved.notice || '')
      setTablePickerMode(null); setDialogOrderId(''); setTargetTableId(''); setPendingTransferRows([])
      await loadOrders(); setRefreshVersion(v => v + 1)
      setHallBusy(false); return
    }
    if (!targetOrder) { setHallBusy(false); return }
    await mergeOrdersInto(sourceOrder, targetOrder)
    setHallBusy(false)
  }
  // الدمج كله أو مفيش: بنقرا ونراجع الأول، وبعد كده بننقل، ولو أي خطوة فشلت بنرجّع اللي اتنقل.
  const mergeOrdersInto = async (sourceOrder: PosOrder, targetOrder: PosOrder) => {
    if (!supabase) return
    const db = supabase
    // الدمج بيقفل جلسة الواي فاي على الطاولتين الأول، عشان السطور تثبت والأرقام اللي هتتراجع تبقى نهائية.
    const closedSource = await closeWifi(sourceOrder.id)
    if (closedSource.error) { setHallActionError('تعذر قفل جلسة الواي فاي على الطاولة المصدر، فمفيش دمج حصل: ' + closedSource.error); return }
    const closedTarget = await closeWifi(targetOrder.id)
    if (closedTarget.error) { setHallActionError('تعذر قفل جلسة الواي فاي على الطاولة اللي بتدمج فيها، فمفيش دمج حصل: ' + closedTarget.error); return }
    const [sourceRow, targetRow, sourceLines, targetLines, sourcePayments, targetPayments, sourceSessions] = await Promise.all([
      db.from('orders').select('status,discount,wifi_amount,delivery_fee,subtotal,service_amount,tax_amount,total,paid_amount').eq('id', sourceOrder.id).maybeSingle(),
      db.from('orders').select('status,discount,wifi_amount,delivery_fee,subtotal,service_amount,tax_amount,total,paid_amount').eq('id', targetOrder.id).maybeSingle(),
      db.from('order_items').select('id,line_total,service_amount,tax_amount').eq('order_id', sourceOrder.id),
      db.from('order_items').select('id,line_total,service_amount,tax_amount').eq('order_id', targetOrder.id),
      db.from('order_payments').select('id,amount').eq('order_id', sourceOrder.id),
      db.from('order_payments').select('id,amount').eq('order_id', targetOrder.id),
      db.from('wifi_sessions').select('id').eq('order_id', sourceOrder.id)
    ])
    const readError = sourceRow.error || targetRow.error || sourceLines.error || targetLines.error || sourcePayments.error || targetPayments.error || sourceSessions.error
    if (readError || !sourceRow.data || !targetRow.data) { setHallActionError('تعذر قراءة الأوردرين قبل الدمج: ' + (readError ? describeDbError(readError, 'الأوردر غير متاح') : 'الأوردر غير متاح')); return }
    const sourceData = sourceRow.data
    const targetData = targetRow.data
    if (sourceData.status !== 'open') { setHallActionError('الأوردر المصدر مقفول أو ملغي، فمفيش دمج حصل.'); return }
    if (targetData.status === 'cancelled' || targetData.status === 'paid') { setHallActionError('الأوردر اللي بتدمج فيه مقفول أو ملغي، فمفيش دمج حصل.'); return }
    const sumLines = (rows: { line_total?: number | null; service_amount?: number | null; tax_amount?: number | null }[] | null) => ({
      subtotal: Number((rows || []).reduce((total, row) => total + Number(row.line_total || 0), 0).toFixed(2)),
      service: Number((rows || []).reduce((total, row) => total + Number(row.service_amount || 0), 0).toFixed(2)),
      tax: Number((rows || []).reduce((total, row) => total + Number(row.tax_amount || 0), 0).toFixed(2))
    })
    const sourceTotals = sumLines(sourceLines.data)
    const targetTotals = sumLines(targetLines.data)
    const sumPayments = (rows: { amount?: number | null }[] | null) => Number((rows || []).reduce((total, row) => total + Number(row.amount || 0), 0).toFixed(2))
    const paid = Math.max(Number((sumPayments(sourcePayments.data) + sumPayments(targetPayments.data)).toFixed(2)), Number((Number(sourceData.paid_amount || 0) + Number(targetData.paid_amount || 0)).toFixed(2)))
    const subtotal = Number((sourceTotals.subtotal + targetTotals.subtotal).toFixed(2))
    const service = Number((sourceTotals.service + targetTotals.service).toFixed(2))
    const tax = Number((sourceTotals.tax + targetTotals.tax).toFixed(2))
    const deliveryFee = Number(targetData.delivery_fee || 0)
    // سطور الواي فاي بقت جوه الأصناف، فمفيش مبلغ واي فاي منفصل يتضاف هنا.
    const discount = Number((Number(targetData.discount || 0) + Number(sourceData.discount || 0)).toFixed(2))
    const gross = Number((subtotal + service + tax + deliveryFee).toFixed(2))
    // المراجعة قبل أي كتابة: مفيش نقل ولا دفع بيتحرك قبل ما الأرقام تتأكد.
    if (discount > gross) { setHallActionError('خصم الأوردرين أكبر من إجمالي الفاتورة بعد الدمج، فمفيش دمج حصل.'); return }
    const total = Number(Math.max(0, gross - discount).toFixed(2))
    if (paid > total + 0.009) { setHallActionError('إجمالي المدفوعات (' + money(paid) + ' ج.م) أكبر من إجمالي الفاتورة بعد الدمج (' + money(total) + ' ج.م)، فمفيش دمج حصل. راجع المدفوعات الأول.'); return }
    const restoreSourceWifi = async () => { /* جلسة الواي فاي اتقفلت خلاص قبل الدمج؛ مفيش حاجة ترجع شغالة تلقائيًا. */ }
    const sourceItemIds = (sourceLines.data || []).map(row => row.id)
    const sourcePaymentIds = (sourcePayments.data || []).map(row => row.id)
    const sourceSessionIds = (sourceSessions.data || []).map(row => row.id)
    const restoreTarget = async () => {
      await db.from('orders').update({
        subtotal: targetData.subtotal, service_amount: targetData.service_amount, tax_amount: targetData.tax_amount,
        discount: targetData.discount, total: targetData.total, paid_amount: targetData.paid_amount,
        wifi_amount: targetData.wifi_amount, status: targetData.status
      }).eq('id', targetOrder.id)
    }
    const rollback = async () => {
      await restoreSourceWifi()
      if (sourceItemIds.length) await db.from('order_items').update({ order_id: sourceOrder.id }).in('id', sourceItemIds)
      if (sourcePaymentIds.length) await db.from('order_payments').update({ order_id: sourceOrder.id }).in('id', sourcePaymentIds)
      if (sourceSessionIds.length) await db.from('wifi_sessions').update({ order_id: sourceOrder.id, table_id: sourceOrder.table_id }).in('id', sourceSessionIds)
      await restoreTarget()
    }
    const moveItems = sourceItemIds.length ? await db.from('order_items').update({ order_id: targetOrder.id }).in('id', sourceItemIds) : { error: null }
    if (moveItems.error) { await restoreSourceWifi(); setHallActionError('تعذر نقل أصناف الأوردر فاتلغى الدمج: ' + describeDbError(moveItems.error, 'تعذر تنفيذ العملية')); return }
    const movePayments = sourcePaymentIds.length ? await db.from('order_payments').update({ order_id: targetOrder.id }).in('id', sourcePaymentIds) : { error: null }
    if (movePayments.error) { await rollback(); setHallActionError('تعذر نقل مدفوعات الأوردر فاتلغى الدمج: ' + describeDbError(movePayments.error, 'تعذر تنفيذ العملية')); return }
    const moveSessions = sourceSessionIds.length ? await db.from('wifi_sessions').update({ order_id: targetOrder.id, table_id: targetOrder.table_id }).in('id', sourceSessionIds) : { error: null }
    if (moveSessions.error) { await rollback(); setHallActionError('تعذر نقل جلسة الواي فاي فاتلغى الدمج: ' + describeDbError(moveSessions.error, 'تعذر تنفيذ العملية')); return }
    const updateTarget = await db.from('orders').update({
      subtotal, service_amount: service, tax_amount: tax, discount, total, paid_amount: paid, wifi_amount: 0,
      status: paid >= total - 0.009 ? 'paid' : paid > 0 ? 'confirmed' : 'open', updated_at: new Date().toISOString()
    }).eq('id', targetOrder.id)
    if (updateTarget.error) { await rollback(); setHallActionError('تعذر تحديث الأوردر بعد الدمج فاتلغى الدمج: ' + describeDbError(updateTarget.error, 'تعذر تنفيذ العملية')); return }
    // الأوردر المصدر بيتقفل ملغي بس بيفضل محتفظ بقيمته، فالفلوس ما تختفيش من السجل.
    const cancelSource = await db.from('orders').update({ status: 'cancelled', wifi_amount: 0, updated_at: new Date().toISOString() }).eq('id', sourceOrder.id)
    if (cancelSource.error) { await rollback(); setHallActionError('تعذر إقفال الأوردر المصدر فاتلغى الدمج: ' + describeDbError(cancelSource.error, 'تعذر تنفيذ العملية')); return }
    setSelectedTable(targetOrder.table_id || ''); setTablePickerMode(null); setDialogOrderId(''); await loadOrders()
  }
  const printSelectedAllReceipt = () => {
    if (!selectedAllOrder) return
    const table = selectedAllOrder.table_id ? diningTables.find(t=>t.id===selectedAllOrder.table_id) : undefined
    setHallActionError('')
    printModernReceiptInBackground(selectedAllOrder.id, table ? `طاولة ${table.number} - ${table.hallName}` : undefined)
    void loadOrders()
  }
  const printHallReceipt = () => {
    if (!selectedHallOrder) return
    setHallActionError('')
    printModernReceiptInBackground(selectedHallOrder.id, `طاولة ${selected.number} - ${selected.hallName}`)
    void loadOrders()
  }
  // التصدير بياخد يوم التشغيل المفتوح كله من قاعدة البيانات، مش الصفحة اللي على الشاشة بس.
  const exportOrders = async () => {
    if (!supabase) { reportLoadError('قاعدة البيانات غير متصلة.'); return }
    if (exportBusy) return
    const db = supabase
    setExportBusy(true); setExportProgress(0); setLoadError(''); lastLoadErrorRef.current = ''
    try {
      const pageSize = 1000
      const exportDayId = openDayIdRef.current
      if (!exportDayId) { reportLoadError('مفيش يوم تشغيل مفتوح، فمفيش حاجة تتصدّر.'); return }
      type ExportRow = { id: string; invoice_number: number; order_number: number; order_type: string; created_at: string; total: number; paid_amount: number; discount: number; status: string; settled_by_user_id: string | null }
      const collected: ExportRow[] = []
      let offset = 0
      // بنكمّل لحد ما السيرفر يرجّع صفحة فاضية، والمؤشر بيتحرك بعدد الصفوف اللي رجعت فعلًا،
      // فلو السيرفر بيرجّع أقل من الصفحة المطلوبة الملف ماينقصش من غير ما نعرف.
      for (let page = 0; page < 500; page += 1) {
        const query = db.from('orders').select('id,invoice_number,order_number,order_type,created_at,total,paid_amount,discount,status,settled_by_user_id').eq('business_day_id', exportDayId)
        const chunk = await query.order('created_at', { ascending: true }).order('invoice_number', { ascending: true }).range(offset, offset + pageSize - 1)
        if (chunk.error) { reportLoadError('تعذر تجهيز ملف التصدير، جرب تاني.'); return }
        const rows = (chunk.data || []) as ExportRow[]
        if (!rows.length) break
        collected.push(...rows)
        offset += rows.length
        setExportProgress(collected.length)
      }
      // الأوردرات الملغية الفاضية اللي مش بتظهر في القايمة مش هتظهر في الملف كمان.
      const cancelledZero = collected.filter(order => order.status === 'cancelled' && Number(order.total) === 0).map(order => order.id)
      const withItems = new Set<string>()
      for (let start = 0; start < cancelledZero.length; start += 100) {
        const itemRows = await db.from('order_items').select('order_id').in('order_id', cancelledZero.slice(start, start + 100))
        if (!itemRows.error) for (const row of (itemRows.data || []) as { order_id: string }[]) withItems.add(row.order_id)
      }
      const typeLabel = (value: string) => value === 'dine_in' ? 'صالة' : value === 'takeaway' ? 'تيك أواي' : 'دليفري'
      const statusLabel = (value: string) => value === 'paid' ? 'مقفولة' : value === 'cancelled' ? 'ملغية' : 'مفتوحة'
      const rowsToExport = collected.filter(order =>
        !(order.status === 'cancelled' && Number(order.total) === 0 && !withItems.has(order.id)) &&
        (orderTypeFilter === 'الكل' || typeLabel(order.order_type) === orderTypeFilter) &&
        (cashierFilter === 'الكل' || (cashierNames[String(order.settled_by_user_id || '')] || '—') === cashierFilter) &&
        (discountFilter === 'الكل' || (discountFilter === 'فيها خصم' ? Number(order.discount) > 0 : Number(order.discount) === 0)) &&
        (statusFilter === 'الكل' || statusLabel(order.status) === statusFilter) &&
        (!invoiceTerm || String(order.invoice_number).includes(invoiceTerm) || String(order.order_number).includes(invoiceTerm)))
      const rows = [['التاريخ','رقم الفاتورة','رقم الطلب','النوع','الإجمالي','المدفوع','الخصم','الحالة'], ...rowsToExport.map(order => [new Date(order.created_at).toLocaleString('en-GB'), 'SH' + String(order.invoice_number), String(order.order_number), typeLabel(order.order_type), String(order.total), String(order.paid_amount), String(order.discount), statusLabel(order.status)])]
      const csv = '\uFEFF' + rows.map(row=>row.map(cell=>'"'+String(cell).replace(/"/g,'""')+'"').join(',')).join('\n')
      const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}))
      const link = document.createElement('a'); link.href=url; link.download='egsoft-orders.csv'; link.click(); URL.revokeObjectURL(url)
    } finally {
      setExportBusy(false)
    }
  }
  const collectSelectedOrder = async (method: PaymentMethod = paymentMethod) => {
    const order = selectedAllOrder
    if (!order || order.status!=='مفتوحة' || hallBusy) return
    // نفس قاعدة الصالة: الواي فاي بيتقفل الأول وبيتسجل على الدقايق اللي عدّت، وبعدها بنقرا الإجمالي النهائي.
    setHallBusy(true); setHallActionError('')
    const closed = await closeWifi(order.id)
    if (closed.error) setHallActionError('الواي فاي: ' + closed.error + ' — السداد هيكمل بالإجمالي الحالي.')
    const fresh = await supabase!.from('orders').select('total,paid_amount').eq('id', order.id).maybeSingle()
    setHallBusy(false)
    if (fresh.error || !fresh.data) { setHallActionError('تعذر قراءة الأوردر قبل السداد. جرب تاني.'); return }
    const patched: PosOrder = { ...order, total: Number(fresh.data.total || 0), paid: Number(fresh.data.paid_amount || 0), wifi_amount: 0 }
    if (Number((patched.total - patched.paid).toFixed(2)) <= 0) { await settleTableDirect(patched); return }
    openPaymentDialog(patched, method)
  }
  // تاب الكل بيستخدم نفس نوافذ الصالة بدل window.prompt اللي Electron مش بيدعمها.
  const discountSelectedOrder = () => openDiscountDialog(selectedAllOrder)
  const moveSelectedAllOrder = () => openTablePicker('move', selectedAllOrder)
  const mergeSelectedAllOrder = () => openTablePicker('merge', selectedAllOrder)
  const tabs = ([
    { id: 'hall', label: 'الصالة' }, { id: 'takeaway', label: 'التيك أواي' },
    { id: 'delivery', label: 'الدليفري' }, { id: 'all', label: 'الكل' }
  ] as { id: PosSection; label: string }[]).filter(tab => canOpen(`pos.${tab.id}`))

  const visibleTabIds = tabs.map(tab => tab.id).join('|')
  useEffect(() => {
    if (!canOpen(`pos.${section}`) && tabs.length) onSectionChange(tabs[0].id)
  }, [section, visibleTabIds])
  if (!tabs.length) return <div className="access-denied" dir="rtl">ليس لديك صلاحية لأي تابة في شاشة نقاط البيع.</div>

  // قبول الطلب: الأوردر بيتحفظ هنا على طول، بنفس خطوات الحفظ العادي (أسعارنا، خدمة وضريبة،
  // خصم خامات، رقم فاتورة، تذاكر مطبخ)، والقرار بيروح للموقع بعد الحفظ بس. الكاشير مابيدخلش
  // شاشة الطلب الجديد خالص.
  const acceptTableOrder = async (order: TableOrder) => {
    if (tableOrderBusy) return
    const table = diningTables.find(row => String(row.number) === String(order.table_label).trim() || String(row.name || '').trim() === String(order.table_label).trim())
    if (!table) { setTableOrderError('مفيش طاولة بالرقم ده عندنا: ' + order.table_label + '. اظبط الطاولات في الفرع الأول.'); return }
    const openOrder = orders.find(row => row.table_id === table.id && row.status === 'مفتوحة')
    setTableOrderBusy(true); setTableOrderError('')
    try {
      // نفس الطلب اتحفظ قبل كده والقرار بس هو اللي فشل: مابنعملش أوردر تاني.
      let invoiceNumber = 0
      let missingStock: string[] | undefined
      const alreadySaved = tableOrderSavedRef.current?.orderId === order.id ? tableOrderSavedRef.current : null
      if (alreadySaved) invoiceNumber = alreadySaved.invoiceNumber
      else {
        const saved = await acceptTableOrderDirect({
          order, tableId: table.id, existingOrderId: openOrder?.id,
          kitchenOn: screens.kitchen, inventoryOn: screens.inventory, canPrint: canOpen('orders.print'),
        })
        if (!saved.ok) { setTableOrderError(saved.error || 'تعذر حفظ الأوردر.'); return }
        invoiceNumber = Number(saved.invoiceNumber || 0)
        missingStock = saved.missingStock
        tableOrderSavedRef.current = { orderId: order.id, invoiceNumber }
      }

      // الجهاز الفرعي مابيكلمش اللوحة: القرار بيتسجل في قاعدة الرئيسي، والرئيسي هو اللي
      // بيوصّله للوحة وبيعيد المحاولة لو النت قطع.
      if (!isMainDevice()) {
        const recorded = await recordDeviceDecision({ boardOrderId: order.id, accept: true, invoiceNumber, tableOpen: Boolean(openOrder) })
        if (!recorded.ok) {
          setTableOrderError('الأوردر اتحفظ في الكاشير برقم ' + (invoiceNumber ? 'SH' + invoiceNumber : '—') + '، لكن القرار مااتسجلش: ' + (recorded.message || 'حاول تاني') + '. دوس قبول تاني عشان يتبعت لوحده.')
          return
        }
        tableOrderSavedRef.current = null
        setTableOrder(null); setTableOrderPending(0)
        setTableOrderSaved('اتحفظ أوردر طاولة ' + (order.table_label || '—') + (invoiceNumber ? ' · SH' + invoiceNumber : '') + (missingStock?.length ? ' — خامات ناقصة ما اخصمتش: ' + missingStock.join('، ') : ''))
        void refreshCurrentSection()
        return
      }

      const decision = await decideTableOrder({ orderId: order.id, accept: true, appOrderNo: String(invoiceNumber || ''), tableOpen: Boolean(openOrder) })
      if (!decision.ok) {
        // الأوردر اتحفظ في الكاشير، والعميل لسه مستني: بنقولها صريحة بدل ما نرجّع الطلب للطابور
        // ونخاطر بأوردر تاني على نفس الطلب. زرار القبول هيعيد القرار بس.
        setTableOrderError('الأوردر اتحفظ في الكاشير برقم ' + (invoiceNumber ? 'SH' + invoiceNumber : '—') + '، لكن الرد ماوصلش للموقع: ' + (decision.message || 'حاول تاني') + '. دوس قبول تاني عشان يتبعت الرد لوحده.')
        return
      }

      tableOrderSavedRef.current = null
      setTableOrder(null); setTableOrderPending(0)
      setTableOrderSaved('اتحفظ أوردر طاولة ' + (order.table_label || '—') + (invoiceNumber ? ' · SH' + invoiceNumber : '') + (missingStock?.length ? ' — خامات ناقصة ما اخصمتش: ' + missingStock.join('، ') : ''))
      // بنفتح الأوردر اللي اتسجل على طول: الكاشير لازم يشوف الفاتورة اللي اتكتبت،
      // مش يرجع للصالات وهو مش عارف الأوردر راح فين.
      await refreshCurrentSection()
      setSelectedTable(table.id)
    } finally { setTableOrderBusy(false) }
  }

  // رفض الطلب: بيتسجل السبب عندنا وعند الموقع، والعميل بيشوف الجملة المكتوبة جنبه.
  // tableOpen بيقوله إن ده كان إضافة على طلب مفتوح، فالعميل يتقاله إن طلبه الأصلي زي ما هو.
  const refuseTableOrder = async (order: TableOrder, code: string, reason: string) => {
    setTableOrderBusy(true); setTableOrderError('')
    try {
      const table = diningTables.find(row => String(row.number) === String(order.table_label).trim() || String(row.name || '').trim() === String(order.table_label).trim())
      const tableOpen = Boolean(table && orders.some(row => row.table_id === table.id && row.status === 'مفتوحة'))
      if (!isMainDevice()) {
        const recorded = await recordDeviceDecision({ boardOrderId: order.id, accept: false, refuseCode: code, refuseReason: reason, tableOpen })
        if (!recorded.ok) { setTableOrderError(recorded.message || 'تعذر تسجيل الرفض.'); return }
        setTableOrder(null); setTableOrderPending(0)
        return
      }
      const result = await decideTableOrder({ orderId: order.id, accept: false, refuseCode: code, refuseReason: reason, tableOpen })
      if (!result.ok) { setTableOrderError(result.message || 'تعذر إرسال الرفض.'); return }
      setTableOrder(null); setTableOrderPending(0)
    } finally { setTableOrderBusy(false) }
  }

  // لاحقًا: الطلب بيرجع للطابور بدل ما يفضل معلق على الجهاز ده.
  const postponeTableOrder = async (order: TableOrder) => {
    setTableOrderBusy(true); setTableOrderError('')
    try {
      // على الجهاز الفرعي: الطلب بيتشال من طابور الجهاز، والرئيسي هيسجّله تاني في الدورة الجاية.
      const result = isMainDevice() ? await releaseTableOrder(order.id) : await dropDeviceOrder(order.id)
      if (!result.ok) { setTableOrderError(result.message || 'تعذر إرجاع الطلب.'); return }
      setTableOrder(null); setTableOrderPending(0)
    } finally { setTableOrderBusy(false) }
  }

  // قبول طلب منيو: اسم العميل ورقمه بيتسجلوا في قاعدة البرنامج لو الرقم جديد،
  // والأوردر بيتحفظ هنا على طول بنفس خطوات الحفظ العادي (أسعارنا، خدمة وضريبة،
  // خصم خامات، رقم فاتورة، تذاكر مطبخ) — الكاشير مابيدخلش شاشة التسجيل.
  // الطلب اللي متسجل لجهاز (نوعه على أكتر من جهاز أو على جهاز تاني) بيتمسك الأول،
  // وأول جهاز يمسكه هو اللي بيحفظ ويقرر، والقرار بيروح للموقع مرة واحدة.
  const acceptMenuOrder = async (order: MenuOrder, readyMinutes: number) => {
    if (menuOrderBusy) return
    setMenuOrderBusy(true); setMenuOrderError('')
    try {
      const deviceId = deviceIdentity?.deviceId || ''
      const claim = await claimDeviceMenuOrder(order.id, deviceId)
      if (claim === 'taken') {
        setMenuOrderError('الطلب ده اتاخد على جهاز تاني، فاتقفل هنا.')
        setMenuOrder(null); setMenuOrderPending(0)
        return
      }
      let invoiceNumber = 0
      let missingStock: string[] | undefined
      let newCustomer = false
      const alreadySaved = menuOrderSavedRef.current?.orderId === order.id ? menuOrderSavedRef.current : null
      if (alreadySaved) invoiceNumber = alreadySaved.invoiceNumber
      else {
        const saved = await acceptMenuOrderDirect({
          order, kitchenOn: screens.kitchen, inventoryOn: screens.inventory, canPrint: canOpen('orders.print'),
        })
        if (!saved.ok) { setMenuOrderError(saved.error || 'تعذر حفظ الأوردر.'); return }
        invoiceNumber = Number(saved.invoiceNumber || 0)
        missingStock = saved.missingStock
        newCustomer = Boolean(saved.newCustomer)
        menuOrderSavedRef.current = { orderId: order.id, invoiceNumber }
      }

      const savedMessage = 'اتحفظ أوردر ' + (order.kind === 'delivery' ? 'دليفري' : 'تيك أواي') + ' لـ ' + (order.customer_name || 'عميل')
        + (invoiceNumber ? ' · فاتورة ' + invoiceNumber : '') + ' · جاهز بعد ' + readyMinutes + ' دقيقة'
        + (newCustomer ? ' · العميل اتسجل جديد' : '')
        + (missingStock?.length ? ' — خامات ناقصة ما اخصمتش: ' + missingStock.join('، ') : '')

      if (claim === 'claimed') {
        const recorded = await recordDeviceMenuDecision({ boardOrderId: order.id, accept: true, deviceId, invoiceNumber, readyMinutes })
        if (!recorded.ok) {
          setMenuOrderError('الأوردر اتحفظ في الكاشير برقم ' + (invoiceNumber || '—') + '، لكن القرار مااتسجلش: ' + (recorded.message || 'حاول تاني') + '. دوس قبول تاني عشان يتبعت لوحده.')
          return
        }
        // الرئيسي هو اللي بيوصّل القرار للوحة: بنبعته على طول بدل ما نستنى دورة التوصيل.
        if (isMainDevice()) await relayMenuDecisionNow(order.id)
        menuOrderSavedRef.current = null
        setMenuOrder(null); setMenuOrderPending(0)
        setMenuOrderSaved(savedMessage)
        void refreshCurrentSection()
        return
      }

      // الطلب مش متسجل هنا: الرئيسي بيتعامل مع اللوحة على طول زي الأول.
      if (!isMainDevice()) {
        setMenuOrderError('الطلب مش متسجل على الجهاز ده، فمش هينبع من هنا. اقفل النافذة وجرّب تاني.')
        return
      }
      const decision = await decideMenuOrder({ orderId: order.id, accept: true, appOrderNo: String(invoiceNumber || ''), readyMinutes })
      if (!decision.ok) {
        // الأوردر اتحفظ والعميل مستني: بنقولها صريحة بدل ما نرجع الطلب للطابور ونخاطر بأوردر تاني.
        setMenuOrderError('الأوردر اتحفظ في الكاشير برقم ' + (invoiceNumber || '—') + '، لكن الرد ماوصلش للموقع: ' + (decision.message || 'حاول تاني') + '. دوس قبول تاني عشان يتبعت الرد لوحده.')
        return
      }

      menuOrderSavedRef.current = null
      setMenuOrder(null); setMenuOrderPending(0)
      setMenuOrderSaved(savedMessage)
      void refreshCurrentSection()
    } finally { setMenuOrderBusy(false) }
  }

  // رفض طلب منيو: بيتسجل السبب عندنا وعند الموقع، والعميل بيشوف الجملة المكتوبة جنبه.
  const refuseMenuOrder = async (order: MenuOrder, code: string, reason: string) => {
    setMenuOrderBusy(true); setMenuOrderError('')
    try {
      const deviceId = deviceIdentity?.deviceId || ''
      const claim = await claimDeviceMenuOrder(order.id, deviceId)
      if (claim === 'taken') {
        setMenuOrderError('الطلب ده اتاخد على جهاز تاني، فاتقفل هنا.')
        setMenuOrder(null); setMenuOrderPending(0)
        return
      }
      if (claim === 'claimed') {
        const recorded = await recordDeviceMenuDecision({ boardOrderId: order.id, accept: false, deviceId, refuseCode: code, refuseReason: reason })
        if (!recorded.ok) { setMenuOrderError(recorded.message || 'تعذر تسجيل الرفض.'); return }
        if (isMainDevice()) await relayMenuDecisionNow(order.id)
        setMenuOrder(null); setMenuOrderPending(0)
        return
      }
      if (!isMainDevice()) {
        setMenuOrderError('الطلب مش متسجل على الجهاز ده، فمش هينبع من هنا.')
        return
      }
      const result = await decideMenuOrder({ orderId: order.id, accept: false, refuseCode: code, refuseReason: reason })
      if (!result.ok) { setMenuOrderError(result.message || 'تعذر إرسال الرفض.'); return }
      setMenuOrder(null); setMenuOrderPending(0)
    } finally { setMenuOrderBusy(false) }
  }

  // لاحقًا: الطلب بيرجع للطابور بدل ما يفضل معلق على الجهاز ده.
  const postponeMenuOrder = async (order: MenuOrder) => {
    setMenuOrderBusy(true); setMenuOrderError('')
    try {
      const claim = await claimDeviceMenuOrder(order.id, deviceIdentity?.deviceId || '')
      if (claim === 'taken') { setMenuOrder(null); setMenuOrderPending(0); return }
      if (claim === 'claimed') {
        await dropDeviceMenuOrder(order.id)
        setMenuOrder(null); setMenuOrderPending(0)
        return
      }
      if (!isMainDevice()) { setMenuOrder(null); setMenuOrderPending(0); return }
      const result = await releaseMenuOrder(order.id)
      if (!result.ok) { setMenuOrderError(result.message || 'تعذر إرجاع الطلب.'); return }
      setMenuOrder(null); setMenuOrderPending(0)
    } finally { setMenuOrderBusy(false) }
  }
  const tableOrderNoticeKind = tableOrderNotice({ mainDevice: isMainDevice(), linked: tableOrderLinked, unreachable: tableOrderUnreachable })
  // أول طلب على الطاولة: مفيش أوردر مفتوح عليها في الكاشير دلوقتي.
  const tableOrderOpenOnTable = (() => {
    if (!tableOrder) return false
    const label = String(tableOrder.table_label).trim()
    const table = diningTables.find(row => String(row.number) === label || String(row.name || '').trim() === label)
    return Boolean(table && orders.some(row => row.table_id === table.id && row.status === 'مفتوحة'))
  })()

  return (
    <div className={`pos-layout ${section === 'hall' ? 'hall-layout' : ''} pos-fixed-layout`}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src={logoUrl} alt="EG SOFT" /><div><b>{restaurantName || 'EGSOFT'}</b><small>{branchName || 'فرع رئيسي'}</small></div></div>
        <div className="global-search"><Search size={17}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث عن طاولة أو فاتورة أو رقمها"/></div>
        <div className={shiftOpen === true ? 'shift' : shiftOpen === false ? 'shift closed' : 'shift unknown'}><span className={shiftOpen === true ? 'live-dot' : shiftOpen === false ? 'live-dot closed' : 'live-dot unknown'}/> {shiftOpen === true ? 'الوردية مفتوحة' : shiftOpen === false ? 'مفيش وردية مفتوحة' : 'جارٍ التحقق من الوردية'}</div>
        {/* الشريط الجانبي بيظهر في شاشة الصالة بس، فباقي الشاشات بتعرض حالة الاتصال في شريط العنوان */}
        {section !== 'hall' && <ConnectionStatus/>}
        <div className="clock"><LiveClock/></div>
      </header>

      <main className="workspace pos-fixed-workspace">
        {dayMissing && <div className="dining-pos-error" style={{ marginBottom: 12 }}>مفيش يوم تشغيل مفتوح. افتح يوم من شاشة الإيراد اليومي الأول، وبعدها الأوردرات هتظهر هنا.</div>}
        {loadError && <div className="dining-pos-error" style={{ marginBottom: 12 }}>{loadError} <button type="button" className="pos-refresh-btn" onClick={() => void refreshCurrentSection()}>إعادة المحاولة</button></div>}
        <div className="toolbar">
          {/* كل تابة ليها صلاحية: pos.hall / pos.takeaway / pos.delivery / pos.all */}
          <div className="tabs">{tabs.map(tab => {
            const allowed = canUsePosTab(canOpen, tab.id)
            return <button key={tab.id} className={section === tab.id ? 'tab active' : 'tab'} disabled={!allowed} title={allowed ? undefined : 'مش ضمن صلاحياتك'} onClick={() => { if (allowed) onSectionChange(tab.id) }}>{tab.label}</button>
          })}</div>
          {section !== 'hall' && <div className="pos-invoice-search"><Search size={16}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث برقم الفاتورة أو الطلب أو العميل..."/></div>}
          {/* الكل بيقرأ التاريخ مرة واحدة، والتحديث بزر، ومكتوب آخر تحديث حصل إمتى. */}
          {section === 'all' && <div className="pos-sync">{historyTruncated && <span className="pos-last-updated">القايمة فيها {allFilteredOrders.filter(order=>order.status!=='مفتوحة').length} أوردر مقفول بس (الحد الأقصى {HISTORY_PAGE_SIZE})، وفيه أقدم منهم. ضيّق المدة لعرض الأقدم.</span>}<span className="pos-last-updated">آخر تحديث: {timeLabel(lastSyncAt)}</span><button type="button" className="pos-refresh-btn" onClick={() => void refreshCurrentSection()}><RefreshCw size={15}/> تحديث</button></div>}
          <button className="primary-btn" disabled={!canOpen('orders.create') && !canOpen('orders.edit')} onClick={() => { if (section === 'hall' && !selectedTable) { setHallActionError('اختار الطاولة الأول.'); return } if (selectedHallOrder && !canOpen('orders.edit')) { setHallActionError('ليس لديك صلاحية تعديل الأوردر.'); return } if (!selectedHallOrder && !canOpen('orders.create')) { setHallActionError('ليس لديك صلاحية إنشاء أوردر.'); return } onNewOrder(section === 'hall' ? selectedTable : undefined, section === 'hall' ? selectedHallOrder?.id : undefined) }}><Plus size={17}/> طلب جديد</button>
        </div>

        {section === 'hall' ? (
          <div className="hall-workspace-content">
            <section className="tables-panel panel">
              <div className="section-heading"><div><h2><LayoutGrid size={19}/> الطاولات</h2></div><span className="muted">{visibleTables.length} طاولة</span></div>
              {diningError && <p className="dining-pos-error">{diningError}</p>}
              {diningLoading ? <p className="dining-pos-empty">جارٍ تحميل الطاولات...</p> : visibleTables.length ? <div className="tables-grid">{visibleTables.map(table => {
                const tableOrder = orders.find(order => order.table_id === table.id && order.status === 'مفتوحة')
                const tableWifi = wifiSessions.some(session => session.table_id===table.id && wifiSessionActive(session))
                const hasOpenOrder = !!tableOrder
                const hasActivity = hasOpenOrder || tableWifi
                const isPrinted = !!tableOrder?.printed_at
                return <button key={table.id} onClick={() => {
                  setSelectedTable(table.id)
                  const openOrder = orders.find(order => order.table_id === table.id && order.status === 'مفتوحة')
                  if (!openOrder && !tableWifi && canOpen('orders.create')) onNewOrder(table.id, undefined, 'صالة')
                }} className={`table-card ${selectedTable === table.id ? 'selected' : ''} ${hasActivity ? 'occupied' : 'available'} ${isPrinted ? 'printed' : ''}`} style={hasActivity ? { backgroundColor: isPrinted ? (selectedTable === table.id ? '#ffe0e0' : '#ffebeb') : (selectedTable === table.id ? '#d7eaff' : '#e6f2ff'), borderColor: isPrinted ? '#df7777' : (selectedTable === table.id ? '#1478d4' : '#65a9e8'), color: isPrinted ? '#b83232' : '#126fbe' } : undefined}>
                <div className="table-number">طاولة {table.number}</div><div className="table-hall-name">{table.hallName}</div>
              </button>
              })}</div> : <p className="dining-pos-empty">{diningTables.length ? 'الجهاز ده مالوش طاولات في الصالات المتعلمة عليه. علّم على صالة تانية من إعدادات الطاولات.' : 'لا توجد طاولات هنا. أضف طاولات للصالة مباشرة أو أنشئ منطقة من إدارة الطابعات والطاولات.'}</p>}
            </section>
            <div className="hall-splitter" role="separator" aria-orientation="horizontal" title="اسحب لتغيير ارتفاع الشريط السفلي" onPointerDown={startStripDrag}><span/></div>
            <div className="bottom-grid" ref={stripRef} style={{ height: bottomStripHeight, minHeight: bottomStripHeight }}>
              <section className="panel payment-panel">
                <div className="action-grid">
                  <button className="action-tile green" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.pay')} onClick={() => void collectHallOrder('cash')}><CreditCard/> سداد نقدي</button>
                  <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.discount') || Boolean(discountLockedReason(selectedHallOrder))} onClick={() => openDiscountDialog(selectedHallOrder)}><span>%</span> خصم على قيمة الفاتورة</button>
                  <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.print')} onClick={() => void printHallReceipt()}><Printer/> طباعة فاتورة العميل</button>
                  <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.pay')} onClick={() => void clearHallTableAsPaid()}><ReceiptText/> إفراغ الطاولة</button>
                  <button className="action-tile danger" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.cancel')} onClick={()=>void openCancelOrder(selectedHallOrder)}><Trash2/> إلغاء الطلب</button>
                </div>
              </section>
              <section className="panel detail-panel">
                <div className="hall-items-scroll">
                  <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
                  {hallItems.map(item => <div className={selectedHallItemId===item.id?'item-row selected-order-row':'item-row'} key={item.id} onClick={()=>setSelectedHallItemId(item.id)}><span>{item.variant_name ? item.product_name + ' - ' + item.variant_name : item.product_name}</span><span>{item.quantity}</span><span>{money(item.unit_price)}</span><span>{money(item.line_total)}</span></div>)}
                   {selectedWifiSession && <div className="item-row wifi-order-info-row"><span>واي فاي — بدأت {formatWifiClock(selectedWifiSession.started_at)}{selectedWifiSession.status === 'running' ? '' : selectedWifiSession.status === 'paused' ? ' (متوقفة مؤقتًا)' : ' (خلصت)'}</span><span>{formatWifiElapsed(selectedWifiElapsed)}</span><span>—</span><span>—</span></div>}
                </div>

                <div className="totals"><div><small>المجموع</small><b>{money(selectedHallOrder?.subtotal || 0)}</b></div><div><small>الخدمة</small><b>{money(selectedHallOrder?.service_amount || 0)}</b></div><div><small>الضريبة</small><b>{money(selectedHallOrder?.tax_amount || 0)}</b></div><div><small>الخصم</small><b>{money(selectedHallOrder?.discount || 0)}</b></div><div className="grand-total"><small>الإجمالي</small><b>{money(selectedHallOrder?.total || 0)} ج.م</b></div></div>
              </section>
              <section className="panel movement-panel"><div className="action-grid">
                <button className="action-tile" disabled={!selectedTable || !selectedHallOrder || hallBusy || !canOpen('orders.edit')} onClick={() => onNewOrder(selectedTable, selectedHallOrder?.id)}><Plus/> إضافة أصناف إلى الطلب</button><button className="action-tile" disabled={!selectedHallOrder || selectedHallOrder.paid>0 || hallBusy || !canOpen('orders.edit')} onClick={() => void openItemDialog('delete', selectedHallOrder)}><Trash2/> حذف أصناف من الطلب</button>
                <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.move_order')} onClick={() => openTablePicker('move', selectedHallOrder)}><ArrowLeftRight/> نقل الطاولة إلى طاولة أخرى</button><button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.merge_tables')} onClick={() => openTablePicker('merge')}><Merge/> دمج الطاولتين</button>
                <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.move_items')} onClick={()=>void openItemDialog('transfer', selectedHallOrder)}><ReceiptText/> نقل أصناف</button>
              </div></section>
            </div>
          </div>
        ) : (
          section === 'delivery' ? <DeliveryPage onAddItems={(orderId,kind)=>onNewOrder(undefined,orderId,kind)} search={invoiceSearch} canOpen={canOpen} /> : section === 'takeaway' ? <TakeawayPage onAddItems={(orderId,kind)=>onNewOrder(undefined,orderId,kind)} search={invoiceSearch} canOpen={canOpen} /> : (
            <div className="all-orders-page">
              <section className="panel all-filter-panel">
                <div className="all-filter-row">
                  <label>نوع الطلب<select value={orderTypeFilter} onChange={e=>setOrderTypeFilter(e.target.value)}><option>الكل</option><option>صالة</option><option>دليفري</option><option>تيك أواي</option></select></label>
                  <label>كاشير التسوية<select value={cashierFilter} onChange={e=>setCashierFilter(e.target.value)}><option>الكل</option>{Object.entries(cashierNames).map(([id,name])=><option key={id} value={name||'—'}>{name||'—'}</option>)}</select></label>
                  <label>طريقة الدفع<select value={methodFilter} onChange={e=>setMethodFilter(e.target.value)}><option>الكل</option>{paymentMethodChoices.map(method=><option key={method} value={method}>{method}</option>)}</select></label>
                  <label>الخصم<select value={discountFilter} onChange={e=>setDiscountFilter(e.target.value)}><option>الكل</option><option>فيها خصم</option><option>من غير خصم</option></select></label>
                  <label>الحالة<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option>الكل</option><option>مفتوحة</option><option>مقفولة</option><option>تم التسليم للطيار</option><option>ملغية</option></select></label>
                  
                  <button className="primary-btn" onClick={()=>void loadOrders()}>عرض</button>{canOpen('orders.export') && <button className="export-btn" onClick={()=>void exportOrders()} disabled={exportBusy}>{exportBusy ? `بيتصدّر... ${exportProgress}` : 'تصدير'}</button>}
                </div>
                {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
              </section>
              <section className="panel all-invoices-panel">
                <div className="all-invoices-title"><b>فواتير المبيعات</b><small>اضغط على أي سطر لعرض تفاصيل الفاتورة</small></div>
                <div className="orders-table-wrap" ref={allListRef} onScroll={loadMoreAllRows}><table className="orders-table all-invoices-table"><thead><tr>{['التاريخ','رقم الفاتورة','رقم الطلب','النوع','رقم الطاولة','طريقة السداد','كاشير التسوية','جهاز التسوية','وقت الطلب','القيمة المطلوبة مع الضريبة والمصروفات','الخصم','المدفوع','الباقي','الحالة'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{allVisibleOrders.map(o=><AllInvoiceRow key={o.id} order={o} selected={selectedInvoice===String(o.invoice)} tableLabel={tableLabelsByOrderId[o.id] || '—'} paymentLabel={paymentMethodLabelsByOrder[o.id] || (o.paid>0 ? 'غير محددة' : '—')} settledName={cashierNames[o.settled_by || ''] || ''} deviceNameFor={nameOfDevice} onSelect={selectInvoice} />)}</tbody></table>{!allVisibleOrders.length && !loadError && <div className="empty-order-items">{lastSyncAt ? 'لا توجد فواتير في المدة المختارة' : 'جارٍ تحميل الفواتير...'}</div>}{allHiddenCount>0 && <div className="orders-load-more"><span>بيتم عرض {allVisibleOrders.length} من {allFilteredOrders.length} فاتورة — باقي الفواتير بتنزل لوحدها وانت بتنزل</span></div>}</div>
              </section>
              <div className="all-order-bottom">
                <section className="panel all-payment-panel"><div className="all-pay-actions"><button className="all-cash" onClick={()=>void collectSelectedOrder('cash')} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> نقدي</button><button onClick={()=>{setPaymentMethod('card');void collectSelectedOrder('card')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> فيزا</button><button onClick={()=>{setPaymentMethod('wallet');void collectSelectedOrder('wallet')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Smartphone/> محفظة إلكترونية</button><button onClick={()=>{setPaymentMethod('instapay');void collectSelectedOrder('instapay')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Zap/> انستا باي</button><button onClick={()=>{setPaymentMethod('bank_transfer');void collectSelectedOrder('bank_transfer')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Landmark/> تحويل بنكي</button><button onClick={()=>void discountSelectedOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.discount')}>% خصم</button><button onClick={()=>void openCancelOrder(selectedAllOrder)} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.cancel')}><Trash2/> إلغاء الأوردر</button><button onClick={()=>void printSelectedAllReceipt()} disabled={!selectedAllOrder || hallBusy || !canOpen('orders.print')}><Printer/> طباعة الفاتورة</button></div></section>
                <section className="panel all-items-panel"><div className="all-items-scroll"><div className="all-lower-heading"><b>أصناف الفاتورة</b><span>فاتورة {selectedAllOrder ? 'SH'+selectedAllOrder.invoice : '—'}</span><span>كاشير التسوية: {(selectedAllOrder && cashierNames[selectedAllOrder.settled_by || '']) || '—'}</span><span>جهاز التسوية: {(selectedAllOrder && selectedAllOrder.closed_device) ? nameForDevice(deviceNames, selectedAllOrder.closed_device) : '—'}</span><span>{selectedAllOrder?.type || '—'}</span>{selectedAllOrder?.type==='صالة' && <span>{(() => { const table=diningTables.find(t=>t.id===selectedAllOrder.table_id); return table ? `طاولة ${table.number} - ${table.hallName}` : 'بيانات الطاولة غير متاحة' })()}</span>}<span className={selectedAllOrder?.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{selectedAllOrder?.status || '—'}</span></div><div className="all-payment-method-summary"><b>طريقة السداد:</b> <strong>{allPaymentSummary}</strong></div><div className="all-item-head"><span>الصنف</span><span>السعر</span><span>الكمية</span><span>القيمة</span></div>{allItems.map(item=><div className={selectedAllItemId===item.id?'all-item-row selected-order-row':'all-item-row'} key={item.id} onClick={()=>setSelectedAllItemId(item.id)}><span>{item.variant_name ? item.product_name + ' - ' + item.variant_name : item.product_name}</span><span>{money(item.unit_price)}</span><span>{item.quantity}</span><span>{money(item.line_total)}</span></div>)}</div><div className="all-totals"><span>المجموع <b>{money(selectedAllOrder?.subtotal || 0)}</b></span>{Number(selectedAllOrder?.delivery_fee||0)>0 && <span>التوصيل <b>{money(selectedAllOrder?.delivery_fee||0)}</b></span>}<span>الخدمة <b>{money(selectedAllOrder?.service_amount || 0)}</b></span><span>الضريبة <b>{money(selectedAllOrder?.tax_amount || 0)}</b></span><span>الخصم <b>{money(selectedAllOrder?.discount || 0)}</b></span><span>الإجمالي <b>{money(selectedAllOrder?.total || 0)}</b></span><span>المدفوع <b>{money(selectedAllOrder?.paid || 0)}</b></span><span>الباقي <b>{money(Math.max(0,(selectedAllOrder?.total || 0)-(selectedAllOrder?.paid || 0)))}</b></span></div></section>
                <section className="panel all-movement-panel"><div className="all-movement-actions"><button disabled={!canOpen('orders.edit')} onClick={()=>selectedAllOrder ? onNewOrder(selectedAllOrder.table_id || undefined, selectedAllOrder.id, selectedAllOrder.type==='صالة'?'صالة':selectedAllOrder.type==='تيك أواي'?'تيك أواي':'دليفري') : undefined}><Plus/> إضافة أصناف</button><button onClick={()=>void openItemDialog('delete', selectedAllOrder)} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || selectedAllOrder.paid>0 || !canOpen('orders.edit')}><Trash2/> حذف أصناف</button><button onClick={()=>void mergeSelectedAllOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.merge_tables')}><Merge/> دمج طاولات</button><button onClick={()=>void moveSelectedAllOrder()} disabled={!selectedAllOrder?.table_id || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.move_order')}><ArrowLeftRight/> نقل طاولة</button><button onClick={()=>void openItemDialog('transfer', selectedAllOrder)} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.move_items')}><ReceiptText/> نقل أصناف</button></div></section>
              </div>
            </div>
          )
        )}
      </main>
      {cancelDialogOpen && cancelTarget && (
        <CancelOrderDialog
          invoiceLabel={'فاتورة SH' + cancelTarget.invoice}
          items={cancelItems}
          driverReceived={Boolean(cancelTarget.delivery_driver_received)}
          busy={hallBusy}
          error={hallActionError}
          onClose={() => setCancelDialogOpen(false)}
          onConfirm={(prepared, reason) => void runCancel(cancelTarget, prepared, reason)}
        />
      )}
      {itemDialogMode && itemDialogOrder && (
        <OrderLinesDialog
          mode={itemDialogMode}
          invoiceLabel={'فاتورة SH' + itemDialogOrder.invoice}
          items={itemDialogItems}
          destinations={[]}
          pickTable={itemDialogMode === 'transfer'}
          busy={hallBusy}
          error={itemDialogError}
          onClose={() => { setItemDialogMode(null); setItemDialogOrderId(''); setItemDialogItems([]) }}
          onConfirm={(rows, destinationId) => {
            // نقل الأصناف: بعد ما يختار الأصناف والكميات، الشاشة اللي بتفتح هي طاولات المحل
            // كلها (مشغولة وفاضية)، مش قايمة أوردرات مفتوحة.
            if (itemDialogMode === 'transfer' && !destinationId) {
              setPendingTransferRows(rows)
              setItemDialogMode(null); setItemDialogOrderId(''); setItemDialogItems([])
              openTablePicker('transfer-items', itemDialogOrder)
              return
            }
            void runItemAction(rows, destinationId)
          }}
          onRefresh={() => loadItemDialogLines(itemDialogOrder.id)}
        />
      )}
      {tablePickerMode && dialogOrder && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog table-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="table-picker-title">
            <h2 id="table-picker-title">{tablePickerMode==='move'?'اختار الطاولة المتاحة لنقل الأوردر إليها':tablePickerMode==='merge'?'اختار الطاولة المشغولة لدمج الأوردر معها':'اختار أي طاولة لنقل الأصناف إليها'}</h2>
            <div className="table-picker-grid">
              {visibleTables.map(table=>{
                const occupied=orders.some(order=>order.table_id===table.id && order.status==='مفتوحة')
                // الطاولة اللي فيها الأوردر نفسه مش هدف صالح، لا للنقل ولا للدمج.
                const isSourceTable=table.id===dialogOrder?.table_id
                const disabled=isSourceTable||(tablePickerMode==='move'?occupied:tablePickerMode==='merge'?!occupied:false)
  return <button key={table.id} type="button" disabled={disabled || hallBusy} className={`table-picker-option ${disabled?'disabled':''} ${targetTableId===table.id?'chosen':''}`} onClick={()=>setTargetTableId(table.id)}>
                  <b>طاولة {table.number}</b><small>{table.hallName}</small><span>{occupied?'مشغولة':'متاحة'}</span>
                </button>
              })}
            </div>
            <div className="pos-dialog-actions"><button onClick={()=>setTablePickerMode(null)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmTableAction()} disabled={!targetTableId || hallBusy || !canOpen(tablePickerMode==='merge'?'orders.merge_tables':'orders.move_order')}>تأكيد {tablePickerMode==='merge'?'الدمج':'النقل'}</button></div>
          </section>
        </div>
      )}
      {cashDialogOpen && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog hall-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="cash-dialog-title">
            <h2 id="cash-dialog-title">سداد الأوردر</h2><p className="payment-dialog-invoice">فاتورة {paymentOrderId ? 'SH'+(orders.find(order=>order.id===paymentOrderId)?.invoice || '') : ''}</p>
            <div className="hall-payment-methods">
              <button type="button" className={hallPaymentMethod==='cash'?'selected':''} onClick={()=>setHallPaymentMethod('cash')} disabled={hallBusy}><CreditCard/><b>نقدي</b></button>
              <button type="button" className={hallPaymentMethod==='card'?'selected':''} onClick={()=>setHallPaymentMethod('card')} disabled={hallBusy}><CreditCard/><b>فيزا</b></button>
              <button type="button" className={hallPaymentMethod==='wallet'?'selected':''} onClick={()=>setHallPaymentMethod('wallet')} disabled={hallBusy}><CreditCard/><b>محفظة إلكترونية</b></button>
              <button type="button" className={hallPaymentMethod==='instapay'?'selected':''} onClick={()=>setHallPaymentMethod('instapay')} disabled={hallBusy}><Zap/><b>انستا باي</b></button>
              <button type="button" className={hallPaymentMethod==='bank_transfer'?'selected':''} onClick={()=>setHallPaymentMethod('bank_transfer')} disabled={hallBusy}><Landmark/><b>تحويل بنكي</b></button>
            </div>
            <div className="hall-payment-fields">
              <label>المبلغ المطلوب سداده<input value={cashDue.toFixed(2)} readOnly /></label>
              <label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(normalizeAmountInput(e.target.value))} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
            </div>
            <div className={cashReceived.trim()!=='' && Number(cashReceived)-cashDue<0?'hall-payment-balance negative':'hall-payment-balance'}>
              <span>الباقي / الزيادة</span>
              <b>{money(cashReceived.trim()===''?0:Number(cashReceived)-cashDue)} ج.م</b>
            </div>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions"><button onClick={()=>{setCashDialogOpen(false);setPaymentOrderId('')}} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmCashPayment()} disabled={hallBusy || !canOpen('orders.pay') || cashDue<=0 || (cashReceived.trim()!=='' && (!Number.isFinite(Number(cashReceived)) || Number(cashReceived)<cashDue))}>تأكيد السداد</button></div>
          </section>
        </div>
      )}
      {discountDialogOpen && dialogOrder && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog hall-payment-dialog discount-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="discount-dialog-title">
            <h2 id="discount-dialog-title">الخصم والسداد</h2>
            <p className="payment-dialog-invoice">فاتورة SH{dialogOrder.invoice}</p>
            <div className="discount-kind-options">
              <button type="button" className={discountKind==='percent'?'selected':''} onClick={()=>setDiscountKind('percent')} disabled={hallBusy}>نسبة مئوية %</button>
              <button type="button" className={discountKind==='amount'?'selected':''} onClick={()=>setDiscountKind('amount')} disabled={hallBusy}>مبلغ ثابت</button>
            </div>
            <label className="discount-value-field">قيمة الخصم<input type="text" inputMode="decimal" value={discountValue} onChange={e=>setDiscountValue(normalizeAmountInput(e.target.value))} placeholder={discountKind==='percent'?'مثال: 10':'مثال: 50'} disabled={hallBusy}/></label>
            {dialogExistingDiscount > 0 && <div className="pos-dialog-change"><span>خصم مسجل على الفاتورة</span><b>{money(dialogExistingDiscount)} ج.م</b></div>}
            <div className="pos-dialog-change"><span>إجمالي الخصم بعد الإضافة</span><b>{money(dialogTotalDiscount)} ج.م</b></div>
            <div className="hall-payment-methods">
              <button type="button" className={hallPaymentMethod==='cash'?'selected':''} onClick={()=>setHallPaymentMethod('cash')} disabled={hallBusy}><Banknote/><b>نقدي</b></button>
              <button type="button" className={hallPaymentMethod==='card'?'selected':''} onClick={()=>setHallPaymentMethod('card')} disabled={hallBusy}><CreditCard/><b>فيزا</b></button>
              <button type="button" className={hallPaymentMethod==='wallet'?'selected':''} onClick={()=>setHallPaymentMethod('wallet')} disabled={hallBusy}><Smartphone/><b>محفظة إلكترونية</b></button>
              <button type="button" className={hallPaymentMethod==='instapay'?'selected':''} onClick={()=>setHallPaymentMethod('instapay')} disabled={hallBusy}><Zap/><b>انستا باي</b></button>
              <button type="button" className={hallPaymentMethod==='bank_transfer'?'selected':''} onClick={()=>setHallPaymentMethod('bank_transfer')} disabled={hallBusy}><Landmark/><b>تحويل بنكي</b></button>
            </div>
            <div className="hall-payment-fields">
              <label>المبلغ المطلوب سداده<input value={discountDialogDue.toFixed(2)} readOnly/></label>
              <label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(normalizeAmountInput(e.target.value))} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
            </div>
            <div className={cashReceived.trim()!=='' && Number(cashReceived)-discountDialogDue<0?'hall-payment-balance negative':'hall-payment-balance'}>
              <span>الباقي / الزيادة</span><b>{money(cashReceived.trim()===''?0:Number(cashReceived)-discountDialogDue)} ج.م</b>
            </div>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions">{dialogExistingDiscount > 0 && dialogOrder.status === 'open' && Number(dialogOrder.paid || 0) === 0 && !dialogOrder.delivery_driver_received && <button onClick={() => void clearHallDiscount()} disabled={hallBusy}>إلغاء الخصم المسجل</button>}<button onClick={()=>setDiscountDialogOpen(false)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmDiscount()} disabled={hallBusy || !canOpen('orders.discount') || !discountValue.trim()}>تأكيد الخصم والسداد</button></div>
          </section>
        </div>
      )}
      {section === 'hall' && (
      <aside className="right-rail">
        <div className="rail-status"><ConnectionStatus/></div>
        <div className="rail-brand"><div className="rail-user">EG</div><div><b>{restaurantName || 'EGSOFT'}</b><small>{branchName || 'فرع رئيسي'}</small></div></div>
        <div className="rail-selected-table"><small>الطاولة المحددة</small><b>{selected.number ? 'طاولة ' + selected.number : 'لا توجد طاولة محددة'}</b><span>{selected.occupied ? 'مشغولة' : 'متاحة'}</span></div>
        <div className="rail-selected-table rail-selected-money"><small>إجمالي فلوس طاولات الجهاز المشغولة</small><strong>{money(busyTablesTotal)} <small>ج.م</small></strong></div>
        <button className="rail-action" onClick={onBackToAdmin}><LayoutGrid/> لوحة الإدارة</button>
        <button className="rail-action" onClick={() => void refreshPos()} disabled={diningLoading}><RefreshCw/> تحديث التطبيق</button>
        {screens.inventory && canOpen('inventory.view') && <button className="rail-action" onClick={onOpenInventory}><ClipboardList/> تصفير الجرد</button>}
        {tableOrderNoticeKind === 'unreachable' && <div className="rail-notice">طلبات الطاولات مش واصلة دلوقتي. بنحاول نوصل للموقع تاني، والكاشير ياخد الطلبات من الشاشة عادي.</div>}
        {tableOrderNoticeKind === 'setup' && <div className="rail-notice">طلبات الطاولات هتشتغل بعد ما الفرع يتربط بحساب صاحب المطعم من شاشة الأجهزة.</div>}
        {tableOrderSaved && <div className="rail-notice">{tableOrderSaved}</div>}
        {menuOrderSaved && <div className="rail-notice">{menuOrderSaved}</div>}
        <div className="rail-summary"><small>إجمالي طاولات الصالات</small><strong>{visibleTables.length} <small>طاولة</small></strong><p className="rail-subtext">{myHallIds ? 'طاولات الصالات المتعلمة على الجهاز ده' : 'كل الطاولات في الصالات النشطة'}</p><hr/></div>
        <button type="button" className="rail-link" onClick={() => setMakerOpen(true)}>الشركة المصنعة</button>
        <div className="rail-bottom">EGSOFT · POS</div>
      </aside>
      )}
      <MakerContactDialog open={makerOpen} onClose={() => setMakerOpen(false)} />
      {tableOrder && <TableOrderPanel order={tableOrder} pending={tableOrderPending} busy={tableOrderBusy} error={tableOrderError}
        firstOnTable={!tableOrderOpenOnTable}
        onAccept={acceptTableOrder} onRefuse={refuseTableOrder} onLater={postponeTableOrder} />}
      {!tableOrder && menuOrder && <MenuOrderPanel order={menuOrder} pending={menuOrderPending} busy={menuOrderBusy} error={menuOrderError}
        onAccept={acceptMenuOrder} onRefuse={refuseMenuOrder} onLater={postponeMenuOrder} />}
    </div>
  )
}
