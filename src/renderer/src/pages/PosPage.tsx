import { useEffect, useRef, useState } from 'react'
import {
  Plus, Search, Clock3, RefreshCw, ClipboardList, LayoutGrid,
  ReceiptText, Printer, CreditCard, Banknote, Smartphone, Trash2, Merge, ArrowLeftRight, Zap, Landmark,
  UserRound, ChevronDown, Filter, CalendarDays
} from 'lucide-react'
import type { PosSection } from '../App'
import DeliveryPage from './DeliveryPage'
import TakeawayPage from './TakeawayPage'
import { supabase } from '../lib/supabase'
import { printModernReceipt } from './receiptPrinter'

type Props = {
  section: PosSection
  onSectionChange: (section: PosSection) => void
  onNewOrder: (tableId?: string, existingOrderId?: string, orderType?: 'صالة'|'تيك أواي'|'دليفري') => void
  onBackToAdmin: () => void
  onOpenInventory: () => void
  canOpen: (permission: string) => boolean
}

type DiningTableCard = { id: string; number: number; hallName: string; name: string | null; seats: number; occupied: boolean; amount: number; guests: number }
type PosWifiSession = { id:string; table_id:string; order_id:string|null; started_at:string; ended_at:string|null; status:string; device_count:number; billing_scope:'table'|'device'; charged_amount:number }
type PosWifiTier = { id:string; from_minute:number; to_minute:number|null; price:number; is_free:boolean; sort_order:number }

type PosOrder = { id:string; wifi_amount:number; invoice:number; order:number; type:string; time:string; created_at:string; total:number; paid:number; discount:number; subtotal:number; delivery_fee:number; service_amount:number; tax_amount:number; service_enabled:boolean; service_rate:number; tax_enabled:boolean; tax_rate:number; status:string; table_id:string|null; customer_name:string|null; printed_at:string|null; cancel_requested_at:string|null; cancel_review_status:string|null }
type PosOrderItem = { id:string; product_name:string; quantity:number; unit_price:number; line_total:number; product_id?:string|null; variant_id?:string|null; variant_name?:string|null; printer_id?:string|null; service_rate?:number; service_amount?:number; tax_rate?:number; tax_amount?:number; notes?:string|null; kds_status?:string|null }


const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type PaymentMethod = 'cash' | 'card' | 'wallet' | 'instapay' | 'bank_transfer'
const paymentMethodLabels: Record<PaymentMethod, string> = { cash: 'نقدي', card: 'فيزا', wallet: 'محفظة إلكترونية', instapay: 'انستا باي', bank_transfer: 'تحويل بنكي' }

export default function PosPage({ section, onSectionChange, onNewOrder, onBackToAdmin, onOpenInventory, canOpen }: Props) {
  const [diningTables, setDiningTables] = useState<DiningTableCard[]>([])
  const [selectedTable, setSelectedTable] = useState('')
  const [diningLoading, setDiningLoading] = useState(false)
  const [diningError, setDiningError] = useState('')
  const [selectedInvoice, setSelectedInvoice] = useState('')
  const [orders, setOrders] = useState<PosOrder[]>([])
  const [wifiSessions, setWifiSessions] = useState<PosWifiSession[]>([])
  const [wifiTiers, setWifiTiers] = useState<PosWifiTier[]>([])
  const [wifiChargingMode, setWifiChargingMode] = useState<'free'|'paid'>('paid')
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
  const [clockTick, setClockTick] = useState(Date.now())
  const [dayMissing, setDayMissing] = useState(false)
  const [allFrom, setAllFrom] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [allTo, setAllTo] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false)
  const [discountValue, setDiscountValue] = useState('')
  const [discountKind, setDiscountKind] = useState<'amount'|'percent'>('amount')
  const [tablePickerMode, setTablePickerMode] = useState<'move'|'merge'|'transfer'|null>(null)
  const [targetTableId, setTargetTableId] = useState('')
  const [itemDialogMode, setItemDialogMode] = useState<'transfer'|'delete'|null>(null)
  const [itemQuantities, setItemQuantities] = useState<Record<string,string>>({})
  const [queuedItems, setQueuedItems] = useState<Array<{item:PosOrderItem;quantity:number;prepared:boolean}>>([])
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const orderQueryRef = useRef({ section, allFrom, allTo })
  orderQueryRef.current = { section, allFrom, allTo }
  const loadDining = async () => {
    if (!supabase) return
    setDiningLoading(true); setDiningError('')
    const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    if (branch.error || !branch.data?.id) { setDiningError(branch.error?.message || 'لم يتم إعداد فرع للمطعم بعد.'); setDiningLoading(false); return }
    const hallsResult = await supabase.from('dining_halls').select('id,name').eq('branch_id', branch.data.id).eq('is_active', true).order('sort_order').order('name')
    if (hallsResult.error) { setDiningError(hallsResult.error.message); setDiningLoading(false); return }
    const halls = hallsResult.data || []
    if (!halls.length) { setDiningTables([]); setSelectedTable(''); setDiningLoading(false); return }
    const hallNames = new Map(halls.map(h => [h.id, h.name]))
    const tablesResult = await supabase.from('dining_tables').select('id,hall_id,table_number,table_name,seats').in('hall_id', halls.map(h => h.id)).eq('is_active', true).order('table_number')
    if (tablesResult.error) setDiningError(tablesResult.error.message)
    else {
      const hallOrder = new Map(halls.map((h, index) => [h.id, index]))
      const rows = (tablesResult.data || []).map(t => ({ id:t.id, hallId:t.hall_id, number:t.table_number, hallName:hallNames.get(t.hall_id) || '', name:t.table_name, seats:t.seats, occupied:false, amount:0, guests:0 })).sort((x, y) => (hallOrder.get(x.hallId) ?? 0) - (hallOrder.get(y.hallId) ?? 0) || x.number - y.number)
      setDiningTables(rows)
      setSelectedTable('')
    }
    setDiningLoading(false)
  }
  const loadOrders = async (options?: { heal?: boolean }) => {
    if (!supabase) return
    const heal = options?.heal === true
    const branch = await supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    if (branch.error || !branch.data?.id) { setOrders([]); setSelectedInvoice(''); return }
    const activeWifi = await supabase.from('wifi_sessions').select('id,restaurant_id,branch_id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount').eq('branch_id', branch.data.id).eq('status','running')
    if (!activeWifi.error) {
      const runningSessions = (activeWifi.data || []) as any[]
      if (heal) for (const session of runningSessions) {
        const openOnTable = await supabase.from('orders').select('id').eq('table_id', session.table_id).eq('status','open').order('created_at',{ascending:false}).limit(1).maybeSingle()
        let healedOrderId = openOnTable.data?.id || ''
        if (!healedOrderId) {
          const opened = await supabase.from('orders').insert({ restaurant_id: session.restaurant_id, branch_id: session.branch_id, order_type:'dine_in', table_id: session.table_id, subtotal:0, discount:0, service_amount:0, tax_amount:0, wifi_amount:0, total:0, paid_amount:0, status:'open' }).select('id').single()
          healedOrderId = opened.data?.id || ''
        }
        if (healedOrderId && session.order_id !== healedOrderId) {
          await supabase.from('wifi_sessions').update({order_id: healedOrderId}).eq('id', session.id)
          session.order_id = healedOrderId
        }
      }
      setWifiSessions((activeWifi.data || []) as PosWifiSession[])
    }
    const wifiOrderIds = new Set(((activeWifi.data || []) as PosWifiSession[]).map(session => session.order_id).filter(Boolean) as string[])
    const restaurant = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
    if (restaurant.data?.id) {
      const settings = await supabase.from('wifi_settings').select('id,charging_mode').eq('restaurant_id',restaurant.data.id).maybeSingle()
      if (settings.data?.id) {
        setWifiChargingMode(settings.data.charging_mode === 'free' ? 'free' : 'paid')
        const tiers = await supabase.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id',settings.data.id).order('sort_order')
        if (!tiers.error) setWifiTiers((tiers.data || []) as PosWifiTier[])
      }
    }
    const openDay = await supabase.from('business_days').select('id').eq('branch_id', branch.data.id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    const wantsHistory = orderQueryRef.current.section === 'all'
    if (!wantsHistory && (openDay.error || !openDay.data?.id)) { setOrders([]); setSelectedInvoice(''); setDayMissing(true); return }
    setDayMissing(false)
    const orderColumns = 'id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,wifi_amount,service_amount,tax_amount,service_enabled,service_rate,tax_enabled,tax_rate,total,paid_amount,discount,status,table_id,customer_name,printed_at,cancel_requested_at,cancel_review_status,cancel_reason'
    const result = wantsHistory
      ? await supabase.from('orders').select(orderColumns).gte('created_at', new Date(orderQueryRef.current.allFrom + 'T00:00:00').toISOString()).lte('created_at', new Date(orderQueryRef.current.allTo + 'T23:59:59.999').toISOString()).order('created_at',{ascending:false}).limit(500)
      : await supabase.from('orders').select(orderColumns).eq('business_day_id', openDay.data!.id).order('created_at',{ascending:false}).limit(500)
    if (!result.error) {
      const zeroCandidates = heal ? (result.data || []).filter((o:any) => o.status === 'open' && Number(o.total) <= 0 && !wifiOrderIds.has(o.id)) : []
      if (zeroCandidates.length) {
        const candidateIds = zeroCandidates.map((o:any) => o.id)
        const itemRows = await supabase.from('order_items').select('order_id').in('order_id', candidateIds)
        const idsWithItems = new Set(((itemRows.data || []) as { order_id: string }[]).map(row => row.order_id))
        const staleOpen = zeroCandidates.filter((o:any) => !idsWithItems.has(o.id))
        if (staleOpen.length) {
          await supabase.from('orders').update({status:'cancelled', updated_at:new Date().toISOString()}).in('id', staleOpen.map((o:any) => o.id))
          for (const stale of staleOpen) stale.status = 'cancelled'
        }
      }
      const loaded = (result.data || []).map((o:any) => ({
      id:o.id, invoice:Number(o.invoice_number), order:Number(o.order_number),
      type:o.order_type==='dine_in'?'صالة':o.order_type==='takeaway'?'تيك أواي':'دليفري',
      time:new Date(o.created_at).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}),
      created_at:o.created_at,wifi_amount:Number(o.wifi_amount||0),subtotal:Number(o.subtotal),delivery_fee:Number(o.delivery_fee||0),service_amount:Number(o.service_amount),tax_amount:Number(o.tax_amount),service_enabled:o.service_enabled,service_rate:Number(o.service_rate),tax_enabled:o.tax_enabled,tax_rate:Number(o.tax_rate),total:Number(o.total),paid:Number(o.paid_amount),discount:Number(o.discount),
      status:o.status==='paid'?'مقفولة':o.status==='cancelled'||(o.status==='open'&&Number(o.total)<=0&&!wifiOrderIds.has(o.id))?'ملغية':o.status==='cancel_pending_review'?'محتاج رد':'مفتوحة',
      table_id:o.table_id,customer_name:o.customer_name,printed_at:o.printed_at,cancel_requested_at:o.cancel_requested_at,cancel_review_status:o.cancel_review_status
    } as PosOrder)); setOrders(loaded); setSelectedInvoice(old => old || (loaded[0] ? String(loaded[0].invoice) : ''))
      const openOrderIds = loaded.filter(order=>order.status==='مفتوحة').map(order=>order.id)
      if (openOrderIds.length) {
        const stoppedWifi = await supabase.from('wifi_sessions').select('id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount').eq('branch_id',branch.data.id).eq('status','stopped').in('order_id',openOrderIds)
        if (!stoppedWifi.error) setWifiSessions([...(activeWifi.data || []),...(stoppedWifi.data || [])] as PosWifiSession[])
      } else if (!activeWifi.error) setWifiSessions((activeWifi.data || []) as PosWifiSession[]);
      if (loaded.length) {
        const payments = await supabase.from('order_payments').select('order_id,payment_method,amount').in('order_id',loaded.map(order=>order.id)).order('created_at')
        if (!payments.error) {
          const labels:Record<string,string>={cash:'كاش',card:'فيزا',wallet:'محفظة إلكترونية',instapay:'انستا باي',bank_transfer:'تحويل بنكي'}
          const grouped:Record<string,string[]>={}
          const methodNames:Record<string,string[]>={}
          for (const payment of payments.data||[]) {
            const label=labels[payment.payment_method]||payment.payment_method
            ;(grouped[payment.order_id] ||= []).push(`${label} ${money(Number(payment.amount))} ج.م`)
            if (!(methodNames[payment.order_id] || []).includes(label)) (methodNames[payment.order_id] ||= []).push(label)
          }
          setPaymentMethodsByOrder(Object.fromEntries(Object.entries(grouped).map(([id,values])=>[id,values.join(' + ')])))
          setPaymentMethodLabelsByOrder(Object.fromEntries(Object.entries(methodNames).map(([id,values])=>[id,values.join(' + ')])))
        }
      } else { setPaymentMethodsByOrder({}); setPaymentMethodLabelsByOrder({}) }
    }
  }
  useEffect(() => {
    if (!supabase) return
    // التحديث اللحظي: بدل الاشتراك في Realtime، بنعيد تحميل الأوردرات كل 5 ثواني بدون أي كتابة على قاعدة البيانات.
    const refreshTimer = window.setInterval(() => { void loadOrders() }, 5000)
    return () => { window.clearInterval(refreshTimer) }
  }, [])
  useEffect(() => { void loadDining(); void loadOrders({ heal: true }) }, [])
  useEffect(() => { const id = window.setInterval(() => setClockTick(Date.now()), 1000); return () => window.clearInterval(id) }, [])
  const sectionHealReadyRef = useRef(false)
  useEffect(() => {
    if (!sectionHealReadyRef.current) { sectionHealReadyRef.current = true; return }
    void loadOrders({ heal: true })
  }, [section])
  const refreshPos = async () => {
    if (diningLoading) return
    setDiningLoading(true)
    await Promise.all([loadDining(), loadOrders({ heal: true })])
    setRefreshVersion(value => value + 1)
  }
  useEffect(() => {
    const timer=window.setInterval(()=>setWifiNow(Date.now()),1000)
    return ()=>window.clearInterval(timer)
  },[])
  useEffect(() => {
    setDiningTables(old => {
      const updated = old.map(t => {
        const active = orders.find(o => o.table_id===t.id && o.status==='مفتوحة')
        const wifi = wifiSessions.some(session => session.table_id===t.id)
        return {...t,occupied:!!active || wifi,amount:active ? active.total : 0}
      })
      return updated.every((table,index) => table.occupied===old[index]?.occupied && table.amount===old[index]?.amount) ? old : updated
    })
  }, [orders, wifiSessions, diningTables.length])
  const selectedHallOrder = orders.find(o => o.table_id===selectedTable && o.status==='مفتوحة')
  const selectedWifiSession = wifiSessions.find(session => session.table_id===selectedTable)
  const selectedWifiElapsed = selectedWifiSession ? Math.max(0,Math.floor(((selectedWifiSession.ended_at ? new Date(selectedWifiSession.ended_at).getTime() : wifiNow)-new Date(selectedWifiSession.started_at).getTime())/60000)) : 0
  const selectedWifiLines = selectedWifiSession && wifiChargingMode==='paid' ? wifiTiers.map((tier,index)=>{const from=Math.max(0,Number(tier.from_minute)||0);const configuredTo=tier.to_minute===null?null:Number(tier.to_minute);const to=configuredTo===null?selectedWifiElapsed:configuredTo;const minutes=Math.max(0,Math.min(selectedWifiElapsed,to)-from);const duration=configuredTo===null?0:Math.max(0,configuredTo-from);const minutePrice=duration>0?Number(tier.price)/duration:0;const openEnded=configuredTo===null&&selectedWifiElapsed>=from;return {id:tier.id,name:'واي فاي — الشريحة '+(index+1),minutes,minutePrice,amount:Number((tier.is_free?0:(openEnded?Number(tier.price):minutes*minutePrice)).toFixed(2)),isFree:tier.is_free}}).filter(line=>line.minutes>0) : []
  const selectedWifiCharge = selectedWifiSession ? Number((selectedWifiLines.reduce((sum,line)=>sum+line.amount,0)*(selectedWifiSession.billing_scope==='device'?selectedWifiSession.device_count:1)).toFixed(2)) : Number(selectedHallOrder?.wifi_amount||0)
  const selectedAllOrder = orders.find(o => String(o.invoice)===selectedInvoice)
  const invoiceTerm=invoiceSearch.trim().toUpperCase().replace(/^SH/,'')
  const allFilteredOrders = orders.filter(o=>(orderTypeFilter==='الكل'||o.type===orderTypeFilter)&&(!invoiceSearch||String(o.invoice).includes(invoiceTerm)||String(o.order).includes(invoiceTerm)))
  useEffect(() => {
    setAllPaymentSummary(selectedAllOrder ? (paymentMethodsByOrder[selectedAllOrder.id] || 'غير مسدد') : 'غير مسدد')
  }, [selectedAllOrder?.id, paymentMethodsByOrder])
  useEffect(() => {
    const loadAllItems = async () => {
      if (!supabase || !selectedAllOrder) { setAllItems([]); return }
      const result = await supabase.from('order_items').select('id,product_name,quantity,unit_price,line_total,kds_status').eq('order_id',selectedAllOrder.id).order('created_at')
      if (!result.error) setAllItems((result.data || []) as PosOrderItem[])
    }
    void loadAllItems()
  }, [selectedAllOrder?.id, refreshVersion])
  useEffect(() => { setSelectedHallItemId('') }, [selectedHallOrder?.id])
  useEffect(() => {
    const loadItems = async () => {
      if (!supabase || !selectedHallOrder) { setHallItems([]); setSelectedHallItemId(''); return }
      const result = await supabase.from('order_items').select('id,product_id,variant_id,product_name,variant_name,quantity,unit_price,line_total,service_rate,service_amount,tax_rate,tax_amount,printer_id,notes,kds_status').eq('order_id',selectedHallOrder.id).order('created_at')
      if (!result.error) setHallItems((result.data || []) as PosOrderItem[])
    }
    void loadItems()
  }, [selectedHallOrder?.id, refreshVersion])
  const selected = diningTables.find(t => t.id === selectedTable) || { id:'', number:0, hallName:'', name:null, seats:0, occupied:false, amount:0, guests:0 }
  const cancelSecondsRemaining = selectedHallOrder?.cancel_requested_at
    ? Math.max(0, 180 - Math.floor((clockTick - new Date(selectedHallOrder.cancel_requested_at).getTime()) / 1000))
    : 0
  const discountGross = selectedHallOrder ? Number((selectedHallOrder.total - Number(selectedHallOrder.wifi_amount || 0) + selectedWifiCharge).toFixed(2)) : 0
  const discountPreview = Number((discountKind === 'percent' ? (selectedHallOrder?.subtotal || 0) * Number(discountValue || 0) / 100 : Number(discountValue || 0)).toFixed(2))
  const discountDialogDue = Math.max(0, Number((discountGross - discountPreview - Number(selectedHallOrder?.paid || 0)).toFixed(2)))


  const orderExtras = async (orderId: string) => {
    if (!supabase) return { deliveryFee: 0, wifiAmount: 0 }
    const row = await supabase.from('orders').select('delivery_fee,wifi_amount').eq('id', orderId).single()
    return { deliveryFee: Number(row.data?.delivery_fee || 0), wifiAmount: Number(row.data?.wifi_amount || 0) }
  }
  const findRunningWifi = (order: PosOrder) => wifiSessions.find(session => session.status === 'running' && (session.order_id === order.id || (!!order.table_id && session.table_id === order.table_id)))
  const stopRunningWifi = async (order: PosOrder): Promise<number | null> => {
    if (!supabase) return null
    const running = findRunningWifi(order)
    if (!running) return null
    const endedAt = new Date().toISOString()
    const minutes = Math.max(0, Math.floor((new Date(endedAt).getTime() - new Date(running.started_at).getTime()) / 60000))
    const snapshotRow = await supabase.from('wifi_sessions').select('price_snapshot').eq('id', running.id).maybeSingle()
    const sessionTiers: PosWifiTier[] = Array.isArray(snapshotRow.data?.price_snapshot) ? snapshotRow.data.price_snapshot as PosWifiTier[] : wifiTiers
    const unitAmount = wifiChargingMode === 'free' ? 0 : sessionTiers.map(tier => {
      const from = Math.max(0, Number(tier.from_minute) || 0)
      const configuredTo = tier.to_minute === null ? null : Number(tier.to_minute)
      const to = configuredTo === null ? minutes : configuredTo
      const covered = Math.max(0, Math.min(minutes, to) - from)
      const duration = configuredTo === null ? 0 : Math.max(0, configuredTo - from)
      const minutePrice = duration > 0 ? Number(tier.price) / duration : 0
      if (tier.is_free) return 0
      if (configuredTo === null) return minutes >= from ? Number(tier.price) : 0
      return covered * minutePrice
    }).reduce((sum, value) => sum + value, 0)
    const charged = Number((unitAmount * (running.billing_scope === 'device' ? running.device_count : 1)).toFixed(2))
    const stopped = await supabase.from('wifi_sessions').update({status:'stopped', ended_at:endedAt, charged_amount:charged}).eq('id', running.id).eq('status','running')
    if (stopped.error) { setHallActionError(stopped.error.message); return null }
    const current = await supabase.from('orders').select('total,wifi_amount').eq('id', order.id).single()
    if (!current.error && current.data) {
      const nextTotal = Number((Number(current.data.total) - Number(current.data.wifi_amount || 0) + charged).toFixed(2))
      await supabase.from('orders').update({wifi_amount:charged, total:nextTotal, updated_at:endedAt}).eq('id', order.id)
    }
    return charged
  }
  const settleTableDirect = async (order: PosOrder) => {
    if (!supabase || hallBusy) return
    setHallBusy(true); setHallActionError('')
    await stopRunningWifi(order)
    const update = await supabase.from('orders').update({status:'paid', updated_at:new Date().toISOString()}).eq('id', order.id)
    if (update.error) setHallActionError(update.error.message)
    else { if (order.table_id) setSelectedTable(''); await loadOrders(); await loadDining() }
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
  const collectHallOrder = async (method: PaymentMethod = 'cash') => {
    if (!selectedHallOrder || hallBusy) return
    const running = findRunningWifi(selectedHallOrder)
    if (!running) {
      if (Number((selectedHallOrder.total - selectedHallOrder.paid).toFixed(2)) <= 0) { await settleTableDirect(selectedHallOrder); return }
      openPaymentDialog(selectedHallOrder, method); return
    }
    setHallBusy(true); setHallActionError('')
    const charged = await stopRunningWifi(selectedHallOrder)
    setHallBusy(false)
    if (charged === null) return
    const patched: PosOrder = { ...selectedHallOrder, wifi_amount: charged, total: Number((selectedHallOrder.total - Number(selectedHallOrder.wifi_amount || 0) + charged).toFixed(2)) }
    if (patched.total - patched.paid <= 0) { await settleTableDirect(patched); return }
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
    const methodLabel = paymentMethodLabels[hallPaymentMethod]
    const result = await supabase.rpc('add_order_payment',{p_order_id:paymentOrder.id,p_amount:due,p_method:hallPaymentMethod,p_notes:'طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
    if (result.error) setHallActionError(result.error.message)
    else {
      setCashDialogOpen(false)
      setCashReceived('')
      setPaymentOrderId('')
      if (paymentOrder.table_id) setSelectedTable('')
      await loadOrders()
      await loadDining()
    }
    setHallBusy(false)
  }
  const discountHallOrder = async () => {
    if (!selectedHallOrder || hallBusy) return
    setDiscountValue('')
    setDiscountKind('amount')
    setHallPaymentMethod('cash')
    setCashReceived('')
    setHallActionError('')
    setDiscountDialogOpen(true)
  }
  const confirmDiscount = async () => {
    if (!supabase || !selectedHallOrder || hallBusy) return
    const value = Number(discountValue)
    if (!Number.isFinite(value) || value < 0 || (discountKind === 'percent' && value > 100)) { setHallActionError('قيمة الخصم غير صحيحة'); return }
    const discount = Number((discountKind === 'percent' ? selectedHallOrder.subtotal * value / 100 : value).toFixed(2))
    const hadRunningWifi = !!findRunningWifi(selectedHallOrder)
    const estimatedWifi = hadRunningWifi ? selectedWifiCharge : Number(selectedHallOrder.wifi_amount || 0)
    const estimatedGross = Number((selectedHallOrder.total - Number(selectedHallOrder.wifi_amount || 0) + estimatedWifi).toFixed(2))
    if (discount > estimatedGross) { setHallActionError('الخصم أكبر من إجمالي الفاتورة'); return }
    const estimatedTotal = Number((estimatedGross-discount).toFixed(2))
    if (estimatedTotal < selectedHallOrder.paid) { setHallActionError('الخصم لا يمكن أن يجعل الإجمالي أقل من المبلغ المدفوع'); return }
    const estimatedDue = Math.max(0, Number((estimatedTotal-selectedHallOrder.paid).toFixed(2)))
    const received = cashReceived.trim()==='' ? estimatedDue : Number(cashReceived)
    if (!Number.isFinite(received) || received < estimatedDue || received < 0) { setHallActionError('المبلغ المستلم أقل من المطلوب أو غير صحيح'); return }
    setHallBusy(true); setHallActionError('')
    try {
    const chargedWifi = hadRunningWifi ? await stopRunningWifi(selectedHallOrder) : null
    if (hadRunningWifi && chargedWifi === null) return
    const wifiAmount = chargedWifi === null ? Number(selectedHallOrder.wifi_amount || 0) : chargedWifi
    const gross = Number((selectedHallOrder.total - Number(selectedHallOrder.wifi_amount || 0) + wifiAmount).toFixed(2))
    if (discount > gross) { setHallActionError('الخصم أكبر من إجمالي الفاتورة'); return }
    const total = Number((gross-discount).toFixed(2))
    if (total < selectedHallOrder.paid) { setHallActionError('الخصم لا يمكن أن يجعل الإجمالي أقل من المبلغ المدفوع'); return }
    const due = Math.max(0, Number((total-selectedHallOrder.paid).toFixed(2)))
    if (received < due) { setHallActionError('المبلغ المستلم أقل من المطلوب بعد احتساب الواي فاي'); return }
    const change = Number((received-due).toFixed(2))
    const update = await supabase.from('orders').update({discount,total,wifi_amount:wifiAmount,status:due===0?'paid':undefined,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (update.error) { setHallActionError(update.error.message); return }
    if (due > 0) {
      const methodLabel = paymentMethodLabels[hallPaymentMethod]
      const payment = await supabase.rpc('add_order_payment',{p_order_id:selectedHallOrder.id,p_amount:due,p_method:hallPaymentMethod,p_notes:'خصم الفاتورة؛ طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
      if (payment.error) { setHallActionError(payment.error.message); return }
    }
    setDiscountDialogOpen(false)
    setCashReceived('')
    if (selectedHallOrder.table_id) setSelectedTable('')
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
  const openCancelHallOrder = () => {
    if (!selectedHallOrder || hallBusy || selectedHallOrder.cancel_review_status) return
    setCancelReason(''); setHallActionError(''); setCancelDialogOpen(true)
  }
  const cancelHallOrder = async () => {
    if (!supabase || !selectedHallOrder || hallBusy) return
    if (!cancelReason.trim()) { setHallActionError('اكتب سبب إلغاء الأوردر الأول'); return }
    if (!window.confirm('إرسال طلب إلغاء الأوردر؟ لو قسم التجهيز سلّم الأصناف هتتحسب الخامات هالك تلقائيًا، غير كده المسؤول هيراجع حالة كل صنف.')) return
    setHallBusy(true); setHallActionError('')
    const result = await supabase.rpc('request_hall_order_cancellation',{p_order_id:selectedHallOrder.id,p_cancel_reason:cancelReason.trim()})
    if (result.error) setHallActionError(result.error.message)
    else { setCancelDialogOpen(false); setCancelReason(''); await loadOrders(); setRefreshVersion(v=>v+1) }
    setHallBusy(false)
  }
  const openItemDialog = (mode:'transfer'|'delete') => {
    setItemDialogMode(mode); setItemQuantities({}); setQueuedItems([])
  }
  const queueHallItem = (item:PosOrderItem) => {
    const quantity=Number(itemQuantities[item.id] || 0)
    if (!Number.isFinite(quantity) || quantity<=0 || quantity>item.quantity) { setHallActionError('الكمية غير صحيحة أو أكبر من كمية الصنف'); return }
    setQueuedItems(old=>[...old.filter(row=>row.item.id!==item.id),{item,quantity,prepared:false}])
    setItemQuantities(old=>({...old,[item.id]:''}))
    setHallActionError('')
  }
  const commitHallItemAction = async () => {
    if (!supabase || !selectedHallOrder || !itemDialogMode || hallBusy) return
    if (!queuedItems.length) { setHallActionError(itemDialogMode==='delete' ? 'اختار الأصناف والكميات اللي عايز تحذفها الأول.' : 'اختار الأصناف والكميات اللي عايز تنقلها الأول.'); return }
    if (itemDialogMode==='transfer') {
      const totalQty=hallItems.reduce((sum,item)=>sum+item.quantity,0)
      const selectedQty=queuedItems.reduce((sum,row)=>sum+row.quantity,0)
      if (selectedQty>=totalQty) { setHallActionError('لا يمكن نقل جميع أصناف الأوردر. استخدم زر نقل الطاولة.'); return }
      setItemDialogMode(null); setTargetTableId(''); setTablePickerMode('transfer')
      return
    }
    if (selectedHallOrder.paid>0) { setHallActionError('لا يمكن حذف أصناف من طلب تم تحصيل مبلغ منه'); return }
    setHallBusy(true); setHallActionError('')
    try {
    let preparedCount = 0
    for (const row of queuedItems) {
      const remaining=row.item.quantity-row.quantity
      const result=remaining===0
        ? await supabase.from('order_items').delete().eq('id',row.item.id)
        : await supabase.from('order_items').update({quantity:remaining,line_total:Number((remaining*row.item.unit_price).toFixed(2)),service_amount:Number((remaining*row.item.unit_price*Number(row.item.service_rate||0)/100).toFixed(2)),tax_amount:Number((remaining*row.item.unit_price*Number(row.item.tax_rate||0)/100).toFixed(2))}).eq('id',row.item.id)
      if (result.error) { setHallActionError(result.error.message); return }
      // الصنف اللي اتحضر خاماته اتخصمت مرة واحدة وقت التحضير، فمش بنرجعها للمخزن تاني.
      if (row.prepared) { preparedCount += 1; continue }
      const released = await supabase.rpc('release_order_item_stock',{p_order_item_id:row.item.id,p_removed_qty:row.quantity,p_original_qty:row.item.quantity})
      if (released.error) { setHallActionError('تم حذف الصنف من الأوردر لكن تعذر إرجاع خاماته للمخزن: ' + released.error.message + ' — راجع رصيد الخامات يدويًا.'); return }
    }
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',selectedHallOrder.id)
    if (rows.error) { setHallActionError(rows.error.message); setHallBusy(false); return }
    const subtotal=(rows.data||[]).reduce((sum,row)=>sum+Number(row.line_total),0)
    const service=Number((rows.data||[]).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)), tax=Number((rows.data||[]).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
    const extras=await orderExtras(selectedHallOrder.id)
    const gross=Number((subtotal+extras.deliveryFee+extras.wifiAmount+service+tax).toFixed(2))
    const discount=Math.min(selectedHallOrder.discount,gross)
    const total=Number((gross-discount).toFixed(2))
    const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,status:subtotal===0?'cancelled':'open',updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (update.error) { setHallActionError('اتحذف الصنف لكن تعذر تحديث إجمالي الأوردر: ' + update.error.message + ' — أضف صنف أو حدّث الأوردر لإعادة الحساب.'); return }
    setItemDialogMode(null); setQueuedItems([]); setSelectedHallItemId('')
    if (preparedCount > 0) setHallActionError('اتحذف ' + preparedCount + ' صنف كان متحضر: خاماته متترجعتش للمخزن ومحسبتش هالك. سجّلها من شاشة الهالك لو محتاج.')
    } finally {
      await loadOrders()
      setRefreshVersion(v=>v+1)
      setHallBusy(false)
    }
  }
  const transferQueuedItems = async () => {
    if (!supabase || !selectedHallOrder || !targetTableId || !queuedItems.length || hallBusy) return
    if (selectedHallOrder.paid>0) { setHallActionError('لا يمكن نقل أصناف من أوردر تم تحصيل مبلغ منه'); return }
    const target=diningTables.find(table=>table.id===targetTableId)
    if (!target) return
    const targetOrder=orders.find(order=>order.table_id===target.id && order.status==='مفتوحة')
    if (targetOrder?.id===selectedHallOrder.id) { setHallActionError('اختار طاولة مختلفة عن الطاولة الحالية'); return }
    const totalQty=hallItems.reduce((sum,item)=>sum+item.quantity,0)
    const selectedQty=queuedItems.reduce((sum,row)=>sum+row.quantity,0)
    if (selectedQty>=totalQty) { setHallActionError('لا يمكن نقل جميع أصناف الأوردر. استخدم زر نقل الطاولة.'); return }
    setHallBusy(true); setHallActionError('')
    let destinationId=targetOrder?.id
    if (!destinationId) {
      const sourceContext=await supabase.from('orders').select('restaurant_id,branch_id,service_enabled,service_rate,tax_enabled,tax_rate').eq('id',selectedHallOrder.id).single()
      if (sourceContext.error || !sourceContext.data) { setHallActionError(sourceContext.error?.message || 'تعذر قراءة بيانات المطعم والفرع'); setHallBusy(false); return }
      const create=await supabase.from('orders').insert({restaurant_id:sourceContext.data.restaurant_id,branch_id:sourceContext.data.branch_id,order_type:'dine_in',table_id:target.id,subtotal:0,discount:0,service_amount:0,tax_amount:0,total:0,paid_amount:0,status:'open',service_enabled:sourceContext.data.service_enabled,service_rate:sourceContext.data.service_rate,tax_enabled:sourceContext.data.tax_enabled,tax_rate:sourceContext.data.tax_rate}).select('id').single()
      if (create.error) { setHallActionError(create.error.message); setHallBusy(false); return }
      destinationId=create.data.id
    }
    const invalidRow = queuedItems.find(row => !Number.isFinite(row.quantity) || row.quantity<=0 || row.quantity>row.item.quantity)
    if (invalidRow) { setHallActionError('كمية الصنف المحددة غير صحيحة'); setHallBusy(false); return }
    for (const row of queuedItems) {
      const remaining=Number((row.item.quantity-row.quantity).toFixed(3))
      const movedLineTotal=Number((row.quantity*row.item.unit_price).toFixed(2))
      const targetInsert=await supabase.from('order_items').insert({
        order_id:destinationId,product_id:row.item.product_id || null,variant_id:row.item.variant_id || null,
        product_name:row.item.product_name,variant_name:row.item.variant_name || null,quantity:row.quantity,
        unit_price:row.item.unit_price,line_total:movedLineTotal,
        service_rate:Number(row.item.service_rate||0),service_amount:Number((movedLineTotal*Number(row.item.service_rate||0)/100).toFixed(2)),
        tax_rate:Number(row.item.tax_rate||0),tax_amount:Number((movedLineTotal*Number(row.item.tax_rate||0)/100).toFixed(2)),
        // الصنف المنقول مقصود إنه ميرجعش لشاشة المطبخ تاني: القسم استلمه مرة واحدة من الطاولة الأصلية،
        // ولو ظهر على الطاولة الجديدة هيتعمل مرتين. بننقل حالة التجهيز زي ما هي وبنسيبه من غير بارتشن.
        kds_status:row.item.kds_status || 'pending',
        printer_id:row.item.printer_id || null,notes:row.item.notes || null
      })
      if (targetInsert.error) { setHallActionError(targetInsert.error.message); setHallBusy(false); return }
      const sourceChange = remaining===0
        ? await supabase.from('order_items').delete().eq('id',row.item.id)
        : await supabase.from('order_items').update({quantity:remaining,line_total:Number((remaining*row.item.unit_price).toFixed(2)),service_amount:Number((remaining*row.item.unit_price*Number(row.item.service_rate||0)/100).toFixed(2)),tax_amount:Number((remaining*row.item.unit_price*Number(row.item.tax_rate||0)/100).toFixed(2))}).eq('id',row.item.id)
      if (sourceChange.error) { setHallActionError(sourceChange.error.message); setHallBusy(false); return }
    }
    for (const orderId of [selectedHallOrder.id,destinationId]) {
      const itemRows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',orderId)
      if (itemRows.error) { setHallActionError(itemRows.error.message); setHallBusy(false); return }
      const subtotal=(itemRows.data||[]).reduce((sum,row)=>sum+Number(row.line_total),0)
      const old=orders.find(order=>order.id===orderId)
      const service=Number((itemRows.data||[]).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)),tax=Number((itemRows.data||[]).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
      const extras=await orderExtras(orderId)
      const gross=Number((subtotal+service+tax+extras.deliveryFee+extras.wifiAmount).toFixed(2))
      const discount=Math.min(old?.discount || 0,gross)
      const total=Number((gross-discount).toFixed(2))
      const paid=old?.paid || 0
      const status=orderId===selectedHallOrder.id ? (subtotal===0?'cancelled':'open') : (subtotal===0?'cancelled':paid>=total?'paid':paid>0?'confirmed':'open')
      const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,status,updated_at:new Date().toISOString()}).eq('id',orderId)
      if (update.error) { setHallActionError(update.error.message); setHallBusy(false); return }
    }
    setSelectedTable(target.id); setTablePickerMode(null); setQueuedItems([]); setRefreshVersion(v=>v+1); await loadOrders()
    setHallBusy(false)
  }
  const openTablePicker = (mode:'move'|'merge') => { setTargetTableId(''); setTablePickerMode(mode) }
  const confirmTableAction = async () => {
    if (!supabase || !selectedHallOrder || !targetTableId || hallBusy || !tablePickerMode) return
    const target = diningTables.find(t=>t.id===targetTableId)
    if (!target) return
    const targetOrder = orders.find(o=>o.table_id===target.id && o.status==='مفتوحة')
    if (tablePickerMode==='move' && targetOrder) { setHallActionError('لا يمكن نقل الطلب إلى طاولة مشغولة'); return }
    if (tablePickerMode==='merge' && !targetOrder) { setHallActionError('لا يمكن الدمج مع طاولة فارغة'); return }
    if (targetOrder?.id===selectedHallOrder.id) return
    setHallBusy(true); setHallActionError('')
    if (tablePickerMode==='move') {
      const result = await supabase.from('orders').update({table_id:target.id,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
      if (result.error) setHallActionError(result.error.message)
      else { setSelectedTable(target.id); setTablePickerMode(null); await loadOrders() }
      setHallBusy(false); return
    }
    if (!targetOrder) { setHallBusy(false); return }
    const moveItems = await supabase.from('order_items').update({order_id:targetOrder.id}).eq('order_id',selectedHallOrder.id)
    if (moveItems.error) { setHallActionError(moveItems.error.message); setHallBusy(false); return }
    const movePayments = await supabase.from('order_payments').update({order_id:targetOrder.id}).eq('order_id',selectedHallOrder.id)
    if (movePayments.error) { setHallActionError(movePayments.error.message); setHallBusy(false); return }
    const allItems = await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',targetOrder.id)
    if (allItems.error) { setHallActionError(allItems.error.message); setHallBusy(false); return }
    const subtotal = (allItems.data || []).reduce((sum,row)=>sum+Number(row.line_total),0)
    const service = Number((allItems.data || []).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)), tax = Number((allItems.data || []).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
    const paymentRows = await supabase.from('order_payments').select('amount').eq('order_id',targetOrder.id)
    if (paymentRows.error) { setHallActionError(paymentRows.error.message); setHallBusy(false); return }
    const paid = (paymentRows.data||[]).reduce((n,p)=>n+Number(p.amount),0)
    const targetExtras = await orderExtras(targetOrder.id)
    const gross = Number((subtotal+service+tax+targetExtras.deliveryFee+targetExtras.wifiAmount).toFixed(2))
    const discount = targetOrder.discount + selectedHallOrder.discount
    const total = Number((gross-discount).toFixed(2))
    if (paid>total) { setHallActionError('إجمالي المدفوعات أكبر من قيمة الطلب بعد الدمج'); setHallBusy(false); return }
    const updateTarget = await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,paid_amount:paid,status:paid>=total?'paid':paid>0?'confirmed':'open',updated_at:new Date().toISOString()}).eq('id',targetOrder.id)
    if (updateTarget.error) { setHallActionError(updateTarget.error.message); setHallBusy(false); return }
    const cancelSource = await supabase.from('orders').update({status:'cancelled',subtotal:0,service_amount:0,tax_amount:0,total:0,discount:0,paid_amount:0,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (cancelSource.error) setHallActionError(cancelSource.error.message)
    else { setSelectedTable(target.id); setTablePickerMode(null); await loadOrders() }
    setHallBusy(false)
  }
  const printSelectedAllReceipt = async () => {
    if (!selectedAllOrder || hallBusy) return
    const table = selectedAllOrder.table_id ? diningTables.find(t=>t.id===selectedAllOrder.table_id) : undefined
    setHallBusy(true); setHallActionError('')
    try {
      await printModernReceipt(selectedAllOrder.id, table ? `طاولة ${table.number} - ${table.hallName}` : undefined)
      await loadOrders()
    } catch(error) {
      setHallActionError(error instanceof Error ? error.message : String(error))
    } finally { setHallBusy(false) }
  }
  const printHallReceipt = async () => {
    if (!selectedHallOrder || hallBusy) return
    setHallBusy(true); setHallActionError('')
    try {
      await printModernReceipt(selectedHallOrder.id, `طاولة ${selected.number} - ${selected.hallName}`)
      await loadOrders()
    } catch(error) {
      setHallActionError(error instanceof Error ? error.message : String(error))
    } finally { setHallBusy(false) }
  }
  const exportOrders = () => {
    const rows = [['التاريخ','رقم الفاتورة','رقم الطلب','النوع','الإجمالي','المدفوع','الخصم','الحالة'], ...allFilteredOrders.map(o=>[new Date(o.created_at).toLocaleString('en-GB'),'SH'+String(o.invoice),String(o.order),o.type,String(o.total),String(o.paid),String(o.discount),o.status])]
    const csv = '\uFEFF' + rows.map(row=>row.map(cell=>'"'+String(cell).replace(/"/g,'""')+'"').join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}))
    const link = document.createElement('a'); link.href=url; link.download='egsoft-orders.csv'; link.click(); URL.revokeObjectURL(url)
  }
  const collectSelectedOrder = async (method: PaymentMethod = paymentMethod) => {
    const order = selectedAllOrder
    if (!order || order.status!=='مفتوحة' || hallBusy) return
    const running = findRunningWifi(order)
    if (!running) {
      if (Number((order.total - order.paid).toFixed(2)) <= 0) { await settleTableDirect(order); return }
      openPaymentDialog(order, method); return
    }
    setHallBusy(true); setHallActionError('')
    const charged = await stopRunningWifi(order)
    setHallBusy(false)
    if (charged === null) return
    const patched: PosOrder = { ...order, wifi_amount: charged, total: Number((order.total - Number(order.wifi_amount || 0) + charged).toFixed(2)) }
    if (patched.total - patched.paid <= 0) { await settleTableDirect(patched); return }
    openPaymentDialog(patched, method)
  }
  const discountSelectedOrder = async () => {
    if (!supabase || !selectedAllOrder) return
    const raw=window.prompt('اكتب قيمة الخصم بالجنيه')
    if(raw===null)return
    const discount=Number(raw)
    if(!Number.isFinite(discount)||discount<0){setHallActionError('قيمة الخصم غير صحيحة');return}
    const base=await supabase.from('orders').select('subtotal,delivery_fee,wifi_amount,service_amount,tax_amount').eq('id',selectedAllOrder.id).single()
    if(base.error){setHallActionError(base.error.message);return}
    const total=Number((Number(base.data.subtotal)+Number(base.data.delivery_fee||0)+Number(base.data.wifi_amount||0)+Number(base.data.service_amount)+Number(base.data.tax_amount)-discount).toFixed(2))
    if(total<selectedAllOrder.paid){setHallActionError('الخصم أكبر من الرصيد غير المدفوع');return}
    const result=await supabase.from('orders').update({discount,total,updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
    if(result.error)setHallActionError(result.error.message);else await loadOrders()
  }
  const cancelSelectedOrder = async () => {
    if(!supabase||!selectedAllOrder)return
    const reason=window.prompt('اكتب سبب إلغاء الأوردر')
    if(reason===null)return
    if(!reason.trim()){setHallActionError('اكتب سبب إلغاء الأوردر الأول');return}
    if(!window.confirm('إرسال طلب إلغاء الأوردر؟ الإلغاء هيتنفذ حسب حالة التجهيز، والمسؤول هيراجع حالة كل صنف.'))return
    setHallBusy(true);setHallActionError('')
    try{
      const result=await supabase.rpc('request_hall_order_cancellation',{p_order_id:selectedAllOrder.id,p_cancel_reason:reason.trim()})
      if(result.error)setHallActionError(result.error.message)
      else setSelectedAllItemId('')
    } finally {
      await loadOrders()
      setHallBusy(false)
    }
  }
  const removeSelectedAllItem = async () => {
    if(!supabase||!selectedAllOrder||!allItems.length)return
    if(selectedAllOrder.paid>0){setHallActionError('لا يمكن حذف أصناف من فاتورة تم تحصيل مبلغ منها');return}
    const item=allItems.find(i=>i.id===selectedAllItemId)
    if(!item)return
    if(!window.confirm('حذف الصنف المحدد من الفاتورة؟'))return
    const del=await supabase.from('order_items').delete().eq('id',item.id)
    if(del.error){setHallActionError(del.error.message);return}
    const wasPrepared = ['preparing','ready','delivered'].includes(item.kds_status || '')
    if (wasPrepared) {
      setHallActionError('اتحذف الصنف وكان متحضر: خاماته متترجعتش للمخزن ومحسبتش هالك. سجّلها من شاشة الهالك لو محتاج.')
    } else {
      const released=await supabase.rpc('release_order_item_stock',{p_order_item_id:item.id,p_removed_qty:Number(item.quantity),p_original_qty:Number(item.quantity)})
      if(released.error){setHallActionError('تم حذف الصنف من الفاتورة لكن تعذر إرجاع خاماته للمخزن: '+released.error.message+' — راجع رصيد الخامات يدويًا.');return}
    }
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',selectedAllOrder.id)
    const subtotal=(rows.data||[]).reduce((n,r)=>n+Number(r.line_total),0)
    const base=await supabase.from('orders').select('delivery_fee,wifi_amount,service_amount,tax_amount,discount').eq('id',selectedAllOrder.id).single()
    if(!base.error){
      const service=Number((rows.data||[]).reduce((n,r)=>n+Number(r.service_amount||0),0).toFixed(2)),tax=Number((rows.data||[]).reduce((n,r)=>n+Number(r.tax_amount||0),0).toFixed(2))
      const gross=Number((subtotal+service+tax+Number(base.data.delivery_fee||0)+Number(base.data.wifi_amount||0)).toFixed(2))
      if(gross<selectedAllOrder.paid){setHallActionError('لا يمكن حذف الصنف لأن المبلغ المدفوع أكبر من الإجمالي الجديد');return}
      const discount=Math.min(Number(base.data.discount),gross-selectedAllOrder.paid)
      const total=Number((gross-discount).toFixed(2))
      const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,status:subtotal===0?'cancelled':undefined,updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
      if(update.error)setHallActionError(update.error.message)
    }
    setSelectedAllItemId('')
    await loadOrders()
  }
  const moveSelectedAllOrder = async () => {
    if(!supabase||!selectedAllOrder)return
    const number=window.prompt('اكتب رقم الطاولة الجديدة')
    if(!number)return
    const target=diningTables.find(t=>String(t.number)===number.trim())
    if(!target){setHallActionError('رقم الطاولة غير موجود');return}
    if(orders.some(o=>o.table_id===target.id&&o.status==='مفتوحة')){setHallActionError('الطاولة مشغولة بالفعل');return}
    const result=await supabase.from('orders').update({table_id:target.id,order_type:'dine_in',updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
    if(result.error)setHallActionError(result.error.message);else await loadOrders()
  }
  const mergeSelectedAllOrder = async () => {
    if(!supabase||!selectedAllOrder?.table_id){setHallActionError('دمج الطلبات متاح لطلبات الصالة فقط');return}
    const number=window.prompt('اكتب رقم الطاولة المطلوب الدمج معها')
    if(!number)return
    const target=diningTables.find(t=>String(t.number)===number.trim())
    const targetOrder=target&&orders.find(o=>o.table_id===target.id&&o.status==='مفتوحة')
    if(!targetOrder){setHallActionError('الطاولة لا يوجد عليها طلب مفتوح');return}
    const moved=await supabase.from('order_items').update({order_id:targetOrder.id}).eq('order_id',selectedAllOrder.id)
    if(moved.error){setHallActionError(moved.error.message);return}
    const payments=await supabase.from('order_payments').update({order_id:targetOrder.id}).eq('order_id',selectedAllOrder.id)
    if(payments.error){setHallActionError(payments.error.message);return}
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',targetOrder.id)
    const paymentRows=await supabase.from('order_payments').select('amount').eq('order_id',targetOrder.id)
    const subtotal=(rows.data||[]).reduce((n,r)=>n+Number(r.line_total),0)
    const paid=(paymentRows.data||[]).reduce((n,p)=>n+Number(p.amount),0)
    const targetExtras=await orderExtras(targetOrder.id)
    const discount=targetOrder.discount+selectedAllOrder.discount
    const service=Number((rows.data||[]).reduce((n,r)=>n+Number(r.service_amount||0),0).toFixed(2)),tax=Number((rows.data||[]).reduce((n,r)=>n+Number(r.tax_amount||0),0).toFixed(2))
    const total=Number((subtotal+service+tax+targetExtras.deliveryFee+targetExtras.wifiAmount-discount).toFixed(2))
    const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,paid_amount:paid,status:paid>=total?'paid':paid>0?'confirmed':'open'}).eq('id',targetOrder.id)
    if(update.error){setHallActionError(update.error.message);return}
    const close=await supabase.from('orders').update({status:'cancelled',subtotal:0,service_amount:0,tax_amount:0,total:0,discount:0,paid_amount:0}).eq('id',selectedAllOrder.id)
    if(close.error){setHallActionError(close.error.message);return}
    await loadOrders()
  }
  const transferSelectedAllItems = async () => {
    if(!supabase||!selectedAllOrder)return
    if(selectedAllOrder.paid>0){setHallActionError('لا يمكن نقل أصناف من فاتورة تم تحصيل مبلغ منها');return}
    const invoice=window.prompt('اكتب رقم الفاتورة التي تريد نقل الأصناف إليها')
    if(!invoice)return
    const targetInvoice=invoice.trim().toUpperCase().replace(/^SH/,'')
    const target=orders.find(o=>String(o.invoice)===targetInvoice && o.id!==selectedAllOrder.id && o.status==='مفتوحة')
    if(!target){setHallActionError('الفاتورة المستهدفة غير موجودة أو غير مفتوحة');return}
    const moved=await supabase.from('order_items').update({order_id:target.id}).eq('order_id',selectedAllOrder.id)
    if(moved.error){setHallActionError(moved.error.message);return}
    for(const order of [target,selectedAllOrder]){
      const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',order.id)
      const subtotal=(rows.data||[]).reduce((n,r)=>n+Number(r.line_total),0)
      const service=Number((rows.data||[]).reduce((n,r)=>n+Number(r.service_amount||0),0).toFixed(2)),tax=Number((rows.data||[]).reduce((n,r)=>n+Number(r.tax_amount||0),0).toFixed(2))
      const extras=await orderExtras(order.id)
      const discount=order.id===target.id?target.discount:selectedAllOrder.discount
      const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,total:Number((subtotal+service+tax+extras.deliveryFee+extras.wifiAmount-discount).toFixed(2)),status:order.id===selectedAllOrder.id?'cancelled':order.status}).eq('id',order.id)
      if(update.error){setHallActionError(update.error.message);return}
    }
    setSelectedAllItemId('')
    await loadOrders()
  }

  const tabs: { id: PosSection; label: string }[] = [
    { id: 'hall', label: 'الصالة' }, { id: 'takeaway', label: 'التيك أواي' },
    { id: 'delivery', label: 'الدليفري' }, { id: 'all', label: 'الكل' }
  ].filter(tab => canOpen(`pos.${tab.id}`))
  const visibleTabIds = tabs.map(tab => tab.id).join('|')
  useEffect(() => {
    if (!canOpen(`pos.${section}`) && tabs.length) onSectionChange(tabs[0].id)
  }, [section, visibleTabIds])
  if (!tabs.length) return <div className="access-denied" dir="rtl">ليس لديك صلاحية لأي تابة في شاشة نقاط البيع.</div>

  return (
    <div className={`pos-layout ${section === 'hall' ? 'hall-layout' : ''} pos-fixed-layout`}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src="/egsoft-logo.svg" alt="EG SOFT" /><div><b>EGSOFT</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="global-search"><Search size={17}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث عن طاولة أو فاتورة أو رقمها"/></div>
        <div className="shift"><span className="live-dot"/> الوردية مفتوحة</div>
        <div className="clock"><Clock3 size={15}/> 22:58</div>
      </header>

      <main className="workspace pos-fixed-workspace">
        {dayMissing && <div className="dining-pos-error" style={{ marginBottom: 12 }}>مفيش يوم تشغيل مفتوح. افتح يوم من شاشة الإيراد اليومي الأول، وبعدها الأوردرات هتظهر هنا.</div>}
        <div className="toolbar">
          <div className="tabs">{tabs.map(tab => <button key={tab.id} className={section === tab.id ? 'tab active' : 'tab'} onClick={() => onSectionChange(tab.id)}>{tab.label}</button>)}</div>
          {section !== 'hall' && <div className="pos-invoice-search"><Search size={16}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث برقم الفاتورة أو الطلب أو العميل..."/></div>}
          <button className="primary-btn" disabled={(!canOpen('orders.create') && !canOpen('orders.edit')) || (section === 'hall' && !!selectedHallOrder?.cancel_review_status)} onClick={() => { if (section === 'hall' && !selectedTable) { setHallActionError('اختار طاولة الأول.'); return } if (selectedHallOrder && !canOpen('orders.edit')) { setHallActionError('ليس لديك صلاحية تعديل الأوردر.'); return } if (!selectedHallOrder && !canOpen('orders.create')) { setHallActionError('ليس لديك صلاحية إنشاء أوردر.'); return } onNewOrder(section === 'hall' ? selectedTable : undefined, section === 'hall' ? selectedHallOrder?.id : undefined) }}><Plus size={17}/> طلب جديد</button>
        </div>

        {section === 'hall' ? (
          <div className="hall-workspace-content">
            <section className="tables-panel panel">
              <div className="section-heading"><div><h2><LayoutGrid size={19}/> الطاولات</h2></div><span className="muted">{diningTables.length} طاولة</span></div>
              {diningError && <p className="dining-pos-error">{diningError}</p>}
              {diningLoading ? <p className="dining-pos-empty">جارٍ تحميل الطاولات...</p> : diningTables.length ? <div className="tables-grid">{diningTables.map(table => {
                const tableOrder = orders.find(order => order.table_id === table.id && order.status === 'مفتوحة')
                const tableWifi = wifiSessions.some(session => session.table_id===table.id)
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
              })}</div> : <p className="dining-pos-empty">لا توجد طاولات هنا. أضف طاولات للصالة مباشرة أو أنشئ منطقة من إدارة الطابعات والطاولات.</p>}
            </section>
            <div className="bottom-grid">
              <section className="panel payment-panel">
                <div className="action-grid">
                  <button className="action-tile green" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.pay')} onClick={() => void collectHallOrder('cash')}><CreditCard/> سداد نقدي</button>
                  <button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.discount')} onClick={() => void discountHallOrder()}><span>%</span> خصم على قيمة الفاتورة</button>
                  <button className="action-tile" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.print')} onClick={() => void printHallReceipt()}><Printer/> طباعة فاتورة العميل</button>
                  <button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.pay')} onClick={() => void clearHallTableAsPaid()}><ReceiptText/> إفراغ الطاولة</button>
                  <button className="action-tile danger" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.cancel') || !!selectedHallOrder.cancel_review_status} onClick={openCancelHallOrder}><Trash2/> {selectedHallOrder?.cancel_review_status==='awaiting_response'?'بانتظار رد المسؤول':'إلغاء الطلب'}</button>
                </div>
              </section>
              <section className="panel detail-panel">
                {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}{selectedHallOrder?.cancel_review_status==='awaiting_response' && <div className="hall-cancel-status">طلب الإلغاء مرسل للمسؤول — متبقي {Math.floor(cancelSecondsRemaining/60)}:{String(cancelSecondsRemaining%60).padStart(2,'0')}، وبعد انتهاء المهلة هيتنقل تلقائيًا لقائمة المراجعة</div>}<div className="hall-items-scroll">
                  <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
                  {hallItems.map(item => <div className={selectedHallItemId===item.id?'item-row selected-order-row':'item-row'} key={item.id} onClick={()=>setSelectedHallItemId(item.id)}><span>{item.product_name}</span><span>{item.quantity}</span><span>{money(item.unit_price)}</span><span>{money(item.line_total)}</span></div>)}
                   {selectedWifiSession && selectedWifiLines.map(line=><div className="item-row wifi-order-item-row" key={'wifi-'+line.id}><span>{line.name}</span><span>{line.minutes} دقيقة</span><span>{money(line.minutePrice)} / دقيقة</span><span>{money(line.amount*(selectedWifiSession.billing_scope==='device'?selectedWifiSession.device_count:1))}</span></div>)}
                </div>

                <div className="totals"><div><small>المجموع</small><b>{money(selectedHallOrder?.subtotal || 0)}</b></div><div><small>الخدمة</small><b>{money(selectedHallOrder?.service_amount || 0)}</b></div><div><small>الضريبة</small><b>{money(selectedHallOrder?.tax_amount || 0)}</b></div><div><small>الخصم</small><b>{money(selectedHallOrder?.discount || 0)}</b></div><div className="grand-total"><small>الإجمالي</small><b>{money(selectedHallOrder ? selectedHallOrder.total-Number(selectedHallOrder.wifi_amount||0)+selectedWifiCharge : selectedWifiCharge)} ج.م</b></div></div>
              </section>
              <section className="panel movement-panel"><div className="action-grid">
                <button className="action-tile" disabled={!selectedTable || !selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.edit')} onClick={() => onNewOrder(selectedTable, selectedHallOrder?.id)}><Plus/> إضافة أصناف إلى الطلب</button><button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || selectedHallOrder.paid>0 || hallBusy || !canOpen('orders.edit')} onClick={() => openItemDialog('delete')}><Trash2/> حذف أصناف من الطلب</button>
                <button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.transfer')} onClick={() => openTablePicker('move')}><ArrowLeftRight/> نقل الطاولة إلى طاولة أخرى</button><button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.transfer')} onClick={() => openTablePicker('merge')}><Merge/> دمج الطاولتين</button>
                <button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.transfer')} onClick={()=>openItemDialog('transfer')}><ReceiptText/> نقل أصناف</button>
              </div></section>
            </div>
          </div>
        ) : (
          section === 'delivery' ? <DeliveryPage onAddItems={(orderId,kind)=>onNewOrder(undefined,orderId,kind)} search={invoiceSearch} canOpen={canOpen} /> : section === 'takeaway' ? <TakeawayPage onAddItems={(orderId,kind)=>onNewOrder(undefined,orderId,kind)} search={invoiceSearch} canOpen={canOpen} /> : (
            <div className="all-orders-page">
              <section className="panel all-filter-panel">
                <div className="all-filter-row">
                  <label>من تاريخ<input type="date" value={allFrom} onChange={e=>setAllFrom(e.target.value)}/></label>
                  <label>إلى تاريخ<input type="date" value={allTo} onChange={e=>setAllTo(e.target.value)}/></label>
                  <label>نوع الطلب<select value={orderTypeFilter} onChange={e=>setOrderTypeFilter(e.target.value)}><option>الكل</option><option>صالة</option><option>دليفري</option><option>تيك أواي</option></select></label>
                  <label>اسم المطبخ<select defaultValue="الكل"><option>الكل</option></select></label>
                  
                  <button className="primary-btn" onClick={()=>void loadOrders()}>عرض</button>{canOpen('orders.export') && <button className="export-btn" onClick={exportOrders}>تصدير</button>}
                </div>
                {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
              </section>
              <section className="panel all-invoices-panel">
                <div className="all-invoices-title"><b>فواتير المبيعات</b><small>اضغط على أي سطر لعرض تفاصيل الفاتورة</small></div>
                <div className="orders-table-wrap"><table className="orders-table all-invoices-table"><thead><tr>{['التاريخ','رقم الفاتورة','رقم الطلب','النوع','رقم الطاولة','طريقة السداد','وقت الطلب','القيمة المطلوبة مع الضريبة والمصروفات','الخصم','المدفوع','الباقي','الحالة'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{allFilteredOrders.map(o=><tr key={o.invoice} className={selectedInvoice===o.invoice?'selected-order-row':''} onClick={()=>setSelectedInvoice(String(o.invoice))}><td>{new Date(o.created_at).toLocaleDateString('en-CA')}</td><td>{'SH'+o.invoice}</td><td>{o.order}</td><td>{o.type}</td><td>{o.type==='صالة' ? (()=>{const table=diningTables.find(t=>t.id===o.table_id);return table?`طاولة ${table.number} - ${table.hallName}`:'—'})() : '—'}</td><td>{paymentMethodLabelsByOrder[o.id] || (o.paid>0 ? 'غير محددة' : '—')}</td><td>{o.time}</td><td>{money(o.total)}</td><td>{money(o.discount)}</td><td>{money(o.paid)}</td><td>{money(Math.max(0,o.total-o.paid))}</td><td><span className={o.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{o.status}</span></td></tr>)}</tbody></table></div>
              </section>
              <div className="all-order-bottom">
                <section className="panel all-payment-panel"><div className="all-pay-actions"><button className="all-cash" onClick={()=>void collectSelectedOrder('cash')} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> نقدي</button><button onClick={()=>{setPaymentMethod('card');void collectSelectedOrder('card')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> فيزا</button><button onClick={()=>{setPaymentMethod('wallet');void collectSelectedOrder('wallet')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Smartphone/> محفظة إلكترونية</button><button onClick={()=>{setPaymentMethod('instapay');void collectSelectedOrder('instapay')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Zap/> انستا باي</button><button onClick={()=>{setPaymentMethod('bank_transfer');void collectSelectedOrder('bank_transfer')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><Landmark/> تحويل بنكي</button><button onClick={()=>void discountSelectedOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.discount')}>% خصم</button><button onClick={()=>void cancelSelectedOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.cancel')}><Trash2/> طلب إلغاء الأوردر</button><button onClick={()=>void printSelectedAllReceipt()} disabled={!selectedAllOrder || hallBusy || !canOpen('orders.print')}><Printer/> طباعة الفاتورة</button></div></section>
                <section className="panel all-items-panel"><div className="all-items-scroll"><div className="all-lower-heading"><b>أصناف الفاتورة</b><span>فاتورة {selectedAllOrder ? 'SH'+selectedAllOrder.invoice : '—'}</span><span>{selectedAllOrder?.type || '—'}</span>{selectedAllOrder?.type==='صالة' && <span>{(() => { const table=diningTables.find(t=>t.id===selectedAllOrder.table_id); return table ? `طاولة ${table.number} - ${table.hallName}` : 'بيانات الطاولة غير متاحة' })()}</span>}<span className={selectedAllOrder?.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{selectedAllOrder?.status || '—'}</span></div><div className="all-payment-method-summary"><b>طريقة السداد:</b> <strong>{allPaymentSummary}</strong></div><div className="all-item-head"><span>الصنف</span><span>السعر</span><span>الكمية</span><span>القيمة</span></div>{allItems.map(item=><div className={selectedAllItemId===item.id?'all-item-row selected-order-row':'all-item-row'} key={item.id} onClick={()=>setSelectedAllItemId(item.id)}><span>{item.product_name}</span><span>{money(item.unit_price)}</span><span>{item.quantity}</span><span>{money(item.line_total)}</span></div>)}</div><div className="all-totals"><span>المجموع <b>{money(selectedAllOrder?.subtotal || 0)}</b></span>{Number(selectedAllOrder?.delivery_fee||0)>0 && <span>التوصيل <b>{money(selectedAllOrder?.delivery_fee||0)}</b></span>}<span>الخدمة <b>{money(selectedAllOrder?.service_amount || 0)}</b></span><span>الضريبة <b>{money(selectedAllOrder?.tax_amount || 0)}</b></span><span>الخصم <b>{money(selectedAllOrder?.discount || 0)}</b></span><span>الإجمالي <b>{money(selectedAllOrder?.total || 0)}</b></span><span>المدفوع <b>{money(selectedAllOrder?.paid || 0)}</b></span><span>الباقي <b>{money(Math.max(0,(selectedAllOrder?.total || 0)-(selectedAllOrder?.paid || 0)))}</b></span></div></section>
                <section className="panel all-movement-panel"><div className="all-movement-actions"><button disabled={!canOpen('orders.edit')} onClick={()=>selectedAllOrder ? onNewOrder(selectedAllOrder.table_id || undefined, selectedAllOrder.id, selectedAllOrder.type==='صالة'?'صالة':selectedAllOrder.type==='تيك أواي'?'تيك أواي':'دليفري') : undefined}><Plus/> إضافة أصناف</button><button onClick={()=>void removeSelectedAllItem()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || selectedAllOrder.paid>0 || !selectedAllItemId || !canOpen('orders.edit')}><Trash2/> حذف أصناف</button><button onClick={()=>void mergeSelectedAllOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.transfer')}><Merge/> دمج طاولات</button><button onClick={()=>void moveSelectedAllOrder()} disabled={!selectedAllOrder?.table_id || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.transfer')}><ArrowLeftRight/> نقل طاولة</button><button onClick={()=>void transferSelectedAllItems()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.transfer')}><ReceiptText/> نقل أصناف</button></div></section>
              </div>
            </div>
          )
        )}
      </main>
      {section === 'hall' && cancelDialogOpen && selectedHallOrder && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true" aria-labelledby="cancel-order-title">
            <h2 id="cancel-order-title">طلب إلغاء الأوردر</h2>
            <p className="payment-dialog-invoice">فاتورة SH{selectedHallOrder.invoice} · هيظهر الطلب فورًا على شاشة المسؤول</p>
            <label className="cancel-reason-field" onClick={e=>e.stopPropagation()}>سبب إلغاء الأوردر<input type="text" autoFocus value={cancelReason} onChange={e=>setCancelReason(e.target.value)} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onKeyUp={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} placeholder="اكتب سبب الإلغاء" disabled={hallBusy} /></label>
            <p className="cancel-review-help">لو الأصناف لسه تحت التجهيز، المسؤول هيحدد المحروق واللي يرجع للمخزن. بعد تسليم التجهيز، الخامات تتحسب هالك تلقائيًا.</p>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions">
              <button onClick={()=>setCancelDialogOpen(false)} disabled={hallBusy}>رجوع</button>
              <button className="primary-btn" onClick={()=>void cancelHallOrder()} disabled={hallBusy || !canOpen('orders.cancel') || !cancelReason.trim()}>{hallBusy?'جارٍ إرسال الطلب...':'إرسال طلب الإلغاء'}</button>
            </div>
          </section>
        </div>
      )}
      {section === 'hall' && itemDialogMode && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true" aria-labelledby="item-action-title">
            <h2 id="item-action-title">{itemDialogMode==='transfer'?'نقل أصناف من الأوردر':'حذف أصناف من الأوردر'}</h2>
            <div className="item-action-columns">
              <div className="item-action-list"><b>أصناف الأوردر والكميات</b>
                {hallItems.filter(item=>!queuedItems.some(row=>row.item.id===item.id)).map(item=>{
                  return <div className="item-action-line" key={item.id}>
                    <div><strong>{item.product_name}</strong><small>{itemDialogMode==='transfer'?'الكمية المتاحة للنقل':'الكمية المتاحة للحذف'}: {item.quantity} · السعر: {money(item.unit_price)}</small></div>
                    <input type="number" min="0" max={item.quantity} step="1" value={itemQuantities[item.id] || ''} onChange={e=>setItemQuantities(old=>({...old,[item.id]:e.target.value}))} placeholder="الكمية"/>
                    <button onClick={()=>queueHallItem(item)}>إضافة</button>
                  </div>
                })}
                {!hallItems.length && <small>مفيش أصناف متاحة للحذف في الأوردر ده.</small>}
              </div>
              <div className="item-action-list"><b>الأصناف المحددة {itemDialogMode==='transfer'?'للنقل':'للحذف'}</b>
                {queuedItems.map(row=><div className="queued-item-line" key={row.item.id}>{itemDialogMode==='delete' && <label className="queued-item-prepared" title="لو الصنف اتحضر في المطبخ خلاص، خاماته متترجعش للمخزن"><input type="checkbox" checked={row.prepared} onChange={e=>setQueuedItems(old=>old.map(x=>x.item.id===row.item.id?{...x,prepared:e.target.checked}:x))}/> اتحضر</label>}<span>{row.item.product_name} × {row.quantity}</span><button onClick={()=>setQueuedItems(old=>old.filter(x=>x.item.id!==row.item.id))}>إزالة</button></div>)}
                {!queuedItems.length && <small>لم يتم اختيار أصناف بعد</small>}
              </div>
            </div>
            {itemDialogMode==='delete' && <small className="item-action-hint">اللي عليه علامة «اتحضر» خاماته متترجعش للمخزن لأنه اتعمل خلاص، واللي من غير علامة كميته ترجع للمخزن.</small>}
            <div className="pos-dialog-actions"><button onClick={()=>setItemDialogMode(null)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void commitHallItemAction()} disabled={hallBusy || (itemDialogMode==='transfer' ? !canOpen('orders.transfer') : !canOpen('orders.edit'))}>{itemDialogMode==='transfer'?'اختيار الطاولة':'حذف المحدد'}</button></div>
          </section>
        </div>
      )}
      {section === 'hall' && tablePickerMode && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog table-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="table-picker-title">
            <h2 id="table-picker-title">{tablePickerMode==='move'?'اختار الطاولة المتاحة لنقل الأوردر إليها':tablePickerMode==='merge'?'اختار الطاولة المشغولة لدمج الأوردر معها':'اختار أي طاولة لنقل الأصناف إليها'}</h2>
            <div className="table-picker-grid">
              {diningTables.map(table=>{
                const occupied=orders.some(order=>order.table_id===table.id && order.status==='مفتوحة')
                const disabled=tablePickerMode==='move'?occupied:tablePickerMode==='merge'?!occupied:table.id===selectedTable
                return <button key={table.id} type="button" disabled={disabled || hallBusy} className={`table-picker-option ${disabled?'disabled':''} ${targetTableId===table.id?'chosen':''}`} onClick={()=>setTargetTableId(table.id)}>
                  <b>طاولة {table.number}</b><small>{table.hallName}</small><span>{occupied?'مشغولة':'متاحة'}</span>
                </button>
              })}
            </div>
            <div className="pos-dialog-actions"><button onClick={()=>setTablePickerMode(null)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>tablePickerMode==='transfer'?void transferQueuedItems():void confirmTableAction()} disabled={!targetTableId || hallBusy || !canOpen('orders.transfer')}>تأكيد {tablePickerMode==='move'?'النقل':tablePickerMode==='merge'?'الدمج':'نقل الأصناف'}</button></div>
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
              <label>المبلغ الذي دفعه العميل<input type="number" min="0" step="0.01" value={cashReceived} onChange={e=>setCashReceived(e.target.value)} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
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
      {section === 'hall' && discountDialogOpen && selectedHallOrder && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog hall-payment-dialog discount-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="discount-dialog-title">
            <h2 id="discount-dialog-title">الخصم والسداد</h2>
            <p className="payment-dialog-invoice">فاتورة SH{selectedHallOrder.invoice}</p>
            <div className="discount-kind-options">
              <button type="button" className={discountKind==='percent'?'selected':''} onClick={()=>setDiscountKind('percent')} disabled={hallBusy}>نسبة مئوية %</button>
              <button type="button" className={discountKind==='amount'?'selected':''} onClick={()=>setDiscountKind('amount')} disabled={hallBusy}>مبلغ ثابت</button>
            </div>
            <label className="discount-value-field">قيمة الخصم<input type="number" min="0" max={discountKind==='percent'?100:undefined} step="0.01" value={discountValue} onChange={e=>setDiscountValue(e.target.value)} placeholder={discountKind==='percent'?'مثال: 10':'مثال: 50'} disabled={hallBusy}/></label>
            <div className="pos-dialog-change"><span>الخصم المحسوب</span><b>{money(discountKind==='percent'?selectedHallOrder.subtotal*Number(discountValue||0)/100:Number(discountValue||0))} ج.م</b></div>
            <div className="hall-payment-methods">
              <button type="button" className={hallPaymentMethod==='cash'?'selected':''} onClick={()=>setHallPaymentMethod('cash')} disabled={hallBusy}><Banknote/><b>نقدي</b></button>
              <button type="button" className={hallPaymentMethod==='card'?'selected':''} onClick={()=>setHallPaymentMethod('card')} disabled={hallBusy}><CreditCard/><b>فيزا</b></button>
              <button type="button" className={hallPaymentMethod==='wallet'?'selected':''} onClick={()=>setHallPaymentMethod('wallet')} disabled={hallBusy}><Smartphone/><b>محفظة إلكترونية</b></button>
              <button type="button" className={hallPaymentMethod==='instapay'?'selected':''} onClick={()=>setHallPaymentMethod('instapay')} disabled={hallBusy}><Zap/><b>انستا باي</b></button>
              <button type="button" className={hallPaymentMethod==='bank_transfer'?'selected':''} onClick={()=>setHallPaymentMethod('bank_transfer')} disabled={hallBusy}><Landmark/><b>تحويل بنكي</b></button>
            </div>
            <div className="hall-payment-fields">
              <label>المبلغ المطلوب سداده<input value={discountDialogDue.toFixed(2)} readOnly/></label>
              <label>المبلغ الذي دفعه العميل<input type="number" min="0" step="0.01" value={cashReceived} onChange={e=>setCashReceived(e.target.value)} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
            </div>
            <div className={cashReceived.trim()!=='' && Number(cashReceived)-discountDialogDue<0?'hall-payment-balance negative':'hall-payment-balance'}>
              <span>الباقي / الزيادة</span><b>{money(cashReceived.trim()===''?0:Number(cashReceived)-discountDialogDue)} ج.م</b>
            </div>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions"><button onClick={()=>setDiscountDialogOpen(false)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmDiscount()} disabled={hallBusy || !canOpen('orders.discount') || !discountValue.trim()}>تأكيد الخصم والسداد</button></div>
          </section>
        </div>
      )}
      {section === 'hall' && (
      <aside className="right-rail">
        <div className="rail-brand"><div className="rail-user">EG</div><div><b>EGSOFT</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="rail-selected-table"><small>الطاولة المحددة</small><b>{selected.number ? 'طاولة ' + selected.number : 'لا توجد طاولة محددة'}</b><span>{selected.occupied ? 'مشغولة' : 'متاحة'}</span></div>
        <div className="rail-selected-table rail-selected-money"><small>إجمالي فلوس كل الطاولات المشغولة</small><strong>{money(orders.filter(order => order.status === 'مفتوحة' && order.table_id).reduce((sum, order) => sum + order.total, 0))} <small>ج.م</small></strong></div>
        <button className="rail-action" onClick={onBackToAdmin}><LayoutGrid/> لوحة الإدارة</button>
        <button className="rail-action" onClick={() => void refreshPos()} disabled={diningLoading}><RefreshCw/> تحديث التطبيق</button>
        {canOpen('inventory.view') && <button className="rail-action" onClick={onOpenInventory}><ClipboardList/> تصفير الجرد</button>}
        <div className="rail-summary"><small>إجمالي طاولات الصالات</small><strong>{diningTables.length} <small>طاولة</small></strong><p className="rail-subtext">كل الطاولات في الصالات النشطة</p><hr/></div>
        <div className="rail-bottom">EGSOFT · POS</div>
      </aside>
      )}
    </div>
  )
}
