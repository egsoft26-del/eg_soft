import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, X } from 'lucide-react'
import { supabase } from '../lib/supabase'

type Material = { id: string; name: string; base_unit: string; is_active: boolean }
type InventoryName = { name: string }
const units = ['كيلو', 'جرام', 'لتر', 'مل', 'قطعة', 'عبوة', 'كرتونة', 'علبة', 'زجاجة', 'كيس', 'ربطة', 'صندوق']

export default function MenuMaterialsPage({canOpen}:{canOpen:(permission:string)=>boolean}) {
  const [items, setItems] = useState<Material[]>([])
  const [inventoryNames, setInventoryNames] = useState<string[]>([])
  const [restaurantId, setRestaurantId] = useState('')
  const [search, setSearch] = useState('')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('جرام')
  const [customUnit, setCustomUnit] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة.'); return }
    setBusy(true)
    setError('')
    try {
      const restaurant = await supabase.from('restaurants').select('id').limit(1).single()
      if (restaurant.error || !restaurant.data?.id) {
        setError('تعذر تحديد المطعم الحالي: ' + (restaurant.error?.message || 'لم يتم العثور على مطعم.'))
        return
      }
      setRestaurantId(restaurant.data.id)
      const [materialsResult, inventoryResult] = await Promise.all([
        supabase.from('menu_ingredients').select('id,name,base_unit,is_active').eq('restaurant_id', restaurant.data.id).order('name'),
        supabase.from('inventory_items').select('name').eq('restaurant_id', restaurant.data.id).eq('is_active', true).order('name')
      ])
      const failures = [
        materialsResult.error && 'خامات المنيو: ' + materialsResult.error.message,
        inventoryResult.error && 'اقتراحات المخزن: ' + inventoryResult.error.message
      ].filter(Boolean)
      if (failures.length) setError('تعذر تحميل بعض البيانات — ' + failures.join(' | '))
      if (!materialsResult.error) setItems((materialsResult.data || []) as Material[])
      if (!inventoryResult.error) {
        setInventoryNames([...new Set(((inventoryResult.data || []) as InventoryName[]).map(x => x.name).filter(Boolean))])
      }
    } catch (cause) {
      setError('حصل خطأ غير متوقع أثناء تحميل الخامات: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void load() }, [])

  const reset = () => { setEditing(null); setName(''); setUnit('جرام'); setCustomUnit('') }
  const startEdit = (item: Material) => {
    setEditing(item.id)
    setName(item.name)
    if (units.includes(item.base_unit)) { setUnit(item.base_unit); setCustomUnit('') }
    else { setUnit('custom'); setCustomUnit(item.base_unit) }
  }

  const save = async () => {
    if (!supabase || busy || !name.trim()) return
    const selectedUnit = (unit === 'custom' ? customUnit : unit).trim()
    if (!selectedUnit) { setError('اختار وحدة القياس أو اكتب وحدة جديدة.'); return }
    if (!restaurantId) { setError('بيانات المطعم لم تكتمل. حدّث الشاشة وحاول مرة أخرى.'); return }

    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = { name: name.trim(), base_unit: selectedUnit }
      const result = editing
        ? await supabase.from('menu_ingredients').update(payload).eq('id', editing).select('id,name,base_unit,is_active').single()
        : await supabase.from('menu_ingredients').insert({ ...payload, restaurant_id: restaurantId }).select('id,name,base_unit,is_active').single()

      if (result.error || !result.data) {
        setError(result.error?.code === '23505' ? 'اسم الخامة موجود بالفعل.' : (result.error?.message || 'تعذر حفظ الخامة.'))
        return
      }

      const saved = result.data as Material
      setItems(old => {
        const next = editing ? old.map(item => item.id === saved.id ? saved : item) : [...old, saved]
        return next.sort((a, b) => a.name.localeCompare(b.name, 'ar'))
      })
      setNotice(editing ? 'تم تعديل الخامة ووحدة قياسها' : 'تمت إضافة الخامة')
      reset()
    } catch (cause) {
      setError('حصل خطأ أثناء حفظ الخامة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (item: Material) => {
    if (!supabase || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const nextActive = !item.is_active
      const result = await supabase.from('menu_ingredients').update({ is_active: nextActive }).eq('id', item.id)
      if (result.error) setError(result.error.message)
      else {
        setItems(old => old.map(row => row.id === item.id ? { ...row, is_active: nextActive } : row))
        setNotice(nextActive ? 'تم تفعيل الخامة' : 'تم إيقاف الخامة')
      }
    } catch (cause) {
      setError('تعذر تغيير حالة الخامة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (item: Material) => {
    if (!supabase || busy || !window.confirm('حذف خامة المنيو «' + item.name + '»؟')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await supabase.from('menu_ingredients').delete().eq('id', item.id)
      if (result.error) setError('لا يمكن حذف الخامة لأنها مستخدمة في وصفة، أو حدث خطأ: ' + result.error.message)
      else {
        setItems(old => old.filter(row => row.id !== item.id))
        if (editing === item.id) reset()
        setNotice('تم حذف الخامة')
      }
    } catch (cause) {
      setError('تعذر حذف الخامة: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setBusy(false)
    }
  }

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return items.filter(item => !term || item.name.toLocaleLowerCase().includes(term))
  }, [items, search])
  const suggestions = useMemo(() => {
    const term = name.trim().toLocaleLowerCase()
    return inventoryNames.filter(item => !term || item.toLocaleLowerCase().includes(term))
  }, [inventoryNames, name])

  return <section className="menu-admin-card menu-resource-card" dir="rtl">
    <div className="menu-products-heading"><div><h2>خامات المنيو</h2><small>أسماء ووحدات مرجعية للوصفات فقط، بدون أرصدة أو حسابات مخزون. يمكنك اختيار اسم من المخزن أو كتابة اسم جديد.</small></div>
      <div className="menu-resource-actions"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن خامة..."/><button className="menu-refresh" onClick={() => void load()} disabled={busy}><RefreshCw size={15}/> تحديث</button></div>
    </div>
    {canOpen('menu.ingredients.manage')&&<div className="menu-inline-editor menu-material-editor">
      <input list="inventory-material-name-suggestions" value={name} onChange={e => setName(e.target.value)} placeholder="اكتب اسم الخامة أو اختار من خامات المخزن، مثال: موتزاريلا"/>
      <datalist id="inventory-material-name-suggestions">
        {suggestions.map(item => <option key={item} value={item}/>)}
      </datalist>
      <select value={unit} onChange={e => setUnit(e.target.value)}><option value="">اختر وحدة القياس</option>{units.map(item => <option key={item} value={item}>{item}</option>)}<option value="custom">وحدة جديدة...</option></select>
      {unit === 'custom' && <input value={customUnit} onChange={e => setCustomUnit(e.target.value)} placeholder="اكتب وحدة القياس الجديدة"/>}
      <div><button onClick={() => void save()} disabled={busy || !name.trim() || (unit === 'custom' && !customUnit.trim())}>{busy ? 'جاري الحفظ...' : editing ? 'حفظ التعديل' : 'إضافة خامة'}</button>{editing && <button onClick={reset} title="إلغاء"><X size={14}/></button>}</div>
    </div>}
    {error && <div className="menu-alert">{error}</div>}{notice && <div className="menu-notice">{notice}</div>}
    {busy && !items.length ? <div className="menu-empty">جاري تحميل الخامات...</div> : visible.length ? <div className="menu-products-table-wrap"><table className="menu-products-table"><thead><tr><th>اسم الخامة</th><th>وحدة القياس</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {visible.map(item => <tr key={item.id}><td><b>{item.name}</b></td><td>{item.base_unit}</td><td><span className={'menu-status ' + (item.is_active ? 'on' : 'off')}>{item.is_active ? 'نشطة' : 'متوقفة'}</span></td><td className="menu-row-actions">{canOpen('menu.ingredients.manage')&&<><button title="تعديل الاسم والوحدة" onClick={() => startEdit(item)} disabled={busy}><Pencil size={15}/></button><button title={item.is_active ? 'إيقاف' : 'تفعيل'} onClick={() => void toggle(item)} disabled={busy}>{item.is_active ? 'إيقاف' : 'تفعيل'}</button><button title="حذف" onClick={() => void remove(item)} disabled={busy}><Trash2 size={15}/></button></>}</td></tr>)}
    </tbody></table></div> : <div className="menu-empty">لا توجد خامات. أضف اسم الخامة ووحدة قياسها من النموذج.</div>}
  </section>
}
