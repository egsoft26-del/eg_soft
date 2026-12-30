import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, Armchair, Layers3, LayoutGrid, X, RefreshCw, AlertCircle, QrCode, FileDown } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { describeDbError, isTransientDbError } from '../lib/dbErrors'
import { normalizeIntegerInput } from '../lib/numbers'
import { buildTableQrSheetHtml, fetchTableQrRows } from '../lib/tableQr'
import { printHeaderName, readRestaurant } from '../lib/restaurantName'
import { assignHallToDevice, channelLabel, clearHallAssignment, currentDevice, deviceHasChannel, devicesForChannel, hallOwner, hallOwnerName, listDeviceChannels, listHallAssignments, orderChannels, setDeviceChannel, type ChannelAssignment, type HallAssignment, type OrderChannel } from '../lib/deviceHalls'
import { askConfirm } from '../lib/dialogs'
import { isMainDevice } from '../lib/deviceRole'

// رسالة واحدة للانتظار، عشان تتشال لوحدها لما التحميل ينجح من غير ما تمسح رسالة نجاح.
const RETRY_NOTICE = 'قاعدة البيانات لسه بتقوم، بنحاول تاني لوحدنا...'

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
  const [qrBusy, setQrBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // الصالات اللي كل جهاز مسؤول عنها، والجهاز اللي إحنا شغالين عليه.
  // طلب الطاولة من كود QR بيظهر على الجهاز المسؤول عن صالة الطاولة بس.
  const [assignments, setAssignments] = useState<HallAssignment[]>([])
  const [device, setDevice] = useState<{ deviceId: string; label: string } | null>(null)
  const [hallBusy, setHallBusy] = useState('')
  // الدليفري والتيك أواي على الأجهزة: نفس الكارت، ونفس الجهاز ممكن ياخد النوعين.
  const [channels, setChannels] = useState<ChannelAssignment[]>([])
  const [channelBusy, setChannelBusy] = useState('')
  // عدد مرات إعادة المحاولة الجارية: بتتصفّر أول ما التحميل ينجح، فمافيش محاولات متلاحقة بلا نهاية.
  const retryCountRef = useRef(0)

  const load = async (preferredBranch?: string, preferredHall?: string, preferredArea?: string) => {
    if (!supabase) { setError('إعدادات قاعدة البيانات غير مكتملة.'); return }
    setBusy(true); setError('')
    // قاعدة البيانات المحلية بتفتح المنفذ قبل ما تبقى جاهزة، فأول طلب بعد التشغيل ممكن يرجع 503.
    // الشاشة بتعيد المحاولة لوحدها بدل ما تفضل فاضية لحد ما المستخدم يدوس «تحديث».
    const retry = (message: string, error: unknown): boolean => {
      if (isTransientDbError(error as never) && retryCountRef.current < 4) {
        retryCountRef.current += 1
        setNotice(RETRY_NOTICE)
        window.setTimeout(() => void load(preferredBranch, preferredHall, preferredArea), 700 * retryCountRef.current)
        setBusy(false)
        return true
      }
      setError(message + describeDbError(error as never, 'تعذر تنفيذ العملية'))
      setBusy(false)
      return false
    }
    const branchResult = await supabase.from('branches').select('id,name').eq('is_active', true).order('created_at')
    if (branchResult.error) { retry('تعذر تحميل الفروع: ', branchResult.error); return }
    const branchRows = (branchResult.data || []) as Branch[]
    setBranches(branchRows)
    const activeBranch = preferredBranch || branchId || branchRows[0]?.id || ''
    setBranchId(activeBranch)
    if (!activeBranch) { setHalls([]); setAreas([]); setTables([]); setBusy(false); return }
    const hallResult = await supabase.from('dining_halls').select('id,branch_id,name,sort_order,is_active').eq('branch_id', activeBranch).order('sort_order').order('name')
    if (hallResult.error) { retry('تعذر تحميل الصالات: ', hallResult.error); return }
    const hallRows = (hallResult.data || []) as Hall[]
    setHalls(hallRows)
    const wantedHall = preferredHall ?? selectedHall
    const hallId = hallRows.some(h => h.id === wantedHall) ? wantedHall : hallRows[0]?.id || ''
    setSelectedHall(hallId)
    if (!hallId) { setAreas([]); setTables([]); setSelectedArea(''); setBusy(false); return }
    const areaResult = await supabase.from('dining_areas').select('id,hall_id,name,sort_order,is_active').eq('hall_id', hallId).order('sort_order').order('name')
    if (areaResult.error) { retry('تعذر تحميل المناطق: ', areaResult.error); return }
    const areaRows = (areaResult.data || []) as Area[]
    setAreas(areaRows)
    const wantedArea = preferredArea ?? selectedArea
    const areaId = areaRows.some(a => a.id === wantedArea) ? wantedArea : ''
    setSelectedArea(areaId)
    let tableQuery = supabase.from('dining_tables').select('id,hall_id,area_id,table_number,table_name,seats,sort_order,is_active').eq('hall_id', hallId)
    tableQuery = areaId ? tableQuery.eq('area_id', areaId) : tableQuery.is('area_id', null)
    const tableResult = await tableQuery.order('table_number', { ascending: true })
    if (tableResult.error) { if (!retry('تعذر تحميل الطاولات: ', tableResult.error)) return } else setTables((tableResult.data || []) as DiningTable[])
    // أرقام كل طاولات الفرع: الرقم ميتكررش في أي صالة، مش في الصالة دي بس.
    const allTablesResult = hallRows.length
      ? await supabase.from('dining_tables').select('id,table_number').in('hall_id', hallRows.map(hall => hall.id)).eq('is_active', true)
      : { data: [], error: null }
    if (allTablesResult.error) { if (!retry('تعذر تحميل أرقام الطاولات: ', allTablesResult.error)) return } else setBranchTables(((allTablesResult.data || []) as { id: string; table_number: number }[]))
    // اختيار الصالات على الأجهزة: بيتقري من قاعدة البرنامج، فبيبان من أي جهاز.
    const [identity, assignmentRows, channelRows] = await Promise.all([currentDevice(), listHallAssignments(), listDeviceChannels()])
    setDevice(previous => previous?.deviceId === identity.deviceId && previous?.label === identity.label ? previous : identity)
    setAssignments(assignmentRows)
    setChannels(channelRows)
    retryCountRef.current = 0
    // رسالة «بنحاول تاني» بس هي اللي بتتشال لما التحميل ينجح، مش رسالة نجاح الحفظ.
    setNotice(previous => previous === RETRY_NOTICE ? '' : previous)
    setBusy(false)
  }

  useEffect(() => { void load() }, [])

  const nextNumber = useMemo(() => (branchTables.length ? branchTables : tables).reduce((max, t) => Math.max(max, t.table_number), 0) + 1, [branchTables, tables])
  const refresh = () => void load(branchId)

  // ورقة أكواد QR: كل طاولات الفرع في ورقة واحدة، والرابط لكل طاولة بييجي من لوحة الموقع.
  // الورقة بتتطبع على الطابعة أو تتحفظ PDF، والاتنين نفس الأكواد ونفس التحذيرات؛ الفرق بس
  // اللي بيحصل في الآخر. النتيجة بتظهر على الشاشة دي نفسها، مش في مكان تاني مخفي.
  const qrSheet = async () => {
    const result = await fetchTableQrRows(branchTables.map(table => String(table.table_number)))
    if (!result.ok) { setError(result.message || 'تعذر جلب أكواد الطاولات.'); return null }
    const printable = result.rows.filter(row => row.active && row.url)
    if (!printable.length) { setError('مفيش أكواد تتطبع: كل طاولات الفرع مقفولة من الموقع.'); return null }
    const restaurant = await readRestaurant()
    return {
      html: buildTableQrSheetHtml({ shopName: printHeaderName(restaurant?.name), rows: result.rows }),
      printable: printable.length,
      total: result.rows.length,
      created: result.created,
      unknown: result.unknown,
      missing: result.missing,
      changed: result.changed,
      remember: result.remember,
    }
  }

  // بعد ما الورقة تطلع (طباعة أو ملف): بنقول اللي حصل، وبنحذّر من أخطر حاجتين — كود ملزوق
  // ومش شغال، أو طاولة مالهاش كود خالص. الأكواد بتتسجل بعد النجاح بس.
  const reportQrSheet = (sheet: { printable: number; total: number; created: number; unknown: string[]; missing: string[]; changed: string[]; remember: () => void }, done: string) => {
    sheet.remember()
    const skipped = sheet.total - sheet.printable
    setNotice(done + sheet.printable + ' طاولة'
      + (skipped > 0 ? '، و' + skipped + ' طاولة مقفولة من الموقع مش مطبوعة' : '')
      + (sheet.created > 0 ? ' (اتعمل ' + sheet.created + ' طاولة جديدة على الموقع)' : '')
      + (sheet.unknown.length ? '. على الموقع طاولات مش في الفرع ومش مطبوعة: ' + sheet.unknown.join('، ') : '') + '.')
    const warnings = []
    if (sheet.changed.length) warnings.push('أكواد طاولات اتغيرت على الموقع عن آخر مرة طبعت فيها: ' + sheet.changed.join('، ') + '. الكود القديم الملزوق مش هيفتح الطاولة، استبدله بالجديد.')
    if (sheet.missing.length) warnings.push(isMainDevice()
      ? 'الموقع مرجّعش كود للطاولات: ' + sheet.missing.join('، ') + '. دول مش مطبوعين.'
      : 'الطاولات دي لسه مالهاش كود على الجهاز ده: ' + sheet.missing.join('، ') + '. افتح البرنامج على الجهاز الرئيسي واضغط «اطبع QR للطاولات» مرة، وبعدها هتظهر هنا.')
    if (warnings.length) setError(warnings.join(' '))
  }

  const printQrSheet = async () => {
    if (qrBusy) return
    setQrBusy(true); setError(''); setNotice('')
    try {
      const sheet = await qrSheet()
      if (!sheet) return
      const printed = await window.egsoft.printDocument(sheet.html)
      if (printed.canceled) { setNotice('الطباعة اتلغت، مفيش ورقة اتطبعتها.'); return }
      if (!printed.ok) { setError(printed.message || 'تعذر فتح الطباعة.'); return }
      reportQrSheet(sheet, 'تم إرسال ورقة أكواد QR للطباعة: ')
    } finally { setQrBusy(false) }
  }

  // نفس الورقة كملف PDF: للجهاز اللي مالوش طابعة، أو عشان يبعتها/يطبعها من مكان تاني.
  // بيختار مكان الحفظ بنفسه، والحفظ بيبدأ من مجلد التنزيلات.
  const saveQrSheetPdf = async () => {
    if (qrBusy) return
    setQrBusy(true); setError(''); setNotice('')
    try {
      const sheet = await qrSheet()
      if (!sheet) return
      const saved = await window.egsoft.exportPdf(sheet.html, 'EGSOFT-Table-QR-' + new Date().toISOString().slice(0, 10), { title: 'حفظ ورقة أكواد QR', folder: 'downloads' })
      if (saved.canceled) { setNotice('الحفظ اتلغى، مفيش ملف اتحفظ.'); return }
      if (!saved.ok) { setError(saved.message || 'تعذر حفظ ملف PDF.'); return }
      reportQrSheet(sheet, 'تم حفظ ورقة أكواد QR في ملف PDF: ')
      if (saved.filePath) setNotice(previous => previous + ' الملف: ' + saved.filePath)
    } finally { setQrBusy(false) }
  }

  // الصالة على جهاز واحد: التعليم هنا بيخليها على الجهاز ده، ولو كانت على جهاز تاني
  // بنسأل الأول، لأن معناها إن طلبات طاولات الصالة دي هتتحول للجهاز ده.
  const toggleHallDevice = async (hallId: string, name: string, on: boolean) => {
    if (!device?.deviceId) { setError('تعذر قراءة رقم الجهاز ده، فمش هينفع نحدد الصالات عليه. اقفل البرنامج وافتحه تاني.'); return }
    const owner = hallOwner(assignments, hallId)
    if (on && owner && owner !== device.deviceId) {
      const ownerName = hallOwnerName(assignments, hallId) || 'جهاز تاني'
      if (!await askConfirm('الصالة «' + name + '» على ' + ownerName + '. تنقلها للجهاز ده؟ طلبات طاولات الصالة هتظهر هنا.')) return
    }
    setHallBusy(hallId); setError(''); setNotice('')
    const result = on
      ? await assignHallToDevice({ hallId, deviceId: device.deviceId, deviceName: device.label })
      : await clearHallAssignment({ hallId, deviceId: device.deviceId })
    if (!result.ok) setError(result.message)
    else setNotice(on ? 'الصالة «' + name + '» بقت على ' + device.label + '.' : 'الصالة «' + name + '» اتشالت من الجهاز ده، وطلباتها هترجع للجهاز الرئيسي.')
    await load(branchId)
    setHallBusy('')
  }

  // الدليفري والتيك أواي: التعليم هنا بيخلي الجهاز يستقبل النوع ده. أكتر من جهاز
  // مسموح على نفس النوع، والطلب بيظهر عليهم كلهم وأول واحد يقرر بياخده.
  const toggleChannel = async (channel: OrderChannel, on: boolean) => {
    if (!device?.deviceId) { setError('تعذر قراءة رقم الجهاز ده، فمش هينفع نحدد الأنواع عليه. اقفل البرنامج وافتحه تاني.'); return }
    setChannelBusy(channel); setError(''); setNotice('')
    const result = await setDeviceChannel({ channel, deviceId: device.deviceId, deviceName: device.label, on })
    if (!result.ok) setError(result.message)
    else setNotice(on
      ? 'طلبات ' + channelLabel(channel) + ' بقت تظهر على ' + device.label + '.'
      : 'طلبات ' + channelLabel(channel) + ' اتشالت من ' + device.label + '، وهتظهر على الرئيسي لو مفيش جهاز تاني عليها.')
    await load(branchId)
    setChannelBusy('')
  }

  const saveHall = async () => {
    if (!supabase || !branchId || !hallName.trim()) return setError('اكتب اسم الصالة أولاً.')
    setBusy(true); setError('')
    const result = editingHall
      ? await supabase.from('dining_halls').update({ name: hallName.trim() }).eq('id', editingHall)
      : await supabase.from('dining_halls').insert({ branch_id: branchId, name: hallName.trim(), sort_order: halls.length })
    if (result.error) setError('تعذر حفظ الصالة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice(editingHall ? 'تم تعديل الصالة.' : 'تمت إضافة الصالة.'); setHallName(''); setEditingHall(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const saveArea = async () => {
    if (!supabase || !selectedHall || !areaName.trim()) return setError('اكتب اسم المنطقة أولاً.')
    setBusy(true); setError('')
    const result = editingArea
      ? await supabase.from('dining_areas').update({ name: areaName.trim() }).eq('id', editingArea)
      : await supabase.from('dining_areas').insert({ hall_id: selectedHall, name: areaName.trim(), sort_order: areas.length })
    if (result.error) setError('تعذر حفظ المنطقة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice(editingArea ? 'تم تعديل المنطقة.' : 'تمت إضافة المنطقة.'); setAreaName(''); setEditingArea(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const saveTable = async () => {
    if (!supabase || !selectedHall) return
    const number = Number(tableNumber), seats = Number(tableSeats)
    if (!Number.isInteger(number) || number < 1 || !Number.isInteger(seats) || seats < 1) return setError('راجع رقم الطاولة وعدد الكراسي.')
    setBusy(true); setError('')
    // رقم الطاولة ميتكررش داخل نفس المنطقة، وأول رقم فاضي هو الاقتراح الافتراضي.
    const duplicate = (branchTables.length ? branchTables : tables).some(t => Number(t.table_number) === number && t.id !== editingTable)
    if (duplicate) { setError('فيه طاولة بنفس الرقم (' + number + ') في المطعم. الأرقام لازم تكون مختلفة في كل الصالات، وأول رقم فاضي عندك ' + nextNumber + '.'); return }
    const payload = { table_number: number, table_name: tableName.trim() || null, seats }
    const result = editingTable
      ? await supabase.from('dining_tables').update(payload).eq('id', editingTable)
      : await supabase.from('dining_tables').insert({ ...payload, hall_id: selectedHall, area_id: selectedArea || null, sort_order: number })
    if (result.error) setError('تعذر حفظ الطاولة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice(editingTable ? 'تم تعديل الطاولة.' : 'تمت إضافة الطاولة.'); setTableNumber(String(nextNumber)); setTableName(''); setEditingTable(null); setForm(null); await load(branchId) }
    setBusy(false)
  }

  const createBulkTables = async () => {
    if (!supabase || !selectedHall) return
    const count = Number(bulkCount), start = Number(bulkStart)
    if (!Number.isInteger(count) || count < 1 || count > 200 || !Number.isInteger(start) || start < 1) return setError('أدخل عددًا من 1 إلى 200 ورقم بداية صحيح.')
    const existing = new Set(tables.map(t => t.table_number))
    const rows = Array.from({ length: count }, (_, i) => start + i).filter(n => !existing.has(n)).map((n, i) => ({ hall_id: selectedHall, area_id: selectedArea || null, table_number: n, seats: Number(tableSeats) || 4, sort_order: n }))
    if (!rows.length) return setError('أرقام الطاولات دي موجودة بالفعل في المنطقة.')
    setBusy(true); setError('')
    const result = await supabase.from('dining_tables').insert(rows)
    if (result.error) setError('تعذر إنشاء الطاولات: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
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
      if ((openOrders.data || []).length) { setError('مش ممكن تحذف ' + label + ' لأن عليها أوردر مفتوح. اقفل الأوردر الأول.'); setBusy(false); return }
    }
    if (!await askConfirm('هل تريد حذف ' + label + '؟' + (table !== 'dining_tables' ? ' سيتم حذف العناصر التابعة لها أيضاً.' : ''))) { setBusy(false); return }
    const result = await supabase.from(table).delete().eq('id', id)
    if (result.error) setError('تعذر الحذف: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice('تم الحذف.'); if (table === 'dining_halls' && selectedHall === id) setSelectedHall(''); if (table === 'dining_areas' && selectedArea === id) setSelectedArea(''); await load(branchId) }
    setBusy(false)
  }

  return <div className="dining-management">
    <div className="dining-toolbar">
      <div><h2>إدارة الصالات والطاولات</h2><p>أضف الطاولات مباشرة للصالة، واستخدم المناطق فقط لو محتاج تقسيم إضافي.</p></div>
      <div className="dining-toolbar-actions">
        <select value={branchId} onChange={e => { setBranchId(e.target.value); setSelectedHall(''); setSelectedArea(''); void load(e.target.value) }}><option value="">اختر الفرع</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <button className="printer-refresh" onClick={() => void printQrSheet()} disabled={busy || qrBusy}><QrCode size={15}/> {qrBusy ? 'بنجهّز الأكواد...' : 'اطبع QR للطاولات'}</button>
        <button className="printer-refresh" onClick={() => void saveQrSheetPdf()} disabled={busy || qrBusy}><FileDown size={15}/> حفظ PDF</button>
        <button className="printer-refresh" onClick={refresh} disabled={busy}><RefreshCw size={15}/> تحديث</button>
      </div>
    </div>
    {!isSupabaseConfigured && <div className="printer-alert">قاعدة البيانات غير متصلة.</div>}
    {error && <div className="printer-alert"><AlertCircle size={15}/>{error}</div>}
    {notice && <div className="printer-notice">{notice}</div>}
    {form && <section className="printer-form">
      <div className="printer-form-title"><div><h2>{form === 'hall' ? (editingHall ? 'تعديل الصالة' : 'إضافة صالة') : form === 'area' ? (editingArea ? 'تعديل المنطقة' : 'إضافة منطقة') : form === 'bulk' ? 'إنشاء مجموعة طاولات' : (editingTable ? 'تعديل الطاولة' : 'إضافة طاولة')}</h2><p>كل التغييرات تُحفظ مباشرة في قاعدة البيانات.</p></div><button onClick={() => { setForm(null); setEditingHall(null); setEditingArea(null); setEditingTable(null) }}><X size={17}/></button></div>
      <div className="printer-form-grid">
        {form === 'hall' && <label>اسم الصالة *<input autoFocus value={hallName} onChange={e => setHallName(e.target.value)} placeholder="مثال: الصالة الرئيسية"/></label>}
        {form === 'area' && <label>اسم المنطقة *<input autoFocus value={areaName} onChange={e => setAreaName(e.target.value)} placeholder="مثال: المنطقة A أو الدور الأول"/></label>}
        {(form === 'table' || form === 'bulk') && <>
          <label>الصالة *<select value={selectedHall} onChange={e => { setSelectedArea(''); void load(branchId, e.target.value, '') }}><option value="">اختر الصالة</option>{halls.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
          <label>المنطقة (اختياري)<select value={selectedArea} onChange={e => { setSelectedArea(e.target.value); void load(branchId, selectedHall, e.target.value) }}><option value="">بدون منطقة — طاولات الصالة مباشرة</option>{areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        </>}
        {form === 'table' && <><label>رقم الطاولة *<input type="text" inputMode="numeric" value={tableNumber} onChange={e => setTableNumber(normalizeIntegerInput(e.target.value))}/></label><label>اسم اختياري للطاولة<input value={tableName} onChange={e => setTableName(e.target.value)} placeholder="مثال: بجوار الشباك"/></label><label>عدد الكراسي<input type="text" inputMode="numeric" value={tableSeats} onChange={e => setTableSeats(normalizeIntegerInput(e.target.value))}/></label></>}
        {form === 'bulk' && <><label>عدد الطاولات المراد إنشاؤها *<input type="text" inputMode="numeric" value={bulkCount} onChange={e => setBulkCount(normalizeIntegerInput(e.target.value))}/></label><label>ابدأ الترقيم من *<input type="text" inputMode="numeric" value={bulkStart} onChange={e => setBulkStart(normalizeIntegerInput(e.target.value))}/></label><label>عدد الكراسي لكل طاولة<input type="text" inputMode="numeric" value={tableSeats} onChange={e => setTableSeats(normalizeIntegerInput(e.target.value))}/></label></>}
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
    <section className="dining-devices">
      <div className="dining-column-head"><div><LayoutGrid size={17}/><b>الصالات على الجهاز ده</b><small>{device?.label || '—'}</small></div></div>
      <p className="dining-devices-hint">علّم على الصالات اللي الجهاز ده مسؤول عنها. طلب الطاولة من كود QR بيظهر على جهاز واحد بس: الجهاز المسؤول عن صالة الطاولة. الصالة اللي مش متعلمة على أي جهاز بتفضل على الجهاز الرئيسي.</p>
      <div className="dining-devices-grid">
        {halls.map(h => {
          const owner = hallOwner(assignments, h.id)
          const mine = Boolean(device?.deviceId) && owner === device?.deviceId
          const other = owner && owner !== device?.deviceId ? (hallOwnerName(assignments, h.id) || 'جهاز تاني') : ''
          return <label key={h.id} className={'dining-device-hall' + (mine ? ' on' : '')}>
            <input type="checkbox" checked={mine} disabled={busy || hallBusy === h.id || !canOpen('tables.manage')} onChange={e => void toggleHallDevice(h.id, h.name, e.target.checked)}/>
            <span><b>{h.name}</b><small>{mine ? 'مسؤول عنها الجهاز ده' : other ? 'على ' + other : 'مش متعلمة على أي جهاز'}</small></span>
          </label>
        })}
        {!halls.length && <p className="dining-empty">أضف صالة الأول، وبعدها اختار الجهاز المسؤول عنها.</p>}
      </div>
      <div className="dining-devices-channels">
        <div className="dining-column-head"><div><LayoutGrid size={17}/><b>الدليفري والتيك أواي على الجهاز ده</b><small>{device?.label || '—'}</small></div></div>
        <p className="dining-devices-hint">علّم على أنواع الطلبات اللي الجهاز ده بيستقبلها من كود QR. النوع اللي عليه علامة على أكتر من جهاز بيظهر على كل الأجهزة دي، وأول واحد يقرر بياخد الطلب. النوع اللي مش متعلم على أي جهاز بيفضل على الجهاز الرئيسي.</p>
        <div className="dining-devices-grid">
          {orderChannels.map(channel => {
            const mine = deviceHasChannel(channels, channel, device?.deviceId || '')
            const others = channels.filter(row => row.channel === channel && row.device_id !== device?.deviceId).map(row => row.device_name || 'جهاز تاني')
            return <label key={channel} className={'dining-device-hall' + (mine ? ' on' : '')}>
              <input type="checkbox" checked={mine} disabled={busy || channelBusy === channel || !canOpen('tables.manage')} onChange={e => void toggleChannel(channel, e.target.checked)}/>
              <span><b>{channelLabel(channel)}</b><small>{mine ? 'بيستقبل طلبات ' + channelLabel(channel) + ' على الجهاز ده' : others.length ? 'على: ' + others.join('، ') : 'مش متعلم على أي جهاز'}</small></span>
            </label>
          })}
        </div>
        {(() => {
          const anyHall = Boolean(device?.deviceId) && assignments.some(row => String(row.device_id || '') === device?.deviceId)
          const anyChannel = Boolean(device?.deviceId) && channels.some(row => String(row.device_id || '') === device?.deviceId)
          if (!device?.deviceId || anyHall || anyChannel) return null
          return <p className="dining-pos-error">الجهاز ده مش متعلم على أي صالة ولا أي نوع طلب، فمش هيوصله أي أوردر جديد. علّم عليه اللي بيستقبله فوق — الرئيسي زي الفرعي بالظبط.</p>
        })()}
      </div>
    </section>
  </div>
}
