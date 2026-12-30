import { useCallback, useEffect, useMemo, useState } from 'react'
import { Package, Plus, Trash2, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput } from '../lib/numbers'
import { askConfirm } from '../lib/dialogs'

// المشتريات: اللي بيتدفع فيه فلوس من بره المحل.
//   • خامة: بتتحرك في المخزن (صنف + كمية + سعر الوحدة)، والمبلغ بيتجمع من السطور.
//   • غير خامة: مصروف بس (كهرباء، مواسير، جبنة اشتريتها من محل)، مفيش أي حركة مخزن.
// «مدفوع من الدرج» بيتخصم من المتوقع في الدرج آخر اليوم.
// طلبيات التوريد اللي بتيجي من مخزن المحل من غير فلوس مكانها تاب «الطلبيات»، مش هنا.

type Item = { id: string; name: string; base_unit: string }
type Kind = 'raw' | 'other'
type Line = { inventory_item_id: string; quantity: string; unit_cost: string; new_name: string; new_unit: string }
// صنف مش موجود في المخزن: بيتضاف من هنا على طول، والمشترى بيدخّل كميته للمخزن.
const NEW_ITEM = '__new__'
type PurchaseRow = {
  id: string
  purchase_date: string
  kind: Kind
  description: string | null
  supplier: string | null
  amount: number
  paid_from_drawer: boolean
  notes: string | null
  created_at: string
  purchase_lines?: { quantity: number; unit_cost: number; inventory_items?: { name: string; base_unit: string } | null }[]
}

type Props = {
  restaurantId: string
  branchId: string
  businessDayId: string
  // تاريخ المشترى من يوم التشغيل نفسه، مش تاريخ يختاره المستخدم.
  businessDate: string
  items: Item[]
  canOpen: (permission: string) => boolean
  onSaved: () => void | Promise<void>
}

const emptyLine = (): Line => ({ inventory_item_id: '', quantity: '1', unit_cost: '', new_name: '', new_unit: 'كيلو' })
// تاريخ المشترى بييجي من يوم التشغيل المفتوح، ومفيش تاريخ يختاره حد.
const money = (value: number) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function PurchasesPanel({ restaurantId, branchId, businessDayId, businessDate, items, canOpen, onSaved }: Props) {
  const [rows, setRows] = useState<PurchaseRow[]>([])
  const [kind, setKind] = useState<Kind>('other')
  const [description, setDescription] = useState('')
  const [supplier, setSupplier] = useState('')
  const [amount, setAmount] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([emptyLine()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const canWrite = canOpen('inventory.purchases.create') || canOpen('inventory.purchases.manage')

  const load = useCallback(async () => {
    if (!supabase || !restaurantId) { setRows([]); return }
    const result = await supabase
      .from('purchases')
      .select('id,purchase_date,kind,description,supplier,amount,paid_from_drawer,notes,created_at,purchase_lines(quantity,unit_cost,inventory_items(name,base_unit))')
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (result.error) { setError(describeDbError(result.error, 'تعذر تحميل المشتريات')); setRows([]); return }
    setRows(((result.data || []) as unknown) as PurchaseRow[])
  }, [restaurantId])

  useEffect(() => { void load() }, [load])

  const lineTotal = useMemo(
    () => lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unit_cost || 0), 0),
    [lines]
  )
  const dayTotal = useMemo(
    () => rows.filter(row => row.purchase_date === businessDate).reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [rows, businessDate]
  )
  const dayCashOut = useMemo(
    () => rows.filter(row => row.purchase_date === businessDate && row.paid_from_drawer).reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [rows, businessDate]
  )

  const reset = () => {
    setKind('other'); setDescription(''); setSupplier(''); setAmount(''); 
    setNotes(''); setLines([emptyLine()]); setError('')
  }

  const save = async () => {
    if (!supabase || busy || !restaurantId) return
    setError(''); setNotice('')
    if (kind === 'other' && !(Number(amount) > 0)) { setError('اكتب مبلغ المشترى.'); return }
    if (kind === 'other' && !description.trim()) { setError('اكتب البيان: كهرباء، مواسير، جبنة…'); return }
    if (kind === 'raw') {
      const clean = lines.filter(line => (line.inventory_item_id || line.new_name.trim()) && Number(line.quantity) > 0)
      if (!clean.length) { setError('اختار صنف وكمية صحيحة لكل سطر.'); return }
      if (clean.length !== lines.length) { setError('فيه سطر فاضي: اختار الصنف والكمية أو احذف السطر.'); return }
      const missingName = lines.find(line => line.inventory_item_id === NEW_ITEM && !line.new_name.trim())
      if (missingName) { setError('اكتب اسم الصنف الجديد اللي هيتضاف للمخزن.'); return }
    }
    if (!businessDate || !businessDayId) { setError('مفيش يوم تشغيل مفتوح. افتح يوم تشغيل الأول والمشترى هيتسجل عليه.'); return }
    setBusy(true)
    // الأصناف الجديدة بتتضاف للمخزن الأول، وبعدها السطر بيشيل معرّفها عشان الكمية تدخل المخزن.
    const createdIds = new Map<Line, string>()
    if (kind === 'raw') {
      for (const line of lines.filter(row => row.inventory_item_id === NEW_ITEM)) {
        const created = await supabase.from('inventory_items')
          .insert({ restaurant_id: restaurantId, name: line.new_name.trim(), base_unit: line.new_unit.trim() || 'كيلو', is_active: true })
          .select('id').single()
        if (created.error) { setBusy(false); setError(describeDbError(created.error, 'تعذر إضافة الصنف الجديد للمخزن')); return }
        createdIds.set(line, String((created.data as { id: string }).id))
      }
    }
    const resolved = lines.map(line => line.inventory_item_id === NEW_ITEM ? { ...line, inventory_item_id: createdIds.get(line) || '' } : line)
    const payload = kind === 'raw'
      ? resolved.map(line => ({ inventory_item_id: line.inventory_item_id, quantity: Number(line.quantity), unit_cost: Number(line.unit_cost || 0) }))
      : []
    const result = await supabase.rpc('record_purchase', {
      p_restaurant_id: restaurantId,
      p_purchase_date: businessDate,
      p_kind: kind,
      p_description: description.trim() || null,
      p_supplier: supplier.trim() || null,
      p_amount: kind === 'other' ? Number(amount || 0) : 0,
      p_paid_from_drawer: true,
      p_notes: notes.trim() || null,
      p_lines: payload,
      p_branch_id: branchId || null,
      p_business_day_id: businessDayId || null
    })
    setBusy(false)
    if (result.error) { setError(describeDbError(result.error, 'تعذر تسجيل المشترى')); return }
    setNotice(kind === 'raw' ? 'تم تسجيل المشترى وإضافته لرصيد المخزن.' : 'تم تسجيل المشترى كمصروف.')
    reset()
    await load()
    await onSaved()
  }

  const remove = async (row: PurchaseRow) => {
    if (!supabase) return
    if (!await askConfirm('حذف المشترى ده؟ لو كان خامة، كميته هتتشال من المخزن كمان.', { tone: 'danger', confirmLabel: 'احذف المشترى' })) return
    setBusy(true); setError('')
    if (row.kind === 'raw') {
      const linesResult = await supabase.from('purchase_lines').select('inventory_item_id,quantity').eq('purchase_id', row.id)
      for (const line of (linesResult.data || []) as { inventory_item_id: string; quantity: number }[]) {
        await supabase.from('stock_movements').insert({
          inventory_item_id: line.inventory_item_id,
          movement_type: 'adjustment',
          quantity_delta: -Number(line.quantity || 0),
          reference_type: 'purchase_delete',
          reference_id: row.id,
          notes: 'حذف مشترى خامة - ' + row.purchase_date
        })
      }
    }
    const deleted = await supabase.from('purchases').delete().eq('id', row.id)
    setBusy(false)
    if (deleted.error) { setError(describeDbError(deleted.error, 'تعذر حذف المشترى')); return }
    setNotice('تم حذف المشترى.')
    await load(); await onSaved()
  }

  return (
    <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head">
        <div>
          <h2>المشتريات</h2>
          <p>اللي بيتدفع فيه فلوس من بره المحل. الخامة بتدخل المخزن، وغير الخامة مصروف بس. اللي بيتدفع من الدرج بيتخصم من متوقعه آخر اليوم.</p>
        </div>
        <button className="inventory-primary" disabled={!canWrite} onClick={() => { reset() }}><Plus size={16}/> تسجيل مشترى</button>
      </div>

      {error && <p className="inventory-alert error">{error}</p>}
      {notice && <p className="inventory-alert ok">{notice}</p>}

      <div className="inventory-form">
        <div className="inventory-form-title"><b>تسجيل مشترى جديد</b></div>
        <div className="inventory-form-grid">
          <label className="wide">نوع المشترى
            <div className="inventory-unit-select">
              <select value={kind} onChange={event => { setKind(event.target.value as Kind); setError('') }}>
                <option value="other">غير خامة (مصروف بس، مش بتتحرك في المخزن)</option>
                <option value="raw">خامة (الكمية بتتحرك في المخزن)</option>
              </select>
            </div>
          </label>
          <label className="wide">البيان
            <input value={description} onChange={event => setDescription(event.target.value)} placeholder="مثال: كهرباء، مواسير، جبنة" />
          </label>
          <label>المورد (اختياري)<input value={supplier} onChange={event => setSupplier(event.target.value)} placeholder="اسم المحل أو الجهة" /></label>
          <span className="inventory-fixed-date">تاريخ المشترى: يوم التشغيل {businessDate || '—'}</span>
          {kind === 'other'
            ? <label>المبلغ<input type="text" inputMode="decimal" value={amount} onChange={event => setAmount(normalizeAmountInput(event.target.value))} placeholder="0.00" /></label>
            : null}
          <label className="wide">ملاحظات<input value={notes} onChange={event => setNotes(event.target.value)} placeholder="ملاحظات (اختياري)" /></label>
        </div>

        {kind === 'raw' && <>
          <div className="inventory-lines-head"><b>أصناف المشترى</b><button onClick={() => setLines(current => [...current, emptyLine()])}><Plus size={14}/> إضافة صنف</button></div>
          {lines.map((line, index) => (
            <div className="inventory-order-line" key={index}>
              <label>الصنف
                <select value={line.inventory_item_id} onChange={event => setLines(current => current.map((row, position) => position === index ? { ...row, inventory_item_id: event.target.value } : row))}>
                  <option value="">اختر صنف المخزن</option>
                  {items.filter(item => item.name).map(item => <option key={item.id} value={item.id}>{item.name} — {item.base_unit}</option>)}
                  <option value={NEW_ITEM}>+ صنف جديد في المخزن</option>
                </select>
              </label>
              {line.inventory_item_id === NEW_ITEM && <>
                <label>اسم الصنف الجديد<input value={line.new_name} onChange={event => setLines(current => current.map((row, position) => position === index ? { ...row, new_name: event.target.value } : row))} placeholder="مثال: زيت ذرة" /></label>
                <label>الوحدة<input value={line.new_unit} onChange={event => setLines(current => current.map((row, position) => position === index ? { ...row, new_unit: event.target.value } : row))} placeholder="كيلو / لتر / علبة" /></label>
              </>}
              <label>الكمية<input type="text" inputMode="decimal" value={line.quantity} onChange={event => setLines(current => current.map((row, position) => position === index ? { ...row, quantity: normalizeAmountInput(event.target.value) } : row))} /></label>
              <label>سعر الوحدة<input type="text" inputMode="decimal" value={line.unit_cost} onChange={event => setLines(current => current.map((row, position) => position === index ? { ...row, unit_cost: normalizeAmountInput(event.target.value) } : row))} placeholder="0.00" /></label>
              <button className="inventory-remove-line" disabled={lines.length === 1} onClick={() => setLines(current => current.filter((_, position) => position !== index))}><Trash2 size={15}/></button>
            </div>
          ))}
          <p className="inventory-order-total"><Wallet size={15}/> إجمالي المشترى: {money(lineTotal)} ج.م</p>
        </>}

        <p className="inventory-note">كل المشتريات بتخرج من درج الكاشير، فبتتخصم كلها من المتوقع آخر اليوم.</p>

        <div className="inventory-form-actions">
          <button className="inventory-secondary" onClick={reset}>إلغاء</button>
          <button className="inventory-primary" disabled={busy || !canWrite} onClick={() => void save()}>{busy ? 'جارٍ الحفظ...' : 'تسجيل المشترى'}</button>
        </div>
      </div>

      <div className="inventory-purchases-today">
        <b>مشتريات يوم التشغيل {businessDate || '—'}: {money(dayTotal)} ج.م</b>
        <small>منها مدفوع من الدرج: {money(dayCashOut)} ج.م</small>
      </div>

      <div className="inventory-orders-list">
        {rows.filter(row => row.purchase_date === businessDate).map(row => (
          <article className="inventory-order-card" key={row.id}>
            <div className="inventory-order-card-head">
              <div>
                <b><Package size={15}/> {row.kind === 'raw' ? 'خامة' : 'غير خامة'}</b>
                <small>{row.description || '—'}{row.supplier ? ' · ' + row.supplier : ''}</small>
              </div>
              <b>{money(row.amount)} ج.م</b>
            </div>
            <div className="inventory-order-card-foot">
              <span>{row.paid_from_drawer ? 'مدفوع من الدرج' : 'مدفوع من بره الدرج'}</span>
              {(canOpen('inventory.purchases.cancel') || canOpen('inventory.purchases.manage')) && <button className="inventory-secondary" disabled={busy} onClick={() => void remove(row)}>حذف</button>}
            </div>
            {row.kind === 'raw' && (row.purchase_lines || []).length > 0 && (
              <table className="inventory-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th></tr></thead><tbody>
                {(row.purchase_lines || []).map((line, index) => (
                  <tr key={index}><td>{line.inventory_items?.name || 'صنف غير متاح'}</td><td>{Number(line.quantity).toLocaleString('en-US', { maximumFractionDigits: 3 })} {line.inventory_items?.base_unit || ''}</td><td>{money(line.unit_cost)}</td></tr>
                ))}
              </tbody></table>
            )}
          </article>
        ))}
        {!rows.filter(row => row.purchase_date === businessDate).length && <div className="inventory-empty">لا توجد مشتريات مسجلة في اليوم ده.</div>}
      </div>
    </section>
  )
}
