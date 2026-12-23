import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clock3, RefreshCw, Utensils } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Station = { id: string; name: string; station_type: 'department' | 'reception'; partition_id: string | null; branch_id: string; is_active: boolean; grid_columns: number; grid_rows: number; alert_after_minutes: number }
type OrderRow = { id: string; invoice_number: number; order_number: number; order_type: string; created_at: string; table_id: string | null; status: string; kds_completed_at: string | null; cancel_reason: string | null; cancel_requested_at: string | null; cancel_review_status: string | null }
type ItemRow = { id: string; order_id: string; product_name: string; variant_name: string | null; quantity: number; notes: string | null; kds_status: string; kds_partition_id: string | null; kds_started_at: string | null; kds_ready_at: string | null; kds_delivered_at: string | null; cancel_burned: boolean | null }
type TableRow = { id: string; table_number: number; table_name: string | null }

const orderTypeLabel = (type: string) => type === 'dine_in' ? 'صالة' : type === 'takeaway' ? 'تيك أواي' : 'دليفري'
const statusLabel = (status: string) => status === 'pending' ? 'جديد' : status === 'preparing' ? 'جاري التحضير' : status === 'ready' ? 'جاهز' : 'تم التسليم'
const formatElapsed = (totalSeconds: number) => { const hours = Math.floor(totalSeconds / 3600); const minutes = Math.floor((totalSeconds % 3600) / 60); const seconds = totalSeconds % 60; return hours > 0 ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` }

export default function KdsScreenPage({ stationId, canReviewCancellation, canUpdateOrders }: { stationId: string; canReviewCancellation: boolean; canUpdateOrders: boolean }) {
  const [station, setStation] = useState<Station | null>(null)
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [items, setItems] = useState<ItemRow[]>([])
  const [tables, setTables] = useState<TableRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [busyItemId, setBusyItemId] = useState('')
  const [error, setError] = useState('')
  const [clock, setClock] = useState(Date.now())

  const load = useCallback(async () => {
    if (!supabase || !stationId) { setError('بيانات الشاشة غير مكتملة'); setLoading(false); return }
    setError('')
    const stationResult = await supabase.from('kds_stations').select('id,name,station_type,partition_id,branch_id,is_active,grid_columns,grid_rows,alert_after_minutes').eq('id', stationId).maybeSingle()
    if (stationResult.error || !stationResult.data) { setError(stationResult.error?.message || 'الشاشة غير موجودة'); setLoading(false); return }
    const currentStation = stationResult.data as Station
    setStation(currentStation)
    if (!currentStation.is_active) { setOrders([]); setItems([]); setLoading(false); return }
    const orderResult = await supabase.from('orders').select('id,invoice_number,order_number,order_type,created_at,table_id,status,kds_completed_at,cancel_reason,cancel_requested_at,cancel_review_status').eq('branch_id', currentStation.branch_id).neq('status', 'cancelled').is('kds_completed_at', null).order('cancel_review_status', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true }).limit(100)
    if (orderResult.error) { setError(orderResult.error.message); setLoading(false); return }
    const orderRows = (orderResult.data || []) as OrderRow[]
    const ids = orderRows.map(row => row.id)
    if (!ids.length) { setOrders([]); setItems([]); setTables([]); setLoading(false); return }
    const [itemResult, tableResult] = await Promise.all([
      supabase.from('order_items').select('id,order_id,product_name,variant_name,quantity,notes,kds_status,kds_partition_id,kds_started_at,kds_ready_at,kds_delivered_at,cancel_burned').in('order_id', ids).order('created_at'),
      supabase.from('dining_tables').select('id,table_number,table_name').in('id', orderRows.map(row => row.table_id).filter((id): id is string => Boolean(id)))
    ])
    if (itemResult.error) { setError(itemResult.error.message); setLoading(false); return }
    let allItems = (itemResult.data || []) as ItemRow[]
    if (currentStation.station_type === 'department') {
      // دخول الصنف على شاشة القسم يعني بدء التحضير تلقائيًا.
      const orderById = new Map(orderRows.map(order => [order.id, order]))
      const pendingIds = allItems.filter(item => item.kds_partition_id === currentStation.partition_id && item.kds_status === 'pending' && !orderById.get(item.order_id)?.cancel_review_status).map(item => item.id)
      if (pendingIds.length) {
        const startedAt = new Date().toISOString()
        const startResult = await supabase.from('order_items').update({ kds_status: 'preparing', kds_started_at: startedAt }).in('id', pendingIds).eq('kds_status', 'pending')
        if (startResult.error) { setError(startResult.error.message); setLoading(false); return }
        allItems = allItems.map(item => pendingIds.includes(item.id) && item.kds_status === 'pending' ? { ...item, kds_status: 'preparing', kds_started_at: startedAt } : item)
      }
      setItems(allItems.filter(item => item.kds_partition_id === currentStation.partition_id && (item.kds_status !== 'delivered' || ['awaiting_response','pending_review'].includes(orderRows.find(order => order.id === item.order_id)?.cancel_review_status || ''))))
      setOrders(orderRows.filter(order => allItems.some(item => item.order_id === order.id && item.kds_partition_id === currentStation.partition_id && (item.kds_status !== 'delivered' || ['awaiting_response','pending_review'].includes(order.cancel_review_status || '')))))
    } else {
      // الريسيبشن يعرض الأوردر فور إنشائه، ويتابع حالة كل صنف حتى يكتمل.
      setItems(allItems)
      setOrders(orderRows)
    }
    setTables((tableResult.data || []) as TableRow[])
    setLoading(false)
  }, [stationId])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!supabase) return
    const client = supabase
    const channel = client.channel('kds-live-' + stationId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => { void load() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => { void load() })
      .subscribe()
    const clockTimer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => { window.clearInterval(clockTimer); void client.removeChannel(channel) }
  }, [stationId, load])

  const visibleOrders = useMemo(() => {
    const itemsByOrder = new Map<string, ItemRow[]>()
    for (const item of items) {
      const group = itemsByOrder.get(item.order_id) || []
      group.push(item)
      itemsByOrder.set(item.order_id, group)
    }
    return orders.map(order => ({
      ...order,
      items: itemsByOrder.get(order.id) || []
    })).filter(order => order.items.length > 0).map(order => {
    const departmentItems = order.items.filter(item => item.kds_partition_id !== null)
    const isFullyPrepared = departmentItems.length > 0 && departmentItems.every(item => item.kds_status === 'delivered')
    const completedAt = isFullyPrepared
      ? Math.max(...departmentItems.map(item => Date.parse(item.kds_ready_at || item.kds_delivered_at || order.created_at)))
      : 0
    const elapsedSeconds = Math.max(0, Math.floor((clock - Date.parse(order.created_at)) / 1000))
    return { ...order, isFullyPrepared, completedAt, elapsedSeconds, overdue: elapsedSeconds >= (station?.alert_after_minutes || 10) * 60 }
  }).sort((a, b) => {
    const aCancellation = ['awaiting_response','pending_review'].includes(a.cancel_review_status || '')
    const bCancellation = ['awaiting_response','pending_review'].includes(b.cancel_review_status || '')
    if (aCancellation !== bCancellation) return aCancellation ? -1 : 1
    if (aCancellation && bCancellation) {
      return Date.parse(a.cancel_requested_at || a.created_at) - Date.parse(b.cancel_requested_at || b.created_at)
    }
    if (station?.station_type === 'reception') {
      if (a.isFullyPrepared !== b.isFullyPrepared) return a.isFullyPrepared ? -1 : 1
      if (a.isFullyPrepared && b.isFullyPrepared) return b.completedAt - a.completedAt
    }
    return Date.parse(a.created_at) - Date.parse(b.created_at)
    }).slice(0, Math.max(1, (station?.grid_columns || 3) * (station?.grid_rows || 2)))
  }, [orders, items, station?.grid_columns, station?.grid_rows, station?.station_type, station?.alert_after_minutes, clock])

  const handoffDepartment = async (orderId: string) => {
    if (!supabase || !station?.partition_id) return
    setBusyId(orderId); setError('')
    try {
      const result = await supabase.from('order_items')
        .update({ kds_status: 'delivered', kds_delivered_at: new Date().toISOString() })
        .eq('order_id', orderId)
        .eq('kds_partition_id', station.partition_id)
        .neq('kds_status', 'delivered')
        .select('id')
      if (result.error) throw result.error
      if (!result.data?.length) throw new Error('لا توجد أصناف جديدة للتسليم من هذا القسم')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حصل خطأ أثناء تسليم الأوردر للريسيبشن')
    } finally {
      setBusyId('')
    }
  }

  const reviewCancellationItem = async (itemId: string, burned: boolean) => {
    if (!supabase || busyItemId) return
    setBusyItemId(itemId); setError('')
    try {
      const result = await supabase.rpc('review_hall_order_cancel_item',{p_order_item_id:itemId,p_burned:burned})
      if (result.error) throw result.error
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تسجيل حالة الصنف')
    } finally {
      setBusyItemId('')
    }
  }

  const completeReception = async (orderId: string) => {
    if (!supabase) return
    setBusyId(orderId); setError('')
    try {
      // التحقق من أحدث حالة للأصناف قبل إغلاق الأوردر، وليس الاعتماد على بيانات الشاشة فقط.
      const itemsResult = await supabase.from('order_items')
        .select('id,kds_status,kds_partition_id')
        .eq('order_id', orderId)
      if (itemsResult.error) throw itemsResult.error
      const departmentItems = (itemsResult.data || []).filter(item => item.kds_partition_id !== null)
      if (!departmentItems.length) throw new Error('لا يمكن إغلاق الأوردر قبل استلام أصناف الأقسام')
      if (departmentItems.some(item => item.kds_status !== 'delivered')) {
        throw new Error('لا يمكن إغلاق الأوردر: لسه فيه أصناف لم يتم تجهيزها وتسليمها من الأقسام')
      }
      const result = await supabase.from('orders')
        .update({ kds_completed_at: new Date().toISOString() })
        .eq('id', orderId)
        .is('kds_completed_at', null)
      if (result.error) throw result.error
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر إغلاق الأوردر')
    } finally {
      setBusyId('')
    }
  }

  const tableLabel = (id: string | null) => {
    if (!id) return ''
    const table = tables.find(row => row.id === id)
    return table ? 'ترابيزة ' + table.table_number : ''
  }

  if (loading && !station) return <div className="kds-screen-loading">جارٍ تحميل الشاشة...</div>
  if (error && !station) return <div className="kds-screen-loading">{error}</div>
  if (station && !station.is_active) return <div className="kds-screen-loading">الشاشة متوقفة من الإدارة.</div>

  return <main className="kds-screen" dir="rtl">
    <header className="kds-screen-header">
      <div className="kds-screen-brand"><span className="kds-live-dot"/><div><h1>{station?.name || 'شاشة التشغيل'}</h1><p>{station?.station_type === 'reception' ? 'استلام الطلبات الجاهزة' : 'طلبات القسم قيد التجهيز'}</p></div></div>
      <div className="kds-screen-tools"><span><Clock3 size={16}/>{new Date(clock).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span><button type="button" onClick={() => void load()}><RefreshCw size={17}/> تحديث</button></div>
    </header>
    {error && <div className="kds-screen-error">{error}</div>}
    {visibleOrders.length === 0 ? <div className="kds-screen-empty"><Utensils size={48}/><h2>{station?.station_type === 'reception' ? 'مفيش طلبات جاهزة للاستلام' : 'مفيش طلبات جديدة للقسم'}</h2><p>الطلبات الجديدة هتظهر هنا تلقائيًا.</p></div> : <section className="kds-order-grid" style={{ '--kds-columns': station?.grid_columns || 3, '--kds-rows': station?.grid_rows || 2 } as React.CSSProperties}>
      {visibleOrders.map(order => {
        return <article className={'kds-order-card' + (order.overdue ? ' is-overdue' : '')} key={order.id}>
          <header className="kds-order-card-header"><div><small>أوردر #{order.order_number}</small><strong>فاتورة #{order.invoice_number}</strong></div><span className="kds-order-type">{orderTypeLabel(order.order_type)}</span></header>
          <div className="kds-order-meta"><span>{tableLabel(order.table_id)}</span><span>{new Date(order.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span><strong className="kds-order-timer" dir="ltr">{formatElapsed(order.elapsedSeconds)}</strong></div>{['awaiting_response','pending_review'].includes(order.cancel_review_status || '') && <div className="kds-cancel-request"><b>طلب إلغاء الأوردر</b><span>{order.cancel_reason || 'بدون سبب مسجل'}</span><small>{order.cancel_review_status==='pending_review'?'مطلوب مراجعة المسؤول لحالة الأصناف':'بانتظار تحديد حالة الأصناف من المسؤول'}</small></div>}
          <div className="kds-order-items">{order.items.map(item => <div className="kds-order-item" key={item.id}>
            <div className="kds-item-copy"><b>{item.quantity} × {item.product_name}</b>{item.variant_name && <span>{item.variant_name}</span>}{item.notes && <em>ملاحظة: {item.notes}</em>}</div>
            {['awaiting_response','pending_review'].includes(order.cancel_review_status || '') ? (item.cancel_burned == null ? (canReviewCancellation ? <div className="kds-cancel-review-actions"><button type="button" disabled={busyItemId===item.id} onClick={()=>void reviewCancellationItem(item.id,true)}>اتحرق</button><button type="button" disabled={busyItemId===item.id} onClick={()=>void reviewCancellationItem(item.id,false)}>لسه متعملش</button></div> : <span className="kds-cancel-waiting">بانتظار المسؤول</span>) : <span className={'kds-cancel-reviewed ' + (item.cancel_burned ? 'burned' : 'not-burned')}>{item.cancel_burned ? 'اتحرق' : 'لسه متعملش'}</span>) : station?.station_type === 'reception' && <span className={'kds-item-status ' + (item.kds_status === 'ready' || item.kds_status === 'delivered' ? 'ready' : 'preparing')}>{item.kds_status === 'ready' || item.kds_status === 'delivered' ? 'مجهز' : 'يتم التجهيز'}</span>}
          </div>)}</div>
          {!['awaiting_response','pending_review'].includes(order.cancel_review_status || '') && (station?.station_type === 'department' ? <button className="kds-handoff-btn" disabled={!canUpdateOrders || busyId === order.id} onClick={() => void handoffDepartment(order.id)}>تسليم القسم للريسيبشن</button> : <button className="kds-handoff-btn reception" disabled={!canUpdateOrders || !order.isFullyPrepared || busyId === order.id} onClick={() => void completeReception(order.id)}>تأكيد استلام الأوردر وإغلاقه</button>)}
        </article>
      })}
    </section>}
  </main>
}
