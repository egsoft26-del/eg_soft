import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clock3, RefreshCw, Utensils } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { screenEnabled, useShopScreens } from '../lib/shopScreens'
import { announceOrderReady, warmUpVoices, type AnnouncementLanguagePreference } from '../lib/readyAnnouncement'
import { compareReceptionOrders, normalizeOrderSections, orderAllSectionsDone, orderFinishedAt, orderHasFinishedSection, orderInSections, orderSectionStates, sectionStateLabel, sectionsLabel } from '../lib/kdsSections'

type Station = { id: string; name: string; station_type: 'department' | 'reception'; partition_id: string | null; order_types: string[] | null; announce_ready: boolean; announce_language: string; branch_id: string; is_active: boolean; grid_columns: number; grid_rows: number; alert_after_minutes: number }
type OrderRow = { id: string; invoice_number: number; order_number: number; order_type: string; created_at: string; table_id: string | null; status: string; kds_completed_at: string | null; cancel_reason: string | null; cancel_requested_at: string | null }
type ItemRow = { id: string; order_id: string; product_name: string; variant_name: string | null; quantity: number; notes: string | null; kds_status: string; kds_partition_id: string | null; kds_started_at: string | null; kds_ready_at: string | null; kds_delivered_at: string | null; cancel_burned: boolean | null }
type TableRow = { id: string; table_number: number; table_name: string | null }

// نفس البيانات اللي راجعة من الاستعلام مش بتعمل إعادة رسم للكروت.
const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const keepIfSame = <T,>(previous: T, next: T) => sameData(previous, next) ? previous : next

const orderTypeLabel = (type: string) => type === 'dine_in' ? 'صالة' : type === 'takeaway' ? 'تيك أواي' : 'دليفري'
const statusLabel = (status: string) => status === 'pending' ? 'جديد' : status === 'preparing' ? 'جاري التحضير' : status === 'ready' ? 'جاهز' : 'تم التسليم'
const formatElapsed = (totalSeconds: number) => { const hours = Math.floor(totalSeconds / 3600); const minutes = Math.floor((totalSeconds % 3600) / 60); const seconds = totalSeconds % 60; return hours > 0 ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` }

export default function KdsScreenPage({ stationId }: { stationId: string }) {
  // الشاشة دي بتتقفل من إعدادات المحل مع باقي شاشات نوعها (المطبخ أو الريسيبشن).
  const screens = useShopScreens()
  const [station, setStation] = useState<Station | null>(null)
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [items, setItems] = useState<ItemRow[]>([])
  const [tables, setTables] = useState<TableRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [busyItemId, setBusyItemId] = useState('')
  const [error, setError] = useState('')
  const [clock, setClock] = useState(Date.now())
  // أسماء أقسام التحضير (المطبخ، البار...) بتتجاب مرة لكل قسم وبتفضل محفوظة على الشاشة.
  const sectionNamesRef = useRef<Map<string, string>>(new Map())
  const [sectionNames, setSectionNames] = useState<Record<string, string>>({})

  const loadInner = useCallback(async () => {
    if (!supabase || !stationId) { setError('بيانات الشاشة غير مكتملة'); setLoading(false); return }
    setError('')
    const stationResult = await supabase.from('kds_stations').select('id,name,station_type,partition_id,order_types,announce_ready,announce_language,branch_id,is_active,grid_columns,grid_rows,alert_after_minutes').eq('id', stationId).maybeSingle()
    if (stationResult.error || !stationResult.data) { setError(describeDbError(stationResult.error, 'الشاشة غير موجودة')); setLoading(false); return }
    const currentStation = stationResult.data as Station
    setStation(previous => keepIfSame(previous, currentStation))
    if (!currentStation.is_active) { setOrders(previous => previous.length ? [] : previous); setItems(previous => previous.length ? [] : previous); setLoading(false); return }
    // شاشة مقفولة من إعدادات المحل: مفيش تحميل ولا متابعة، لحد ما تفتح تاني.
    const stationOn = currentStation.station_type === 'department' ? screenEnabled('kitchen') : screenEnabled('reception')
    if (!stationOn) { setOrders(previous => previous.length ? [] : previous); setItems(previous => previous.length ? [] : previous); setLoading(false); return }
    const openDayResult = await supabase.from('business_days').select('id').eq('branch_id', currentStation.branch_id).eq('status','open').order('opened_at',{ascending:false}).limit(1).maybeSingle()
    const openDayId = openDayResult.data?.id || ''
    if (!openDayId) { setOrders(previous => previous.length ? [] : previous); setItems(previous => previous.length ? [] : previous); setTables(previous => previous.length ? [] : previous); setLoading(false); return }
    const orderResult = await supabase.from('orders').select('id,invoice_number,order_number,order_type,created_at,table_id,status,kds_completed_at,cancel_reason,cancel_requested_at').eq('branch_id', currentStation.branch_id).eq('business_day_id', openDayId).neq('status', 'cancelled').is('kds_completed_at', null).order('created_at', { ascending: true }).limit(100)
    if (orderResult.error) { setError(describeDbError(orderResult.error, 'تعذر تنفيذ العملية')); setLoading(false); return }
    const orderRows = (orderResult.data || []) as OrderRow[]
    const ids = orderRows.map(row => row.id)
    if (!ids.length) { setOrders(previous => previous.length ? [] : previous); setItems(previous => previous.length ? [] : previous); setTables(previous => previous.length ? [] : previous); setLoading(false); return }
    const [itemResult, tableResult] = await Promise.all([
      supabase.from('order_items').select('id,order_id,product_name,variant_name,quantity,notes,kds_status,kds_partition_id,kds_started_at,kds_ready_at,kds_delivered_at,cancel_burned').in('order_id', ids).order('created_at'),
      supabase.from('dining_tables').select('id,table_number,table_name').in('id', orderRows.map(row => row.table_id).filter((id): id is string => Boolean(id)))
    ])
    if (itemResult.error) { setError(describeDbError(itemResult.error, 'تعذر تنفيذ العملية')); setLoading(false); return }
    let allItems = (itemResult.data || []) as ItemRow[]
    if (currentStation.station_type === 'department') {
      // دخول الصنف على شاشة القسم يعني بدء التحضير تلقائيًا.
      const pendingIds = allItems.filter(item => item.kds_partition_id === currentStation.partition_id && item.kds_status === 'pending').map(item => item.id)
      if (pendingIds.length) {
        const startedAt = new Date().toISOString()
        // على دفعات 100، عشان رابط التحديث مايبقاش فيه مئات المعرفات.
        let startError: { message?: string } | null = null
        for (let start = 0; start < pendingIds.length; start += 100) {
          const startResult = await supabase.from('order_items').update({ kds_status: 'preparing', kds_started_at: startedAt }).in('id', pendingIds.slice(start, start + 100)).eq('kds_status', 'pending')
          if (startResult.error) { startError = startResult.error; break }
        }
        if (startError) { setError(describeDbError(startError, 'تعذر بدء تحضير الأصناف.')); setLoading(false); return }
        allItems = allItems.map(item => pendingIds.includes(item.id) && item.kds_status === 'pending' ? { ...item, kds_status: 'preparing', kds_started_at: startedAt } : item)
      }
      const visibleItems = allItems.filter(item => item.kds_partition_id === currentStation.partition_id && item.kds_status !== 'delivered')
      const visibleOrderRows = orderRows.filter(order => allItems.some(item => item.order_id === order.id && item.kds_partition_id === currentStation.partition_id && item.kds_status !== 'delivered'))
      setItems(previous => keepIfSame(previous, visibleItems))
      setOrders(previous => keepIfSame(previous, visibleOrderRows))
    } else {
      // الريسيبشن يعرض الأوردر فور إنشائه، ويتابع حالة كل صنف حتى يكتمل.
      // وبيعرض أوردرات الأقسام اللي اتختارت للشاشة دي بس (صالة / تيك أواي / دليفري)،
      // فشاشة الصالة مش بتشوف التيك أواي، وشاشة التيك أواي مش بتشوف الصالة.
      const sections = normalizeOrderSections(currentStation.order_types)
      const scopedOrders = orderRows.filter(order => orderInSections(order, sections))
      const scopedIds = new Set(scopedOrders.map(order => order.id))
      // أسماء الأقسام اللي بتظهر في كارت الأوردر: بنجيب اللي مش معروف بس، مش كل مرة.
      const sectionIds = [...new Set(allItems.filter(item => item.kds_partition_id && scopedIds.has(item.order_id)).map(item => item.kds_partition_id as string))]
      const unknownIds = sectionIds.filter(id => !sectionNamesRef.current.has(id))
      if (unknownIds.length) {
        const partsResult = await supabase.from('menu_partitions').select('id,name').in('id', unknownIds)
        if (!partsResult.error) {
          for (const part of (partsResult.data || []) as { id: string; name: string }[]) sectionNamesRef.current.set(part.id, part.name)
          setSectionNames(Object.fromEntries(sectionNamesRef.current))
        }
      }
      setItems(previous => keepIfSame(previous, allItems.filter(item => scopedIds.has(item.order_id))))
      setOrders(previous => keepIfSame(previous, scopedOrders))
    }
    setTables(previous => keepIfSame(previous, (tableResult.data || []) as TableRow[]))
    setLoading(false)
  }, [stationId])

  // طلب واحد بس في الهوا: الفشل مايعملش محاولة تانية على طول ولا يكدس طلبات.
  const inFlightRef = useRef(false)
  const load = useCallback(async () => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try { await loadInner() } finally { inFlightRef.current = false }
  }, [loadInner])
  useEffect(() => { void load() }, [load])
  // أصوات الجهاز بتتحمّل مرة واحدة، عشان أول أوردر مايتكلمش بالجرس بالغلط.
  useEffect(() => warmUpVoices(), [])
  useEffect(() => {
    if (!supabase) return
    const clockTimer = window.setInterval(() => setClock(Date.now()), 1000)
    // المطبخ لحظي: إعادة تحميل كل 3 ثواني، ووقفة لما تكون النافذة مش ظاهرة، وتحميل واحد أول ما ترجع.
    const refreshTimer = window.setInterval(() => { if (document.hidden) return; void load() }, 3000)
    const onVisibility = () => { if (!document.hidden) void load() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => { window.clearInterval(clockTimer); window.clearInterval(refreshTimer); document.removeEventListener('visibilitychange', onVisibility) }
  }, [stationId, load])

  const visibleOrders = useMemo(() => orders.map(order => {
    const orderItems = items.filter(item => item.order_id === order.id)
    // حالة كل قسم جوه الأوردر: «خلص في المطبخ ولسه في البار».
    return { ...order, items: orderItems, sectionStates: orderSectionStates(orderItems, sectionNames) }
  }).filter(order => order.items.length > 0).filter(order => {
    // شاشة الريسيبشن: الأوردر ما يظهرش غير لما قسم واحد على الأقل يخلّص.
    // شاشة المطبخ مقفولة = مفيش أقسام بتجهّز، فكل الأوردرات بتظهر زي الأول.
    if (station?.station_type !== 'reception' || !screens.kitchen) return true
    return orderHasFinishedSection(order.sectionStates)
  }).map(order => {
    // شاشة المطبخ مقفولة: مفيش أقسام بتجهّز، فالأوردر جاهز للاستلام على طول.
    const isFullyPrepared = !screens.kitchen || orderAllSectionsDone(order.sectionStates)
    // وقت ما الأوردر خلص: آخر قسم خلّص فيه (وقت التسليم، ولو مش مسجل وقت الجاهزية).
    const completedAt = isFullyPrepared ? orderFinishedAt(order.sectionStates, order.created_at) : 0
    const elapsedSeconds = Math.max(0, Math.floor((clock - Date.parse(order.created_at)) / 1000))
    return { ...order, isFullyPrepared, completedAt, elapsedSeconds, overdue: elapsedSeconds >= (station?.alert_after_minutes || 10) * 60 }
  }).sort((a, b) => station?.station_type === 'reception'
    ? compareReceptionOrders(a, b)
    : Date.parse(a.created_at) - Date.parse(b.created_at)), [orders, items, station?.station_type, station?.alert_after_minutes, screens.kitchen, sectionNames, clock])

  // الإعلان الصوتي: لما أوردر يبقى خلص في كل أقسامه الشاشة تقوله مرة واحدة.
  // أول ما الشاشة تفتح بنسجّل اللي خلص بالفعل من غير كلام، عشان مايتقريش اليوم كله،
  // وكل أوردر بيتعلن مرة واحدة بس مهما اتحدّثت الشاشة.
  const announcedRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (station?.station_type !== 'reception') return
    const readyOrders = visibleOrders.filter(order => order.isFullyPrepared)
    if (!announcedRef.current) { announcedRef.current = new Set(readyOrders.map(order => order.id)); return }
    const fresh = readyOrders.filter(order => !announcedRef.current!.has(order.id))
    if (!fresh.length) return
    for (const order of fresh) announcedRef.current.add(order.id)
    if (!station.announce_ready) return
    for (const order of fresh) {
      const table = tables.find(row => row.id === order.table_id)
      // الصالة بتنادي بالترابيزة، والتيك أواي والدليفري برقم الأوردر بس.
      announceOrderReady(
        { order_number: order.order_number, table_number: table?.table_number ?? null },
        { withTable: order.order_type === 'dine_in', language: station.announce_language as AnnouncementLanguagePreference }
      )
    }
  }, [visibleOrders, station, tables])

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
      if (result.error) throw new Error(describeDbError(result.error, 'تعذر تسليم أصناف القسم.'))
      if (!result.data?.length) throw new Error('لا توجد أصناف جديدة للتسليم من هذا القسم')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حصل خطأ أثناء تسليم الأوردر للريسيبشن')
    } finally {
      setBusyId('')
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
      if (itemsResult.error) throw new Error(describeDbError(itemsResult.error, 'تعذر قراءة أصناف الأوردر.'))
      const departmentItems = (itemsResult.data || []).filter(item => item.kds_partition_id !== null)
      // شاشة المطبخ مقفولة: مفيش أقسام بتسلّم، فمفيش حاجة تستنى تأكيدها.
      if (screenEnabled('kitchen') && !departmentItems.length) throw new Error('لا يمكن إغلاق الأوردر قبل استلام أصناف الأقسام')
      if (screenEnabled('kitchen') && departmentItems.some(item => item.kds_status !== 'delivered')) {
        throw new Error('لا يمكن إغلاق الأوردر: لسه فيه أصناف لم يتم تجهيزها وتسليمها من الأقسام')
      }
      const result = await supabase.from('orders')
        .update({ kds_completed_at: new Date().toISOString() })
        .eq('id', orderId)
        .is('kds_completed_at', null)
      if (result.error) throw new Error(describeDbError(result.error, 'تعذر إغلاق الأوردر.'))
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
  const screenStopped = station ? (station.station_type === 'department' ? !screens.kitchen : !screens.reception) : false
  if (station && screenStopped) return <div className="kds-screen-loading">{station.station_type === 'department' ? 'شاشة المطبخ' : 'شاشة الريسيبشن'} مقفولة من إعدادات المحل. الأوردرات بتكمل من الكاشير عادي، ولو المحل محتاج الشاشة افتحها من الإعدادات.</div>

  return <main className="kds-screen" dir="rtl">
    <header className="kds-screen-header">
      <div className="kds-screen-brand"><span className="kds-live-dot"/><div><h1>{station?.name || 'شاشة التشغيل'}</h1><p>{station?.station_type === 'reception' ? 'استلام الطلبات الجاهزة · ' + sectionsLabel(normalizeOrderSections(station.order_types)) : 'طلبات القسم قيد التجهيز'}</p></div></div>
      <div className="kds-screen-tools"><span><Clock3 size={16}/>{new Date(clock).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span><button type="button" onClick={() => void load()}><RefreshCw size={17}/> تحديث</button></div>
    </header>
    {error && <div className="kds-screen-error">{error}</div>}
    {visibleOrders.length === 0 ? <div className="kds-screen-empty"><Utensils size={48}/><h2>{station?.station_type === 'reception' ? 'لسه مفيش حاجة جاهزة' : 'مفيش طلبات جديدة للقسم'}</h2><p>{station?.station_type === 'reception' ? 'الشاشة دي بتستلم: ' + sectionsLabel(normalizeOrderSections(station.order_types)) + '. الأوردر بيظهر هنا أول ما يخلّص في قسم من أقسامه، وده طبيعي مش عطل.' : 'الطلبات الجديدة هتظهر هنا تلقائيًا.'}</p></div> : <section className="kds-order-grid" style={{ '--kds-columns': station?.grid_columns || 3, '--kds-rows': station?.grid_rows || 2 } as React.CSSProperties}>
      {visibleOrders.map(order => {
        return <article className={'kds-order-card' + (order.overdue ? ' is-overdue' : '')} key={order.id}>
          <header className="kds-order-card-header"><div><small>أوردر #{order.order_number}</small><strong>فاتورة #{order.invoice_number}</strong></div><span className="kds-order-type">{orderTypeLabel(order.order_type)}</span></header>
          <div className="kds-order-meta"><span>{tableLabel(order.table_id)}</span><span>{new Date(order.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span><strong className="kds-order-timer" dir="ltr">{formatElapsed(order.elapsedSeconds)}</strong></div>{station?.station_type === 'reception' && order.sectionStates.length > 0 && <div className="kds-order-sections">{order.sectionStates.map(section => <span className={'kds-section-chip ' + section.state} key={section.id}>{section.name} · {sectionStateLabel(section.state)}</span>)}</div>}<div className="kds-order-items">{order.items.map(item => <div className="kds-order-item" key={item.id}>
            <div className="kds-item-copy"><b>{item.quantity} × {item.product_name}</b>{item.variant_name && <span>{item.variant_name}</span>}{item.notes && <em>ملاحظة: {item.notes}</em>}</div>
            {station?.station_type === 'reception' && <span className={'kds-item-status ' + (!screens.kitchen || item.kds_status === 'ready' || item.kds_status === 'delivered' ? 'ready' : 'preparing')}>{!screens.kitchen || item.kds_status === 'ready' || item.kds_status === 'delivered' ? 'مجهز' : 'يتم التجهيز'}</span>}
          </div>)}</div>
          {(station?.station_type === 'department' ? <button className="kds-handoff-btn" disabled={busyId === order.id} onClick={() => void handoffDepartment(order.id)}>تسليم القسم للريسيبشن</button> : <button className="kds-handoff-btn reception" disabled={!order.isFullyPrepared || busyId === order.id} onClick={() => void completeReception(order.id)}>تأكيد استلام الأوردر وإغلاقه</button>)}
        </article>
      })}
    </section>}
  </main>
}
