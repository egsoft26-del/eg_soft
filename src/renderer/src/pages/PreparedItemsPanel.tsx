import { useMemo, useState } from 'react'
import { formatDateTimeValue } from '../lib/businessDay'
import { ChefHat, Plus, Pencil, Trash2, X, Play, CheckCircle2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeAmountInput } from '../lib/numbers'
import { formatQuantity, previewBatch, describeRecipe, type RecipeLine, type StockItem } from '../lib/preparedItems'
import { askConfirm } from '../lib/dialogs'

// الأصناف المحضّرة: صنف ليه وصفة (خامات داخلة وكمية ناتجة)، ولما تتحضّر دفعة
// الخامات بتتخصم من المخزن والناتج بيتضاف لرصيده، فيبقى ليه رصيد لوحده.
type Item = StockItem & { is_active: boolean }
type Recipe = { id: string; inventory_item_id: string; output_quantity: number; notes: string | null; is_active: boolean }
type RecipeLineRow = { id: string; recipe_id: string; inventory_item_id: string; quantity: number; unit: string; sort_order: number }
type Batch = { id: string; inventory_item_id: string; output_quantity: number; notes: string | null; created_at: string }
type Movement = { id: string; inventory_item_id: string; movement_type: string; quantity_delta: number; reference_type: string | null; reference_id: string | null; notes: string | null; created_at: string }
type Props = {
  items: Item[]
  recipes: Recipe[]
  lines: RecipeLineRow[]
  batches: Batch[]
  movements: Movement[]
  canOpen: (permission: string) => boolean
  busy: boolean
  reload: () => Promise<void>
}

const emptyLine = (): { inventory_item_id: string; quantity: string; unit: string } => ({ inventory_item_id: '', quantity: '', unit: '' })

export default function PreparedItemsPanel({ items, recipes, lines, batches, movements, canOpen, busy, reload }: Props) {
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [outputItemId, setOutputItemId] = useState('')
  const [outputQuantity, setOutputQuantity] = useState('')
  const [recipeNotes, setRecipeNotes] = useState('')
  const [formLines, setFormLines] = useState([emptyLine()])
  const [prepItemId, setPrepItemId] = useState<string | null>(null)
  const [prepBatches, setPrepBatches] = useState('1')
  const [prepNotes, setPrepNotes] = useState('')
  const [openBatchId, setOpenBatchId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const canManage = canOpen('inventory.items.manage')
  const activeItems = useMemo(() => items.filter(item => item.is_active), [items])
  const itemById = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const preparedIds = useMemo(() => new Set(recipes.map(recipe => recipe.inventory_item_id)), [recipes])
  const recipeOf = (itemId: string) => recipes.find(recipe => recipe.inventory_item_id === itemId) || null
  const linesOf = (recipeId: string) => lines.filter(line => line.recipe_id === recipeId).sort((a, b) => a.sort_order - b.sort_order)
  const toRecipeLines = (rows: RecipeLineRow[]): RecipeLine[] => rows.map(row => ({ inventory_item_id: row.inventory_item_id, quantity: Number(row.quantity), unit: row.unit }))
  const lastBatchOf = (itemId: string) => batches.filter(batch => batch.inventory_item_id === itemId).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] || null

  const resetEditor = () => {
    setEditorOpen(false); setEditingId(null); setOutputItemId(''); setOutputQuantity(''); setRecipeNotes(''); setFormLines([emptyLine()])
  }

  const startEdit = (itemId: string) => {
    const recipe = recipeOf(itemId)
    setEditingId(itemId); setOutputItemId(itemId)
    setOutputQuantity(recipe ? String(recipe.output_quantity) : '')
    setRecipeNotes(recipe?.notes || '')
    const rows = recipe ? linesOf(recipe.id) : []
    setFormLines(rows.length
      ? rows.map(row => ({ inventory_item_id: row.inventory_item_id, quantity: String(row.quantity), unit: row.unit }))
      : [emptyLine()])
    setEditorOpen(true); setPrepItemId(null); setError(''); setNotice('')
  }

  const save = async () => {
    if (!supabase) return
    const outputItem = itemById.get(outputItemId)
    if (!outputItem) { setError('اختار الصنف اللي بيتحضّر من أصناف المخزن.'); return }
    const validLines = formLines.filter(line => line.inventory_item_id && line.quantity.trim())
    if (!validLines.length || validLines.length !== formLines.length) { setError('كل سطر لازم يكون فيه خامة وكمية.'); return }
    if (validLines.some(line => !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0)) { setError('كمية كل خامة لازم تكون أكبر من صفر.'); return }
    if (validLines.some(line => !line.unit.trim())) { setError('حدد وحدة القياس لكل خامة.'); return }
    if (!Number.isFinite(Number(outputQuantity)) || Number(outputQuantity) <= 0) { setError('اكتب كمية الناتج اللي بتطلع من الوصفة.'); return }
    if (new Set(validLines.map(line => line.inventory_item_id)).size !== validLines.length) { setError('الخامة مكررة في الوصفة؛ اجمع كميتها في سطر واحد.'); return }
    setSaving(true); setError(''); setNotice('')
    const result = await supabase.rpc('save_prepared_item_recipe', {
      p_inventory_item_id: outputItemId,
      p_output_quantity: Number(outputQuantity),
      p_lines: validLines.map(line => ({ inventory_item_id: line.inventory_item_id, quantity: Number(line.quantity), unit: line.unit.trim() })),
      p_notes: recipeNotes.trim() || null
    })
    if (result.error) setError('تعذر حفظ الوصفة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice('اتحفظت وصفة «' + outputItem.name + '»؛ الخامة بقت جاهزة للاستخدام في وصفات المنيو.'); resetEditor(); await reload() }
    setSaving(false)
  }

  const remove = async (itemId: string) => {
    const recipe = recipeOf(itemId)
    if (!supabase || !recipe) return
    const item = itemById.get(itemId)
    if (!await askConfirm('حذف وصفة «' + (item?.name || 'الصنف') + '»؟ رصيد الصنف وحركاته مش هيتغيروا.')) return
    setSaving(true); setError(''); setNotice('')
    const result = await supabase.from('prepared_item_recipes').delete().eq('id', recipe.id)
    if (result.error) setError('تعذر حذف الوصفة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice('اتحذفت الوصفة'); resetEditor(); await reload() }
    setSaving(false)
  }

  const prepare = async () => {
    if (!supabase || !prepItemId) return
    const item = itemById.get(prepItemId)
    const recipe = recipeOf(prepItemId)
    if (!item || !recipe) return
    const count = Number(prepBatches)
    if (!Number.isFinite(count) || count <= 0) { setError('عدد الدفعات لازم يكون أكبر من صفر.'); return }
    const preview = previewBatch({ output_quantity: Number(recipe.output_quantity) }, toRecipeLines(linesOf(recipe.id)), count, items)
    if (preview.problems.length) { setError(preview.problems.join(' — ')); return }
    const short = preview.inputs.filter(line => line.short)
    if (short.length) {
      setError('مش كفاية خامات للدفعة دي: ' + short.map(line => line.name + ' محتاج ' + formatQuantity(line.required) + ' ' + line.unit + ' والمتاح ' + formatQuantity(line.available)).join('، '))
      return
    }
    if (!await askConfirm('تحضير ' + formatQuantity(preview.outputQuantity) + ' ' + item.base_unit + ' من ' + item.name + '؟ هتتخصم الخامات من المخزن ويتضاف الناتج للرصيد.')) return
    setSaving(true); setError(''); setNotice('')
    const result = await supabase.rpc('prepare_inventory_batch', {
      p_inventory_item_id: prepItemId,
      p_batches: count,
      p_notes: prepNotes.trim() || null
    })
    if (result.error) setError('تعذر تحضير الدفعة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else {
      const answer = result.data as { ok?: boolean; needs_confirmation?: boolean; missing?: Array<{ name: string; required: number; available: number; unit: string }>; output_quantity?: number; inputs?: Array<{ name: string; quantity: number; unit: string }> } | null
      if (answer && answer.ok === false) {
        setError('مش كفاية خامات: ' + (answer.missing || []).map(line => line.name + ' محتاج ' + formatQuantity(line.required) + ' ' + line.unit + ' والمتاح ' + formatQuantity(line.available)).join('، '))
      } else {
        const produced = answer?.output_quantity ?? preview.outputQuantity
        const used = (answer?.inputs || []).map(line => line.name + ' ' + formatQuantity(line.quantity) + ' ' + line.unit).join('، ')
        setNotice('اتحضّرت دفعة ' + item.name + ': اتضاف ' + formatQuantity(produced) + ' ' + item.base_unit + ' للمخزن' + (used ? '، واتخصم ' + used : '') + '.')
        setPrepItemId(null); setPrepBatches('1'); setPrepNotes('')
        await reload()
      }
    }
    setSaving(false)
  }

  const preparedRows = useMemo(() => recipes
    .map(recipe => ({ recipe, item: itemById.get(recipe.inventory_item_id) || null }))
    .filter(row => !!row.item), [recipes, itemById])

  const preview = prepItemId && recipeOf(prepItemId)
    ? previewBatch({ output_quantity: Number(recipeOf(prepItemId)!.output_quantity) }, toRecipeLines(linesOf(recipeOf(prepItemId)!.id)), Number(prepBatches), items)
    : null
  const prepItem = prepItemId ? itemById.get(prepItemId) || null : null

  return <>
    <section className="inventory-panel inventory-no-print">
      <div className="inventory-panel-head">
        <div>
          <h2><ChefHat size={16}/> الأصناف المحضّرة</h2>
          <p>صنف بيتحضّر في المطبخ من خامات: عرّف مكوناته وكمية الناتج، ولما تحضّر دفعة الخامات بتتخصم من المخزن والناتج بيتضاف لرصيد الصنف.</p>
        </div>
        <div className="inventory-toolbar">
          <span className="inventory-status on">{preparedRows.length} صنف محضّر</span>
          <button className="inventory-primary" disabled={!canManage} onClick={() => { resetEditor(); setEditorOpen(true) }}><Plus size={15}/> وصفة صنف محضّر</button>
        </div>
      </div>

      {error && <div className="inventory-alert error">{error}</div>}
      {notice && <div className="inventory-alert success"><span>{notice}</span><button onClick={() => setNotice('')}><X size={14}/></button></div>}

      {editorOpen && <div className="inventory-form">
        <div className="inventory-form-title"><b>{editingId ? 'تعديل وصفة صنف محضّر' : 'وصفة صنف محضّر جديد'}</b><button onClick={resetEditor}><X size={16}/></button></div>
        <div className="inventory-form-grid">
          <label>الصنف اللي بيتحضّر
            <select value={outputItemId} onChange={event => { setOutputItemId(event.target.value); setOutputQuantity('') }} disabled={!!editingId}>
              <option value="">اختار صنف من المخزن</option>
              {activeItems.map(item => <option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}
            </select>
          </label>
          <label>كمية الناتج
            <input type="text" inputMode="decimal" value={outputQuantity} onChange={event => setOutputQuantity(normalizeAmountInput(event.target.value))} placeholder={itemById.get(outputItemId) ? 'مثال: 6 ' + itemById.get(outputItemId)?.base_unit : 'كمية الناتج'}/>
          </label>
          <label className="wide">ملاحظات<input value={recipeNotes} onChange={event => setRecipeNotes(event.target.value)} placeholder="اختياري — مثال: دفعة الصوص الأساسية"/></label>
        </div>
        <div className="inventory-lines-head"><b>الخامات الداخلة في الوصفة</b><button onClick={() => setFormLines(rows => [...rows, emptyLine()])}><Plus size={14}/> إضافة خامة</button></div>
        {formLines.map((line, index) => <div className="inventory-recipe-line" key={index}>
          <label>الخامة
            <select value={line.inventory_item_id} onChange={event => {
              const chosen = itemById.get(event.target.value)
              setFormLines(rows => rows.map((row, position) => position === index ? { ...row, inventory_item_id: event.target.value, unit: chosen?.base_unit || row.unit } : row))
            }}>
              <option value="">اختار خامة من المخزن</option>
              {activeItems.filter(item => item.id !== outputItemId).map(item => <option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}
            </select>
          </label>
          <label>الكمية<input type="text" inputMode="decimal" value={line.quantity} onChange={event => setFormLines(rows => rows.map((row, position) => position === index ? { ...row, quantity: normalizeAmountInput(event.target.value) } : row))} placeholder="الكمية"/></label>
          <label>الوحدة
            <select value={line.unit} onChange={event => setFormLines(rows => rows.map((row, position) => position === index ? { ...row, unit: event.target.value } : row))}>
              <option value="">الوحدة</option>
              {[...new Set([itemById.get(line.inventory_item_id)?.base_unit, 'كيلو', 'جرام', 'لتر', 'مل', 'قطعة'].filter(Boolean) as string[])].map(unit => <option key={unit} value={unit}>{unit}</option>)}
            </select>
          </label>
          <button className="inventory-remove-line" disabled={formLines.length === 1} onClick={() => setFormLines(rows => rows.filter((_, position) => position !== index))}><Trash2 size={15}/></button>
        </div>)}
        <div className="inventory-form-actions">
          <button className="inventory-secondary" onClick={resetEditor}>إلغاء</button>
          <button className="inventory-primary" disabled={saving || busy || !canManage} onClick={() => void save()}>{saving ? 'جارٍ الحفظ...' : 'حفظ الوصفة'}</button>
        </div>
      </div>}

      {prepItem && preview && <div className="inventory-form">
        <div className="inventory-form-title"><b>تحضير دفعة من {prepItem.name}</b><button onClick={() => { setPrepItemId(null); setPrepNotes(''); setError('') }}><X size={16}/></button></div>
        <div className="inventory-form-grid">
          <label>عدد الدفعات<input type="text" inputMode="decimal" value={prepBatches} onChange={event => setPrepBatches(normalizeAmountInput(event.target.value))}/></label>
          <label>الناتج للمخزن<input readOnly value={formatQuantity(preview.outputQuantity) + ' ' + prepItem.base_unit}/></label>
          <label className="wide">ملاحظات<input value={prepNotes} onChange={event => setPrepNotes(event.target.value)} placeholder="اختياري — مين اللي حضّرها أو ملاحظة على الدفعة"/></label>
        </div>
        <div className="inventory-table-wrap" style={{ marginTop: 12 }}>
          <table className="inventory-table"><thead><tr><th>الخامة</th><th>المطلوب للدفعة</th><th>الرصيد الحالي</th><th>الوحدة</th><th>الحالة</th></tr></thead><tbody>
            {preview.inputs.map(line => <tr key={line.inventory_item_id}>
              <td><b>{line.name}</b></td>
              <td>{formatQuantity(line.required)}</td>
              <td>{formatQuantity(line.available)}</td>
              <td>{line.unit}</td>
              <td><span className={'inventory-status ' + (line.short ? 'off' : 'on')}>{line.short ? 'مش كفاية' : 'متاح'}</span></td>
            </tr>)}
          </tbody></table>
        </div>
        {preview.problems.length > 0 && <div className="inventory-alert error">{preview.problems.join(' — ')}</div>}
        <div className="inventory-form-actions">
          <button className="inventory-secondary" onClick={() => { setPrepItemId(null); setPrepNotes(''); setError('') }}>إلغاء</button>
          <button className="inventory-primary" disabled={saving || busy || !canManage || !preview.canPrepare} onClick={() => void prepare()}><CheckCircle2 size={15}/> {saving ? 'جارٍ التحضير...' : 'تحضير وإضافة للمخزن'}</button>
        </div>
      </div>}

      <div className="inventory-table-wrap">
        <table className="inventory-table"><thead><tr><th>الصنف المحضّر</th><th>الوصفة</th><th>الرصيد الحالي</th><th>آخر تحضير</th><th>إجراءات</th></tr></thead><tbody>
          {preparedRows.map(row => {
            const recipeLines = linesOf(row.recipe.id)
            const item = row.item!
            const lastBatch = lastBatchOf(item.id)
            return <tr key={row.recipe.id}>
              <td><b>{item.name}</b>{row.recipe.notes && <small>{row.recipe.notes}</small>}</td>
              <td>{describeRecipe(toRecipeLines(recipeLines), items, Number(row.recipe.output_quantity), item.base_unit)}</td>
              <td><strong className={item.quantity <= 0 ? 'low' : ''}>{formatQuantity(item.quantity)}</strong> {item.base_unit}</td>
              <td>{lastBatch ? formatDateTimeValue(lastBatch.created_at) : 'لسه مااتحضّرتش'}</td>
              <td className="inventory-row-actions">
                <button className="inventory-secondary" disabled={!canManage || saving} onClick={() => { setPrepItemId(item.id); setPrepBatches('1'); setPrepNotes(''); setError(''); setNotice(''); setEditorOpen(false) }}><Play size={14}/> تحضير دفعة</button>
                <button title="تعديل الوصفة" disabled={!canManage} onClick={() => startEdit(item.id)}><Pencil size={15}/></button>
                <button title="حذف الوصفة" disabled={!canManage} onClick={() => void remove(item.id)}><Trash2 size={15}/></button>
              </td>
            </tr>
          })}
          {!preparedRows.length && <tr><td colSpan={5} className="inventory-empty">{busy ? 'جارٍ التحميل...' : 'مفيش أصناف محضّرة. اضغط «وصفة صنف محضّر» وحدد الخامات وكمية الناتج (مثال: 3 كيلو لبن + 1 كيلو كريمة = 6 كيلو صوص).'}</td></tr>}
        </tbody></table>
      </div>
    </section>

    <section className="inventory-panel inventory-no-print" style={{ marginTop: 14 }}>
      <div className="inventory-panel-head"><div><h2>دفعات التحضير</h2><p>كل دفعة بخصم خاماتها من المخزن وتضيف ناتجها، والحركات مسجلة في تبويب حركة المخزن.</p></div></div>
      <div className="inventory-orders-list">
        {batches.slice(0, 12).map(batch => {
          const item = itemById.get(batch.inventory_item_id)
          const batchMovements = movements.filter(movement => movement.reference_id === batch.id)
          return <article className="inventory-order-card" key={batch.id}>
            <div className="inventory-order-card-head">
              <div><b>{item?.name || 'صنف غير متاح'}</b><small>{formatDateTimeValue(batch.created_at)} · {batchMovements.length} حركة مخزن</small></div>
              <span className="inventory-status on">+{formatQuantity(batch.output_quantity)} {item?.base_unit || ''}</span>
            </div>
            <div className="inventory-order-card-foot">
              <b>{batch.notes || 'دفعة تحضير'}</b>
              <button className="inventory-secondary" onClick={() => setOpenBatchId(openBatchId === batch.id ? null : batch.id)}>{openBatchId === batch.id ? 'إخفاء الحركات' : 'عرض الحركات'}</button>
            </div>
            {openBatchId === batch.id && <div className="inventory-order-details">
              <table className="inventory-table"><thead><tr><th>الصنف</th><th>الحركة</th><th>الكمية</th><th>الوحدة</th></tr></thead><tbody>
                {batchMovements.map(movement => {
                  const movementItem = itemById.get(movement.inventory_item_id)
                  return <tr key={movement.id}>
                    <td>{movementItem?.name || 'صنف غير متاح'}</td>
                    <td>{movement.reference_type === 'preparation_output' ? 'ناتج تحضير (وارد)' : 'خامة مصروفة (منصرف)'}</td>
                    <td dir="ltr" className={Number(movement.quantity_delta) < 0 ? 'inventory-diff-negative' : 'inventory-diff-positive'}>{Number(movement.quantity_delta) > 0 ? '+' : ''}{formatQuantity(Number(movement.quantity_delta))}</td>
                    <td>{movementItem?.base_unit || ''}</td>
                  </tr>
                })}
                {!batchMovements.length && <tr><td colSpan={4} className="inventory-empty">مفيش حركات مسجلة للدفعة دي.</td></tr>}
              </tbody></table>
            </div>}
          </article>
        })}
        {!batches.length && <div className="inventory-empty">لسه مفيش دفعات تحضير مسجلة.</div>}
      </div>
    </section>
  </>
}
