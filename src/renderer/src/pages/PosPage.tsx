import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Plus, Search, Clock3, RefreshCw, ClipboardList, LayoutGrid,
  ReceiptText, Printer, CreditCard, Banknote, Smartphone, Trash2, Merge, ArrowLeftRight,
  UserRound, ChevronDown, Filter, CalendarDays
} from 'lucide-react'
import type { PosSection } from '../App'
import DeliveryPage from './DeliveryPage'
import TakeawayPage from './TakeawayPage'
import { supabase } from '../lib/supabase'
import { printModernReceipt, printWifiSessionReceipt } from './receiptPrinter'

type Props = {
  section: PosSection
  onSectionChange: (section: PosSection) => void
  onNewOrder: (tableId?: string, existingOrderId?: string, orderType?: 'صالة'|'تيك أواي'|'دليفري') => void
  onBackToAdmin: () => void
  onOpenInventory: () => void
  canOpen: (permission: string) => boolean
}

type DiningTableCard = { id: string; number: number; hallName: string; name: string | null; seats: number; occupied: boolean; amount: number; guests: number }
type PosWifiSession = { id:string; table_id:string; order_id:string|null; started_at:string; ended_at:string|null; status:string; device_count:number; billing_scope:'table'|'device'; charged_amount:number; printed_at?:string|null }
type PosWifiTier = { id:string; from_minute:number; to_minute:number|null; price:number; is_free:boolean; sort_order:number }

type PosOrder = { id:string; wifi_amount:number; invoice:number; order:number; type:string; time:string; created_at:string; total:number; paid:number; discount:number; subtotal:number; delivery_fee:number; service_amount:number; tax_amount:number; service_enabled:boolean; service_rate:number; tax_enabled:boolean; tax_rate:number; status:string; table_id:string|null; customer_name:string|null; notes?:string|null; restaurant_id?:string; branch_id?:string; business_day_id?:string; isSplitSettlement?:boolean; printed_at:string|null; cancel_requested_at:string|null; cancel_review_status:string|null }
type PosOrderItem = { id:string; product_name:string; quantity:number; unit_price:number; line_total:number; product_id?:string|null; variant_id?:string|null; variant_name?:string|null; printer_id?:string|null; service_rate?:number; service_amount?:number; tax_rate?:number; tax_amount?:number; notes?:string|null; kds_partition_id?:string|null; kds_status?:string; kds_started_at?:string|null; kds_ready_at?:string|null; kds_delivered_at?:string|null }


const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function PosPage({ section, onSectionChange, onNewOrder, onBackToAdmin, onOpenInventory, canOpen }: Props) {
  const ordersLoadSequence = useRef(0)
  const [diningTables, setDiningTables] = useState<DiningTableCard[]>([])
  const [selectedTable, setSelectedTable] = useState('')
  const [diningLoading, setDiningLoading] = useState(false)
  const [diningError, setDiningError] = useState('')
  const [selectedInvoice, setSelectedInvoice] = useState('')
  const [orders, setOrders] = useState<PosOrder[]>([])
  const [wifiSessions, setWifiSessions] = useState<PosWifiSession[]>([])
  const [allWifiSession, setAllWifiSession] = useState<PosWifiSession | null>(null)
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
  const [paymentMethod, setPaymentMethod] = useState<'cash'|'card'|'wallet'>('cash')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [cashDialogOpen, setCashDialogOpen] = useState(false)
  const [paymentOrderId, setPaymentOrderId] = useState('')
  const [paymentWifiSessionId, setPaymentWifiSessionId] = useState('')
  const [allPaymentSummary, setAllPaymentSummary] = useState('غير مسدد')
  const [paymentMethodsByOrder, setPaymentMethodsByOrder] = useState<Record<string,string>>({})
  const [paymentMethodLabelsByOrder, setPaymentMethodLabelsByOrder] = useState<Record<string,string>>({})
  const [hallPaymentMethod, setHallPaymentMethod] = useState<'cash'|'card'|'wallet'>('cash')
  const [cashReceived, setCashReceived] = useState('')
  const [cashDue, setCashDue] = useState(0)
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false)
  const [discountTargetOrder, setDiscountTargetOrder] = useState<PosOrder | null>(null)
  const [discountValue, setDiscountValue] = useState('')
  const [discountKind, setDiscountKind] = useState<'amount'|'percent'>('amount')
  const [tablePickerMode, setTablePickerMode] = useState<'move'|'merge'|'transfer'|null>(null)
  const [targetTableId, setTargetTableId] = useState('')
  const [itemDialogMode, setItemDialogMode] = useState<'transfer'|'delete'|'settle'|null>(null)
  const [itemQuantities, setItemQuantities] = useState<Record<string,string>>({})
  const [queuedItems, setQueuedItems] = useState<Array<{item:PosOrderItem;quantity:number}>>([])
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [screenTestOpen, setScreenTestOpen] = useState(false)
  const [screenPreset, setScreenPreset] = useState('1366x768')
  const [customScreenWidth, setCustomScreenWidth] = useState('1366')
  const [customScreenHeight, setCustomScreenHeight] = useState('768')
  const [screenTestError, setScreenTestError] = useState('')
  const screenPresets = [{ value: '1024x768', label: '1024 × 768' }, { value: '1280x720', label: '1280 × 720' }, { value: '1366x768', label: '1366 × 768' }, { value: '1600x900', label: '1600 × 900' }, { value: '1920x1080', label: '1920 × 1080' }, { value: '2560x1440', label: '2560 × 1440' }]
  const applyScreenTestSize = async () => {
    const [presetWidth, presetHeight] = screenPreset === 'custom' ? [Number(customScreenWidth), Number(customScreenHeight)] : screenPreset.split('x').map(Number)
    const result = await window.egsoft.setWindowSize(presetWidth, presetHeight)
    setScreenTestError(result.ok ? '' : result.message || 'تعذر تغيير مقاس النافذة.')
  }
  const exitScreenTest = async () => {
    const result = await window.egsoft.setFullscreen(true)
    if (result.ok) { setScreenTestOpen(false); setScreenTestError('') }
  }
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
      setSelectedTable(current => rows.some(table => table.id === current) ? current : '')
    }
    setDiningLoading(false)
  }
  const loadOrders = async () => {
    const client = supabase
    if (!client) return
    const requestId = ++ordersLoadSequence.current
    const [branch, restaurant] = await Promise.all([
      client.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle(),
      client.from('restaurants').select('id').limit(1).maybeSingle()
    ])
    if (requestId !== ordersLoadSequence.current) return
    if (branch.error || !branch.data?.id) {
      setOrders([]); setSelectedInvoice(''); setPaymentMethodsByOrder({}); setPaymentMethodLabelsByOrder({})
      return
    }
    const [activeWifi, openDay] = await Promise.all([
      client.from('wifi_sessions').select('id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount,printed_at').eq('branch_id', branch.data.id).eq('status','running'),
      client.from('business_days').select('id').eq('branch_id', branch.data.id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
    ])
    if (requestId !== ordersLoadSequence.current) return
    if (!activeWifi.error) setWifiSessions((activeWifi.data || []) as PosWifiSession[])
    if (!openDay.data?.id) {
      setOrders([]); setSelectedInvoice(''); setPaymentMethodsByOrder({}); setPaymentMethodLabelsByOrder({})
      return
    }

    // Load the orders first so table occupancy is not blocked by Wi-Fi settings or payment lookups.
    const settingsPromise = restaurant.data?.id
      ? client.from('wifi_settings').select('id,charging_mode').eq('restaurant_id',restaurant.data.id).maybeSingle()
      : Promise.resolve(null)
    const result = await client.from('orders').select('id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,wifi_amount,service_amount,tax_amount,service_enabled,service_rate,tax_enabled,tax_rate,total,paid_amount,discount,status,table_id,customer_name,printed_at,cancel_requested_at,cancel_review_status,cancel_reason,notes,restaurant_id,branch_id,business_day_id').eq('business_day_id', openDay.data.id).order('created_at',{ascending:false}).limit(500)
    if (requestId !== ordersLoadSequence.current) return
    if (result.error) return
    const loaded = (result.data || []).map((o:any) => ({
      id:o.id, invoice:Number(o.invoice_number), order:Number(o.order_number),
      type:o.order_type==='dine_in'?'صالة':o.order_type==='takeaway'?'تيك أواي':'دليفري',
      time:new Date(o.created_at).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}),
      created_at:o.created_at,wifi_amount:Number(o.wifi_amount||0),subtotal:Number(o.subtotal),delivery_fee:Number(o.delivery_fee||0),service_amount:Number(o.service_amount),tax_amount:Number(o.tax_amount),service_enabled:o.service_enabled,service_rate:Number(o.service_rate),tax_enabled:o.tax_enabled,tax_rate:Number(o.tax_rate),total:Number(o.total),paid:Number(o.paid_amount),discount:Number(o.discount),
      status:o.status==='paid'?'مقفولة':o.status==='cancelled'||(o.status==='open'&&Number(o.total)<=0)?'ملغية':o.status==='cancel_pending_review'?'محتاج رد':'مفتوحة',
      table_id:o.table_id,customer_name:o.customer_name,notes:o.notes,restaurant_id:o.restaurant_id,branch_id:o.branch_id,business_day_id:o.business_day_id,isSplitSettlement:String(o.notes||'').startsWith('سداد أصناف منفصل من فاتورة SH'),printed_at:o.printed_at,cancel_requested_at:o.cancel_requested_at,cancel_review_status:o.cancel_review_status
    } as PosOrder))
    setOrders(loaded)
    setSelectedInvoice(old => old || (loaded[0] ? String(loaded[0].invoice) : ''))

    const settings = await settingsPromise
    if (requestId !== ordersLoadSequence.current) return
    if (settings?.data?.id) {
      setWifiChargingMode(settings.data.charging_mode === 'free' ? 'free' : 'paid')
    }
    const openOrderIds = loaded.filter(order=>order.status==='مفتوحة').map(order=>order.id)
    const [tiers, stoppedWifi, payments] = await Promise.all([
      settings?.data?.id
        ? client.from('wifi_price_tiers').select('id,from_minute,to_minute,price,is_free,sort_order').eq('settings_id',settings.data.id).order('sort_order')
        : Promise.resolve(null),
      client.from('wifi_sessions').select('id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount,printed_at').eq('branch_id',branch.data.id).eq('status','stopped'),
      loaded.length
        ? client.from('order_payments').select('order_id,payment_method,amount').in('order_id',loaded.map(order=>order.id)).order('created_at')
        : Promise.resolve(null)
    ])
    if (requestId !== ordersLoadSequence.current) return
    if (tiers && !tiers.error) setWifiTiers((tiers.data || []) as PosWifiTier[])
    if (!activeWifi.error) {
      const openOrderSet = new Set(openOrderIds)
      const stoppedForPos = (stoppedWifi && !stoppedWifi.error ? stoppedWifi.data || [] : []).filter((session:any)=>!session.order_id || openOrderSet.has(session.order_id))
      const sessions = [...(activeWifi.data || []), ...stoppedForPos]
      setWifiSessions(sessions as PosWifiSession[])
    }
    if (loaded.length && payments && !payments.error) {
      const labels:Record<string,string>={cash:'كاش',card:'فيزا',wallet:'محفظة إلكترونية'}
      const grouped:Record<string,string[]>={}
      const methodNames:Record<string,string[]>={}
      for (const payment of payments.data||[]) {
        const label=labels[payment.payment_method]||payment.payment_method
        ;(grouped[payment.order_id] ||= []).push(`${label} ${money(Number(payment.amount))} ج.م`)
        if (!(methodNames[payment.order_id] || []).includes(label)) (methodNames[payment.order_id] ||= []).push(label)
      }
      setPaymentMethodsByOrder(Object.fromEntries(Object.entries(grouped).map(([id,values])=>[id,values.join(' + ')])))
      setPaymentMethodLabelsByOrder(Object.fromEntries(Object.entries(methodNames).map(([id,values])=>[id,values.join(' + ')])))
    } else if (!loaded.length) {
      setPaymentMethodsByOrder({}); setPaymentMethodLabelsByOrder({})
    }
  }
  useEffect(() => {
    if (!supabase) return
    const client = supabase
    let refreshTimer: number | undefined
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => { void loadOrders() }, 250)
    }
    const scheduleDiningRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => { void loadDining(); void loadOrders() }, 250)
    }
    const handleOrderSaved = () => { void loadOrders() }
    window.addEventListener('egsoft:order-saved', handleOrderSaved)
    const channel = client.channel('pos-order-status-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wifi_sessions' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dining_halls' }, scheduleDiningRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dining_tables' }, scheduleDiningRefresh)
      .subscribe()
    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      window.removeEventListener('egsoft:order-saved', handleOrderSaved)
      void client.removeChannel(channel)
    }
  }, [])
  useEffect(() => { void loadDining(); void loadOrders() }, [])
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadDining()
      void loadOrders()
    }, 10 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [])
  const refreshPos = async () => {
    if (diningLoading) return
    setDiningLoading(true)
    await Promise.all([loadDining(), loadOrders()])
    setRefreshVersion(value => value + 1)
  }
  useEffect(() => {
    const hasLiveWifi = (section === 'hall' || section === 'all') && wifiSessions.some(session => session.status === 'running' && !session.ended_at)
    if (!hasLiveWifi) return
    setWifiNow(Date.now())
    let interval: number | undefined
    const delayToNextMinute = 60000 - (Date.now() % 60000)
    const timeout = window.setTimeout(() => {
      setWifiNow(Date.now())
      interval = window.setInterval(() => setWifiNow(Date.now()), 60000)
    }, delayToNextMinute)
    return () => {
      window.clearTimeout(timeout)
      if (interval !== undefined) window.clearInterval(interval)
    }
  }, [section, wifiSessions])
  const ordersByTable = useMemo(() => new Map(orders.filter(order => order.table_id && order.status === 'مفتوحة' && !order.isSplitSettlement).map(order => [order.table_id as string, order] as const)), [orders])
  const wifiTableIds = useMemo(() => new Set(wifiSessions.map(session => session.table_id)), [wifiSessions])
  const wifiSessionsByTable = useMemo(() => new Map(wifiSessions.map(session => [session.table_id, session] as const)), [wifiSessions])
  useEffect(() => {
    setDiningTables(old => {
      const updated = old.map(t => {
        const active = ordersByTable.get(t.id)
        const wifi = wifiTableIds.has(t.id)
        return {...t,occupied:!!active || wifi,amount:active ? active.total : 0}
      })
      return updated.every((table,index) => table.occupied===old[index]?.occupied && table.amount===old[index]?.amount) ? old : updated
    })
  }, [ordersByTable, wifiTableIds, diningTables.length])
  const closeTableWifiSessions = async (tableId: string) => {
    if (!supabase || !tableId) return null
    const pending = await supabase.from('wifi_sessions').select('id,ended_at').eq('table_id', tableId).in('status', ['running','stopped'])
    if (pending.error) return pending.error
    const closedAt = new Date().toISOString()
    for (const session of pending.data || []) {
      const update = await supabase.from('wifi_sessions')
        .update({ status: 'billed', ended_at: session.ended_at || closedAt })
        .eq('id', session.id)
        .in('status', ['running','stopped'])
      if (update.error) return update.error
    }
    return null
  }
  const selectedHallOrder = ordersByTable.get(selectedTable)
  const selectedWifiSession = wifiSessions.find(session => session.table_id===selectedTable)
  const selectedWifiElapsed = selectedWifiSession ? Math.max(0,Math.floor(((selectedWifiSession.ended_at ? new Date(selectedWifiSession.ended_at).getTime() : wifiNow)-new Date(selectedWifiSession.started_at).getTime())/60000)) : 0
  const selectedWifiLines = selectedWifiSession ? wifiTiers.map((tier,index)=>{const from=Math.max(0,Number(tier.from_minute)||0);const configuredTo=tier.to_minute===null?null:Number(tier.to_minute);const to=configuredTo===null?selectedWifiElapsed:configuredTo;const minutes=Math.max(0,Math.min(selectedWifiElapsed,to)-from);const duration=configuredTo===null?0:Math.max(0,configuredTo-from);const minutePrice=duration>0?Number(tier.price)/duration:0;return {id:tier.id,name:'واي فاي — الشريحة '+(index+1),minutes,minutePrice,amount:Number((tier.is_free?0:minutes*minutePrice).toFixed(2)),isFree:tier.is_free}}).filter(line=>line.minutes>0) : []
  const selectedWifiCharge = selectedWifiSession ? Number((selectedWifiLines.reduce((sum,line)=>sum+line.amount,0)*(selectedWifiSession.billing_scope==='device'?selectedWifiSession.device_count:1)).toFixed(2)) : Number(selectedHallOrder?.wifi_amount||0)
  const allWifiElapsed = allWifiSession ? Math.max(0, Math.floor(((allWifiSession.ended_at ? new Date(allWifiSession.ended_at).getTime() : wifiNow) - new Date(allWifiSession.started_at).getTime()) / 60000)) : 0
  const allWifiLines = allWifiSession ? wifiTiers.map((tier,index) => {
    const from = Math.max(0, Number(tier.from_minute) || 0)
    const configuredTo = tier.to_minute === null ? null : Number(tier.to_minute)
    const to = configuredTo === null ? allWifiElapsed : configuredTo
    const minutes = Math.max(0, Math.min(allWifiElapsed, to) - from)
    const duration = configuredTo === null ? 0 : Math.max(0, configuredTo - from)
    const minutePrice = duration > 0 ? Number(tier.price) / duration : 0
    return { id:tier.id, name:'واي فاي — الشريحة '+(index+1), minutes, minutePrice, amount:Number((tier.is_free ? 0 : minutes * minutePrice).toFixed(2)), isFree:tier.is_free }
  }).filter(line => line.minutes > 0) : []
  const selectedHallGross = Number((selectedHallOrder ? selectedHallOrder.subtotal + selectedHallOrder.service_amount + selectedHallOrder.tax_amount + (selectedWifiSession?.order_id===selectedHallOrder.id ? selectedWifiCharge : Number(selectedHallOrder.wifi_amount||0)) : selectedWifiCharge).toFixed(2))
  const discountDialogOrder = discountTargetOrder || selectedHallOrder
  const discountDialogGross = discountTargetOrder ? Number((discountTargetOrder.subtotal + discountTargetOrder.delivery_fee + discountTargetOrder.service_amount + discountTargetOrder.tax_amount + discountTargetOrder.wifi_amount).toFixed(2)) : selectedHallGross
  const selectedAllOrder = orders.find(o => String(o.invoice)===selectedInvoice)
  const invoiceTerm=invoiceSearch.trim().toUpperCase().replace(/^SH/,'')
  const allFilteredOrders = useMemo(() => orders.filter(o=>(orderTypeFilter==='الكل'||o.type===orderTypeFilter)&&(!invoiceSearch||String(o.invoice).includes(invoiceTerm)||String(o.order).includes(invoiceTerm))), [orders, orderTypeFilter, invoiceSearch, invoiceTerm])

  useEffect(() => {
    const handleOrderArrow = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      if (section === 'hall') {
        const activeTables = diningTables.filter(table => ordersByTable.has(table.id) || wifiTableIds.has(table.id))
        if (!activeTables.length) return
        const currentIndex = activeTables.findIndex(table => table.id === selectedTable)
        const nextIndex = currentIndex < 0 ? (direction > 0 ? 0 : activeTables.length - 1) : Math.max(0, Math.min(activeTables.length - 1, currentIndex + direction))
        const nextTable = activeTables[nextIndex]
        if (!nextTable || nextTable.id === selectedTable) return
        event.preventDefault()
        setSelectedTable(nextTable.id)
        window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-table-id="' + nextTable.id + '"]')?.scrollIntoView({ block: 'nearest' }))
      } else if (section === 'all') {
        if (!allFilteredOrders.length) return
        const currentIndex = allFilteredOrders.findIndex(order => String(order.invoice) === selectedInvoice)
        const nextIndex = currentIndex < 0 ? (direction > 0 ? 0 : allFilteredOrders.length - 1) : Math.max(0, Math.min(allFilteredOrders.length - 1, currentIndex + direction))
        const nextOrder = allFilteredOrders[nextIndex]
        if (!nextOrder || String(nextOrder.invoice) === selectedInvoice) return
        event.preventDefault()
        setSelectedInvoice(String(nextOrder.invoice))
        window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-order-invoice="' + nextOrder.invoice + '"]')?.scrollIntoView({ block: 'nearest' }))
      }
    }
    window.addEventListener('keydown', handleOrderArrow)
    return () => window.removeEventListener('keydown', handleOrderArrow)
  }, [section, diningTables, ordersByTable, wifiTableIds, selectedTable, allFilteredOrders, selectedInvoice])
  useEffect(() => {
    setAllPaymentSummary(selectedAllOrder ? (paymentMethodsByOrder[selectedAllOrder.id] || 'غير مسدد') : 'غير مسدد')
  }, [selectedAllOrder?.id, paymentMethodsByOrder])
  useEffect(() => {
    let cancelled = false
    const loadAllItems = async () => {
      if (!supabase || !selectedAllOrder) {
        setAllItems([])
        setAllWifiSession(null)
        return
      }
      const [itemsResult, wifiResult] = await Promise.all([
        supabase.from('order_items').select('id,product_name,quantity,unit_price,line_total').eq('order_id',selectedAllOrder.id).order('created_at'),
        Number(selectedAllOrder.wifi_amount || 0) > 0
          ? supabase.from('wifi_sessions').select('id,table_id,order_id,started_at,ended_at,status,device_count,billing_scope,charged_amount').eq('order_id',selectedAllOrder.id).order('created_at',{ascending:false}).limit(1).maybeSingle()
          : Promise.resolve({data:null,error:null})
      ])
      if (cancelled) return
      if (!itemsResult.error) setAllItems((itemsResult.data || []) as PosOrderItem[])
      if (!wifiResult.error) setAllWifiSession((wifiResult.data || null) as PosWifiSession | null)
    }
    void loadAllItems()
    return () => { cancelled = true }
  }, [selectedAllOrder?.id, refreshVersion])
  useEffect(() => {
    const loadItems = async () => {
      if (!supabase || !selectedHallOrder) { setHallItems([]); setSelectedHallItemId(''); return }
      const result = await supabase.from('order_items').select('id,product_id,variant_id,product_name,variant_name,quantity,unit_price,line_total,service_rate,service_amount,tax_rate,tax_amount,printer_id,notes,kds_partition_id,kds_status,kds_started_at,kds_ready_at,kds_delivered_at').eq('order_id',selectedHallOrder.id).order('created_at')
      if (!result.error) setHallItems((result.data || []) as PosOrderItem[])
    }
    void loadItems()
  }, [selectedHallOrder?.id, refreshVersion])
  const selected = diningTables.find(t => t.id === selectedTable) || { id:'', number:0, hallName:'', name:null, seats:0, occupied:false, amount:0, guests:0 }


  const openPaymentDialog = (order: PosOrder | undefined, method: 'cash'|'card'|'wallet' = 'cash') => {
    if (hallBusy || (!order && !selectedWifiSession) || (order && order.status !== 'مفتوحة')) return
    const linkedWifi = order && selectedWifiSession?.order_id===order.id ? selectedWifiSession : undefined
    const adjustedTotal = order ? Number((order.total - (linkedWifi ? Number(order.wifi_amount||0) : 0) + (linkedWifi ? selectedWifiCharge : 0)).toFixed(2)) : selectedWifiCharge
    const remaining = Math.max(0, Number((adjustedTotal-(order?.paid||0)).toFixed(2)))
    if (!remaining) return
    setPaymentOrderId(order?.id || '')
    setPaymentWifiSessionId(linkedWifi?.id || (!order ? selectedWifiSession?.id || '' : ''))
    setHallPaymentMethod(method)
    setCashDue(remaining)
    setCashReceived('')
    setHallActionError('')
    setCashDialogOpen(true)
  }
  const collectHallOrder = async (method: 'cash'|'card'|'wallet' = 'cash') => openPaymentDialog(selectedHallOrder, method)
  const confirmCashPayment = async () => {
    const paymentOrder = orders.find(order => order.id === paymentOrderId)
    if (!supabase || hallBusy || (!paymentOrder && !paymentWifiSessionId)) return
    const due = cashDue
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
    const methodLabel = hallPaymentMethod==='cash'?'نقدي':hallPaymentMethod==='card'?'فيزا':'محفظة إلكترونية'
    let result: any
    if (!paymentOrder) {
      result = await supabase.rpc('settle_wifi_only_session',{p_wifi_session_id:paymentWifiSessionId,p_amount:due,p_discount:0,p_method:hallPaymentMethod,p_notes:'تحصيل خدمة الإنترنت — '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
    } else {
      const linkedWifi = wifiSessions.find(session=>session.id===paymentWifiSessionId && session.order_id===paymentOrder.id)
      if (linkedWifi) {
        const adjustedTotal=Number((paymentOrder.total-Number(paymentOrder.wifi_amount||0)+selectedWifiCharge).toFixed(2))
        const update=await supabase.from('orders').update({wifi_amount:selectedWifiCharge,total:adjustedTotal,updated_at:new Date().toISOString()}).eq('id',paymentOrder.id)
        if (update.error) { setHallActionError(update.error.message); setHallBusy(false); return }
      }
      result = await supabase.rpc('add_order_payment',{p_order_id:paymentOrder.id,p_amount:due,p_method:hallPaymentMethod,p_notes:'طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
      if (!result.error && linkedWifi) {
        const closed=await supabase.from('wifi_sessions').update({status:'billed',ended_at:linkedWifi.ended_at || new Date().toISOString(),charged_amount:selectedWifiCharge}).eq('id',linkedWifi.id).in('status',['running','stopped'])
        if (closed.error) { setHallActionError('تم تحصيل الأوردر لكن تعذر إغلاق جلسة الإنترنت: '+closed.error.message); setHallBusy(false); await loadOrders(); return }
      }
    }
    if (result.error) setHallActionError(result.error.message)
    else {
      const wifiTableId = paymentOrder?.table_id || wifiSessions.find(session => session.id === paymentWifiSessionId)?.table_id
      if (wifiTableId) {
        const closeError = await closeTableWifiSessions(wifiTableId)
        if (closeError) setHallActionError('تم السداد لكن تعذر إغلاق جلسات الإنترنت القديمة: ' + closeError.message)
      }
      setCashDialogOpen(false)
      setCashReceived('')
      setPaymentOrderId('')
      setPaymentWifiSessionId('')
      if (paymentOrder?.table_id || !paymentOrder) setSelectedTable('')
      await loadOrders()
      await loadDining()
    }
    setHallBusy(false)
  }
  const discountHallOrder = async () => {
    if ((!selectedHallOrder && !selectedWifiSession) || hallBusy) return
    setDiscountTargetOrder(null)
    setDiscountValue('')
    setDiscountKind('amount')
    setHallPaymentMethod('cash')
    setCashReceived('')
    setHallActionError('')
    setDiscountDialogOpen(true)
  }
  const confirmDiscount = async () => {
    const targetOrder = discountTargetOrder || selectedHallOrder
    const isSplitSettlement = !!discountTargetOrder
    if (!supabase || (!targetOrder && !selectedWifiSession) || hallBusy) return
    const value = Number(discountValue)
    if (!Number.isFinite(value) || value < 0 || (discountKind === 'percent' && value > 100)) { setHallActionError('قيمة الخصم غير صحيحة'); return }
    const gross = discountDialogGross
    const discount = Number((discountKind === 'percent' ? gross * value / 100 : value).toFixed(2))
    if (discount > gross) { setHallActionError('الخصم أكبر من إجمالي الفاتورة'); return }
    if (isSplitSettlement ? (!canOpen('orders.pay') || (discount > 0 && !canOpen('orders.discount'))) : !canOpen('orders.discount')) { setHallActionError('ليس لديك صلاحية السداد أو الخصم المطلوب'); return }
    const total = Number((gross-discount).toFixed(2))
    if (targetOrder && total < targetOrder.paid) { setHallActionError('الخصم لا يمكن أن يجعل الإجمالي أقل من المبلغ المدفوع'); return }
    const due = Math.max(0, Number((total-(targetOrder?.paid||0)).toFixed(2)))
    const received = cashReceived.trim()==='' ? due : Number(cashReceived)
    if (!Number.isFinite(received) || received < due || received < 0) { setHallActionError('المبلغ المستلم أقل من المطلوب أو غير صحيح'); return }
    const change = Number((received-due).toFixed(2))
    setHallBusy(true); setHallActionError('')
    const methodLabel = hallPaymentMethod==='cash'?'نقدي':hallPaymentMethod==='card'?'فيزا':'محفظة إلكترونية'
    if (!targetOrder) {
      const settled = await supabase.rpc('settle_wifi_only_session',{p_wifi_session_id:selectedWifiSession!.id,p_amount:selectedWifiCharge,p_discount:discount,p_method:hallPaymentMethod,p_notes:'خصم وتسوية خدمة الإنترنت؛ طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
      if (settled.error) { setHallActionError(settled.error.message); setHallBusy(false); return }
    } else {
      const linkedWifi = !isSplitSettlement && selectedWifiSession?.order_id===targetOrder.id ? selectedWifiSession : null
      const update = await supabase.from('orders').update({wifi_amount:linkedWifi?selectedWifiCharge:targetOrder.wifi_amount,discount,status:due===0?'paid':undefined,updated_at:new Date().toISOString()}).eq('id',targetOrder.id)
      if (update.error) { setHallActionError(update.error.message); setHallBusy(false); return }
      if (due > 0) {
        const payment = await supabase.rpc('add_order_payment',{p_order_id:targetOrder.id,p_amount:due,p_method:hallPaymentMethod,p_notes:'خصم الفاتورة؛ طريقة الدفع: '+methodLabel+'؛ المبلغ المستلم: '+received.toFixed(2)+'؛ الباقي للعميل: '+change.toFixed(2)})
        if (payment.error) { setHallActionError(payment.error.message); setHallBusy(false); await loadOrders(); return }
      }
      if (linkedWifi) {
        const closed=await supabase.from('wifi_sessions').update({status:'billed',ended_at:linkedWifi.ended_at || new Date().toISOString(),charged_amount:selectedWifiCharge}).eq('id',linkedWifi.id).in('status',['running','stopped'])
        if (closed.error) { setHallActionError('تم تسوية الأوردر لكن تعذر إغلاق جلسة الإنترنت: '+closed.error.message); setHallBusy(false); await loadOrders(); return }
      }
    }
    if (!isSplitSettlement) {
      const wifiCloseError = selectedTable ? await closeTableWifiSessions(selectedTable) : null
      if (wifiCloseError) setHallActionError('تم السداد لكن تعذر إغلاق جلسات الإنترنت القديمة: ' + wifiCloseError.message)
    }
    if (isSplitSettlement && targetOrder) {
      const paidAfter = Number((targetOrder.paid+due).toFixed(2))
      setOrders(old=>old.map(order=>order.id===targetOrder.id?{...order,total,discount,paid:paidAfter,status:'مقفولة'}:order))
      if (due>0) {
        const paymentLabel = `${methodLabel} ${money(due)} ج.م`
        setPaymentMethodsByOrder(old=>({...old,[targetOrder.id]:old[targetOrder.id]?old[targetOrder.id]+' + '+paymentLabel:paymentLabel}))
        setPaymentMethodLabelsByOrder(old=>({...old,[targetOrder.id]:old[targetOrder.id]?old[targetOrder.id]+' + '+methodLabel:methodLabel}))
      }
    }
    setDiscountDialogOpen(false)
    setDiscountTargetOrder(null)
    setCashReceived('')
    if (!isSplitSettlement) await loadOrders()
    if (!isSplitSettlement) {
      setSelectedTable('')
      await loadDining()
    }
    setHallBusy(false)
  }
  const clearHallTableAsPaid = async () => {
    if (!supabase || (!selectedHallOrder && !selectedWifiSession) || hallBusy) return
    if (!window.confirm('تأكيد إفراغ الطاولة واعتبار الحساب مسددًا بالكامل؟')) return
    setHallBusy(true); setHallActionError('')
    let result: any
    if (selectedHallOrder) {
      const linkedWifi = selectedWifiSession?.order_id===selectedHallOrder.id ? selectedWifiSession : undefined
      const adjustedTotal = linkedWifi ? Number((selectedHallOrder.total-Number(selectedHallOrder.wifi_amount||0)+selectedWifiCharge).toFixed(2)) : selectedHallOrder.total
      if (linkedWifi) {
        const update=await supabase.from('orders').update({wifi_amount:selectedWifiCharge,total:adjustedTotal,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
        if (update.error) { setHallActionError(update.error.message); setHallBusy(false); return }
      }
      const remaining=Math.max(0,Number((adjustedTotal-selectedHallOrder.paid).toFixed(2)))
      result=remaining>0
        ? await supabase.rpc('add_order_payment',{p_order_id:selectedHallOrder.id,p_amount:remaining,p_method:'cash',p_notes:'إغلاق الطاولة من زر إفراغ الطاولة'})
        : await supabase.from('orders').update({status:'paid',updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
      if (!result.error && linkedWifi) {
        const closed=await supabase.from('wifi_sessions').update({status:'billed',ended_at:linkedWifi.ended_at || new Date().toISOString(),charged_amount:selectedWifiCharge}).eq('id',linkedWifi.id).in('status',['running','stopped'])
        if (closed.error) result={error:closed.error}
      }
    } else {
      result=await supabase.rpc('settle_wifi_only_session',{p_wifi_session_id:selectedWifiSession!.id,p_amount:selectedWifiCharge,p_discount:0,p_method:'cash',p_notes:'إغلاق الطاولة وتحصيل خدمة الإنترنت نقدًا'})
    }
    if (result.error) setHallActionError(result.error.message)
    else {
      const wifiCloseError = selectedTable ? await closeTableWifiSessions(selectedTable) : null
      if (wifiCloseError) setHallActionError('تم السداد لكن تعذر إغلاق جلسات الإنترنت القديمة: ' + wifiCloseError.message)
      setSelectedTable('')
      await loadOrders()
      await loadDining()
    }
    setHallBusy(false)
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
  const openItemDialog = (mode:'transfer'|'delete'|'settle') => {
    setItemDialogMode(mode); setItemQuantities({}); setQueuedItems([]); setHallActionError('')
  }
  const queueHallItem = (item:PosOrderItem) => {
    const quantity=Number(itemQuantities[item.id] || 0)
    if (!Number.isFinite(quantity) || quantity<=0 || quantity>item.quantity) { setHallActionError('الكمية غير صحيحة أو أكبر من كمية الصنف'); return }
    setQueuedItems(old=>[...old.filter(row=>row.item.id!==item.id),{item,quantity}])
    setItemQuantities(old=>({...old,[item.id]:''}))
    setHallActionError('')
  }
  const splitQueuedItemsForSettlement = async () => {
    if (!supabase || !selectedHallOrder || !queuedItems.length || hallBusy) return
    if (selectedHallOrder.paid > 0) { setHallActionError('لا يمكن فصل أصناف من أوردر تم تحصيل مبلغ منه'); return }
    if (selectedHallOrder.cancel_review_status) { setHallActionError('لا يمكن فصل أصناف أثناء مراجعة إلغاء الأوردر'); return }
    const totalQty = hallItems.reduce((sum,item)=>sum+item.quantity,0)
    const selectedQty = queuedItems.reduce((sum,row)=>sum+row.quantity,0)
    if (selectedQty >= totalQty) { setHallActionError('لازم تسيب صنف واحد على الأقل في الأوردر الأصلي'); return }
    setHallBusy(true); setHallActionError('')
    if (!selectedHallOrder.restaurant_id || !selectedHallOrder.branch_id || !selectedHallOrder.business_day_id) { setHallActionError('بيانات الفرع أو يوم العمل غير مكتملة في الأوردر'); setHallBusy(false); return }
    const created = await supabase.from('orders').insert({
      restaurant_id:selectedHallOrder.restaurant_id,branch_id:selectedHallOrder.branch_id,business_day_id:selectedHallOrder.business_day_id,
      order_type:'dine_in',table_id:selectedHallOrder.table_id,customer_name:null,notes:'سداد أصناف منفصل من فاتورة SH'+selectedHallOrder.invoice,
      subtotal:0,delivery_fee:0,wifi_amount:0,discount:0,service_amount:0,tax_amount:0,total:0,paid_amount:0,status:'open',
      service_enabled:selectedHallOrder.service_enabled,service_rate:selectedHallOrder.service_rate,tax_enabled:selectedHallOrder.tax_enabled,tax_rate:selectedHallOrder.tax_rate
    }).select('id').single()
    if (created.error || !created.data?.id) { setHallActionError(created.error?.message || 'تعذر إنشاء فاتورة السداد المنفصلة'); setHallBusy(false); return }
    const destinationId = created.data.id
    const partialRows = queuedItems.filter(row=>row.quantity < row.item.quantity).map(row=>({
      order_id:destinationId,product_id:row.item.product_id || null,variant_id:row.item.variant_id || null,
      product_name:row.item.product_name,variant_name:row.item.variant_name || null,quantity:row.quantity,
      unit_price:row.item.unit_price,line_total:Number((row.quantity*row.item.unit_price).toFixed(2)),
      service_rate:Number(row.item.service_rate||0),tax_rate:Number(row.item.tax_rate||0),printer_id:row.item.printer_id || null,
      notes:row.item.notes || null,kds_partition_id:row.item.kds_partition_id || null,kds_status:row.item.kds_status || 'pending',
      kds_started_at:row.item.kds_started_at || null,kds_ready_at:row.item.kds_ready_at || null,kds_delivered_at:row.item.kds_delivered_at || null
    }))
    const rollbackSplit = async () => {
      await Promise.all([
        ...queuedItems.map(row=>supabase!.from('order_items').update({order_id:selectedHallOrder.id,quantity:row.item.quantity,line_total:row.item.line_total}).eq('id',row.item.id)),
        supabase!.from('order_items').delete().eq('order_id',destinationId)
      ])
      await Promise.all([
        supabase!.from('orders').delete().eq('id',destinationId),
        supabase!.from('orders').update({discount:selectedHallOrder.discount,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
      ])
    }
    const db = supabase
    const itemWrites = await Promise.all([
      ...queuedItems.map(row=>row.quantity >= row.item.quantity
        ? db.from('order_items').update({order_id:destinationId}).eq('id',row.item.id)
        : db.from('order_items').update({quantity:Number((row.item.quantity-row.quantity).toFixed(3)),line_total:Number(((row.item.quantity-row.quantity)*row.item.unit_price).toFixed(2))}).eq('id',row.item.id)),
      ...(partialRows.length ? [db.from('order_items').insert(partialRows)] : [])
    ])
    const failedWrite = itemWrites.find(result=>result.error)
    if (failedWrite?.error) {
      await rollbackSplit()
      setHallActionError('تعذر فصل الأصناف، وتمت محاولة إرجاعها للأوردر الأصلي: '+failedWrite.error.message); setHallBusy(false); return
    }
    const remainingTotals = hallItems.reduce((totals,item)=>{
      const selectedRow = queuedItems.find(row=>row.item.id===item.id)
      const remainingQuantity = Math.max(0,item.quantity-(selectedRow?.quantity||0))
      const lineTotal = selectedRow ? Number((remainingQuantity*item.unit_price).toFixed(2)) : Number(item.line_total||0)
      totals.subtotal += lineTotal
      totals.service += selectedRow ? Number((lineTotal*Number(item.service_rate||0)/100).toFixed(2)) : Number(item.service_amount||0)
      totals.tax += selectedRow ? Number((lineTotal*Number(item.tax_rate||0)/100).toFixed(2)) : Number(item.tax_amount||0)
      return totals
    },{subtotal:0,service:0,tax:0})
    const sourceGross = remainingTotals.subtotal+selectedHallOrder.delivery_fee+selectedHallOrder.wifi_amount+remainingTotals.service+remainingTotals.tax
    const updateFields = 'id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,wifi_amount,service_amount,tax_amount,service_enabled,service_rate,tax_enabled,tax_rate,total,paid_amount,discount,status,table_id,customer_name,notes,printed_at,cancel_requested_at,cancel_review_status'
    const [sourceUpdate,destinationUpdate] = await Promise.all([
      supabase.from('orders').update({discount:Math.min(selectedHallOrder.discount,sourceGross),updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id).select(updateFields).single(),
      supabase.from('orders').update({updated_at:new Date().toISOString()}).eq('id',destinationId).select(updateFields).single()
    ])
    if (sourceUpdate.error || !sourceUpdate.data || destinationUpdate.error || !destinationUpdate.data) {
      await rollbackSplit()
      const failure = sourceUpdate.error || destinationUpdate.error
      setHallActionError('تعذر تحديث إجماليات الفاتورتين، وتمت محاولة إرجاع الأصناف: '+(failure?.message || 'تعذر قراءة بيانات الفاتورة')); setHallBusy(false); return
    }
    const o:any = destinationUpdate.data
    const splitOrder:PosOrder = {
      id:o.id,invoice:Number(o.invoice_number),order:Number(o.order_number),type:'صالة',time:new Date(o.created_at).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}),created_at:o.created_at,
      wifi_amount:Number(o.wifi_amount||0),subtotal:Number(o.subtotal||0),delivery_fee:Number(o.delivery_fee||0),service_amount:Number(o.service_amount||0),tax_amount:Number(o.tax_amount||0),
      service_enabled:!!o.service_enabled,service_rate:Number(o.service_rate||0),tax_enabled:!!o.tax_enabled,tax_rate:Number(o.tax_rate||0),total:Number(o.total||0),paid:Number(o.paid_amount||0),discount:Number(o.discount||0),
      status:o.status==='paid'?'مقفولة':o.status==='cancelled'?'ملغية':o.status==='cancel_pending_review'?'محتاج رد':'مفتوحة',table_id:o.table_id,customer_name:o.customer_name,notes:o.notes,isSplitSettlement:true,printed_at:o.printed_at,cancel_requested_at:o.cancel_requested_at,cancel_review_status:o.cancel_review_status
    }
    const sourceRow:any = sourceUpdate.data
    const updatedSource:PosOrder = {...selectedHallOrder,subtotal:Number(sourceRow.subtotal||0),service_amount:Number(sourceRow.service_amount||0),tax_amount:Number(sourceRow.tax_amount||0),total:Number(sourceRow.total||0),discount:Number(sourceRow.discount||0),service_enabled:!!sourceRow.service_enabled,service_rate:Number(sourceRow.service_rate||0),tax_enabled:!!sourceRow.tax_enabled,tax_rate:Number(sourceRow.tax_rate||0)}
    setOrders(old=>[splitOrder,...old.filter(order=>order.id!==splitOrder.id && order.id!==updatedSource.id),updatedSource])
    setDiscountTargetOrder(splitOrder)
    setDiscountValue('0')
    setDiscountKind('amount')
    setHallPaymentMethod('cash')
    setCashReceived('')
    setItemDialogMode(null); setQueuedItems([]); setItemQuantities({}); setSelectedHallItemId('')
    setHallActionError('')
    setDiscountDialogOpen(true)
    setRefreshVersion(value=>value+1)
    setHallBusy(false)
  }
  const commitHallItemAction = async () => {
    if (!supabase || !selectedHallOrder || !queuedItems.length || !itemDialogMode || hallBusy) return
    if (itemDialogMode==='settle') { await splitQueuedItemsForSettlement(); return }
    if (itemDialogMode==='transfer') {
      const totalQty=hallItems.reduce((sum,item)=>sum+item.quantity,0)
      const selectedQty=queuedItems.reduce((sum,row)=>sum+row.quantity,0)
      if (selectedQty>=totalQty) { setHallActionError('لا يمكن نقل جميع أصناف الأوردر. استخدم زر نقل الطاولة.'); return }
      setItemDialogMode(null); setTargetTableId(''); setTablePickerMode('transfer')
      return
    }
    if (selectedHallOrder.paid>0) { setHallActionError('لا يمكن حذف أصناف من طلب تم تحصيل مبلغ منه'); return }
    setHallBusy(true); setHallActionError('')
    for (const row of queuedItems) {
      const remaining=row.item.quantity-row.quantity
      const result=remaining===0
        ? await supabase.from('order_items').delete().eq('id',row.item.id)
        : await supabase.from('order_items').update({quantity:remaining,line_total:Number((remaining*row.item.unit_price).toFixed(2))}).eq('id',row.item.id)
      if (result.error) { setHallActionError(result.error.message); setHallBusy(false); return }
    }
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',selectedHallOrder.id)
    if (rows.error) { setHallActionError(rows.error.message); setHallBusy(false); return }
    const subtotal=(rows.data||[]).reduce((sum,row)=>sum+Number(row.line_total),0)
    const service=Number((rows.data||[]).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)), tax=Number((rows.data||[]).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
    const gross=Number((subtotal+Number(selectedHallOrder.delivery_fee||0)+service+tax).toFixed(2))
    const discount=Math.min(selectedHallOrder.discount,gross)
    const total=Number((gross-discount).toFixed(2))
    const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,status:subtotal===0?'cancelled':'open',updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (update.error) setHallActionError(update.error.message)
    else { setItemDialogMode(null); setQueuedItems([]); setSelectedHallItemId(''); await loadOrders(); setRefreshVersion(v=>v+1) }
    setHallBusy(false)
  }
  const transferQueuedItems = async () => {
    if (!supabase || !selectedHallOrder || !targetTableId || !queuedItems.length || hallBusy) return
    if (selectedHallOrder.paid>0) { setHallActionError('لا يمكن نقل أصناف من أوردر تم تحصيل مبلغ منه'); return }
    const target=diningTables.find(table=>table.id===targetTableId)
    if (!target) return
    const targetOrder=orders.find(order=>order.table_id===target.id && order.status==='مفتوحة' && !order.isSplitSettlement)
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
    for (const row of queuedItems) {
      const remaining=Number((row.item.quantity-row.quantity).toFixed(3))
      if (!Number.isFinite(row.quantity) || row.quantity<=0 || remaining<0) {
        setHallActionError('كمية الصنف المحددة غير صحيحة')
        setHallBusy(false)
        return
      }
      const targetInsert=await supabase.from('order_items').insert({
        order_id:destinationId,product_id:row.item.product_id || null,variant_id:row.item.variant_id || null,
        product_name:row.item.product_name,variant_name:row.item.variant_name || null,quantity:row.quantity,
        unit_price:row.item.unit_price,line_total:Number((row.quantity*row.item.unit_price).toFixed(2)),
        service_rate:Number(row.item.service_rate||0),tax_rate:Number(row.item.tax_rate||0),
        printer_id:row.item.printer_id || null,notes:row.item.notes || null
      })
      if (targetInsert.error) { setHallActionError(targetInsert.error.message); setHallBusy(false); return }
      const sourceChange = remaining===0
        ? await supabase.from('order_items').delete().eq('id',row.item.id)
        : await supabase.from('order_items').update({quantity:remaining,line_total:Number((remaining*row.item.unit_price).toFixed(2))}).eq('id',row.item.id)
      if (sourceChange.error) { setHallActionError(sourceChange.error.message); setHallBusy(false); return }
    }
    for (const orderId of [selectedHallOrder.id,destinationId]) {
      const itemRows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',orderId)
      if (itemRows.error) { setHallActionError(itemRows.error.message); setHallBusy(false); return }
      const subtotal=(itemRows.data||[]).reduce((sum,row)=>sum+Number(row.line_total),0)
      const old=orders.find(order=>order.id===orderId)
      const service=Number((itemRows.data||[]).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)),tax=Number((itemRows.data||[]).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
      const discount=Math.min(old?.discount || 0,subtotal+service+tax)
      const total=Number((subtotal+service+tax-discount).toFixed(2))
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
    const targetOrder = orders.find(o=>o.table_id===target.id && o.status==='مفتوحة' && !o.isSplitSettlement)
    if (tablePickerMode==='move' && targetOrder) { setHallActionError('لا يمكن نقل الطلب إلى طاولة مشغولة'); return }
    if (tablePickerMode==='merge' && !targetOrder) { setHallActionError('لا يمكن الدمج مع طاولة فارغة'); return }
    if (targetOrder?.id===selectedHallOrder.id) return
    setHallBusy(true); setHallActionError('')
    if (tablePickerMode==='move') {
      const result = await supabase.from('orders').update({table_id:target.id,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
      if (result.error) setHallActionError(result.error.message)
      else {
        setOrders(old=>old.map(order=>order.id===selectedHallOrder.id?{...order,table_id:target.id}:order))
        setSelectedTable(target.id)
        setTablePickerMode(null)
      }
      setHallBusy(false); return
    }
    if (!targetOrder) { setHallBusy(false); return }
    const [moveItems,movePayments] = await Promise.all([
      supabase.from('order_items').update({order_id:targetOrder.id}).eq('order_id',selectedHallOrder.id),
      supabase.from('order_payments').update({order_id:targetOrder.id}).eq('order_id',selectedHallOrder.id)
    ])
    if (moveItems.error || movePayments.error) {
      setHallActionError(moveItems.error?.message || movePayments.error?.message || 'تعذر نقل بيانات الأوردر')
      setHallBusy(false); return
    }
    const [allItems,paymentRows] = await Promise.all([
      supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',targetOrder.id),
      supabase.from('order_payments').select('amount').eq('order_id',targetOrder.id)
    ])
    if (allItems.error || paymentRows.error) {
      setHallActionError(allItems.error?.message || paymentRows.error?.message || 'تعذر حساب إجمالي الأوردر بعد الدمج')
      setHallBusy(false); return
    }
    const subtotal = (allItems.data || []).reduce((sum,row)=>sum+Number(row.line_total),0)
    const service = Number((allItems.data || []).reduce((sum,row)=>sum+Number(row.service_amount||0),0).toFixed(2)), tax = Number((allItems.data || []).reduce((sum,row)=>sum+Number(row.tax_amount||0),0).toFixed(2))
    const paid = (paymentRows.data||[]).reduce((n,p)=>n+Number(p.amount),0)
    const discount = targetOrder.discount + selectedHallOrder.discount
    const total = Number((subtotal+service+tax-discount).toFixed(2))
    if (paid>total) { setHallActionError('إجمالي المدفوعات أكبر من قيمة الطلب بعد الدمج'); setHallBusy(false); return }
    const updateTarget = await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,paid_amount:paid,status:paid>=total?'paid':paid>0?'confirmed':'open',updated_at:new Date().toISOString()}).eq('id',targetOrder.id)
    if (updateTarget.error) { setHallActionError(updateTarget.error.message); setHallBusy(false); return }
    const cancelSource = await supabase.from('orders').update({status:'cancelled',subtotal:0,service_amount:0,tax_amount:0,total:0,discount:0,paid_amount:0,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (cancelSource.error) setHallActionError(cancelSource.error.message)
    else {
      setOrders(old=>old.map(order=>order.id===targetOrder.id
        ? {...order,subtotal,service_amount:service,tax_amount:tax,discount,total,paid,status:paid>=total?'مقفولة':'مفتوحة',table_id:target.id}
        : order.id===selectedHallOrder.id
          ? {...order,subtotal:0,service_amount:0,tax_amount:0,total:0,discount:0,paid:0,status:'ملغية'}
          : order))
      setSelectedTable(target.id)
      setTablePickerMode(null)
    }
    setHallBusy(false)
  }
  const printSelectedAllReceipt = async () => {
    if (!selectedAllOrder || hallBusy) return
    const table = selectedAllOrder.table_id ? diningTables.find(t=>t.id===selectedAllOrder.table_id) : undefined
    setHallBusy(true); setHallActionError('')
    try {
      await printModernReceipt(selectedAllOrder.id, table ? `طاولة ${table.number} - ${table.hallName}` : undefined)
      const marked = await supabase?.from('orders').update({printed_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
      if (marked?.error) throw new Error('تمت الطباعة لكن تعذر تحديث حالة الطباعة: ' + marked.error.message)
      await loadOrders()
    } catch(error) {
      setHallActionError(error instanceof Error ? error.message : String(error))
    } finally { setHallBusy(false) }
  }
  const printHallReceipt = async () => {
    if ((!selectedHallOrder && !selectedWifiSession) || hallBusy) return
    setHallBusy(true); setHallActionError('')
    const printedAt = new Date().toISOString()
    // Update the visible table state immediately on click; do not wait for the printer or a full reload.
    if (selectedHallOrder) setOrders(old => old.map(order => order.id === selectedHallOrder.id ? { ...order, printed_at: printedAt } : order))
    if (selectedWifiSession) setWifiSessions(old => old.map(session => session.id === selectedWifiSession.id ? { ...session, printed_at: printedAt } : session))
    try {
      const tableLabel = `طاولة ${selected.number} - ${selected.hallName}`
      const updates = await Promise.all([
        selectedHallOrder ? supabase?.from('orders').update({printed_at:printedAt}).eq('id',selectedHallOrder.id) : Promise.resolve(null),
        selectedWifiSession ? supabase?.from('wifi_sessions').update({printed_at:printedAt}).eq('id',selectedWifiSession.id) : Promise.resolve(null),
      ])
      const updateError = updates.find(result => result?.error)?.error
      if (updateError) throw new Error('تعذر حفظ حالة الطباعة: ' + updateError.message)
      if (selectedHallOrder) await printModernReceipt(selectedHallOrder.id, tableLabel)
      else if (selectedWifiSession) await printWifiSessionReceipt(selectedWifiSession.id, tableLabel)
    } catch(error) {
      setHallActionError(error instanceof Error ? error.message : String(error))
    } finally { setHallBusy(false) }
  }
  const escapeReceipt = (value: string) => {
    const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
    return value.replace(/[&<>"']/g, char => entities[char] || char)
  }
  const transferHallCustomer = async () => {
    if (!supabase || !selectedHallOrder) return
    const name = window.prompt('اكتب اسم العميل')
    if (name === null) return
    const result = await supabase.from('orders').update({customer_name:name.trim() || null,updated_at:new Date().toISOString()}).eq('id',selectedHallOrder.id)
    if (result.error) setHallActionError(result.error.message); else await loadOrders()
  }

  const exportOrders = () => {
    const rows = [['التاريخ','رقم الفاتورة','رقم الطلب','النوع','الإجمالي','المدفوع','الخصم','الحالة'], ...allFilteredOrders.map(o=>[new Date(o.created_at).toLocaleString('en-GB'),'SH'+String(o.invoice),String(o.order),o.type,String(o.total),String(o.paid),String(o.discount),o.status])]
    const csv = '\uFEFF' + rows.map(row=>row.map(cell=>'"'+String(cell).replace(/"/g,'""')+'"').join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}))
    const link = document.createElement('a'); link.href=url; link.download='egsoft-orders.csv'; link.click(); URL.revokeObjectURL(url)
  }
  const collectSelectedOrder = async (method: 'cash'|'card'|'wallet' = paymentMethod) => {
    if (!selectedAllOrder || selectedAllOrder.status!=='مفتوحة') return
    openPaymentDialog(selectedAllOrder, method)
  }
  const discountSelectedOrder = async () => {
    if (!supabase || !selectedAllOrder) return
    const raw=window.prompt('اكتب قيمة الخصم بالجنيه')
    if(raw===null)return
    const discount=Number(raw)
    if(!Number.isFinite(discount)||discount<0){setHallActionError('قيمة الخصم غير صحيحة');return}
    const base=await supabase.from('orders').select('subtotal,delivery_fee,service_amount,tax_amount').eq('id',selectedAllOrder.id).single()
    if(base.error){setHallActionError(base.error.message);return}
    const total=Number((Number(base.data.subtotal)+Number(base.data.delivery_fee||0)+Number(base.data.service_amount)+Number(base.data.tax_amount)-discount).toFixed(2))
    if(total<selectedAllOrder.paid){setHallActionError('الخصم أكبر من الرصيد غير المدفوع');return}
    const result=await supabase.from('orders').update({discount,total,updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
    if(result.error)setHallActionError(result.error.message);else await loadOrders()
  }
  const cancelSelectedOrder = async () => {
    if(!supabase||!selectedAllOrder||!window.confirm('تأكيد إلغاء الطلب وإفراغ الطاولة؟'))return
    const result=await supabase.from('orders').update({status:'cancelled',updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
    if(result.error)setHallActionError(result.error.message);else await loadOrders()
  }
  const removeSelectedAllItem = async () => {
    if(!supabase||!selectedAllOrder||!allItems.length)return
    if(selectedAllOrder.paid>0){setHallActionError('لا يمكن حذف أصناف من فاتورة تم تحصيل مبلغ منها');return}
    const item=allItems.find(i=>i.id===selectedAllItemId)
    if(!item)return
    if(!window.confirm('حذف الصنف المحدد من الفاتورة؟'))return
    const del=await supabase.from('order_items').delete().eq('id',item.id)
    if(del.error){setHallActionError(del.error.message);return}
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',selectedAllOrder.id)
    const subtotal=(rows.data||[]).reduce((n,r)=>n+Number(r.line_total),0)
    const base=await supabase.from('orders').select('delivery_fee,service_amount,tax_amount,discount').eq('id',selectedAllOrder.id).single()
    if(!base.error){
      const service=Number((rows.data||[]).reduce((n,r)=>n+Number(r.service_amount||0),0).toFixed(2)),tax=Number((rows.data||[]).reduce((n,r)=>n+Number(r.tax_amount||0),0).toFixed(2))
      const gross=Number((subtotal+service+tax).toFixed(2))
      if(gross<selectedAllOrder.paid){setHallActionError('لا يمكن حذف الصنف لأن المبلغ المدفوع أكبر من الإجمالي الجديد');return}
      const discount=Math.min(Number(base.data.discount),gross-selectedAllOrder.paid)
      const total=Number((gross-discount).toFixed(2))
      const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,discount,total,status:subtotal===0?'cancelled':undefined,updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
      if(update.error)setHallActionError(update.error.message)
    }
    await loadOrders()
  }
  const moveSelectedAllOrder = async () => {
    if(!supabase||!selectedAllOrder)return
    const number=window.prompt('اكتب رقم الطاولة الجديدة')
    if(!number)return
    const target=diningTables.find(t=>String(t.number)===number.trim())
    if(!target){setHallActionError('رقم الطاولة غير موجود');return}
    if(orders.some(o=>o.table_id===target.id&&o.status==='مفتوحة'&&!o.isSplitSettlement)){setHallActionError('الطاولة مشغولة بالفعل');return}
    const result=await supabase.from('orders').update({table_id:target.id,order_type:'dine_in',updated_at:new Date().toISOString()}).eq('id',selectedAllOrder.id)
    if(result.error)setHallActionError(result.error.message);else await loadOrders()
  }
  const mergeSelectedAllOrder = async () => {
    if(!supabase||!selectedAllOrder?.table_id){setHallActionError('دمج الطلبات متاح لطلبات الصالة فقط');return}
    const number=window.prompt('اكتب رقم الطاولة المطلوب الدمج معها')
    if(!number)return
    const target=diningTables.find(t=>String(t.number)===number.trim())
    const targetOrder=target&&orders.find(o=>o.table_id===target.id&&o.status==='مفتوحة'&&!o.isSplitSettlement)
    if(!targetOrder){setHallActionError('الطاولة لا يوجد عليها طلب مفتوح');return}
    const moved=await supabase.from('order_items').update({order_id:targetOrder.id}).eq('order_id',selectedAllOrder.id)
    if(moved.error){setHallActionError(moved.error.message);return}
    const payments=await supabase.from('order_payments').update({order_id:targetOrder.id}).eq('order_id',selectedAllOrder.id)
    if(payments.error){setHallActionError(payments.error.message);return}
    const rows=await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id',targetOrder.id)
    const paymentRows=await supabase.from('order_payments').select('amount').eq('order_id',targetOrder.id)
    const subtotal=(rows.data||[]).reduce((n,r)=>n+Number(r.line_total),0)
    const paid=(paymentRows.data||[]).reduce((n,p)=>n+Number(p.amount),0)
    const discount=targetOrder.discount+selectedAllOrder.discount
    const service=Number((rows.data||[]).reduce((n,r)=>n+Number(r.service_amount||0),0).toFixed(2)),tax=Number((rows.data||[]).reduce((n,r)=>n+Number(r.tax_amount||0),0).toFixed(2))
    const total=Number((subtotal+service+tax-discount).toFixed(2))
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
      const discount=order.id===target.id?target.discount:selectedAllOrder.discount
      const update=await supabase.from('orders').update({subtotal,service_amount:service,tax_amount:tax,total:Number((subtotal+service+tax-discount).toFixed(2)),status:order.id===selectedAllOrder.id?'cancelled':order.status}).eq('id',order.id)
      if(update.error){setHallActionError(update.error.message);return}
    }
    setSelectedAllItemId('')
    await loadOrders()
  }

  const tabs = ([
    { id: 'hall', label: 'الصالة' }, { id: 'takeaway', label: 'التيك أواي' },
    { id: 'delivery', label: 'الدليفري' }, { id: 'all', label: 'الكل' }
  ] satisfies { id: PosSection; label: string }[]).filter(tab => canOpen(`pos.${tab.id}`))
  const visibleTabIds = tabs.map(tab => tab.id).join('|')
  useEffect(() => {
    if (!canOpen(`pos.${section}`) && tabs.length) onSectionChange(tabs[0].id)
  }, [section, visibleTabIds])

  return (
    <div className={`pos-layout ${section === 'hall' ? 'hall-layout' : ''} pos-fixed-layout`}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src="/egsoft-logo.svg" alt="EG SOFT" /><div><b>EGSOFT</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="global-search"><Search size={17}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث عن طاولة أو فاتورة أو رقمها"/></div>
        <div className="shift"><span className="live-dot"/> الوردية مفتوحة</div>
        <div className="clock"><Clock3 size={15}/> 22:58</div>
      </header>

      <main className="workspace pos-fixed-workspace">
        <div className="toolbar">
          <div className="tabs">{tabs.map(tab => <button key={tab.id} className={section === tab.id ? 'tab active' : 'tab'} onClick={() => onSectionChange(tab.id)}>{tab.label}</button>)}</div>
          {section !== 'hall' && <div className="pos-invoice-search"><Search size={16}/><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder="ابحث برقم الفاتورة أو الطلب أو العميل..."/></div>}
          <button className="primary-btn" disabled={(!canOpen('orders.create') && !canOpen('orders.edit')) || (section === 'hall' && !!selectedHallOrder?.cancel_review_status)} onClick={() => { if (section === 'hall' && !selectedTable) { setHallActionError('اختار طاولة الأول.'); return } if (selectedHallOrder && !canOpen('orders.edit')) { setHallActionError('ليس لديك صلاحية تعديل الأوردر.'); return } if (!selectedHallOrder && !canOpen('orders.create')) { setHallActionError('ليس لديك صلاحية إنشاء أوردر.'); return } onNewOrder(section === 'hall' ? selectedTable : undefined, section === 'hall' ? selectedHallOrder?.id : undefined) }}><Plus size={17}/> طلب جديد</button>
        </div>
        <div className="screen-test-tools">
          <button type="button" className="screen-test-toggle" onClick={() => { setScreenTestOpen(value => !value); setScreenTestError('') }}>اختبار أحجام الشاشات</button>
          {screenTestOpen && <div className="screen-test-panel" dir="rtl">
            <strong>اختبار مقاسات العرض</strong>
            <label>المقاس الجاهز<select value={screenPreset} onChange={event => { setScreenPreset(event.target.value); if (event.target.value !== 'custom') { const [w,h] = event.target.value.split('x'); setCustomScreenWidth(w); setCustomScreenHeight(h) } }}><option value="1024x768">1024 × 768</option><option value="1280x720">1280 × 720</option><option value="1366x768">1366 × 768</option><option value="1600x900">1600 × 900</option><option value="1920x1080">1920 × 1080</option><option value="2560x1440">2560 × 1440</option><option value="custom">مقاس يدوي</option></select></label>
            {screenPreset === 'custom' && <div className="screen-test-custom"><label>العرض<input type="number" min="800" max="3000" value={customScreenWidth} onChange={event => setCustomScreenWidth(event.target.value)}/></label><label>الارتفاع<input type="number" min="600" max="2000" value={customScreenHeight} onChange={event => setCustomScreenHeight(event.target.value)}/></label></div>}
            {screenTestError && <small className="screen-test-error">{screenTestError}</small>}
            <div className="screen-test-actions"><button type="button" onClick={() => void applyScreenTestSize()}>تطبيق المقاس</button><button type="button" onClick={() => void exitScreenTest()}>إنهاء الاختبار والعودة لملء الشاشة</button></div>
          </div>}
        </div>

        {section === 'hall' ? (
          <div className="hall-workspace-content">
            <section className="tables-panel panel">
              <div className="section-heading"><div><h2><LayoutGrid size={19}/> الطاولات</h2></div><span className="muted">{diningTables.length} طاولة</span></div>
              {diningError && <p className="dining-pos-error">{diningError}</p>}
              {diningLoading && !diningTables.length ? <p className="dining-pos-empty">جارٍ تحميل الطاولات...</p> : diningTables.length ? <div className="tables-grid">{diningTables.map(table => {
                const tableOrder = orders.find(order => order.table_id === table.id && order.status === 'مفتوحة' && !order.isSplitSettlement)
                const tableWifiSession = wifiSessionsByTable.get(table.id)
                const tableWifi = !!tableWifiSession
                const hasOpenOrder = !!tableOrder
                const hasActivity = hasOpenOrder || tableWifi
                const isPrinted = !!tableOrder?.printed_at || !!tableWifiSession?.printed_at
                return <button key={table.id} data-table-id={table.id} onClick={() => {
                  setSelectedTable(table.id)
                  const openOrder = ordersByTable.get(table.id)
                  if (!openOrder && !tableWifi && canOpen('orders.create')) onNewOrder(table.id, undefined, 'صالة')
                }} className={`table-card ${selectedTable === table.id ? 'selected' : ''} ${hasActivity ? 'occupied' : 'available'} ${isPrinted ? 'printed' : ''}`} style={hasActivity ? { backgroundColor: isPrinted ? (selectedTable === table.id ? '#ffe0e0' : '#ffebeb') : (selectedTable === table.id ? '#d7eaff' : '#e6f2ff'), borderColor: isPrinted ? '#df7777' : (selectedTable === table.id ? '#1478d4' : '#65a9e8'), color: isPrinted ? '#b83232' : '#126fbe' } : undefined}>
                <div className="table-number">طاولة {table.number}</div><div className="table-hall-name">{table.hallName}</div>
              </button>
              })}</div> : <p className="dining-pos-empty">لا توجد طاولات هنا. أضف طاولات للصالة مباشرة أو أنشئ منطقة من إدارة الطابعات والطاولات.</p>}
            </section>
            <div className="bottom-grid">
              <section className="panel payment-panel">
                <div className="action-grid">
                  <button className="action-tile green" disabled={(!selectedHallOrder && !selectedWifiSession) || !!selectedHallOrder?.cancel_review_status || hallBusy || !canOpen('orders.pay')} onClick={() => void collectHallOrder('cash')}><CreditCard/> سداد نقدي</button>
                  <button className="action-tile" disabled={!selectedHallOrder || !hallItems.length || selectedHallOrder.paid>0 || !!selectedHallOrder.cancel_review_status || hallBusy || !canOpen('orders.pay') || !canOpen('orders.transfer')} onClick={() => openItemDialog('settle')}><ReceiptText/> سداد أصناف من الطلب</button>
                  <button className="action-tile" disabled={(!selectedHallOrder && !selectedWifiSession) || !!selectedHallOrder?.cancel_review_status || hallBusy || !canOpen('orders.discount')} onClick={() => void discountHallOrder()}><span>%</span> خصم على قيمة الفاتورة</button>
                  <button className="action-tile" disabled={(!selectedHallOrder && !selectedWifiSession) || hallBusy || !canOpen('orders.print')} onClick={() => void printHallReceipt()}><Printer/> طباعة فاتورة العميل</button>
                  <button className="action-tile" disabled={(!selectedHallOrder && !selectedWifiSession) || !!selectedHallOrder?.cancel_review_status || hallBusy || !canOpen('orders.pay')} onClick={() => void clearHallTableAsPaid()}><ReceiptText/> إفراغ الطاولة</button>
                  <button className="action-tile danger" disabled={!selectedHallOrder || hallBusy || !canOpen('orders.cancel') || !!selectedHallOrder.cancel_review_status} onClick={openCancelHallOrder}><Trash2/> {selectedHallOrder?.cancel_review_status==='awaiting_response'?'بانتظار رد المسؤول':'إلغاء الطلب'}</button>
                </div>
              </section>
              <section className="panel detail-panel">
                {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}{selectedHallOrder?.cancel_review_status==='awaiting_response' && <div className="hall-cancel-status">طلب الإلغاء مرسل للمسؤول — بانتظار المراجعة</div>}<div className="hall-items-scroll">
                  <div className="items-head"><span>الصنف</span><span>الكمية</span><span>السعر</span><span>القيمة</span></div>
                  {hallItems.map(item => <div className={selectedHallItemId===item.id?'item-row selected-order-row':'item-row'} key={item.id} onClick={()=>setSelectedHallItemId(item.id)}><span>{item.product_name}</span><span>{item.quantity}</span><span>{money(item.unit_price)}</span><span>{money(item.line_total)}</span></div>)}
                   {selectedWifiSession && selectedWifiLines.length>0 && selectedWifiLines.map(line=><div className="item-row wifi-order-item-row" key={'wifi-'+line.id}><span>{line.name}</span><span>{line.minutes} دقيقة</span><span>{money(line.minutePrice)} / دقيقة</span><span>{money(line.amount*(selectedWifiSession.billing_scope==='device'?selectedWifiSession.device_count:1))}</span></div>)}
                   {selectedWifiSession && selectedWifiLines.length===0 && <div className="item-row wifi-order-item-row"><span>خدمة الإنترنت</span><span>{selectedWifiElapsed} دقيقة</span><span>—</span><span>{money(selectedWifiSession.charged_amount || selectedHallOrder?.wifi_amount || 0)}</span></div>}
                   {!selectedWifiSession && Number(selectedHallOrder?.wifi_amount||0)>0 && <div className="item-row wifi-order-item-row"><span>خدمة الإنترنت</span><span>—</span><span>—</span><span>{money(selectedHallOrder?.wifi_amount||0)}</span></div>}
                </div>

                <div className="totals"><div><small>المجموع</small><b>{money(selectedHallOrder?.subtotal || 0)}</b></div><div><small>الخدمة</small><b>{money(selectedHallOrder?.service_amount || 0)}</b></div><div><small>الضريبة</small><b>{money(selectedHallOrder?.tax_amount || 0)}</b></div><div><small>الخصم</small><b>{money(selectedHallOrder?.discount || 0)}</b></div><div className="grand-total"><small>الإجمالي</small><b>{money(selectedHallOrder ? selectedHallOrder.total-Number(selectedHallOrder.wifi_amount||0)+selectedWifiCharge : selectedWifiCharge)} ج.م</b></div></div>
              </section>
              <section className="panel movement-panel"><div className="action-grid">
                <button className="action-tile" disabled={!selectedTable || !!selectedHallOrder?.cancel_review_status || hallBusy || (selectedHallOrder ? !canOpen('orders.edit') : !selectedWifiSession || !canOpen('orders.create'))} onClick={() => onNewOrder(selectedTable, selectedHallOrder?.id, 'صالة')}><Plus/> {selectedHallOrder ? 'إضافة أصناف إلى الطلب' : 'إضافة أصناف للطاولة'}</button><button className="action-tile" disabled={!selectedHallOrder || !!selectedHallOrder.cancel_review_status || selectedHallOrder.paid>0 || !selectedHallItemId || hallBusy || !canOpen('orders.edit')} onClick={() => openItemDialog('delete')}><Trash2/> حذف أصناف من الطلب</button>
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
                  <label>من تاريخ<input type="date" defaultValue="2026-12-17"/></label>
                  <label>إلى تاريخ<input type="date" defaultValue="2026-12-17"/></label>
                  <label>نوع الطلب<select value={orderTypeFilter} onChange={e=>setOrderTypeFilter(e.target.value)}><option>الكل</option><option>صالة</option><option>دليفري</option><option>تيك أواي</option></select></label>
                  <label>اسم المطبخ<select defaultValue="الكل"><option>الكل</option></select></label>
                  
                  <button className="primary-btn" onClick={()=>void loadOrders()}>عرض</button>{canOpen('orders.export') && <button className="export-btn" onClick={exportOrders}>تصدير</button>}
                </div>
                {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
              </section>
              <section className="panel all-invoices-panel">
                <div className="all-invoices-title"><b>فواتير المبيعات</b><small>اضغط على أي سطر لعرض تفاصيل الفاتورة</small></div>
                <div className="orders-table-wrap"><table className="orders-table all-invoices-table"><thead><tr>{['التاريخ','رقم الفاتورة','رقم الطلب','النوع','رقم الطاولة','طريقة السداد','وقت الطلب','القيمة المطلوبة مع الضريبة والمصروفات','الخصم','المدفوع','الباقي','الحالة'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{allFilteredOrders.map(o=><tr key={o.invoice} data-order-invoice={o.invoice} className={selectedInvoice===String(o.invoice)?'selected-order-row':''} onClick={()=>setSelectedInvoice(String(o.invoice))}><td>{new Date(o.created_at).toLocaleDateString('en-CA')}</td><td>{'SH'+o.invoice}</td><td>{o.order}</td><td>{o.type}</td><td>{o.type==='صالة' ? (()=>{const table=diningTables.find(t=>t.id===o.table_id);return table?`طاولة ${table.number} - ${table.hallName}`:'—'})() : '—'}</td><td>{paymentMethodLabelsByOrder[o.id] || (o.paid>0 ? 'غير محددة' : '—')}</td><td>{o.time}</td><td>{money(o.total)}</td><td>{money(o.discount)}</td><td>{money(o.paid)}</td><td>{money(Math.max(0,o.total-o.paid))}</td><td><span className={o.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{o.status}</span></td></tr>)}</tbody></table></div>
              </section>
              <div className="all-order-bottom">
                <section className="panel all-payment-panel"><div className="all-pay-actions"><button className="all-cash" onClick={()=>void collectSelectedOrder('cash')} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> نقدي</button><button onClick={()=>{setPaymentMethod('card');void collectSelectedOrder('card')}} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.pay')}><CreditCard/> فيزا</button><button onClick={()=>void discountSelectedOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.discount')}>% خصم</button><button onClick={()=>void cancelSelectedOrder()} disabled={!selectedAllOrder || selectedAllOrder.status!=='مفتوحة' || !canOpen('orders.cancel')}><Trash2/> إفراغ الطاولة</button><button onClick={()=>void printSelectedAllReceipt()} disabled={!selectedAllOrder || hallBusy || !canOpen('orders.print')}><Printer/> طباعة الفاتورة</button></div></section>
                <section className="panel all-items-panel"><div className="all-items-scroll"><div className="all-lower-heading"><b>أصناف الفاتورة</b><span>فاتورة {selectedAllOrder ? 'SH'+selectedAllOrder.invoice : '—'}</span><span>{selectedAllOrder?.type || '—'}</span>{selectedAllOrder?.type==='صالة' && <span>{(() => { const table=diningTables.find(t=>t.id===selectedAllOrder.table_id); return table ? `طاولة ${table.number} - ${table.hallName}` : 'بيانات الطاولة غير متاحة' })()}</span>}<span className={selectedAllOrder?.status==='مفتوحة'?'invoice-open':'invoice-closed'}>{selectedAllOrder?.status || '—'}</span></div><div className="all-payment-method-summary"><b>طريقة السداد:</b> <strong>{allPaymentSummary}</strong></div><div className="all-item-head"><span>الصنف</span><span>السعر</span><span>الكمية</span><span>القيمة</span></div>{allItems.map(item=><div className={selectedAllItemId===item.id?'all-item-row selected-order-row':'all-item-row'} key={item.id} onClick={()=>setSelectedAllItemId(item.id)}><span>{item.product_name}</span><span>{money(item.unit_price)}</span><span>{item.quantity}</span><span>{money(item.line_total)}</span></div>)}{allWifiSession && allWifiLines.length>0 && allWifiLines.map(line=><div className="all-item-row wifi-order-item-row" key={'all-wifi-'+line.id}><span>{line.name}</span><span>{money(line.minutePrice)} / دقيقة</span><span>{line.minutes} دقيقة</span><span>{money(line.amount*(allWifiSession.billing_scope==='device'?allWifiSession.device_count:1))}</span></div>)}{allWifiSession && allWifiLines.length===0 && Number(selectedAllOrder?.wifi_amount||0)>0 && <div className="all-item-row wifi-order-item-row"><span>واي فاي</span><span>—</span><span>—</span><span>{money(allWifiSession.charged_amount || selectedAllOrder?.wifi_amount || 0)}</span></div>}{!allWifiSession && Number(selectedAllOrder?.wifi_amount||0)>0 && <div className="all-item-row wifi-order-item-row"><span>واي فاي</span><span>—</span><span>—</span><span>{money(selectedAllOrder?.wifi_amount||0)}</span></div>}</div><div className="all-totals"><span>المجموع <b>{money(selectedAllOrder?.subtotal || 0)}</b></span>{Number(selectedAllOrder?.delivery_fee||0)>0 && <span>التوصيل <b>{money(selectedAllOrder?.delivery_fee||0)}</b></span>}<span>الخدمة <b>{money(selectedAllOrder?.service_amount || 0)}</b></span><span>الضريبة <b>{money(selectedAllOrder?.tax_amount || 0)}</b></span><span>الخصم <b>{money(selectedAllOrder?.discount || 0)}</b></span><span>الإجمالي <b>{money(selectedAllOrder?.total || 0)}</b></span><span>المدفوع <b>{money(selectedAllOrder?.paid || 0)}</b></span><span>الباقي <b>{money(Math.max(0,(selectedAllOrder?.total || 0)-(selectedAllOrder?.paid || 0)))}</b></span></div></section>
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
            <h2 id="item-action-title">{itemDialogMode==='transfer'?'نقل أصناف من الأوردر':itemDialogMode==='settle'?'سداد أصناف من الطلب':'حذف أصناف من الأوردر'}</h2>
            <div className="item-action-columns">
              <div className="item-action-list"><b>أصناف الأوردر والكميات</b>
                {hallItems.filter(item=>!queuedItems.some(row=>row.item.id===item.id)).map(item=>{
                  return <div className="item-action-line" key={item.id}>
                    <div><strong>{item.product_name}</strong><small>الكمية المتاحة {itemDialogMode==='settle'?'للسداد':'للنقل'}: {item.quantity} · السعر: {money(item.unit_price)}</small></div>
                    <input type="text" inputMode="numeric" value={itemQuantities[item.id] || ''} onChange={e=>setItemQuantities(old=>({...old,[item.id]:e.target.value}))} placeholder="الكمية"/>
                    <button onClick={()=>queueHallItem(item)}>إضافة</button>
                  </div>
                })}
              </div>
              <div className="item-action-list"><b>الأصناف المحددة {itemDialogMode==='transfer'?'للنقل':itemDialogMode==='settle'?'للسداد':'للحذف'}</b>
                {queuedItems.map(row=><div className="queued-item-line" key={row.item.id}><span>{row.item.product_name} × {row.quantity}</span><button onClick={()=>setQueuedItems(old=>old.filter(x=>x.item.id!==row.item.id))}>إزالة</button></div>)}
                {!queuedItems.length && <small>لم يتم اختيار أصناف بعد</small>}
              </div>
            </div>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions"><button onClick={()=>setItemDialogMode(null)} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void commitHallItemAction()} disabled={!queuedItems.length || hallBusy || (itemDialogMode==='transfer' ? !canOpen('orders.transfer') : itemDialogMode==='settle' ? (!canOpen('orders.pay') || !canOpen('orders.transfer')) : !canOpen('orders.edit'))}>{itemDialogMode==='transfer'?'اختيار الطاولة':itemDialogMode==='settle'?'تجهيز للسداد':'حذف المحدد'}</button></div>
          </section>
        </div>
      )}
      {section === 'hall' && tablePickerMode && (
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog table-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="table-picker-title">
            <h2 id="table-picker-title">{tablePickerMode==='move'?'اختار الطاولة المتاحة لنقل الأوردر إليها':tablePickerMode==='merge'?'اختار الطاولة المشغولة لدمج الأوردر معها':'اختار أي طاولة لنقل الأصناف إليها'}</h2>
            <div className="table-picker-grid">
              {diningTables.map(table=>{
                const occupied=orders.some(order=>order.table_id===table.id && order.status==='مفتوحة' && !order.isSplitSettlement)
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
          <section className="pos-action-dialog hall-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="cash-dialog-title" onKeyDownCapture={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();if(!hallBusy)void confirmCashPayment()}}}>
            <h2 id="cash-dialog-title">{paymentOrderId ? 'سداد الأوردر' : 'سداد خدمة الإنترنت'}</h2><p className="payment-dialog-invoice">{paymentOrderId ? 'فاتورة SH'+(orders.find(order=>order.id===paymentOrderId)?.invoice || '') : 'تسوية جلسة الإنترنت للطاولة'}</p>
            <div className="hall-payment-methods">
              <button type="button" className={hallPaymentMethod==='cash'?'selected':''} onClick={()=>setHallPaymentMethod('cash')} disabled={hallBusy}><CreditCard/><b>نقدي</b></button>
              <button type="button" className={hallPaymentMethod==='card'?'selected':''} onClick={()=>setHallPaymentMethod('card')} disabled={hallBusy}><CreditCard/><b>فيزا</b></button>
              <button type="button" className={hallPaymentMethod==='wallet'?'selected':''} onClick={()=>setHallPaymentMethod('wallet')} disabled={hallBusy}><CreditCard/><b>محفظة إلكترونية</b></button>
            </div>
            <div className="hall-payment-fields">
              <label>المبلغ المطلوب سداده<input value={cashDue.toFixed(2)} readOnly /></label>
              <label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(e.target.value)} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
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
      {section === 'hall' && discountDialogOpen && ( 
        <div className="pos-dialog-backdrop" role="presentation">
          <section className="pos-action-dialog hall-payment-dialog discount-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="discount-dialog-title">
            <h2 id="discount-dialog-title">الخصم والسداد</h2>
            <p className="payment-dialog-invoice">{discountDialogOrder ? 'فاتورة SH'+discountDialogOrder.invoice : 'تسوية خدمة الإنترنت للطاولة'}</p>
            <div className="discount-kind-options">
              <button type="button" className={discountKind==='percent'?'selected':''} onClick={()=>setDiscountKind('percent')} disabled={hallBusy}>نسبة مئوية %</button>
              <button type="button" className={discountKind==='amount'?'selected':''} onClick={()=>setDiscountKind('amount')} disabled={hallBusy}>مبلغ ثابت</button>
            </div>
            <label className="discount-value-field">قيمة الخصم<input type="text" inputMode="decimal" value={discountValue} onChange={e=>setDiscountValue(e.target.value)} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} placeholder={discountKind==='percent'?'مثال: 10':'مثال: 50'} disabled={hallBusy}/></label>
            <div className="pos-dialog-change"><span>الخصم المحسوب</span><b>{money(discountKind==='percent'?discountDialogGross*Number(discountValue||0)/100:Number(discountValue||0))} ج.م</b></div>
            <div className="hall-payment-methods">
              <button type="button" className={hallPaymentMethod==='cash'?'selected':''} onClick={()=>setHallPaymentMethod('cash')} disabled={hallBusy}><Banknote/><b>نقدي</b></button>
              <button type="button" className={hallPaymentMethod==='card'?'selected':''} onClick={()=>setHallPaymentMethod('card')} disabled={hallBusy}><CreditCard/><b>فيزا</b></button>
              <button type="button" className={hallPaymentMethod==='wallet'?'selected':''} onClick={()=>setHallPaymentMethod('wallet')} disabled={hallBusy}><Smartphone/><b>محفظة إلكترونية</b></button>
            </div>
            <div className="hall-payment-fields">
              <label>المبلغ المطلوب سداده<input value={Math.max(0,discountDialogGross-(discountKind==='percent'?discountDialogGross*Number(discountValue||0)/100:Number(discountValue||0))-(discountDialogOrder?.paid||0)).toFixed(2)} readOnly/></label>
              <label>المبلغ الذي دفعه العميل<input type="text" inputMode="decimal" value={cashReceived} onChange={e=>setCashReceived(e.target.value)} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} placeholder="اتركه فارغًا للسداد بالضبط" disabled={hallBusy}/></label>
            </div>
            <div className={cashReceived.trim()!=='' && Number(cashReceived)-Math.max(0,discountDialogGross-(discountKind==='percent'?discountDialogGross*Number(discountValue||0)/100:Number(discountValue||0))-(discountDialogOrder?.paid||0))<0?'hall-payment-balance negative':'hall-payment-balance'}>
              <span>الباقي / الزيادة</span><b>{money(cashReceived.trim()===''?0:Number(cashReceived)-Math.max(0,discountDialogGross-(discountKind==='percent'?discountDialogGross*Number(discountValue||0)/100:Number(discountValue||0))-(discountDialogOrder?.paid||0)))} ج.م</b>
            </div>
            {hallActionError && <p className="dining-pos-error">{hallActionError}</p>}
            <div className="pos-dialog-actions"><button onClick={()=>{setDiscountDialogOpen(false);setDiscountTargetOrder(null)}} disabled={hallBusy}>إلغاء</button><button className="primary-btn" onClick={()=>void confirmDiscount()} disabled={hallBusy || (discountTargetOrder ? (!canOpen('orders.pay') || (Number(discountValue||0)>0 && !canOpen('orders.discount'))) : !canOpen('orders.discount')) || !discountValue.trim()}>تأكيد الخصم والسداد</button></div>
          </section>
        </div>
      )}
      {section === 'hall' && (
      <aside className="right-rail">
        <div className="rail-brand"><div className="rail-user">EG</div><div><b>EGSOFT</b><small>فرع كفر الشيخ · وردية مسائية</small></div></div>
        <div className="rail-selected-table"><small>الطاولة المحددة</small><b>{selected.number ? 'طاولة ' + selected.number : 'لا توجد طاولة محددة'}</b><span>{selected.occupied ? 'مشغولة' : 'متاحة'}</span></div>
        <div className="rail-selected-table rail-selected-money"><small>إجمالي فلوس كل الطاولات المشغولة</small><strong>{money(orders.filter(order => order.status === 'مفتوحة' && order.table_id && !order.isSplitSettlement).reduce((sum, order) => sum + order.total, 0))} <small>ج.م</small></strong></div>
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