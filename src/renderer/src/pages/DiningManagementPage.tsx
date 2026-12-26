import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, Armchair, Layers3, LayoutGrid, X, RefreshCw, AlertCircle } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'

type Branch = { id: string; name: string }
type Hall = { id: string; branch_id: string; name: string; sort_order: number; is_active: boolean }
type Area = { id: string; hall_id: string; name: string; sort_order: number; is_active: boolean }
type DiningTable = { id: string; hall_id: string; area_id: string | null; table_number: number; table_name: string | null; seats: number; sort_order: number; is_active: boolean }

export default function DiningManagementPage({ canOpen }: { canOpen: (permission: string) => boolean }) {
  const [branches, setBranches] = useState<Branch[]>([])
  const [branchId, setBranchId] = useState('')
  const [halls, setHalls] = useState<Hall[]>([])
  const [areas, setAreas] = useState<Area[]>([])
  const [tables, setTables] = useState<DiningTable[]>([])
  const [branchTables, setBranchTables] = useState<Array<{ id: string; table_number: number }>>([])
  const [selectedHall, setSelectedHall] = useState('')
  const [selectedArea, setSelectedArea] = useState('')
  const [hallName, setHallName] = useState('')
  const [areaName, setAreaName] = useState('')
  const [tableName, setTableName] = useState('')
  const [tableNumber, setTableNumber] = useState('1')
  const [tableSeats, setTableSeats] = useState('4')
  const [bulkCount, setBulkCount] = useState('10')
  const [bulkStart, setBulkStart] = useState('1')
  const [editingHall, setEditingHall] = useState<string | null>(null)
  const [editingArea, setEditingArea] = useState<string | null>(null)
  const [editingTable, setEditingTable] = useState<string | null>(null)
  const [form, setForm] = useState<'hall' | 'area' | 'table' | 'bulk' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async (preferredBranch?: string, preferredHall?: string, preferredArea?: string) => {
    if (!supabase) { setError('The database settings are incomplete.'); return }
    setBusy(true); setError('')
    const branchResult = await supabase.from('branches').select('id,name').eq('is_active', true).order('created_at')
    if (branchResult.error) { setError('Could not load the branches: ' + describeDbError(branchResult.error, 'The operation could not be completed.')); setBusy(false); return }
    const branchRows = (branchResult.data || []) as Branch[]
    setBranches(branchRows)
    const activeBranch = preferredBranch || branchId || branchRows[0]?.id || ''
    setBranchId(activeBranch)
    if (!activeBranch) { setHalls([]); setAreas([]); setTables([]); setBusy(false); return }
    const hallResult = await supabase.from('dining_halls').select('id,branch_id,name,sort_order,is_active').eq('branch_id', activeBranch).order('sort_order').order('name')
    if (hallResult.error) { setError('Could not load the halls: ' + describeDbError(hallResult.error, 'The operation could not be completed.')); setBusy(false); return }
    const hallRows = (hallResult.data || []) as Hall[]
    setHalls(hallRows)
    const wantedHall = preferredHall ?? selectedHall
    const hallId = hallRows.some(h => h.id === wantedHall) ? wantedHall : hallRows[0]?.id || ''
    setSelectedHall(hallId)
    if (!hallId) { setAreas([]); setTables([]); setSelectedArea(''); setBusy(false); return }
    const areaResult = await supabase.from('dining_areas').select('id,hall_id,name,sort_order,is_active').eq('hall_id', hallId).order('sort_order').order('name')
    if (areaResult.error) { setError('Could not load the areas: ' + describeDbError(areaResult.error, 'The operation could not be completed.')); setBusy(false); return }
    const areaRows = (areaResult.data || []) as Area[]
    setAreas(areaRows)
    const wantedArea = preferredArea ?? selectedArea
    const areaId = areaRows.some(a => a.id === wantedArea) ? wantedArea : ''
    setSelectedArea(areaId)
    let tableQuery = supabase.from('dining_tables').select('id,hall_id,area_id,table_number,table_name,seats,sort_order,is_active').eq('hall_id', hallId)
    tableQuery = areaId ? tableQuery.eq('area_id', areaId) : tableQuery.is('area_id', null)
    const tableResult = await tableQuery.order('table_number', { ascending: true })
    if (tableResult.error) setError('Could not load the tables: ' + describeDbError(tableResult.error, 'The operation could not be completed.'))
    else setTables((tableResult.data || []) as DiningTable[])
    // أرقام كل طاولات الفرع: الرقم ميتكررش في أي صالة، مش في الصالة دي بس.
    const allTablesResult = hallRows.length
      ? await supabase.from('dining_tables').select('id,table_number').in('hall_id', hallRows.map(hall => hall.id)).eq('is_active', true)
      : { data: [], error: null }
    if (!allTablesResult.error) setBranchTables(((allTablesResult.data || []) as { id: string; table_number: number }[]))
    setBusy(false)
  }

  useEffect(() => { void load() }, [])

  const nextNumber = useMemo(() => (branchTables.length ? branchTables : tables).reduce((max, t) => Math.max(max, t.table_number), 0) + 1, [branchTables, tables])
  const refresh = () => void load(branchId)

  const saveHall = async () => {
    if (!supabase || !branchId || !hallName.trim()) return setError('Enter the hall name first.')
    setBusy(true); setError('')
    const result = editingHall
      ? await supabase.from('dining_halls').update({ name: hallName.trim() }).eq('id', editingHall)
      : await supabase.from('dining_halls').insert({ branch_id: branchId, name: hallName.trim(), sort_order: halls.length })
    if (result.error) setError('Could not save the hall: ' + describeDbError(result.error, 'The operation could not be completed.'))
    else { setNotice(editingHall ? 'تم تعديل الصالة.' : 'تمت إضافة الصالة.'); setHallName(''); setEditingHall(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const saveArea = async () => {
    if (!supabase || !selectedHall || !areaName.trim()) return setError('Enter the area name first.')
    setBusy(true); setError('')
    const result = editingArea
      ? await supabase.from('dining_areas').update({ name: areaName.trim() }).eq('id', editingArea)
      : await supabase.from('dining_areas').insert({ hall_id: selectedHall, name: areaName.trim(), sort_order: areas.length })
    if (result.error) setError('Could not save the area: ' + describeDbError(result.error, 'The operation could not be completed.'))
    else { setNotice(editingArea ? 'تم تعديل المنطقة.' : 'تمت إضافة المنطقة.'); setAreaName(''); setEditingArea(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const saveTable = async () => {
    if (!supabase || !selectedHall) return
    const number = Number(tableNumber), seats = Number(tableSeats)
    if (!Number.isInteger(number) || number < 1 || !Number.isInteger(seats) || seats < 1) return setError('Check the table number and the number of seats.')
    setBusy(true); setError('')
    // رقم الطاولة ميتكررش داخل نفس المنطقة، وأول رقم فاضي هو الاقتراح الافتراضي.
    const duplicate = (branchTables.length ? branchTables : tables).some(t => Number(t.table_number) === number && t.id !== editingTable)
    if (duplicate) { setError('A table with the same number already exists (' + number + ') in the restaurant. Numbers must be unique across all halls; the first free number is ' + nextNumber + '.'); return }
    const payload = { table_number: number, table_name: tableName.trim() || null, seats }
    const result = editingTable
      ? await supabase.from('dining_tables').update(payload).eq('id', editingTable)
      : await supabase.from('dining_tables').insert({ ...payload, hall_id: selectedHall, area_id: selectedArea || null, sort_order: number })
    if (result.error) setError('Could not save the table: ' + describeDbError(result.error, 'The operation could not be completed.'))
    else { setNotice(editingTable ? 'تم تعديل الطاولة.' : 'تمت إضافة الطاولة.'); setTableNumber(String(nextNumber)); setTableName(''); setEditingTable(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const createBulkTables = async () => {
    if (!supabase || !selectedHall) return
    const count = Number(bulkCount), start = Number(bulkStart)
    if (!Number.isInteger(count) || count < 1 || count > 200 || !Number.isInteger(start) || start < 1) return setError('Enter a count between 1 and 200 and a valid starting number.')
    const existing = new Set(tables.map(t => t.table_number))
    const rows = Array.from({ length: count }, (_, i) => start + i).filter(n => !existing.has(n)).map((n, i) => ({ hall_id: selectedHall, area_id: selectedArea || null, table_number: n, seats: Number(tableSeats) || 4, sort_order: n }))
    if (!rows.length) return setError('These table numbers already exist in the area.')
    setBusy(true); setError('')
    const result = await supabase.from('dining_tables').insert(rows)
    if (result.error) setError('Could not create the tables: ' + describeDbError(result.error, 'The operation could not be completed.'))
    else { setNotice('تم إنشاء ' + rows.length + ' طاولة.'); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const removeRow = async (table: 'dining_halls' | 'dining_areas' | 'dining_tables', id: string, label: string) => {
    if (!supabase) return
    setBusy(true); setError('')
    let tableIds: string[] = []
    if (table === 'dining_tables') tableIds = [id]
    else if (table === 'dining_areas') {
      const rows = await supabase.from('dining_tables').select('id').eq('area_id', id)
      tableIds = ((rows.data || []) as { id: string }[]).map(row => row.id)
    } else {
      const rows = await supabase.from('dining_tables').select('id').eq('hall_id', id)
      tableIds = ((rows.data || []) as { id: string }[]).map(row => row.id)
    }
    if (tableIds.length) {
      const openOrders = await supabase.from('orders').select('id').in('table_id', tableIds).not('status','in','("paid","cancelled")').limit(1)
      if ((openOrders.data || []).length) { setError('Cannot delete ' + label + ' because it has an open order. Close that order first.'); setBusy(false); return }
    }
    if (!window.confirm('هل تريد حذف ' + label + '؟' + (table !== 'dining_tables' ? ' سيتم حذف العناصر التابعة لها أيضاً.' : ''))) { setBusy(false); return }
    const result = await supabase.from(table).delete().eq('id', id)
    if (result.error) setError('Could not delete: ' + describeDbError(result.error, 'The operation could not be completed.'))
    else { setNotice('تم الحذف.'); if (table === 'dining_halls' && selectedHall === id) setSelectedHall(''); if (table === 'dining_areas' && selectedArea === id) setSelectedArea(''); await load(branchId) }
    setBusy(false)
  }

  return <div className="dining-management">
    <div className="dining-toolbar">
      <div><h2>إدارة الصالات والطاولات</h2><p>أضف الطاولات مباشرة للصالة، واستخدم المناطق فقط لو محتاج تقسيم إضافي.</p></div>
      <div className="dining-toolbar-actions">
        <select value={branchId} onChange={e => { setBranchId(e.target.value); setSelectedHall(''); setSelectedArea(''); void load(e.target.value) }}><option value="">اختر الفرع</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <button className="printer-refresh" onClick={refresh} disabled={busy}><RefreshCw size={15}/> تحديث</button>
      </div>
    </div>
    {!isSupabaseConfigured && <div className="printer-alert">The database is not connected.</div>}
    {error && <div className="printer-alert"><AlertCircle size={15}/>{error}</div>}
    {notice && <div className="printer-notice">{notice}</div>}
    {form && <section className="printer-form">
      <div className="printer-form-title"><div><h2>{form === 'hall' ? (editingHall ? 'تعديل الصالة' : 'إضافة صالة') : form === 'area' ? (editingArea ? 'تعديل المنطقة' : 'إضافة منطقة') : form === 'bulk' ? 'إنشاء مجموعة طاولات' : (editingTable ? 'تعديل الطاولة' : 'إضافة طاولة')}</h2><p>كل التغييرات تُحفظ مباشرة في قاعدة البيانات.</p></div><button onClick={() => { setForm(null); setEditingHall(null); setEditingArea(null); setEditingTable(null) }}><X size={17}/></button></div>
      <div className="printer-form-grid">
        {form === 'hall' && <label>اسم الصالة *<input value={hallName} onChange={e => setHallName(e.target.value)} placeholder="مثال: الصالة الرئيسية"/></label>}
        {form === 'area' && <label>اسم المنطقة *<input value={areaName} onChange={e => setAreaName(e.target.value)} placeholder="مثال: المنطقة A أو الدور الأول"/></label>}
        {(form === 'table' || form === 'bulk') && <>
          <label>الصالة *<select value={selectedHall} onChange={e => { setSelectedArea(''); void load(branchId, e.target.value, '') }}><option value="">اختر الصالة</option>{halls.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
          <label>المنطقة (اختياري)<select value={selectedArea} onChange={e => { setSelectedArea(e.target.value); void load(branchId, selectedHall, e.target.value) }}><option value="">بدون منطقة — طاولات الصالة مباشرة</option>{areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        </>}
        {form === 'table' && <><label>رقم الطاولة *<input type="number" min="1" value={tableNumber} onChange={e => setTableNumber(e.target.value)}/></label><label>اسم اختياري للطاولة<input value={tableName} onChange={e => setTableName(e.target.value)} placeholder="مثال: بجوار الشباك"/></label><label>عدد الكراسي<input type="number" min="1" value={tableSeats} onChange={e => setTableSeats(e.target.value)}/></label></>}
        {form === 'bulk' && <><label>عدد الطاولات المراد إنشاؤها *<input type="number" min="1" max="200" value={bulkCount} onChange={e => setBulkCount(e.target.value)}/></label><label>ابدأ الترقيم من *<input type="number" min="1" value={bulkStart} onChange={e => setBulkStart(e.target.value)}/></label><label>عدد الكراسي لكل طاولة<input type="number" min="1" value={tableSeats} onChange={e => setTableSeats(e.target.value)}/></label></>}
      </div>
      <div className="printer-form-actions"><button className="printer-cancel" onClick={() => setForm(null)}>إلغاء</button><button className="printer-save" disabled={busy || !canOpen(form === 'table' || form === 'bulk' ? 'tables.manage' : 'halls.manage')} onClick={() => void (form === 'hall' ? saveHall() : form === 'area' ? saveArea() : form === 'bulk' ? createBulkTables() : saveTable())}>{busy ? 'جارٍ الحفظ...' : 'حفظ'}</button></div>
    </section>}
    <div className="dining-columns">
      <section className="dining-column">
        <div className="dining-column-head"><div><Layers3 size={17}/><b>الصالات</b><small>{halls.length}</small></div><button onClick={() => { setEditingHall(null); setHallName(''); setForm('hall') }}><Plus size={15}/> إضافة</button></div>
        {halls.map(h => <div key={h.id} className={'dining-row ' + (selectedHall === h.id ? 'selected' : '')}><button className="dining-row-main" onClick={() => { setSelectedHall(h.id); setSelectedArea(''); setForm(null); void load(branchId, h.id, '') }}><b>{h.name}</b><small>صالة مطعم</small></button><button title="تعديل" onClick={() => { setEditingHall(h.id); setHallName(h.name); setForm('hall') }}><Pencil size={14}/></button><button title="حذف" onClick={() => void removeRow('dining_halls', h.id, 'الصالة')} disabled={!canOpen('halls.manage')}><Trash2 size={14}/></button></div>)}
        {!halls.length && <p className="dining-empty">أضف أول صالة للمطعم.</p>}
      </section>
      <section className="dining-column">
        <div className="dining-column-head"><div><LayoutGrid size={17}/><b>المناطق (اختياري)</b><small>{areas.length}</small></div><button disabled={!selectedHall} onClick={() => { setEditingArea(null); setAreaName(''); setForm('area') }}><Plus size={15}/> إضافة</button></div>
        {areas.map(a => <div key={a.id} className={'dining-row ' + (selectedArea === a.id ? 'selected' : '')}><button className="dining-row-main" onClick={() => { setSelectedArea(a.id); setForm(null); void load(branchId, selectedHall, a.id) }}><b>{a.name}</b><small>{tables.length && selectedArea === a.id ? tables.length + ' طاولة' : 'منطقة داخل الصالة'}</small></button><button title="تعديل" onClick={() => { setEditingArea(a.id); setAreaName(a.name); setForm('area') }}><Pencil size={14}/></button><button title="حذف" onClick={() => void removeRow('dining_areas', a.id, 'المنطقة')} disabled={!canOpen('halls.manage')}><Trash2 size={14}/></button></div>)}
        {!areas.length && <p className="dining-empty">المناطق اختيارية؛ تقدر تضيف طاولات للصالة مباشرة.</p>}
      </section>
      <section className="dining-column dining-tables-column">
        <div className="dining-column-head"><div><Armchair size={17}/><b>الطاولات</b><small>{tables.length}</small></div><div><button disabled={!selectedHall} onClick={() => { setTableNumber(String(nextNumber)); setTableName(''); setEditingTable(null); setForm('table') }}><Plus size={15}/> طاولة</button><button disabled={!selectedHall} onClick={() => { setBulkStart(String(nextNumber)); setBulkCount('10'); setForm('bulk') }}>إنشاء عدد</button></div></div>
        <div className="dining-table-grid">{tables.map(t => <article key={t.id} className="dining-table-card"><div><b>{t.table_name || 'طاولة ' + t.table_number}</b><small>{t.seats} كراسي</small></div><div><button title="تعديل" onClick={() => { setEditingTable(t.id); setTableNumber(String(t.table_number)); setTableName(t.table_name || ''); setTableSeats(String(t.seats)); setForm('table') }}><Pencil size={13}/></button><button title="حذف" onClick={() => void removeRow('dining_tables', t.id, 'الطاولة')} disabled={!canOpen('tables.manage')}><Trash2 size={13}/></button></div></article>)}</div>
        {!tables.length && <p className="dining-empty">اختار صالة، ويمكنك إضافة الطاولات مباشرة أو بعد اختيار منطقة.</p>}
      </section>
    </div>
  </div>
}
