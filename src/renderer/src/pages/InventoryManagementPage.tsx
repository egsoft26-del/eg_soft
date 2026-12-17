import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, Pencil, Power, Search, Printer, Package, ClipboardList, RefreshCw, X, Trash2, CheckCircle2 } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type InventoryItem = { id: string; restaurant_id: string; name: string; base_unit: string; reorder_level: number; is_active: boolean; notes: string | null; quantity: number }
type PurchaseLine = { inventory_item_id: string; quantity: string; unit_cost: string }
type PurchaseLineView = { id: string; quantity: number; unit_cost: number; inventory_items?: { name: string; base_unit: string } | null }
type PurchaseOrder = { id: string; supplier_name: string; supplier_phone: string | null; order_date: string; status: 'draft' | 'received' | 'cancelled'; notes: string | null; received_at: string | null; purchase_order_items: PurchaseLineView[] }
type InventoryUnit = { id: string; name: string; is_active: boolean }
type Props = { onBack: () => void }

const emptyLine = (): PurchaseLine => ({ inventory_item_id: '', quantity: '1', unit_cost: '0' })
const money = (n: number) => Number(n || 0).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function InventoryManagementPage({ onBack }: Props) {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [units, setUnits] = useState<InventoryUnit[]>([])
  const [newUnitOpen, setNewUnitOpen] = useState(false)
  const [newUnitName, setNewUnitName] = useState('')
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [restaurantId, setRestaurantId] = useState('')
  const [tab, setTab] = useState<'stock' | 'orders'>('stock')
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
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10))
  const [orderNotes, setOrderNotes] = useState('')
  const [orderLines, setOrderLines] = useState<PurchaseLine[]>([emptyLine()])
  const [printMode, setPrintMode] = useState<'stock' | 'order' | null>(null)
  const [printOrder, setPrintOrder] = useState<PurchaseOrder | null>(null)

  const load = async () => {
    if (!supabase) { setError('إعدادات الاتصال بقاعدة البيانات غير مكتملة. راجع ملف .env'); return }
    setBusy(true)
    setError('')
    const restaurant = await supabase.from('restaurants').select('id').limit(1).maybeSingle()
    if (restaurant.error || !restaurant.data?.id) {
      setError('تعذر تحديد المطعم: ' + (restaurant.error?.message || 'لا يوجد مطعم مسجل'))
      setBusy(false)
      return
    }
    const currentRestaurantId = restaurant.data.id
    setRestaurantId(currentRestaurantId)
    const [itemRows, movementRows, orderRows, unitRows] = await Promise.all([
      supabase.from('inventory_items').select('id,restaurant_id,name,base_unit,reorder_level,is_active,notes').eq('restaurant_id', currentRestaurantId).order('name'),
      supabase.from('stock_movements').select('inventory_item_id,quantity_delta'),
      supabase.from('purchase_orders').select('id,supplier_name,supplier_phone,order_date,status,notes,received_at,purchase_order_items(id,quantity,unit_cost,inventory_items(name,base_unit))').eq('restaurant_id', currentRestaurantId).order('created_at', { ascending: false }),
      supabase.from('inventory_units').select('id,name,is_active').eq('restaurant_id', currentRestaurantId).eq('is_active', true).order('name')
    ])
    if (itemRows.error) setError('تعذر تحميل أصناف المخزن: ' + itemRows.error.message)
    if (movementRows.error) setError('تعذر تحميل حركات المخزن: ' + movementRows.error.message)
    if (orderRows.error) setError('تعذر تحميل الطلبيات: ' + orderRows.error.message)
    if (unitRows.error) setError('تعذر تحميل وحدات القياس: ' + unitRows.error.message)
    const balances = new Map<string, number>()
    ;(movementRows.data || []).forEach((m: any) => balances.set(m.inventory_item_id, (balances.get(m.inventory_item_id) || 0) + Number(m.quantity_delta)))
    setItems((itemRows.data || []).map((item: any) => ({ ...item, quantity: balances.get(item.id) || 0 })))
    setOrders((orderRows.data || []) as unknown as PurchaseOrder[])
    setUnits((unitRows.data || []) as InventoryUnit[])
    setBusy(false)
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (printMode) {
      const timer = window.setTimeout(() => { window.print(); setPrintMode(null); setPrintOrder(null) }, 150)
      return () => window.clearTimeout(timer)
    }
  }, [printMode])

  const filteredItems = useMemo(() => items.filter(i => i.name.toLowerCase().includes(search.toLowerCase())), [items, search])
  const lowStockCount = items.filter(i => i.is_active && i.quantity <= Number(i.reorder_level)).length
  const totalValue = orders.filter(o => o.status === 'received').reduce((sum, o) => sum + o.purchase_order_items.reduce((s, l) => s + Number(l.quantity) * Number(l.unit_cost), 0), 0)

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
    if (!supabase || !restaurantId || !itemName.trim() || !itemUnit.trim() || Number(itemReorder) < 0 || Number(openingQuantity) < 0) return
    setBusy(true); setError(''); setNotice('')
    const payload = { name: itemName.trim(), base_unit: itemUnit.trim(), reorder_level: Number(itemReorder), notes: itemNotes.trim() || null }
    const result = editingItem
      ? await supabase.from('inventory_items').update(payload).eq('id', editingItem)
      : await supabase.from('inventory_items').insert({ ...payload, restaurant_id: restaurantId }).select('id').single()
    if (result.error) setError('تعذر حفظ الصنف: ' + result.error.message)
    else {
      const newId = editingItem || result.data?.id
      let movementError = ''
      if (!editingItem && Number(openingQuantity) > 0 && newId) {
        const movement = await supabase.from('stock_movements').insert({ inventory_item_id: newId, movement_type: 'adjustment', quantity_delta: Number(openingQuantity), reference_type: 'opening_balance', notes: 'رصيد افتتاحي' })
        if (movement.error) movementError = movement.error.message
      }
      resetItemForm()
      await load()
      if (movementError) setError('تم إنشاء الصنف لكن تعذر تسجيل الرصيد الافتتاحي: ' + movementError)
      else setNotice(editingItem ? 'تم تحديث الصنف' : 'تمت إضافة الصنف للمخزن')
    }
    setBusy(false)
  }
  const toggleItem = async (item: InventoryItem) => {
    if (!supabase) return
    const result = await supabase.from('inventory_items').update({ is_active: !item.is_active }).eq('id', item.id)
    if (result.error) setError(result.error.message)
    else { setNotice(item.is_active ? 'تم إيقاف الصنف' : 'تم تفعيل الصنف'); await load() }
  }

  const resetOrder = () => {
    setOrderEditor(false); setSupplierName(''); setSupplierPhone(''); setOrderDate(new Date().toISOString().slice(0, 10)); setOrderNotes(''); setOrderLines([emptyLine()])
  }
  const saveOrder = async () => {
    if (!supabase || !restaurantId || !supplierName.trim() || !orderLines.length || orderLines.some(l => !l.inventory_item_id || Number(l.quantity) <= 0 || Number(l.unit_cost) < 0)) {
      setError('اكتب اسم المورد وحدد صنف وكمية صحيحة لكل سطر.'); return
    }
    if (new Set(orderLines.map(l => l.inventory_item_id)).size !== orderLines.length) {
      setError('لا تكرر نفس الصنف في الطلبية؛ اجمع الكمية في سطر واحد.'); return
    }
    setBusy(true); setError(''); setNotice('')
    const header = await supabase.from('purchase_orders').insert({ restaurant_id: restaurantId, supplier_name: supplierName.trim(), supplier_phone: supplierPhone.trim() || null, order_date: orderDate, notes: orderNotes.trim() || null }).select('id').single()
    if (header.error || !header.data) { setError('تعذر إنشاء الطلبية: ' + (header.error?.message || 'خطأ غير معروف')); setBusy(false); return }
    const lines = await supabase.from('purchase_order_items').insert(orderLines.map(l => ({ purchase_order_id: header.data.id, inventory_item_id: l.inventory_item_id, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost) })))
    if (lines.error) {
      await supabase.from('purchase_orders').delete().eq('id', header.data.id)
      setError('تعذر حفظ أصناف الطلبية: ' + lines.error.message)
    } else { setNotice('تم حفظ الطلبية كمسودة. استلامها يضيف الكميات للمخزن.'); resetOrder(); setTab('orders'); await load() }
    setBusy(false)
  }
  const receiveOrder = async (order: PurchaseOrder) => {
    if (!supabase || !window.confirm('تأكيد استلام الطلبية من ' + order.supplier_name + '؟ سيتم إضافة الكميات للمخزن ولا يمكن استلامها مرة أخرى.')) return
    setBusy(true); setError(''); setNotice('')
    const result = await supabase.rpc('receive_purchase_order', { p_order_id: order.id })
    if (result.error) setError('تعذر استلام الطلبية: ' + result.error.message)
    else { setNotice('تم استلام الطلبية وإضافة الكميات للمخزن'); await load() }
    setBusy(false)
  }
  const cancelOrder = async (order: PurchaseOrder) => {
    if (!supabase || !window.confirm('إلغاء الطلبية؟')) return
    const result = await supabase.from('purchase_orders').update({ status: 'cancelled' }).eq('id', order.id).eq('status', 'draft')
    if (result.error) setError(result.error.message)
    else { setNotice('تم إلغاء الطلبية'); await load() }
  }
  const orderTotal = (order: PurchaseOrder) => order.purchase_order_items.reduce((sum, line) => sum + Number(line.quantity) * Number(line.unit_cost), 0)

  if (!isSupabaseConfigured) return <div className="inventory-page" dir="rtl"><div className="inventory-alert error">قاعدة البيانات غير متصلة. راجع ملف .env.</div></div>

  return <div className="inventory-page" dir="rtl">
    <header className="inventory-header inventory-no-print">
      <button className="inventory-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div className="inventory-heading"><span className="inventory-icon"><Package size={22}/></span><div><h1>إدارة المخزن</h1><p>متابعة أرصدة الخامات والطلبيات وحركات المخزون</p></div></div>
      <div className="inventory-header-actions"><button className="inventory-secondary" onClick={() => void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button><button className="inventory-primary" onClick={() => { resetItemForm(); setItemEditor(true) }}><Plus size={16}/> إضافة صنف</button></div>
    </header>

    {error && <div className="inventory-alert error inventory-no-print">{error}<button onClick={() => setError('')}><X size={14}/></button></div>}
    {notice && <div className="inventory-alert success inventory-no-print">{notice}<button onClick={() => setNotice('')}><X size={14}/></button></div>}

    <section className="inventory-stats inventory-no-print">
      <div><small>إجمالي أصناف المخزن</small><b>{items.length}</b><Package size={19}/></div>
      <div><small>أصناف وصلت لحد التنبيه</small><b>{lowStockCount}</b><ClipboardList size={19}/></div>
      <div><small>الطلبيات المسجلة</small><b>{orders.length}</b><ClipboardList size={19}/></div>
      <div><small>قيمة الطلبيات المستلمة</small><b>{money(totalValue)} ج.م</b><CheckCircle2 size={19}/></div>
    </section>

    <nav className="inventory-tabs inventory-no-print">
      <button className={tab === 'stock' ? 'active' : ''} onClick={() => setTab('stock')}><Package size={16}/> أصناف المخزن</button>
      <button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}><ClipboardList size={16}/> الطلبيات</button>
    </nav>

    {tab === 'stock' ? <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>أصناف المخزن</h2><p>الرصيد الحالي محسوب من جميع حركات المخزن المسجلة.</p></div><div className="inventory-toolbar"><label className="inventory-search"><Search size={15}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف..."/></label><button className="inventory-secondary" onClick={() => setPrintMode('stock')}><Printer size={15}/> طباعة الكشف</button></div></div>
      {itemEditor && <div className="inventory-form">
        <div className="inventory-form-title"><b>{editingItem ? 'تعديل صنف مخزني' : 'إضافة صنف جديد للمخزن'}</b><button onClick={resetItemForm}><X size={16}/></button></div>
        {newUnitOpen && <div className="inventory-new-unit"><input value={newUnitName} onChange={e => setNewUnitName(e.target.value)} placeholder="اكتب اسم وحدة القياس الجديدة" onKeyDown={e => { if (e.key === 'Enter') void saveNewUnit() }}/><button className="inventory-primary" disabled={busy || !newUnitName.trim()} onClick={() => void saveNewUnit()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الوحدة'}</button><button className="inventory-secondary" onClick={() => setNewUnitOpen(false)}>إلغاء</button></div>}
        <div className="inventory-form-grid">
          <label>اسم الصنف<input value={itemName} onChange={e => setItemName(e.target.value)} placeholder="مثال: جبنة موتزاريلا"/></label>
          <label>وحدة القياس<div className="inventory-unit-select"><select value={itemUnit} onChange={e => setItemUnit(e.target.value)}><option value="">اختر وحدة القياس</option>{units.map(unit => <option key={unit.id} value={unit.name}>{unit.name}</option>)}{itemUnit && !units.some(unit => unit.name === itemUnit) && <option value={itemUnit}>{itemUnit}</option>}</select><button type="button" onClick={() => { setNewUnitOpen(value => !value); setNewUnitName('') }}><Plus size={14}/> وحدة جديدة</button></div></label>
          <label>حد التنبيه<input type="number" min="0" step="0.001" value={itemReorder} onChange={e => setItemReorder(e.target.value)}/></label>
          {!editingItem && <label>الرصيد الافتتاحي<input type="number" min="0" step="0.001" value={openingQuantity} onChange={e => setOpeningQuantity(e.target.value)}/></label>}
          <label className="wide">ملاحظات<input value={itemNotes} onChange={e => setItemNotes(e.target.value)} placeholder="اختياري"/></label>
        </div>
        <div className="inventory-form-actions"><button className="inventory-secondary" onClick={resetItemForm}>إلغاء</button><button className="inventory-primary" disabled={busy} onClick={() => void saveItem()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الصنف'}</button></div>
      </div>}
      <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>اسم الصنف</th><th>الرصيد الحالي</th><th>الوحدة</th><th>حد التنبيه</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
        {filteredItems.map(item => <tr key={item.id}><td><b>{item.name}</b>{item.notes && <small>{item.notes}</small>}</td><td><strong className={item.quantity <= Number(item.reorder_level) ? 'low' : ''}>{item.quantity.toLocaleString('en-US', { maximumFractionDigits: 3 })}</strong></td><td>{item.base_unit}</td><td>{Number(item.reorder_level).toLocaleString('en-US')}</td><td><span className={'inventory-status ' + (item.is_active ? 'on' : 'off')}>{item.is_active ? 'نشط' : 'متوقف'}</span></td><td><button title="تعديل" onClick={() => openEditItem(item)}><Pencil size={15}/></button><button title={item.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggleItem(item)}><Power size={15}/></button></td></tr>)}
        {!filteredItems.length && <tr><td colSpan={6} className="inventory-empty">{busy ? 'جارٍ تحميل المخزن...' : 'لا توجد أصناف مخزنية. ابدأ بإضافة أول صنف.'}</td></tr>}
      </tbody></table></div>
    </section> : <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head"><div><h2>طلبيات التوريد</h2><p>سجل طلبية المورد، وبعد الاستلام أضف الكميات تلقائياً لرصيد المخزن.</p></div><button className="inventory-primary" onClick={() => { resetOrder(); setOrderEditor(true) }}><Plus size={16}/> إضافة طلبية</button></div>
      {orderEditor && <div className="inventory-form">
        <div className="inventory-form-title"><b>طلبية توريد جديدة</b><button onClick={resetOrder}><X size={16}/></button></div>
        <div className="inventory-form-grid">
          <label>اسم المورد<input value={supplierName} onChange={e => setSupplierName(e.target.value)} placeholder="اسم المورد"/></label>
          <label>رقم الهاتف<input value={supplierPhone} onChange={e => setSupplierPhone(e.target.value)} placeholder="رقم المورد"/></label>
          <label>تاريخ الطلبية<input type="date" value={orderDate} onChange={e => setOrderDate(e.target.value)}/></label>
          <label className="wide">ملاحظات<input value={orderNotes} onChange={e => setOrderNotes(e.target.value)} placeholder="ملاحظات الطلبية"/></label>
        </div>
        <div className="inventory-lines-head"><b>أصناف الطلبية</b><button onClick={() => setOrderLines(rows => [...rows, emptyLine()])}><Plus size={14}/> إضافة صنف</button></div>
        {orderLines.map((line, index) => <div className="inventory-order-line" key={index}>
          <label>الصنف<select value={line.inventory_item_id} onChange={e => setOrderLines(rows => rows.map((r, i) => i === index ? { ...r, inventory_item_id: e.target.value } : r))}><option value="">اختر صنف المخزن</option>{items.filter(i => i.is_active).map(i => <option key={i.id} value={i.id}>{i.name} ({i.base_unit})</option>)}</select></label>
          <label>الكمية<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={e => setOrderLines(rows => rows.map((r, i) => i === index ? { ...r, quantity: e.target.value } : r))}/></label>
          <label>سعر الوحدة<input type="number" min="0" step="0.01" value={line.unit_cost} onChange={e => setOrderLines(rows => rows.map((r, i) => i === index ? { ...r, unit_cost: e.target.value } : r))}/></label>
          <b className="inventory-line-total">{money(Number(line.quantity) * Number(line.unit_cost))} ج.م</b>
          <button className="inventory-remove-line" disabled={orderLines.length === 1} onClick={() => setOrderLines(rows => rows.filter((_, i) => i !== index))}><Trash2 size={15}/></button>
        </div>)}
        <div className="inventory-order-total">إجمالي الطلبية <b>{money(orderLines.reduce((sum, l) => sum + Number(l.quantity || 0) * Number(l.unit_cost || 0), 0))} ج.م</b></div>
        <div className="inventory-form-actions"><button className="inventory-secondary" onClick={resetOrder}>إلغاء</button><button className="inventory-primary" disabled={busy} onClick={() => void saveOrder()}>{busy ? 'جارٍ الحفظ...' : 'حفظ الطلبية'}</button></div>
      </div>}
      <div className="inventory-orders-list">
        {orders.map(order => <article className="inventory-order-card" key={order.id}>
          <div className="inventory-order-card-head"><div><b>{order.supplier_name}</b><small>تاريخ الطلبية: {order.order_date} · {order.purchase_order_items.length} أصناف</small></div><span className={'inventory-status ' + (order.status === 'received' ? 'on' : order.status === 'cancelled' ? 'off' : 'pending')}>{order.status === 'received' ? 'تم الاستلام' : order.status === 'cancelled' ? 'ملغاة' : 'مسودة'}</span></div>
          <div className="inventory-order-card-foot"><b>{money(orderTotal(order))} ج.م</b><div><button className="inventory-secondary" onClick={() => { setPrintOrder(order); setPrintMode('order') }}><Printer size={14}/> طباعة</button>{order.status === 'draft' && <><button className="inventory-primary" disabled={busy} onClick={() => void receiveOrder(order)}><CheckCircle2 size={14}/> استلام وإضافة للمخزن</button><button className="inventory-danger" onClick={() => void cancelOrder(order)}>إلغاء</button></>}</div></div>
        </article>)}
        {!orders.length && <div className="inventory-empty">لا توجد طلبيات مسجلة حتى الآن.</div>}
      </div>
    </section>}

    <div className="inventory-print-area">
      {printMode === 'stock' && <><h1>كشف أصناف المخزن</h1><p>EG SOFT · {new Date().toLocaleDateString('ar-EG')}</p><table className="inventory-table"><thead><tr><th>الصنف</th><th>الرصيد</th><th>الوحدة</th><th>حد التنبيه</th></tr></thead><tbody>{items.map(i => <tr key={i.id}><td>{i.name}</td><td>{i.quantity}</td><td>{i.base_unit}</td><td>{i.reorder_level}</td></tr>)}</tbody></table></>}
      {printMode === 'order' && printOrder && <><h1>طلبية توريد</h1><p>EG SOFT</p><p>المورد: {printOrder.supplier_name} · الهاتف: {printOrder.supplier_phone || '—'}</p><p>التاريخ: {printOrder.order_date}</p><table className="inventory-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>الوحدة</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead><tbody>{printOrder.purchase_order_items.map(l => <tr key={l.id}><td>{l.inventory_items?.name || '—'}</td><td>{l.quantity}</td><td>{l.inventory_items?.base_unit || '—'}</td><td>{money(l.unit_cost)}</td><td>{money(l.quantity * l.unit_cost)}</td></tr>)}</tbody></table><h3>الإجمالي: {money(orderTotal(printOrder))} ج.م</h3>{printOrder.notes && <p>ملاحظات: {printOrder.notes}</p>}</>}
    </div>
  </div>
}
