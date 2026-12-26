import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from './supabase'

// كل الأصناف والأوردرات بتتحرك من هنا: نفس قواعد الحذف والنقل والإلغاء في الصالة والتيك أواي والدليفري.

export type ActionLine = {
  id: string; product_name: string; variant_name?: string | null; quantity: number; unit_price: number
  service_rate?: number | null; tax_rate?: number | null; kds_status?: string | null
  product_id?: string | null; variant_id?: string | null; printer_id?: string | null; notes?: string | null
}
export type QueuedLine = { line: ActionLine; quantity: number; prepared: boolean }
export type Destination = { id: string; label: string }

const money = (value: number) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export async function recalcOrderTotals(orderId: string): Promise<string | null> {
  if (!supabase) return 'قاعدة البيانات غير متصلة'
  const items = await supabase.from('order_items').select('line_total,service_amount,tax_amount').eq('order_id', orderId)
  if (items.error) return items.error.message
  const order = await supabase.from('orders').select('delivery_fee,wifi_amount,discount').eq('id', orderId).single()
  if (order.error) return order.error.message
  const subtotal = Number((items.data || []).reduce((sum, row) => sum + Number(row.line_total), 0).toFixed(2))
  const service = Number((items.data || []).reduce((sum, row) => sum + Number(row.service_amount || 0), 0).toFixed(2))
  const tax = Number((items.data || []).reduce((sum, row) => sum + Number(row.tax_amount || 0), 0).toFixed(2))
  const gross = Number((subtotal + Number(order.data.delivery_fee || 0) + Number(order.data.wifi_amount || 0) + service + tax).toFixed(2))
  const discount = Math.min(Number(order.data.discount || 0), gross)
  const total = Number((gross - discount).toFixed(2))
  const update = await supabase.from('orders').update({ subtotal, service_amount: service, tax_amount: tax, discount, total, status: subtotal === 0 ? 'cancelled' : undefined, updated_at: new Date().toISOString() }).eq('id', orderId)
  return update.error ? update.error.message : null
}

export async function deleteOrderLines(orderId: string, rows: QueuedLine[]): Promise<string | null> {
  if (!supabase) return 'قاعدة البيانات غير متصلة'
  for (const row of rows) {
    const remaining = Number((row.line.quantity - row.quantity).toFixed(3))
    const result = remaining === 0
      ? await supabase.from('order_items').delete().eq('id', row.line.id)
      : await supabase.from('order_items').update({
          quantity: remaining,
          line_total: Number((remaining * row.line.unit_price).toFixed(2)),
          service_amount: Number((remaining * row.line.unit_price * Number(row.line.service_rate || 0) / 100).toFixed(2)),
          tax_amount: Number((remaining * row.line.unit_price * Number(row.line.tax_rate || 0) / 100).toFixed(2))
        }).eq('id', row.line.id)
    if (result.error) return result.error.message
    // الصنف اللي اتحضر خاماته اتخصمت وقت التحضير، فمش بنرجعها للمخزن تاني.
    if (row.prepared) continue
    const released = await supabase.rpc('release_order_item_stock', { p_order_item_id: row.line.id, p_removed_qty: row.quantity, p_original_qty: row.line.quantity })
    if (released.error) return 'اتحذف الصنف لكن تعذر إرجاع خاماته للمخزن: ' + released.error.message + ' — راجع رصيد الخامات يدويًا.'
  }
  return recalcOrderTotals(orderId)
}

export async function cancelOrderNow(orderId: string, prepared: boolean, reason: string): Promise<string | null> {
  if (!supabase) return 'قاعدة البيانات غير متصلة'
  if (!prepared) {
    const lines = await supabase.from('order_items').select('id,quantity').eq('order_id', orderId)
    if (lines.error) return 'تعذر قراءة أصناف الأوردر: ' + lines.error.message
    for (const line of lines.data || []) {
      const quantity = Number(line.quantity || 0)
      if (quantity <= 0) continue
      const released = await supabase.rpc('release_order_item_stock', { p_order_item_id: line.id, p_removed_qty: quantity, p_original_qty: quantity })
      if (released.error) return 'تعذر إرجاع خامات الأصناف للمخزن: ' + released.error.message + ' — الأوردر لسه مفتوح، راجع الخامات وجرب تاني.'
    }
  }
  const result = await supabase.from('orders').update({ status: 'cancelled', cancel_review_status: null, cancel_requested_at: null, cancel_reason: reason.trim() || null, updated_at: new Date().toISOString() }).eq('id', orderId)
  return result.error ? result.error.message : null
}

export async function transferOrderLines(sourceOrderId: string, destinationOrderId: string, rows: QueuedLine[]): Promise<string | null> {
  if (!supabase) return 'قاعدة البيانات غير متصلة'
  for (const row of rows) {
    const lineTotal = Number((row.quantity * row.line.unit_price).toFixed(2))
    const inserted = await supabase.from('order_items').insert({
      order_id: destinationOrderId,
      product_id: row.line.product_id || null, variant_id: row.line.variant_id || null,
      product_name: row.line.product_name, variant_name: row.line.variant_name || null,
      quantity: row.quantity, unit_price: row.line.unit_price, line_total: lineTotal,
      service_rate: Number(row.line.service_rate || 0), service_amount: Number((lineTotal * Number(row.line.service_rate || 0) / 100).toFixed(2)),
      tax_rate: Number(row.line.tax_rate || 0), tax_amount: Number((lineTotal * Number(row.line.tax_rate || 0) / 100).toFixed(2)),
      printer_id: row.line.printer_id || null, notes: row.line.notes || null,
      // الصنف المنقول مقصود إنه ميرجعش لشاشة المطبخ تاني: القسم استلمه مرة واحدة من الأوردر الأصلي،
      // ولو ظهر على الأوردر الجديد هيتعمل مرتين. بننقل حالة التجهيز زي ما هي وبنسيبه من غير بارتشن.
      kds_status: row.line.kds_status || 'pending'
    })
    if (inserted.error) return inserted.error.message
    const remaining = Number((row.line.quantity - row.quantity).toFixed(3))
    const sourceChange = remaining === 0
      ? await supabase.from('order_items').delete().eq('id', row.line.id)
      : await supabase.from('order_items').update({
          quantity: remaining,
          line_total: Number((remaining * row.line.unit_price).toFixed(2)),
          service_amount: Number((remaining * row.line.unit_price * Number(row.line.service_rate || 0) / 100).toFixed(2)),
          tax_amount: Number((remaining * row.line.unit_price * Number(row.line.tax_rate || 0) / 100).toFixed(2))
        }).eq('id', row.line.id)
    if (sourceChange.error) return sourceChange.error.message
  }
  const sourceError = await recalcOrderTotals(sourceOrderId)
  if (sourceError) return sourceError
  return recalcOrderTotals(destinationOrderId)
}

type LinesDialogProps = {
  mode: 'transfer' | 'delete'
  invoiceLabel: string
  items: ActionLine[]
  destinations?: Destination[]
  busy: boolean
  error?: string
  onClose: () => void
  onConfirm: (rows: QueuedLine[], destinationId: string) => void
}

export function OrderLinesDialog({ mode, invoiceLabel, items, destinations = [], busy, error, onClose, onConfirm }: LinesDialogProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [queued, setQueued] = useState<QueuedLine[]>([])
  const [destinationId, setDestinationId] = useState('')
  const [localError, setLocalError] = useState('')
  const isDelete = mode === 'delete'

  const queue = (line: ActionLine) => {
    const quantity = Number(quantities[line.id] || 0)
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > line.quantity) { setLocalError('الكمية غير صحيحة أو أكبر من كمية الصنف'); return }
    setQueued(old => [...old.filter(row => row.line.id !== line.id), { line, quantity, prepared: false }])
    setQuantities(old => ({ ...old, [line.id]: '' }))
    setLocalError('')
  }

  const submit = () => {
    if (!queued.length) { setLocalError(isDelete ? 'اختار الأصناف والكميات اللي عايز تحذفها الأول.' : 'اختار الأصناف والكميات اللي عايز تنقلها الأول.'); return }
    if (!isDelete && !destinationId) { setLocalError('اختار الأوردر اللي هتنقل إليه الأصناف.'); return }
    setLocalError('')
    onConfirm(queued, destinationId)
  }

  return <div className="pos-dialog-backdrop" role="presentation">
    <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true">
      <h2>{isDelete ? 'حذف أصناف من الأوردر' : 'نقل أصناف من الأوردر'}</h2>
      <p className="payment-dialog-invoice">{invoiceLabel}</p>
      <div className="item-action-columns">
        <div className="item-action-list"><b>أصناف الأوردر والكميات</b>
          {items.filter(line => !queued.some(row => row.line.id === line.id)).map(line => <div className="item-action-line" key={line.id}>
            <div><strong>{line.variant_name ? line.product_name + ' - ' + line.variant_name : line.product_name}</strong><small>{isDelete ? 'الكمية المتاحة للحذف' : 'الكمية المتاحة للنقل'}: {line.quantity} · السعر: {money(line.unit_price)}</small></div>
            <input type="number" min="0" max={line.quantity} step="1" value={quantities[line.id] || ''} onChange={e => setQuantities(old => ({ ...old, [line.id]: e.target.value }))} placeholder="الكمية" disabled={busy}/>
            <button onClick={() => queue(line)} disabled={busy}><Plus size={12}/> إضافة</button>
          </div>)}
          {!items.length && <small>مفيش أصناف متاحة في الأوردر ده.</small>}
        </div>
        <div className="item-action-list"><b>الأصناف المحددة {isDelete ? 'للحذف' : 'للنقل'}</b>
          {queued.map(row => <div className="queued-item-line" key={row.line.id}>
            {isDelete && <label className="queued-item-prepared" title="لو الصنف اتحضر في المطبخ خلاص، خاماته متترجعش للمخزن"><input type="checkbox" checked={row.prepared} disabled={busy} onChange={e => setQueued(old => old.map(x => x.line.id === row.line.id ? { ...x, prepared: e.target.checked } : x))}/> اتحضر</label>}
            <span>{(row.line.variant_name ? row.line.product_name + ' - ' + row.line.variant_name : row.line.product_name)} × {row.quantity}</span>
            <button onClick={() => setQueued(old => old.filter(x => x.line.id !== row.line.id))} disabled={busy}>إزالة</button>
          </div>)}
          {!queued.length && <small>لم يتم اختيار أصناف بعد</small>}
        </div>
      </div>
      {isDelete && <small className="item-action-hint">اللي عليه علامة «اتحضر» خاماته متترجعش للمخزن لأنه اتعمل خلاص، واللي من غير علامة كميته ترجع للمخزن.</small>}
      {!isDelete && <label className="item-action-destination">الأوردر اللي هتنقل إليه<select value={destinationId} onChange={e => setDestinationId(e.target.value)} disabled={busy}><option value="">اختار الأوردر</option>{destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.label}</option>)}</select></label>}
      {(localError || error) && <p className="dining-pos-error">{localError || error}</p>}
      <div className="pos-dialog-actions">
        <button onClick={onClose} disabled={busy}>إلغاء</button>
        <button className="primary-btn" onClick={submit} disabled={busy}>{busy ? 'جارٍ التنفيذ...' : isDelete ? 'حذف المحدد' : 'نقل المحدد'}</button>
      </div>
    </section>
  </div>
}

type CancelDialogProps = { invoiceLabel: string; busy: boolean; error?: string; onClose: () => void; onConfirm: (prepared: boolean, reason: string) => void }

export function CancelOrderDialog({ invoiceLabel, busy, error, onClose, onConfirm }: CancelDialogProps) {
  const [prepared, setPrepared] = useState(false)
  const [reason, setReason] = useState('')
  return <div className="pos-dialog-backdrop" role="presentation">
    <section className="pos-action-dialog item-action-dialog" role="dialog" aria-modal="true">
      <h2>إلغاء الأوردر</h2>
      <p className="payment-dialog-invoice">{invoiceLabel}</p>
      <label className="cancel-prepared-field"><input type="checkbox" checked={prepared} disabled={busy} onChange={e => setPrepared(e.target.checked)}/> الأصناف اتحضرت في المطبخ</label>
      <p className="cancel-review-help">{prepared ? 'الأوردر هيتلغي، وخامات الأصناف هتفضل متخصومة من المخزن لأنها اتعملت خلاص.' : 'الأوردر هيتلغي، وكل خامات الأصناف هترجع للمخزن.'}</p>
      <label className="cancel-reason-field">سبب الإلغاء (اختياري)<input type="text" autoFocus value={reason} disabled={busy} onChange={e => setReason(e.target.value)} placeholder="اكتب سبب الإلغاء"/></label>
      {error && <p className="dining-pos-error">{error}</p>}
      <div className="pos-dialog-actions">
        <button onClick={onClose} disabled={busy}>رجوع</button>
        <button className="primary-btn" onClick={() => onConfirm(prepared, reason)} disabled={busy}>{busy ? 'جارٍ الإلغاء...' : 'تأكيد إلغاء الأوردر'}</button>
      </div>
    </section>
  </div>
}
