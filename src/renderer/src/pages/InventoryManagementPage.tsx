import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Plus, Pencil, Power, Search, Printer, Package, ClipboardList, RefreshCw, X, Trash2, CheckCircle2, Eye } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type InventoryItem = { id: string; restaurant_id: string; name: string; base_unit: string; reorder_level: number; is_active: boolean; notes: string | null; quantity: number }
type PurchaseLine = { inventory_item_id: string; quantity: string }
type PurchaseLineView = { id: string; quantity: number; inventory_items?: { name: string; base_unit: string } | null }
type PurchaseOrder = { id: string; order_date: string; status: 'draft' | 'received' | 'cancelled'; notes: string | null; received_at: string | null; purchase_order_items: PurchaseLineView[] }
type InventoryUnit = { id: string; name: string; is_active: boolean }
type WasteRecord = { id: string; inventory_item_id: string; business_day_id: string | null; quantity_delta: number; notes: string | null; created_at: string; inventory_items?: { name: string; base_unit: string } | null }
type StockMovement = { id: string; inventory_item_id: string; business_day_id: string | null; movement_type: string; quantity_delta: number; reference_type: string | null; notes: string | null; created_at: string; inventory_items?: { name: string; base_unit: string } | null }
type StocktakeLine = { id: string; inventory_item_id: string; expected_quantity: number; actual_quantity: number | string | null; difference_quantity: number | null; inventory_items?: { name: string; base_unit: string } | null }
type Stocktake = { id: string; period_start: string; period_end: string; status: 'draft' | 'posted' | 'cancelled'; notes: string | null; created_at: string; posted_at: string | null; inventory_stocktake_items: StocktakeLine[] }
type BusinessDay = { id: string; business_day_number: number; status: 'open' | 'closed'; opened_at: string; closed_at: string | null }
type Props = { onBack: () => void; canOpen: (permission: string) => boolean }

const emptyLine = (): PurchaseLine => ({ inventory_item_id: '', quantity: '1' })

export default function InventoryManagementPage({ onBack, canOpen }: Props) {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [units, setUnits] = useState<InventoryUnit[]>([])
  const [newUnitOpen, setNewUnitOpen] = useState(false)
  const [newUnitName, setNewUnitName] = useState('')
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [restaurantId, setRestaurantId] = useState('')
  const [businessDays, setBusinessDays] = useState<BusinessDay[]>([])
  const [currentBusinessDayId, setCurrentBusinessDayId] = useState('')
  const [selectedBusinessDayId, setSelectedBusinessDayId] = useState('')
  const [tab, setTab] = useState<'stock' | 'orders' | 'stocktake' | 'waste' | 'movements' | 'shortages'>(() => canOpen('inventory.items.view') ? 'stock' : canOpen('inventory.purchases.view') ? 'orders' : canOpen('inventory.stocktake.view') ? 'stocktake' : canOpen('inventory.waste.view') ? 'waste' : canOpen('inventory.movements.view') ? 'movements' : 'shortages')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [itemEditor, setItemEditor] = useState(false)
  const [editingItem, setEditingItem] = useState<string | null>(null)
  const [itemName, setItemName] = useState('')
  const [itemUnit, setItemUnit] = useState('كيلو')
  const [itemReorder, setItemReorder] = useState('0')
  const [openingQuantity, setOpeningQuantity] = useState('0')
  const [itemNotes, setItemNotes] = useState('')
  const [orderEditor, setOrderEditor] = useState(false)
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10))
  const [orderNotes, setOrderNotes] = useState('')
  const [orderLines, setOrderLines] = useState<PurchaseLine[]>([emptyLine()])
  const [printMode, setPrintMode] = useState<'stock' | 'order' | 'shortages' | 'movements' | 'waste' | 'stocktake' | null>(null)
  const [pdfExport, setPdfExport] = useState(false)
  const [printOrder, setPrintOrder] = useState<PurchaseOrder | null>(null)
  const [printStocktake, setPrintStocktake] = useState<Stocktake | null>(null)
  const [viewOrderId, setViewOrderId] = useState<string | null>(null)
  const [stocktakes, setStocktakes] = useState<Stocktake[]>([])
  const [stocktakeMonth, setStocktakeMonth] = useState(new Date().toISOString().slice(0, 7))
  const [stocktakeNotes, setStocktakeNotes] = useState('')
  const [activeStocktakeId, setActiveStocktakeId] = useState<string | null>(null)
  const [stocktakeLines, setStocktakeLines] = useState<StocktakeLine[]>([])
  const [viewStocktakeId, setViewStocktakeId] = useState<string | null>(null)
  const [wasteRecords, setWasteRecords] = useState<WasteRecord[]>([])
  const [wasteItemId, setWasteItemId] = useState('')
  const [wasteQuantity, setWasteQuantity] = useState('')
  const [wasteReason, setWasteReason] = useState('')
  const [wasteNotes, setWasteNotes] = useState('')
  const [wasteDate, setWasteDate] = useState(new Date().toISOString().slice(0, 10))
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [movementItemFilter, setMovementItemFilter] = useState('')
  const [movementTypeFilter, setMovementTypeFilter] = useState('all')
  const [movementFrom, setMovementFrom] = useState('')
  const [movementTo, setMovementTo] = useState('')

  const loadRequestRef = useRef(0)

  const load = async () => {
    if (!supabase) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    const requestId = ++loadRequestRef.current
    setBusy(true)
    setError('')
    try {
      const restaurant = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
      if (restaurant.error || !restaurant.data?.id) throw new Error('تعذر تحديد المطعم: ' + (restaurant.error?.message || 'لا يوجد مطعم مسجل'))
      const currentRestaurantId = restaurant.data.id
      const activeBranch = await supabase.from('branches').select('id').eq('restaurant_id', currentRestaurantId).eq('is_active', true).order('created_at', { ascending: true }).limit(1).maybeSingle()
      if (activeBranch.error || !activeBranch.data?.id) throw new Error('تعذر تحديد الفرع النشط: ' + (activeBranch.error?.message || 'لا يوجد فرع نشط'))

      const [dayRows, itemRows, orderRows, unitRows, stocktakeRows] = await Promise.all([
        supabase.from('business_days').select('id,business_day_number,status,opened_at,closed_at').eq('branch_id', activeBranch.data.id).order('business_day_number', { ascending: false }).limit(500),
        supabase.from('inventory_items').select('id,restaurant_id,name,base_unit,reorder_level,is_active,notes').eq('restaurant_id', currentRestaurantId).order('name'),
        supabase.from('purchase_orders').select('id,order_date,status,notes,received_at,purchase_order_items(id,quantity,inventory_items(name,base_unit))').eq('restaurant_id', currentRestaurantId).order('created_at', { ascending: false }),
        supabase.from('inventory_units').select('id,name,is_active').eq('restaurant_id', currentRestaurantId).eq('is_active', true).order('name'),
        supabase.from('inventory_stocktakes').select('id,period_start,period_end,status,notes,created_at,posted_at,inventory_stocktake_items(id,inventory_item_id,expected_quantity,actual_quantity,difference_quantity,inventory_items(name,base_unit))').eq('restaurant_id', currentRestaurantId).order('period_end', { ascending: false })
      ])
      const failed = [dayRows.error, itemRows.error, orderRows.error, unitRows.error, stocktakeRows.error].find(Boolean)
      if (failed) throw new Error(failed.message)

      // Supabase REST returns a bounded page by default. Read every movement page so
      // stock balances are never calculated from only the first page of history.
      const movementRows: StockMovement[] = []
      const pageSize = 1000
      for (let from = 0; ; from += pageSize) {
        const page = await supabase.from('stock_movements')
          .select('id,inventory_item_id,business_day_id,movement_type,quantity_delta,reference_type,notes,created_at,inventory_items!inner(name,base_unit,restaurant_id)')
          .eq('inventory_items.restaurant_id', currentRestaurantId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1)
        if (page.error) throw new Error('تعذر تحميل حركات المخزن: ' + page.error.message)
        const rows = (page.data || []) as unknown as StockMovement[]
        movementRows.push(...rows)
        if (rows.length < pageSize) break
      }

      if (requestId !== loadRequestRef.current) return
      const loadedDays = (dayRows.data || []) as BusinessDay[]
      const openDay = loadedDays.find(day => day.status === 'open')
      setRestaurantId(currentRestaurantId)
      setBusinessDays(loadedDays)
      setCurrentBusinessDayId(openDay?.id || '')
      if (openDay && (!selectedBusinessDayId || selectedBusinessDayId === currentBusinessDayId)) setSelectedBusinessDayId(openDay.id)

      const balances = new Map<string, number>()
      movementRows.forEach(movement => balances.set(
        movement.inventory_item_id,
        (balances.get(movement.inventory_item_id) || 0) + Number(movement.quantity_delta || 0)
      ))
      setItems((itemRows.data || []).map(item => ({ ...item, quantity: balances.get(item.id) || 0 })) as InventoryItem[])
      setOrders((orderRows.data || []) as unknown as PurchaseOrder[])
      setUnits((unitRows.data || []) as InventoryUnit[])
      setStocktakes((stocktakeRows.data || []) as unknown as Stocktake[])
      setMovements(movementRows)
      setWasteRecords(movementRows.filter(movement => movement.movement_type === 'waste') as WasteRecord[])
    } catch (cause) {
      if (requestId === loadRequestRef.current) setError(cause instanceof Error ? cause.message : 'حصل خطأ غير متوقع أثناء تحميل المخزن')
    } finally {
      if (requestId === loadRequestRef.current) setBusy(false)
    }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (printMode) {
      const timer = window.setTimeout(() => {
        const printArea = document.querySelector('.inventory-print-area')
        const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>EG SOFT - إدارة المخزن</title><style>
          @page{size:auto;margin:12mm}
          *{box-sizing:border-box}
          body{font-family:Tahoma,Arial,sans-serif;color:#111;background:#fff;margin:0;padding:18px}
          h1{text-align:center;font-size:20px;margin:0 0 8px}
          h2{text-align:center;font-size:16px;margin:16px 0}
          p{text-align:center;font-size:11px;margin:6px 0}
          table{width:100%;border-collapse:collapse;font-size:11px;margin-top:14px}
          th,td{border:1px solid #999;padding:8px;text-align:right}
          th{background:#f1f1f1;font-weight:bold}
          tr{break-inside:avoid}
        </style></head><body>${printArea?.innerHTML || ''}</body></html>`
        const reportNames: Record<string, string> = { stock: 'كشف-أصناف-المخزن', order: 'وارد-مخزن', shortages: 'نواقص-المخزن', movements: 'حركة-المخزن', waste: 'سجل-الهالك', stocktake: 'الجرد-الشهري' }
        const action = pdfExport
          ? window.egsoft.exportPdf(html, reportNames[printMode] || 'تقرير-المخزن')
          : window.egsoft.printDocument(html)
        void action.then(result => {
          if (!result.ok && result.message !== 'تم إلغاء الطباعة.') setError('تعذر تنفيذ العملية: ' + result.message)
          setPrintMode(null); setPrintOrder(null); setPrintStocktake(null); setPdfExport(false)
        }).catch(error => {
          setError('تعذر تجهيز المستند: ' + (error instanceof Error ? error.message : String(error)))
          setPrintMode(null); setPrintOrder(null); setPrintStocktake(null); setPdfExport(false)
        })
      }, 250)
      return () => window.clearTimeout(timer)
    }
  }, [printMode, pdfExport])

  const filteredItems = useMemo(() => items.filter(i => i.name.toLowerCase().includes(search.toLowerCase())), [items, search])
  const shortageItems = useMemo(() => items.filter(i => i.is_active && i.quantity <= Number(i.reorder_level)).sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, 'ar')), [items])
  const lowStockCount = shortageItems.length
  const dayMovements = useMemo(() => movements.filter(m => !!selectedBusinessDayId && m.business_day_id === selectedBusinessDayId), [movements, selectedBusinessDayId])
  const dayWasteRecords = useMemo(() => wasteRecords.filter(m => !!selectedBusinessDayId && m.business_day_id === selectedBusinessDayId), [wasteRecords, selectedBusinessDayId])
  const filteredMovements = useMemo(() => dayMovements.filter(m => (!movementItemFilter || m.inventory_item_id === movementItemFilter) && (movementTypeFilter === 'all' || m.movement_type === movementTypeFilter) && (!movementFrom || m.created_at.slice(0, 10) >= movementFrom) && (!movementTo || m.created_at.slice(0, 10) <= movementTo)), [dayMovements, movementItemFilter, movementTypeFilter, movementFrom, movementTo])
  const movementLabel = (type: string) => type === 'purchase' ? 'وارد مخزن' : type === 'waste' ? 'هالك' : type === 'adjustment' ? 'تسوية جرد / رصيد افتتاحي' : type === 'consumption' ? 'صرف للاستخدام' : type === 'sale' ? 'خصم خامات أوردر' : type

  const selectedBusinessDay = businessDays.find(day => day.id === selectedBusinessDayId) || null
  const exportInventoryExcel = async (kind: 'movements' | 'waste') => {
    const rows: Array<Array<{ value: string | number; type: 'String' | 'Number' }>> = []
    const str = (value: unknown) => ({ value: String(value ?? ''), type: 'String' as const })
    const num = (value: unknown) => ({ value: Number(value || 0), type: 'Number' as const })
    const escapeXml = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[char])
    if (kind === 'movements') {
      rows.push(['التاريخ والوقت','الصنف','نوع الحركة','وارد','منصرف','الوحدة','ملاحظات'].map(str))
      filteredMovements.forEach(m => rows.push([
        str(new Date(m.created_at).toLocaleString('en-GB')), str(m.inventory_items?.name || ''),
        str(movementLabel(m.movement_type)), num(m.quantity_delta > 0 ? m.quantity_delta : 0),
        num(m.quantity_delta < 0 ? Math.abs(m.quantity_delta) : 0), str(m.inventory_items?.base_unit || ''), str(m.notes || '')
      ]))
    } else {
      rows.push(['التاريخ والوقت','الصنف','الكمية المهدرة','الوحدة','السبب / الملاحظات'].map(str))
      dayWasteRecords.forEach(m => rows.push([
        str(new Date(m.created_at).toLocaleString('en-GB')), str(m.inventory_items?.name || ''),
        num(Math.abs(Number(m.quantity_delta))), str(m.inventory_items?.base_unit || ''), str(m.notes || '')
      ]))
    }
    const rowXml = rows.map(row => '<Row>' + row.map(cell => '<Cell><Data ss:Type="' + cell.type + '">' + escapeXml(cell.value) + '</Data></Cell>').join('') + '</Row>').join('')
    const sheet = kind === 'movements' ? 'Movements' : 'Waste'
    const workbook = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="' + sheet + '"><Table>' + rowXml + '</Table></Worksheet></Workbook>'
    const result = await window.egsoft.exportExcel(workbook, 'EGSOFT-' + sheet + '-BusinessDay-' + (selectedBusinessDay?.business_day_number ?? 'history'))
    if (!result.ok && !result.canceled) setError('تعذر تصدير Excel: ' + result.message)
    else if (result.ok) setNotice('تم تصدير تقرير Excel بنجاح.')
  }

  const resetItemForm = () => {
    setItemEditor(false); setEditingItem(null); setItemName(''); setItemUnit('كيلو'); setItemReorder('0'); setOpeningQuantity('0'); setItemNotes('')
  }
  const openEditItem = (item: InventoryItem) => {
    setEditingItem(item.id); setItemName(item.name); setItemUnit(item.base_unit); setItemReorder(String(item.reorder_level)); setOpeningQuantity('0'); setItemNotes(item.notes || ''); setItemEditor(true)
  }
  const saveNewUnit = async () => {
    if (!supabase || !restaurantId || !newUnitName.trim()) return
    const name = newUnitName.trim()
    setBusy(true); setError(''); setNotice('')
    const result = await supabase.from('inventory_units').insert({ restaurant_id: restaurantId, name }).select('id,name,is_active').single()
    if (result.error) {
      if (result.error.code === '23505') setError('وحدة القياس دي موجودة بالفعل.')
      else setError('تعذر إضافة وحدة القياس: ' + result.error.message)
    } else {
      setUnits(current => [...current, result.data].sort((a, b) => a.name.localeCompare(b.name, 'ar')))
      setItemUnit(result.data.name)
      setNewUnitName('')
      setNewUnitOpen(false)
      setNotice('تمت إضافة وحدة القياس واختيارها')
    }
    setBusy(false)
  }

  const saveItem = async () => {
    if (!supabase || busy || !restaurantId || !itemName.trim() || !itemUnit.trim() || !Number.isFinite(Number(itemReorder)) || Number(itemReorder) < 0 || !Number.isFinite(Number(openingQuantity)) || Number(openingQuantity) < 0) {
      setError('راجع اسم الصنف ووحدة القياس وحد التنبيه والرصيد الافتتاحي.'); return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      const payload = { name: itemName.trim(), base_unit: itemUnit.trim(), reorder_level: Number(itemReorder), notes: itemNotes.trim() || null }
      const result = editingItem
        ? await supabase.from('inventory_items').update(payload).eq('id', editingItem)
        : await supabase.from('inventory_items').insert({ ...payload, restaurant_id: restaurantId }).select('id').single()
      if (result.error) throw new Error(result.error.message)
      const newId = editingItem || result.data?.id
      if (!editingItem && Number(openingQuantity) > 0 && newId) {
        const movement = await supabase.from('stock_movements').insert({ inventory_item_id: newId, movement_type: 'adjustment', quantity_delta: Number(openingQuantity), reference_type: 'opening_balance', notes: 'رصيد افتتاحي' })
        if (movement.error) throw new Error('تم إنشاء الصنف لكن تعذر تسجيل الرصيد الافتتاحي: ' + movement.error.message)
      }
      resetItemForm()
      await load()
      setNotice(editingItem ? 'تم تحديث الصنف' : 'تمت إضافة الصنف للمخزن')
    } catch (cause) {
      setError('تعذر حفظ الصنف: ' + (cause instanceof Error ? cause.message : 'خطأ غير متوقع'))
    } finally {
      setBusy(false)
    }
  }
  const toggleItem = async (item: InventoryItem) => {
    if (!supabase || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.from('inventory_items').update({ is_active: !item.is_active }).eq('id', item.id)
      if (result.error) throw new Error(result.error.message)
      setNotice(item.is_active ? 'تم إيقاف الصنف' : 'تم تفعيل الصنف')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر تغيير حالة الصنف')
    } finally {
      setBusy(false)
    }
  }

  const resetOrder = () => {
    setOrderEditor(false); setOrderDate(new Date().toISOString().slice(0, 10)); setOrderNotes(''); setOrderLines([emptyLine()])
  }
  const saveOrder = async () => {
    if (!supabase || busy || !restaurantId || !orderLines.length || orderLines.some(line => !line.inventory_item_id || !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0)) {
      setError('حدد صنف وكمية صحيحة لكل سطر.'); return
    }
    if (new Set(orderLines.map(line => line.inventory_item_id)).size !== orderLines.length) {
      setError('لا تكرر نفس الصنف في الطلبية؛ اجمع الكمية في سطر واحد.'); return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      const header = await supabase.from('purchase_orders').insert({ restaurant_id: restaurantId, order_date: orderDate, notes: orderNotes.trim() || null }).select('id').single()
      if (header.error || !header.data) throw new Error(header.error?.message || 'تعذر إنشاء الطلبية')
      const lines = await supabase.from('purchase_order_items').insert(orderLines.map(line => ({ purchase_order_id: header.data.id, inventory_item_id: line.inventory_item_id, quantity: Number(line.quantity), unit_cost: 0 })))
      if (lines.error) {
        await supabase.from('purchase_orders').delete().eq('id', header.data.id)
        throw new Error('تعذر حفظ أصناف الطلبية: ' + lines.error.message)
      }
      const received = await supabase.rpc('receive_purchase_order', { p_order_id: header.data.id })
      if (received.error) {
        await supabase.from('purchase_orders').delete().eq('id', header.data.id)
        throw new Error('تم حفظ الأصناف لكن تعذر إضافتها للمخزن: ' + received.error.message)
      }
      setNotice('تم تسجيل الوارد وإضافة الكميات لرصيد المخزن')
      resetOrder(); setTab('orders'); await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر تسجيل وارد المخزن')
    } finally {
      setBusy(false)
    }
  }
  const receiveOrder = async (order: PurchaseOrder) => {
    if (!supabase || busy || !window.confirm('تأكيد إضافة كميات هذا السجل إلى رصيد المخزن؟')) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.rpc('receive_purchase_order', { p_order_id: order.id })
      if (result.error) throw new Error(result.error.message)
      setNotice('تمت إضافة الكميات لرصيد المخزن')
      await load()
    } catch (cause) {
      setError('تعذر تسجيل الوارد: ' + (cause instanceof Error ? cause.message : 'خطأ غير متوقع'))
    } finally {
      setBusy(false)
    }
  }
  const createStocktake = async () => {
    if (!supabase || busy || !restaurantId) return
    if (!items.length) { setError('لا توجد أصناف مخزنية لعمل الجرد.'); return }
    const [year, month] = stocktakeMonth.split('-').map(Number)
    const periodStart = `${stocktakeMonth}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const periodEnd = `${stocktakeMonth}-${String(lastDay).padStart(2, '0')}`
    const periodEndTimestamp = new Date(year, month - 1, lastDay, 23, 59, 59, 999).toISOString()
    const duplicate = stocktakes.some(s => s.period_start === periodStart && s.period_end === periodEnd && s.status !== 'cancelled')
    if (duplicate) { setError('يوجد جرد مسجل بالفعل لهذا الشهر. افتح السجل الموجود بدلاً من إنشاء واحد جديد.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const countedItems = items
      const itemIds = countedItems.map(item => item.id)
      const balancesAtPeriodEnd = new Map<string, number>()
      const pageSize = 1000
      for (let from = 0; ; from += pageSize) {
        const page = await supabase.from('stock_movements')
          .select('inventory_item_id,quantity_delta')
          .in('inventory_item_id', itemIds)
          .lte('created_at', periodEndTimestamp)
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1)
        if (page.error) throw new Error('تعذر حساب أرصدة النظام حتى نهاية الشهر: ' + page.error.message)
        const rows = page.data || []
        rows.forEach(movement => balancesAtPeriodEnd.set(
          movement.inventory_item_id,
          (balancesAtPeriodEnd.get(movement.inventory_item_id) || 0) + Number(movement.quantity_delta || 0)
        ))
        if (rows.length < pageSize) break
      }

      const header = await supabase.from('inventory_stocktakes').insert({
        restaurant_id: restaurantId, period_start: periodStart, period_end: periodEnd,
        notes: stocktakeNotes.trim() || null
      }).select('id').single()
      if (header.error || !header.data) throw new Error('تعذر إنشاء الجرد: ' + (header.error?.message || 'خطأ غير معروف'))

      const lines = await supabase.from('inventory_stocktake_items').insert(countedItems.map(item => ({
        stocktake_id: header.data.id, inventory_item_id: item.id, expected_quantity: balancesAtPeriodEnd.get(item.id) || 0
      })))
      if (lines.error) {
        await supabase.from('inventory_stocktakes').delete().eq('id', header.data.id)
        throw new Error('تعذر تجهيز أصناف الجرد: ' + lines.error.message)
      }

      setActiveStocktakeId(header.data.id)
      setStocktakeNotes('')
      setNotice('تم إنشاء الجرد. أدخل الكمية الفعلية لكل صنف ثم احفظ واعتمد.')
      await load()
      const refreshed = await supabase.from('inventory_stocktake_items')
        .select('id,inventory_item_id,expected_quantity,actual_quantity,difference_quantity,inventory_items(name,base_unit)')
        .eq('stocktake_id', header.data.id).order('created_at')
      if (refreshed.error) throw new Error('تم إنشاء الجرد لكن تعذر تحميل تفاصيله: ' + refreshed.error.message)
      setStocktakeLines((refreshed.data || []) as unknown as StocktakeLine[])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر إنشاء الجرد')
    } finally {
      setBusy(false)
    }
  }

  const openStocktake = async (stocktake: Stocktake) => {
    if (!supabase) return
    setViewStocktakeId(stocktake.id)
    if (stocktake.status !== 'draft') return
    setBusy(true); setError('')
    const result = await supabase.from('inventory_stocktake_items')
      .select('id,inventory_item_id,expected_quantity,actual_quantity,difference_quantity,inventory_items(name,base_unit)')
      .eq('stocktake_id', stocktake.id).order('created_at')
    if (result.error) setError('تعذر تحميل تفاصيل الجرد: ' + result.error.message)
    else { setActiveStocktakeId(stocktake.id); setStocktakeLines((result.data || []) as unknown as StocktakeLine[]) }
    setBusy(false)
  }

  const updateStocktakeActual = (lineId: string, value: string) => {
    setStocktakeLines(rows => rows.map(line => line.id === lineId
      ? { ...line, actual_quantity: value }
      : line))
  }

  const saveStocktake = async (stocktakeId: string, finalize: boolean) => {
    if (!supabase || busy) return
    const client = supabase
    if (stocktakeLines.some(line => line.actual_quantity === null || String(line.actual_quantity).trim() === '' || !Number.isFinite(Number(line.actual_quantity)) || Number(line.actual_quantity) < 0)) {
      setError('أدخل كمية فعلية صحيحة لكل الأصناف قبل الحفظ والاعتماد.'); return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      const updates = await Promise.all(stocktakeLines.map(line =>
        client.from('inventory_stocktake_items').update({ actual_quantity: Number(line.actual_quantity) }).eq('id', line.id)
      ))
      const failed = updates.find(result => result.error)
      if (failed?.error) throw new Error('تعذر حفظ كميات الجرد: ' + failed.error.message)
      if (finalize) {
        const result = await client.rpc('finalize_inventory_stocktake', { p_stocktake_id: stocktakeId })
        if (result.error) throw new Error('تعذر اعتماد الجرد: ' + result.error.message)
        setNotice('تم اعتماد الجرد وتسجيل فروق الكميات في حركات المخزن.')
        setActiveStocktakeId(null); setStocktakeLines([])
      } else {
        setNotice('تم حفظ كميات الجرد كمسودة. يمكنك إكماله واعتماده لاحقًا.')
      }
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر حفظ الجرد')
    } finally {
      setBusy(false)
    }
  }

  const cancelStocktake = async (stocktake: Stocktake) => {
    if (!supabase || !window.confirm('إلغاء مسودة الجرد؟')) return
    const result = await supabase.from('inventory_stocktakes').update({ status: 'cancelled' }).eq('id', stocktake.id).eq('status', 'draft')
    if (result.error) setError('تعذر إلغاء الجرد: ' + result.error.message)
    else { setActiveStocktakeId(null); setStocktakeLines([]); setNotice('تم إلغاء مسودة الجرد'); await load() }
  }

  const saveWaste = async () => {
    if (busy) return
    if (selectedBusinessDayId !== currentBusinessDayId) { setError('تسجيل الهالك متاح في يوم التشغيل المفتوح فقط. اختر اليوم المفتوح لتسجيل حركة جديدة.'); return }
    if (!supabase || !wasteItemId || !wasteReason.trim() || !wasteDate || !Number.isFinite(Number(wasteQuantity)) || Number(wasteQuantity) <= 0) {
      setError('حدد الصنف والكمية وسبب الهالك بشكل صحيح.'); return
    }
    const selectedItem = items.find(item => item.id === wasteItemId)
    if (!selectedItem) { setError('الصنف المحدد غير موجود.'); return }
    if (Number(wasteQuantity) > selectedItem.quantity) {
      setError(`كمية الهالك أكبر من الرصيد الحالي للصنف (${selectedItem.quantity} ${selectedItem.base_unit}).`); return
    }
    if (!window.confirm(`تأكيد تسجيل هالك ${wasteQuantity} ${selectedItem.base_unit} من ${selectedItem.name}؟ سيتم خصم الكمية من المخزون.`)) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.rpc('record_inventory_waste', {
        p_inventory_item_id: wasteItemId,
        p_quantity: Number(wasteQuantity),
        p_reason: wasteReason.trim(),
        p_notes: wasteNotes.trim() || null,
        p_waste_date: wasteDate
      })
      if (result.error) throw new Error(result.error.message)
      setNotice('تم تسجيل الهالك وخصم الكمية من رصيد المخزون.')
      setWasteItemId(''); setWasteQuantity(''); setWasteReason(''); setWasteNotes('')
      await load()
    } catch (cause) {
      setError('تعذر تسجيل الهالك: ' + (cause instanceof Error ? cause.message : 'خطأ غير متوقع'))
    } finally {
      setBusy(false)
    }
  }

  const cancelOrder = async (order: PurchaseOrder) => {
    if (!supabase || !window.confirm('إلغاء الطلبية؟')) return
    const result = await supabase.from('purchase_orders').update({ status: 'cancelled' }).eq('id', order.id).eq('status', 'draft')
    if (result.error) setError(result.error.message)
    else { setNotice('تم إلغاء الطلبية'); await load() }
  }

  if (!isSupabaseConfigured) return <div className="inventory-page" dir="rtl"><div className="inventory-alert error">قاعدة البيانات غير متصلة. راجع ملف .env.</div></div>

  return <div className="inventory-page" dir="rtl">
    <header className="inventory-header inventory-no-print">
      <button className="inventory-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div className="inventory-heading"><span className="inventory-icon"><Package size={22}/></span><div><h1>إدارة المخزن</h1><p>متابعة أرصدة الخامات والطلبيات وحركات المخزون</p></div></div>
      <div className="inventory-header-actions"><button className="inventory-secondary" onClick={() => void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button>{canOpen('inventory.items.create')&&<button className="inventory-primary" onClick={() => { resetItemForm(); setItemEditor(true) }}><Plus size={16}/> إضافة صنف</button>}</div>
    </header>

    {error && <div className="inventory-alert error inventory-no-print">{error}<button onClick={() => setError('')}><X size={14}/></button></div>}
    {notice && <div className="inventory-alert success inventory-no-print">{notice}<button onClick={() => setNotice('')}><X size={14}/></button></div>}

    <section className="inventory-stats inventory-no-print">
      <div><small>إجمالي أصناف المخزن</small><b>{items.length}</b><Package size={19}/></div>
      <div><small>أصناف وصلت لحد التنبيه</small><b>{lowStockCount}</b><ClipboardList size={19}/></div>
      <div><small>الطلبيات المسجلة</small><b>{orders.length}</b><ClipboardList size={19}/></div>
      <div><small>سجلات الوارد</small><b>{orders.filter(o => o.status === 'received').length}</b><CheckCircle2 size={19}/></div>
    </section>

    <nav className="inventory-tabs inventory-no-print">
      {canOpen('inventory.items.view')&&<button className={tab === 'stock' ? 'active' : ''} onClick={() => setTab('stock')}><Package size={16}/> أصناف المخزن</button>}
      {canOpen('inventory.purchases.view')&&<button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}><ClipboardList size={16}/> الطلبيات</button>}
      {canOpen('inventory.movements.view')&&<button className={tab === 'shortages' ? 'active' : ''} onClick={() => setTab('shortages')}><Package size={16}/> النواقص ({shortageItems.length})</button>}
      {canOpen('inventory.stocktake.view')&&<button className={tab === 'stocktake' ? 'active' : ''} onClick={() => { setTab('stocktake'); setActiveStocktakeId(null); setStocktakeLines([]) }}><ClipboardList size={16}/> الجرد الشهري</button>}
      {canOpen('inventory.waste.view')&&<button className={tab === 'waste' ? 'active' : ''} onClick={() => setTab('waste')}><Trash2 size={16}/> الهالك</button>}
      {canOpen('inventory.movements.view')&&<button className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')}><RefreshCw size={16}/> حركة المخزن</button>}
    </nav>

    {tab === 'stock' && canOpen('inventory.items.view') ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>أصناف المخزن</h2><p>الرصيد الحالي محسوب من جميع حركات المخزن المسجلة.</p></div><div className="inventory-toolbar"><label className="inventory-search"><Search size={15}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></label>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => setPrintMode('stock')}><Printer size={15}/> طباعة الكشف</button><button className="inventory-secondary" onClick={() => { setPdfExport(true); setPrintMode('stock') }}><Printer size={15}/> تصدير PDF</button></>}</div></div>
      {itemEditor && (canOpen('inventory.items.create')||canOpen('inventory.items.edit')) && <div className="inventory-form">
        <div className="inventory-form-title"><b>{editingItem ? 'تعديل صنف مخزني' : 'إضافة صنف جديد للمخزن'}</b><button onClick={resetItemForm}><X size={16}/></button></div>
        {newUnitOpen && <div className="inventory-new-unit"><input value={newUnitName} onChange={e => setNewUnitName(e.target.value)} placeholder="اكتب اسم وحدة القياس الجديدة" onKeyDown={e => { if (e.key === 'Enter') void saveNewUnit() }}/><button className="inventory-primary" disabled={busy || !newUnitName.trim()} onClick={() => void saveNewUnit()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الوحدة'}</button><button className="inventory-secondary" onClick={() => setNewUnitOpen(false)}>إلغاء</button></div>}
        <div className="inventory-form-grid">
          <label>اسم الصنف<input value={itemName} onChange={e => setItemName(e.target.value)} placeholder="مثال: جبنة موتزاريلا"/></label>
          <label>وحدة القياس<div className="inventory-unit-select"><select value={itemUnit} onChange={e => setItemUnit(e.target.value)}><option value="">اختر وحدة القياس</option>{units.map(unit => <option key={unit.id} value={unit.name}>{unit.name}</option>)}{itemUnit && !units.some(unit => unit.name === itemUnit) && <option value={itemUnit}>{itemUnit}</option>}</select>{canOpen('inventory.units.manage')&&<button type="button" onClick={() => { setNewUnitOpen(value => !value); setNewUnitName('') }}><Plus size={14}/> وحدة جديدة</button>}</div></label>
          <label>حد التنبيه<input type="number" min="0" step="0.001" value={itemReorder} onChange={e => setItemReorder(e.target.value)}/></label>
          {!editingItem && <label>الرصيد الافتتاحي<input type="number" min="0" step="0.001" value={openingQuantity} onChange={e => setOpeningQuantity(e.target.value)}/></label>}
          <label className="wide">ملاحظات<input value={itemNotes} onChange={e => setItemNotes(e.target.value)} placeholder="اختياري"/></label>
        </div>
        <div className="inventory-form-actions"><button className="inventory-secondary" onClick={resetItemForm}>إلغاء</button><button className="inventory-primary" disabled={busy} onClick={() => void saveItem()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الصنف'}</button></div>
      </div>}
      <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>اسم الصنف</th><th>الرصيد الحالي</th><th>الوحدة</th><th>حد التنبيه</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
        {filteredItems.map(item => <tr key={item.id}><td><b>{item.name}</b>{item.notes && <small>{item.notes}</small>}</td><td><strong className={item.quantity <= Number(item.reorder_level) ? 'low' : ''}>{item.quantity.toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong></td><td>{item.base_unit}</td><td>{Number(item.reorder_level).toLocaleString('en-US')}</td><td><span className={'inventory-status ' + (item.is_active ? 'on' : 'off')}>{item.is_active ? 'نشط' : 'متوقف'}</span></td><td>{canOpen('inventory.items.edit')&&<button title="تعديل" onClick={() => openEditItem(item)}><Pencil size={15}/></button>}{canOpen('inventory.items.delete')&&<button title={item.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggleItem(item)}><Power size={15}/></button>}</td></tr>)}
        {!filteredItems.length && <tr><td colSpan={6} className="inventory-empty">{busy ? 'جارٍ تحميل المخزن...' : 'لا توجد أصناف مخزنية. ابدأ بإضافة أول صنف.'}</td></tr>}
      </tbody></table></div>
    </section> : tab === 'shortages' && canOpen('inventory.movements.view') ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>نواقص المخزن</h2><p>الأصناف التي وصلت إلى حد التنبيه أو أقل، مرتبة من الأقل رصيدًا.</p></div><div className="inventory-toolbar"><span className="inventory-status pending">{shortageItems.length} صنف يحتاج متابعة</span>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => setPrintMode('shortages')}><Printer size={15}/> طباعة النواقص</button><button className="inventory-secondary" onClick={() => { setPdfExport(true); setPrintMode('shortages') }}><Printer size={15}/> تصدير PDF</button></>}</div></div>
      <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>الصنف</th><th>الرصيد الحالي</th><th>حد التنبيه</th><th>الكمية للوصول لحد التنبيه</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
        {shortageItems.map(item => <tr key={item.id}><td><b>{item.name}</b></td><td><strong className="low">{Number(item.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })} {item.base_unit}</strong></td><td>{Number(item.reorder_level).toLocaleString('en-US', { maximumFractionDigits: 3 })} {item.base_unit}</td><td>{Math.max(0, Number(item.reorder_level) - Number(item.quantity)).toLocaleString('en-US', { maximumFractionDigits: 3 })} {item.base_unit}</td><td><span className={'inventory-status ' + (item.quantity <= 0 ? 'off' : 'pending')}>{item.quantity <= 0 ? 'نفد من المخزن' : 'وصل لحد التنبيه'}</span></td><td>{canOpen('inventory.purchases.create')&&<button className="inventory-secondary" onClick={() => { setTab('orders'); resetOrder(); setOrderEditor(true); setOrderLines([{ inventory_item_id: item.id, quantity: '1' }]) }}><Plus size={14}/> تسجيل وارد</button>}</td></tr>)}
        {!shortageItems.length && <tr><td colSpan={6} className="inventory-empty">ممتاز! لا توجد نواقص حاليًا حسب حدود التنبيه المحددة.</td></tr>}
      </tbody></table></div>
    </section> : tab === 'orders' && canOpen('inventory.purchases.view') ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>طلبيات التوريد</h2><p>سجل الأصناف والكميات التي وصلت بالفعل، وتُضاف مباشرة إلى رصيد المخزن.</p></div>{canOpen('inventory.purchases.create')&&<button className="inventory-primary" onClick={() => { resetOrder(); setOrderEditor(true) }}><Plus size={16}/> إضافة طلبية</button>}</div>
      {orderEditor && canOpen('inventory.purchases.create') && <div className="inventory-form">
        <div className="inventory-form-title"><b>طلبية توريد جديدة</b><button onClick={resetOrder}><X size={16}/></button></div>
        <div className="inventory-form-grid">
          <label>تاريخ الطلبية<input type="date" value={orderDate} onChange={e => setOrderDate(e.target.value)}/></label>
          <label className="wide">ملاحظات<input value={orderNotes} onChange={e => setOrderNotes(e.target.value)} placeholder="ملاحظات الطلبية"/></label>
        </div>
        <div className="inventory-lines-head"><b>أصناف الطلبية</b><button onClick={() => setOrderLines(rows => [...rows, emptyLine()])}><Plus size={14}/> إضافة صنف</button></div>
        {orderLines.map((line, index) => <div className="inventory-order-line" key={index}>
          <label>الصنف<select value={line.inventory_item_id} onChange={e => setOrderLines(rows => rows.map((r, i) => i === index ? { ...r, inventory_item_id: e.target.value } : r))}><option value="">اختر صنف المخزن</option>{items.filter(i => i.is_active).map(i => <option key={i.id} value={i.id}>{i.name} ({i.base_unit})</option>)}</select></label>
          <label>الكمية<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={e => setOrderLines(rows => rows.map((r, i) => i === index ? { ...r, quantity: e.target.value } : r))}/></label>
          <button className="inventory-remove-line" disabled={orderLines.length === 1} onClick={() => setOrderLines(rows => rows.filter((_, i) => i !== index))}><Trash2 size={15}/></button>
        </div>)}
        <div className="inventory-form-actions"><button className="inventory-secondary" onClick={resetOrder}>إلغاء</button><button className="inventory-primary" disabled={busy} onClick={() => void saveOrder()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الطلبية'}</button></div>
      </div>}
      <div className="inventory-orders-list">
        {orders.map(order => <article className="inventory-order-card" key={order.id}>
          <div className="inventory-order-card-head"><div><b>وارد مخزن</b><small>تاريخ الوارد: {order.order_date} · {order.purchase_order_items.length} أصناف</small></div><span className={'inventory-status ' + (order.status === 'received' ? 'on' : order.status === 'cancelled' ? 'off' : 'pending')}>{order.status === 'received' ? 'تم الاستلام' : order.status === 'cancelled' ? 'ملغاة' : 'مسودة'}</span></div>
          <div className="inventory-order-card-foot"><b>{order.purchase_order_items.reduce((sum, line) => sum + Number(line.quantity), 0).toLocaleString('en-US', { maximumFractionDigits: 3 })} إجمالي الكميات</b><div><button className="inventory-secondary" onClick={() => setViewOrderId(viewOrderId === order.id ? null : order.id)}><Eye size={14}/>{viewOrderId === order.id ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}</button>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => { setPrintOrder(order); setPrintMode('order') }}><Printer size={14}/> طباعة</button><button className="inventory-secondary" onClick={() => { setPrintOrder(order); setPdfExport(true); setPrintMode('order') }}><Printer size={14}/> تصدير PDF</button></>}{order.status === 'draft' && <>{canOpen('inventory.purchases.receive')&&<button className="inventory-primary" disabled={busy} onClick={() => void receiveOrder(order)}><CheckCircle2 size={14}/> إضافة للمخزن</button>}{canOpen('inventory.purchases.cancel')&&<button className="inventory-danger" onClick={() => void cancelOrder(order)}>إلغاء</button>}</>}</div></div>
          {viewOrderId === order.id && <div className="inventory-order-details">
            <div className="inventory-order-details-head"><b>تفاصيل الوارد</b><span>{order.received_at ? 'تاريخ الإضافة: ' + new Date(order.received_at).toLocaleString('ar-EG') : 'لم تتم الإضافة للمخزن بعد'}</span></div>
            <table className="inventory-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>الوحدة</th></tr></thead><tbody>
              {order.purchase_order_items.map(line => <tr key={line.id}><td>{line.inventory_items?.name || 'صنف غير متاح'}</td><td>{Number(line.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td><td>{line.inventory_items?.base_unit || '—'}</td></tr>)}
            </tbody></table>
            {order.notes && <p className="inventory-order-notes">ملاحظات: {order.notes}</p>}
          </div>}
        </article>)}
        {!orders.length && <div className="inventory-empty">لا توجد طلبيات مسجلة حتى الآن.</div>}
      </div>
    </section> : tab === 'movements' && canOpen('inventory.movements.view') ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>حركة المخزن</h2><p>حركة يوم التشغيل المحدد فقط، مع الاحتفاظ بسجل الأيام السابقة.</p></div><div className="inventory-toolbar"><label>يوم التشغيل<select value={selectedBusinessDayId} onChange={e => setSelectedBusinessDayId(e.target.value)}><option value="">اختر يوم التشغيل</option>{businessDays.map(day => <option key={day.id} value={day.id}>يوم {day.business_day_number} · {day.status === 'open' ? 'مفتوح' : 'مقفل'}</option>)}</select></label>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => setPrintMode('movements')}><Printer size={15}/> طباعة الحركات</button><button className="inventory-secondary" onClick={() => { setPdfExport(true); setPrintMode('movements') }}><Printer size={15}/> تصدير PDF</button><button className="inventory-secondary" onClick={() => void exportInventoryExcel('movements')}>تصدير Excel</button></>}<button className="inventory-secondary" onClick={() => { setMovementItemFilter(''); setMovementTypeFilter('all'); setMovementFrom(''); setMovementTo('') }}>مسح الفلاتر</button></div></div>
      <div className="inventory-form"><div className="inventory-form-grid">
        <label>الصنف<select value={movementItemFilter} onChange={e => setMovementItemFilter(e.target.value)}><option value="">كل الأصناف</option>{items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>نوع الحركة<select value={movementTypeFilter} onChange={e => setMovementTypeFilter(e.target.value)}><option value="all">كل الحركات</option><option value="purchase">وارد مخزن</option><option value="waste">هالك</option><option value="adjustment">تسوية / رصيد افتتاحي</option><option value="consumption">صرف للاستخدام</option><option value="sale">خصم خامات أوردر</option></select></label>
        <label>من تاريخ<input type="date" value={movementFrom} onChange={e => setMovementFrom(e.target.value)}/></label>
        <label>إلى تاريخ<input type="date" value={movementTo} onChange={e => setMovementTo(e.target.value)}/></label>
      </div></div>
      <div className="inventory-panel-head"><div><h3>سجل الحركات ({filteredMovements.length})</h3></div></div>
      <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>التاريخ والوقت</th><th>الصنف</th><th>نوع الحركة</th><th>وارد</th><th>منصرف</th><th>ملاحظات</th></tr></thead><tbody>
        {filteredMovements.map(movement => <tr key={movement.id}><td>{new Date(movement.created_at).toLocaleString('ar-EG')}</td><td><b>{movement.inventory_items?.name || 'صنف غير متاح'}</b></td><td>{movementLabel(movement.movement_type)}</td><td className="inventory-diff-positive">{Number(movement.quantity_delta) > 0 ? Number(movement.quantity_delta).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + (movement.inventory_items?.base_unit || '') : '—'}</td><td className="inventory-diff-negative">{Number(movement.quantity_delta) < 0 ? Math.abs(Number(movement.quantity_delta)).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + (movement.inventory_items?.base_unit || '') : '—'}</td><td>{movement.notes || (movement.reference_type === 'purchase_order' ? 'طلبية وارد' : movement.reference_type === 'stocktake' ? 'تسوية جرد' : '—')}</td></tr>)}
        {!filteredMovements.length && <tr><td colSpan={6} className="inventory-empty">لا توجد حركات مطابقة للفلاتر المحددة.</td></tr>}
      </tbody></table></div>
    </section> : tab === 'waste' && canOpen('inventory.waste.view') ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>تسجيل الهالك</h2><p>سجل الخامات التالفة أو المنتهية، وسيتم خصمها من رصيد المخزن تلقائيًا.</p></div><label>يوم التشغيل<select value={selectedBusinessDayId} onChange={e => setSelectedBusinessDayId(e.target.value)}><option value="">اختر يوم التشغيل</option>{businessDays.map(day => <option key={day.id} value={day.id}>يوم {day.business_day_number} · {day.status === 'open' ? 'مفتوح' : 'مقفل'}</option>)}</select></label></div>
      {canOpen('inventory.waste.manage')&&(
      <div className="inventory-form">
        <div className="inventory-form-grid">
          <label>الصنف المخزني<select value={wasteItemId} onChange={e => setWasteItemId(e.target.value)}><option value="">اختر الصنف</option>{items.filter(item => item.is_active).map(item => <option key={item.id} value={item.id}>{item.name} — الرصيد: {item.quantity} {item.base_unit}</option>)}</select></label>
          <label>كمية الهالك<input type="number" min="0.001" step="0.001" value={wasteQuantity} onChange={e => setWasteQuantity(e.target.value)} placeholder="اكتب الكمية"/></label>
          <label>سبب الهالك<select value={wasteReason} onChange={e => setWasteReason(e.target.value)}><option value="">اختر السبب</option><option value="تالف">تالف</option><option value="منتهي الصلاحية">منتهي الصلاحية</option><option value="فساد أو سوء تخزين">فساد أو سوء تخزين</option><option value="انسكاب أو كسر">انسكاب أو كسر</option><option value="خطأ أثناء التحضير">خطأ أثناء التحضير</option><option value="أخرى">أخرى</option></select></label>
          <label>تاريخ الهالك<input type="date" value={wasteDate} onChange={e => setWasteDate(e.target.value)}/></label>
          <label className="wide">ملاحظات إضافية<input value={wasteNotes} onChange={e => setWasteNotes(e.target.value)} placeholder="تفاصيل اختيارية عن سبب الهالك"/></label>
        </div>
        <div className="inventory-form-actions">{canOpen('inventory.waste.manage')&&<button className="inventory-primary" disabled={busy || !currentBusinessDayId || selectedBusinessDayId !== currentBusinessDayId} onClick={() => void saveWaste()}>{busy ? 'جارٍ التسجيل...' : 'تسجيل الهالك وخصمه من المخزون'}</button>}</div>
      </div>
      )}
      <div className="inventory-panel-head"><div><h2>سجل الهالك</h2><p>الهالك الخاص بيوم التشغيل المحدد.</p></div>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => setPrintMode('waste')}><Printer size={15}/> طباعة سجل الهالك</button><button className="inventory-secondary" onClick={() => { setPdfExport(true); setPrintMode('waste') }}><Printer size={15}/> تصدير PDF</button><button className="inventory-secondary" onClick={() => void exportInventoryExcel('waste')}>تصدير Excel</button></>}</div>
      <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>التاريخ</th><th>الصنف</th><th>الكمية المهدرة</th><th>سبب الهالك</th></tr></thead><tbody>
        {dayWasteRecords.map(record => <tr key={record.id}><td>{new Date(record.created_at).toLocaleDateString('ar-EG')}</td><td><b>{record.inventory_items?.name || 'صنف غير متاح'}</b></td><td>{Math.abs(Number(record.quantity_delta)).toLocaleString('en-US', { maximumFractionDigits: 3 })} {record.inventory_items?.base_unit || ''}</td><td>{record.notes || '—'}</td></tr>)}
        {!dayWasteRecords.length && <tr><td colSpan={4} className="inventory-empty">لا توجد عمليات هالك مسجلة حتى الآن.</td></tr>}
      </tbody></table></div>
    </section> : <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head">
        <div><h2>الجرد والتسوية الشهرية</h2><p>قارن رصيد النظام بالكمية الموجودة فعليًا، واعتمد الفروق لتحديث المخزون.</p></div>
        <div className="inventory-stocktake-create">
          <input type="month" value={stocktakeMonth} disabled={!canOpen('inventory.stocktake.create')} onChange={e => setStocktakeMonth(e.target.value)} />
          <input value={stocktakeNotes} disabled={!canOpen('inventory.stocktake.create')} onChange={e => setStocktakeNotes(e.target.value)} placeholder="ملاحظات الجرد (اختياري)" />
          {canOpen('inventory.stocktake.create')&&<button className="inventory-primary" disabled={busy || !stocktakeMonth} onClick={() => void createStocktake()}><Plus size={15}/> إنشاء جرد الشهر</button>}
        </div>
      </div>
      {activeStocktakeId && <div className="inventory-stocktake-editor">
        <div className="inventory-stocktake-editor-head"><div><b>إدخال الجرد الفعلي</b><small>رصيد النظام محفوظ وقت إنشاء الجرد. اكتب الموجود فعليًا لكل خامة.</small></div><button className="inventory-secondary" onClick={() => { setActiveStocktakeId(null); setStocktakeLines([]) }}>إغلاق</button></div>
        <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>الخامة</th><th>رصيد النظام</th><th>الجرد الفعلي</th><th>الفرق</th><th>الوحدة</th></tr></thead><tbody>
          {stocktakeLines.map(line => <tr key={line.id}>
            <td><b>{line.inventory_items?.name || 'صنف غير متاح'}</b></td>
            <td>{Number(line.expected_quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
            <td><input className="inventory-count-input" type="text" inputMode="decimal" value={line.actual_quantity ?? ''} disabled={!(canOpen('inventory.stocktake.edit')||canOpen('inventory.stocktake.create'))} onChange={e => updateStocktakeActual(line.id, e.target.value)} /></td>
            <td className={line.actual_quantity === null ? '' : Number(line.actual_quantity) - Number(line.expected_quantity) < 0 ? 'inventory-diff-negative' : 'inventory-diff-positive'}>{line.actual_quantity === null ? '—' : (Number(line.actual_quantity) - Number(line.expected_quantity)).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td>
            <td>{line.inventory_items?.base_unit || '—'}</td>
          </tr>)}
          {!stocktakeLines.length && <tr><td colSpan={5} className="inventory-empty">لا توجد أصناف في هذا الجرد.</td></tr>}
        </tbody></table></div>
        <div className="inventory-form-actions">
          {(canOpen('inventory.stocktake.edit')||canOpen('inventory.stocktake.create'))&&<button className="inventory-secondary" disabled={busy} onClick={() => void saveStocktake(activeStocktakeId, false)}>حفظ كمسودة</button>}
          {canOpen('inventory.stocktake.post')&&<button className="inventory-primary" disabled={busy || !stocktakeLines.length} onClick={() => { if (window.confirm('اعتماد الجرد؟ سيتم تسجيل فروق الكميات كتسويات وتحديث أرصدة المخزن.')) void saveStocktake(activeStocktakeId, true) }}>{busy ? 'جارٍ الحفظ...' : 'اعتماد الجرد والتسوية'}</button>}
        </div>
      </div>}
      <div className="inventory-stocktakes-list">
        <h3>سجل عمليات الجرد</h3>
        {stocktakes.map(stocktake => <article className="inventory-order-card" key={stocktake.id}>
          <div className="inventory-order-card-head"><div><b>جرد من {stocktake.period_start} إلى {stocktake.period_end}</b><small>{stocktake.inventory_stocktake_items.length} أصناف · {stocktake.posted_at ? 'اعتمد في ' + new Date(stocktake.posted_at).toLocaleString('ar-EG') : 'لم يعتمد بعد'}</small></div><span className={'inventory-status ' + (stocktake.status === 'posted' ? 'on' : stocktake.status === 'cancelled' ? 'off' : 'pending')}>{stocktake.status === 'posted' ? 'معتمد' : stocktake.status === 'cancelled' ? 'ملغي' : 'مسودة'}</span></div>
          <div className="inventory-order-card-foot"><b>{stocktake.inventory_stocktake_items.filter(line => line.actual_quantity !== null).length} / {stocktake.inventory_stocktake_items.length} تم جردها</b><div>
            {stocktake.status === 'draft' && (canOpen('inventory.stocktake.edit')||canOpen('inventory.stocktake.create')||canOpen('inventory.stocktake.post')) && <button className="inventory-primary" disabled={busy} onClick={() => void openStocktake(stocktake)}><Eye size={14}/> استكمال الجرد</button>}
            <button className="inventory-secondary" onClick={() => setViewStocktakeId(viewStocktakeId === stocktake.id ? null : stocktake.id)}><Eye size={14}/>{viewStocktakeId === stocktake.id ? 'إخفاء' : 'عرض التفاصيل'}</button>{canOpen('inventory.print')&&<><button className="inventory-secondary" onClick={() => { setPrintStocktake(stocktake); setPrintMode('stocktake') }}><Printer size={14}/> طباعة الجرد</button><button className="inventory-secondary" onClick={() => { setPrintStocktake(stocktake); setPdfExport(true); setPrintMode('stocktake') }}><Printer size={14}/> تصدير PDF</button></>}
            {stocktake.status === 'draft' && canOpen('inventory.stocktake.post') && <button className="inventory-danger" onClick={() => void cancelStocktake(stocktake)}>إلغاء المسودة</button>}
          </div></div>
          {viewStocktakeId === stocktake.id && <div className="inventory-order-details">
            <table className="inventory-table"><thead><tr><th>الخامة</th><th>رصيد النظام</th><th>الفعلي</th><th>الفرق</th><th>الوحدة</th></tr></thead><tbody>
              {stocktake.inventory_stocktake_items.map(line => <tr key={line.id}><td>{line.inventory_items?.name || '—'}</td><td>{Number(line.expected_quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td><td>{line.actual_quantity === null ? '—' : Number(line.actual_quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td><td>{line.difference_quantity === null ? '—' : Number(line.difference_quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })}</td><td>{line.inventory_items?.base_unit || '—'}</td></tr>)}
            </tbody></table>
            {stocktake.notes && <p className="inventory-order-notes">ملاحظات: {stocktake.notes}</p>}
          </div>}
        </article>)}
        {!stocktakes.length && <div className="inventory-empty">لا توجد عمليات جرد مسجلة. اختر الشهر واضغط «إنشاء جرد الشهر».</div>}
      </div>
    </section>}

    <div className="inventory-print-area">
      {printMode && <div className="inventory-print-meta"><h1>EG SOFT - إدارة المخزن</h1><p>تاريخ ووقت الطباعة: {new Date().toLocaleString('ar-EG')}</p></div>}
      {printMode === 'stock' && <><h2>كشف أصناف المخزن</h2><table className="inventory-table"><thead><tr><th>الصنف</th><th>الرصيد</th><th>الوحدة</th><th>حد التنبيه</th></tr></thead><tbody>{items.map(i => <tr key={i.id}><td>{i.name}</td><td>{i.quantity}</td><td>{i.base_unit}</td><td>{i.reorder_level}</td></tr>)}</tbody></table></>}
      {printMode === 'order' && printOrder && <><h2>سجل وارد مخزن</h2><p>تاريخ الوارد: {printOrder.order_date}</p><p>حالة السجل: {printOrder.status === 'received' ? 'تم الاستلام' : printOrder.status === 'draft' ? 'مسودة' : 'ملغي'}</p><table className="inventory-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>الوحدة</th></tr></thead><tbody>{printOrder.purchase_order_items.map(l => <tr key={l.id}><td>{l.inventory_items?.name || '—'}</td><td>{l.quantity}</td><td>{l.inventory_items?.base_unit || '—'}</td></tr>)}</tbody></table>{printOrder.notes && <p>ملاحظات: {printOrder.notes}</p>}</>}
      {printMode === 'shortages' && <><h2>كشف نواقص المخزن</h2><table className="inventory-table"><thead><tr><th>الصنف</th><th>الرصيد الحالي</th><th>حد التنبيه</th><th>الكمية المطلوبة للوصول للحد</th><th>الوحدة</th></tr></thead><tbody>{shortageItems.map(i => <tr key={i.id}><td>{i.name}</td><td>{i.quantity}</td><td>{i.reorder_level}</td><td>{Math.max(0, Number(i.reorder_level) - Number(i.quantity))}</td><td>{i.base_unit}</td></tr>)}</tbody></table>{!shortageItems.length && <p>لا توجد نواقص حاليًا.</p>}</>}
      {printMode === 'movements' && <><h2>كشف حركة المخزن - يوم تشغيل {selectedBusinessDay?.business_day_number ?? '—'}</h2><p>الفترة: {movementFrom || 'من البداية'} - {movementTo || 'حتى الآن'}</p><p>نوع الحركة: {movementTypeFilter === 'all' ? 'كل الحركات' : movementLabel(movementTypeFilter)}</p><p>الصنف: {items.find(i => i.id === movementItemFilter)?.name || 'كل الأصناف'}</p><table className="inventory-table"><thead><tr><th>التاريخ والوقت</th><th>الصنف</th><th>نوع الحركة</th><th>وارد</th><th>منصرف</th><th>ملاحظات</th></tr></thead><tbody>{filteredMovements.map(m => <tr key={m.id}><td>{new Date(m.created_at).toLocaleString('ar-EG')}</td><td>{m.inventory_items?.name || '—'}</td><td>{movementLabel(m.movement_type)}</td><td>{Number(m.quantity_delta) > 0 ? Number(m.quantity_delta) + ' ' + (m.inventory_items?.base_unit || '') : '—'}</td><td>{Number(m.quantity_delta) < 0 ? Math.abs(Number(m.quantity_delta)) + ' ' + (m.inventory_items?.base_unit || '') : '—'}</td><td>{m.notes || '—'}</td></tr>)}</tbody></table></>}
      {printMode === 'waste' && <><h2>كشف سجل الهالك - يوم تشغيل {selectedBusinessDay?.business_day_number ?? '—'}</h2><table className="inventory-table"><thead><tr><th>التاريخ والوقت</th><th>الصنف</th><th>الكمية</th><th>السبب / الملاحظات</th></tr></thead><tbody>{dayWasteRecords.map(r => <tr key={r.id}><td>{new Date(r.created_at).toLocaleString('ar-EG')}</td><td>{r.inventory_items?.name || '—'}</td><td>{Math.abs(Number(r.quantity_delta))} {r.inventory_items?.base_unit || ''}</td><td>{r.notes || '—'}</td></tr>)}</tbody></table>{!dayWasteRecords.length && <p>لا توجد عمليات هالك مسجلة في يوم التشغيل المحدد.</p>}</>}
      {printMode === 'stocktake' && printStocktake && <><h2>كشف الجرد والتسوية الشهرية</h2><p>الفترة: {printStocktake.period_start} إلى {printStocktake.period_end}</p><p>الحالة: {printStocktake.status === 'posted' ? 'معتمد' : printStocktake.status === 'cancelled' ? 'ملغي' : 'مسودة'}</p><table className="inventory-table"><thead><tr><th>الخامة</th><th>رصيد النظام</th><th>الجرد الفعلي</th><th>الفرق</th><th>الوحدة</th></tr></thead><tbody>{printStocktake.inventory_stocktake_items.map(line => <tr key={line.id}><td>{line.inventory_items?.name || '—'}</td><td>{line.expected_quantity}</td><td>{line.actual_quantity === null ? '—' : line.actual_quantity}</td><td>{line.difference_quantity === null ? '—' : line.difference_quantity}</td><td>{line.inventory_items?.base_unit || '—'}</td></tr>)}</tbody></table>{printStocktake.notes && <p>ملاحظات: {printStocktake.notes}</p>}</>}
    </div>
  </div>
}
