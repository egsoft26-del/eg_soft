import { useEffect, useState } from 'react'
import { ArrowRight, Monitor, Plus, Power, ExternalLink, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { normalizeIntegerInput } from '../lib/numbers'
import { useShopScreens } from '../lib/shopScreens'
import { allOrderSections, buildProductSections, countItemsPerSection, normalizeOrderSections, orderSectionLabel, sectionsLabel, toggleOrderSection, type OrderSection } from '../lib/kdsSections'
import { announceOrderReady, canAnnounce, resolveAnnouncementLanguage, type AnnouncementLanguagePreference } from '../lib/readyAnnouncement'
import { clipFiles } from '../lib/announcerClipFiles'
import { askConfirm } from '../lib/dialogs'

type Partition = { id: string; name: string }
type Station = { id: string; name: string; station_type: 'department' | 'reception'; partition_id: string | null; order_types: string[] | null; announce_ready: boolean; announce_language: string; is_active: boolean; sort_order: number; grid_columns: number; grid_rows: number; alert_after_minutes: number }
type Props = { onBack: () => void }

export default function KdsManagementPage({ onBack, canOpen }: { onBack: () => void; canOpen: (permission: string) => boolean }) {
  // شاشات المحل: المفتاح واحد، فلو مقفول مفيش شاشة مطبخ ولا ريسيبشن ولا أي شاشة بتفتح.
  const screens = useShopScreens()
  const stationOpen = (station: Station) => station.station_type === 'department' ? screens.kitchen : screens.reception
  const [restaurantId, setRestaurantId] = useState('')
  const [branchId, setBranchId] = useState('')
  const [partitions, setPartitions] = useState<Partition[]>([])
  // كل أقسام المنيو، حتى المتوقفة: الشاشة القديمة اللي قسمها مش في القائمة لازم يبان إنها مش مربوطة وتنفع تتغيّر.
  const [allPartitions, setAllPartitions] = useState<Partition[]>([])
  // كام صنف في المنيو على كل قسم: بيتقال جنب القسم في الاختيار عشان يبان القسم اللي فيه أصناف فعلًا.
  const [sectionCounts, setSectionCounts] = useState<Record<string, number>>({})
  const [stations, setStations] = useState<Station[]>([])
  const [gridDrafts, setGridDrafts] = useState<Record<string, { columns: number; rows: number; alertMinutes: number }>>({})
  // الأقسام اللي شاشة الريسيبشن بتخدمها: بتتحفظ مع إعدادات الشاشة نفسها.
  const [sectionDrafts, setSectionDrafts] = useState<Record<string, OrderSection[]>>({})
  // قسم الشاشة الموجودة: بيتغير من غير ما يمسح الشاشة ويعملها تاني.
  const [stationPartitionDrafts, setStationPartitionDrafts] = useState<Record<string, string>>({})
  const [name, setName] = useState('')
  const [stationType, setStationType] = useState<'department' | 'reception'>('department')
  const [partitionId, setPartitionId] = useState('')
  const [newSections, setNewSections] = useState<OrderSection[]>(allOrderSections)
  // الإعلان الصوتي: مفتاح لكل شاشة ريسيبشن، ولغة تلقائي/عربي/إنجليزي. الافتراضي مقفول وتلقائي.
  const [newAnnounce, setNewAnnounce] = useState(false)
  const [newAnnounceLanguage, setNewAnnounceLanguage] = useState<AnnouncementLanguagePreference>('auto')
  const [announceDrafts, setAnnounceDrafts] = useState<Record<string, boolean>>({})
  const [languageDrafts, setLanguageDrafts] = useState<Record<string, AnnouncementLanguagePreference>>({})
  const [voiceNote, setVoiceNote] = useState('')
  // مقاطع الصوت الاحترافي بتتحط مع البرنامج نفسه، فإما موجودة كلها أو ناقصة كلها.
  const clipsAr = canAnnounce(clipFiles, 'ar')
  const clipsEn = canAnnounce(clipFiles, 'en')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    if (!supabase) { setError('قاعدة البيانات غير متصلة'); return }
    setBusy(true); setError('')
    const branch = await supabase.from('branches').select('id,restaurant_id').eq('is_active', true).order('created_at').limit(1).maybeSingle()
    if (branch.error || !branch.data) { setError(describeDbError(branch.error, 'لا يوجد فرع نشط')); setBusy(false); return }
    setBranchId(branch.data.id); setRestaurantId(branch.data.restaurant_id)
    const [parts, rows] = await Promise.all([
      supabase.from('menu_partitions').select('id,name').eq('restaurant_id', branch.data.restaurant_id).eq('is_active', true).order('sort_order').order('name'),
      supabase.from('kds_stations').select('id,name,station_type,partition_id,order_types,announce_ready,announce_language,is_active,sort_order,grid_columns,grid_rows,alert_after_minutes').eq('branch_id', branch.data.id).order('sort_order').order('created_at')
    ])
    if (parts.error) setError(describeDbError(parts.error, 'تعذر تنفيذ العملية')); else { setPartitions((parts.data || []) as Partition[]); setPartitionId(old => old || parts.data?.[0]?.id || '') }
    const everyPartition = await supabase.from('menu_partitions').select('id,name').eq('restaurant_id', branch.data.restaurant_id).order('sort_order').order('name')
    if (!everyPartition.error) setAllPartitions((everyPartition.data || []) as Partition[])
    if (rows.error) setError(describeDbError(rows.error, 'تعذر تنفيذ العملية')); else { const loaded = (rows.data || []) as Station[]; setStations(loaded); setGridDrafts(Object.fromEntries(loaded.map(row => [row.id, { columns: row.grid_columns || 3, rows: row.grid_rows || 2, alertMinutes: row.alert_after_minutes || 10 }]))); setSectionDrafts(Object.fromEntries(loaded.filter(row => row.station_type === 'reception').map(row => [row.id, normalizeOrderSections(row.order_types)]))); setStationPartitionDrafts(Object.fromEntries(loaded.filter(row => row.station_type === 'department').map(row => [row.id, row.partition_id || '']))); setAnnounceDrafts(Object.fromEntries(loaded.filter(row => row.station_type === 'reception').map(row => [row.id, row.announce_ready === true]))); setLanguageDrafts(Object.fromEntries(loaded.filter(row => row.station_type === 'reception').map(row => [row.id, (row.announce_language === 'ar' || row.announce_language === 'en' ? row.announce_language : 'auto') as AnnouncementLanguagePreference]))); }
    // أصناف المنيو على كل قسم: لو القراءة اتقفلت بالصلاحيات بنسيب الأعداد فاضية والاختيار يشتغل عادي.
    const [menuProducts, menuCategories] = await Promise.all([
      supabase.from('products').select('id,category_id'),
      supabase.from('menu_categories').select('id,partition_id')
    ])
    if (!menuProducts.error && !menuCategories.error) setSectionCounts(countItemsPerSection(buildProductSections(menuProducts.data || [], menuCategories.data || [])))
    setBusy(false)
  }

  useEffect(() => { void load() }, [])

  const addStation = async () => {
    if (!supabase || !restaurantId || !branchId) return
    if (!name.trim()) { setError('اكتب اسم الشاشة'); return }
    if (stationType === 'department' && !partitionId) { setError('اختار القسم المسؤول عن الشاشة'); return }
    if (stationType === 'reception' && !newSections.length) { setError('اختار قسم واحد على الأقل للشاشة: صالة أو تيك أواي أو دليفري'); return }
    setBusy(true); setError(''); setNotice('')
    const payload: { restaurant_id: string; branch_id: string; name: string; station_type: 'department' | 'reception'; partition_id: string | null; sort_order: number; order_types?: OrderSection[]; announce_ready?: boolean } = {
      restaurant_id: restaurantId, branch_id: branchId, name: name.trim(),
      station_type: stationType, partition_id: stationType === 'department' ? partitionId : null,
      sort_order: stations.length
    }
    // الأقسام بتتكتب لشاشة الريسيبشن بس؛ شاشة القسم بتتعرف من قسم المنيو بتاعها.
    if (stationType === 'reception') { payload.order_types = newSections; payload.announce_ready = newAnnounce }
    const result = await supabase.from('kds_stations').insert(payload)
    if (result.error) setError('تعذر إضافة الشاشة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setName(''); setNotice('تمت إضافة الشاشة'); await load() }
    setBusy(false)
  }

  const toggleStation = async (station: Station) => {
    if (!supabase) return
    setBusy(true); setError('')
    const result = await supabase.from('kds_stations').update({ is_active: !station.is_active, updated_at: new Date().toISOString() }).eq('id', station.id)
    if (result.error) setError(describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else await load()
    setBusy(false)
  }

  // حذف شاشة: بيتأكد الأول، ومابيسيبش حاجة معلّقة. الأوردرات والطابعات مربوطة بالأقسام
  // مش بالشاشة، فحذف الشاشة مش بيلمس أي أوردر ولا أي طابعة؛ اللي بيحصل إن أي نافذة
  // مفتوحة على الشاشة دي بتقول «الشاشة غير موجودة» وتتوقف.
  const deleteStation = async (station: Station) => {
    if (!supabase) return
    const confirmed = await askConfirm('تأكيد حذف شاشة «' + station.name + '»؟\n\nالشاشة هتقف على طول، وأي نافذة مفتوحة عليها هتقول إنها مش موجودة. الأوردرات والطابعات مش بتتأثر لأنها مربوطة بالأقسام مش بالشاشة.')
    if (!confirmed) return
    setBusy(true); setError(''); setNotice('')
    const result = await supabase.from('kds_stations').delete().eq('id', station.id)
    if (result.error) setError('تعذر حذف الشاشة: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice('اتحذفت شاشة «' + station.name + '»'); await load() }
    setBusy(false)
  }

  const saveGrid = async (station: Station) => {
    if (!supabase) return
    const draft = gridDrafts[station.id] || { columns: 3, rows: 2, alertMinutes: 10 }
    const sections = normalizeOrderSections(sectionDrafts[station.id] || station.order_types)
    const chosenPartition = stationPartitionDrafts[station.id] || (allPartitions.some(part => part.id === station.partition_id) ? station.partition_id || '' : '')
    if (station.station_type !== 'reception' && !chosenPartition) { setError('اختار القسم المسؤول عن الشاشة'); return }
    if (station.station_type === 'reception' && !sections.length) { setError('شاشة الريسيبشن لازم تخدم قسم واحد على الأقل'); return }
    setBusy(true); setError(''); setNotice('')
    const changes = { grid_columns: draft.columns, grid_rows: draft.rows, alert_after_minutes: draft.alertMinutes, updated_at: new Date().toISOString(), ...(station.station_type === 'reception' ? { order_types: sections, announce_ready: announceDrafts[station.id] === true } : { partition_id: chosenPartition }) }
    const result = await supabase.from('kds_stations').update(changes).eq('id', station.id)
    if (result.error) setError('تعذر حفظ توزيع الأوردرات: ' + describeDbError(result.error, 'تعذر تنفيذ العملية'))
    else { setNotice('تم حفظ عدد الأوردرات الظاهرة للشاشة'); await load() }
    setBusy(false)
  }

  const openStation = async (station: Station) => {
    const result = await window.egsoft.openWindow('kds-screen:' + station.id)
    if (!result.ok) setError(result.message || 'تعذر فتح شاشة القسم')
  }

  const partitionName = (id: string | null) => allPartitions.find(part => part.id === id)?.name || partitions.find(part => part.id === id)?.name || 'غير محدد'

  return <div className="kds-admin-page" dir="rtl">
    <header className="kds-admin-header">
      <button type="button" className="kds-back-btn" onClick={onBack}><ArrowRight size={18}/> رجوع للإدارة</button>
      <div><h1>إدارة شاشات التشغيل</h1><p>أضف شاشة لكل قسم أو أكثر، وافتح كل شاشة في نافذة مستقلة.</p></div>
    </header>
    <section className="kds-admin-panel">
      <h2><Plus size={19}/> إضافة شاشة جديدة</h2>
      <div className="kds-station-form">
        <label>اسم الشاشة<input value={name} onChange={e => setName(e.target.value)} placeholder="مثال: شاشة المطبخ الرئيسية" /></label>
        <label>نوع الشاشة<select value={stationType} onChange={e => setStationType(e.target.value as 'department' | 'reception')}><option value="department">شاشة قسم تشغيل</option><option value="reception">شاشة الريسيبشن / الاستلام</option></select></label>
        {stationType === 'department' && <label>القسم المسؤول<select value={partitionId} onChange={e => setPartitionId(e.target.value)}><option value="">اختار القسم</option>{partitions.map(part => <option key={part.id} value={part.id}>{sectionCounts[part.id] !== undefined ? part.name + ' — ' + sectionCounts[part.id] + ' صنف' : part.name}</option>)}</select><small className="kds-section-hint">الشاشة بتعرض أصناف القسم اللي في المنيو، ومحتاجة القسم بس: الطابعة اختيارية ومستقلة، والشاشة بتشتغل من غيرها.</small></label>}
        {stationType === 'reception' && <div className="kds-section-picker"><small>الأقسام اللي الشاشة بتخدمها</small><div className="kds-section-options">{allOrderSections.map(section => <label key={section} className={newSections.includes(section) ? 'is-on' : ''}><input type="checkbox" checked={newSections.includes(section)} onChange={() => setNewSections(old => toggleOrderSection(old, section))} />{orderSectionLabel(section)}</label>)}</div><small className="kds-section-hint">الشاشة بتعرض أوردرات الأقسام المعلّمة بس. اختار واحد على الأقل.</small></div>}
        {stationType === 'reception' && <label className="kds-announce-toggle"><input type="checkbox" checked={newAnnounce} onChange={e => setNewAnnounce(e.target.checked)} /><span>إعلان صوتي لما الأوردر يخلص</span></label>}
        {stationType === 'reception' && newAnnounce && <label>لغة الإعلان<select value={newAnnounceLanguage} onChange={e => setNewAnnounceLanguage(e.target.value as AnnouncementLanguagePreference)}><option value="auto">تلقائي (لغة الجهاز)</option><option value="ar">عربي</option><option value="en">إنجليزي</option></select></label>}
        <button type="button" className="kds-primary-btn" disabled={busy || !canOpen('kds.manage')} onClick={() => void addStation()}><Plus size={17}/> إضافة الشاشة</button>
      </div>
      {stationType === 'department' && partitions.length === 0 && <p className="kds-warning">لا توجد أقسام منيو نشطة. أضف الأقسام أولاً من إدارة المنيو.</p>}
      {stationType === 'reception' && newAnnounce && !(resolveAnnouncementLanguage(newAnnounceLanguage) === 'ar' ? clipsAr : clipsEn) && <p className="kds-warning">{resolveAnnouncementLanguage(newAnnounceLanguage) === 'ar' ? 'مقاطع الصوت الاحترافي مش متسطّبة في النسخة دي، فالإعلان هيبقى جرس قصير بس. (المقاطع بتتحط مع البرنامج نفسه، مش على الجهاز.)' : 'The recorded announcement clips are missing from this build, so it will be a short chime only.'}</p>}
      {!screens.kitchen && <p className="kds-warning">شاشات المحل مقفولة من الإعدادات: مفيش شاشة مطبخ ولا ريسيبشن، والأوردر بيكمل من الكاشير.</p>}
    </section>
    {error && <div className="kds-error">{error}</div>}
    {notice && <div className="kds-notice">{notice}</div>}
    <section className="kds-admin-panel">
      <div className="kds-list-heading"><h2><Monitor size={19}/> الشاشات المسجلة</h2><button type="button" onClick={() => void load()} disabled={busy}>تحديث</button></div>
      {stations.length === 0 ? <div className="kds-empty">{error ? 'تعذر تحميل الشاشات: ' + error : 'لسه مفيش شاشات مضافة على الفرع ده. لو انت أضفت شاشات قبل كده، فده معناه إن الصلاحية أو سياسة القراءة على قاعدة البيانات مش بتعرضها للمستخدم ده.'}</div> : <div className="kds-station-list">
        {stations.map(station => <article className={'kds-station-row' + (!station.is_active ? ' is-disabled' : '')} key={station.id}>
          <div className="kds-station-icon"><Monitor size={22}/></div>
          <div className="kds-station-info"><strong>{station.name}</strong><span>{station.station_type === 'reception' ? 'استلام: ' + sectionsLabel(normalizeOrderSections(station.order_types)) : 'قسم: ' + partitionName(station.partition_id) + (station.partition_id && sectionCounts[station.partition_id] !== undefined ? ' · ' + sectionCounts[station.partition_id] + ' صنف في المنيو' : '')}</span><small>{station.is_active ? 'مفعّلة' : 'متوقفة'}</small><div className="kds-grid-settings">{station.station_type !== 'reception' && <label>القسم<select value={stationPartitionDrafts[station.id] || (allPartitions.some(part => part.id === station.partition_id) ? station.partition_id || '' : '')} onChange={e => setStationPartitionDrafts(old => ({ ...old, [station.id]: e.target.value }))}><option value="">اختار القسم</option>{(allPartitions.length ? allPartitions : partitions).map(part => <option key={part.id} value={part.id}>{sectionCounts[part.id] !== undefined ? part.name + ' — ' + sectionCounts[part.id] + ' صنف' : part.name}</option>)}</select>{!stationPartitionDrafts[station.id] && !allPartitions.some(part => part.id === station.partition_id) && <small className="kds-warning">الشاشة دي مش مربوطة بقسم موجود، فمفيش أصناف هتوصلها. اختار القسم واحفظ.</small>}{sectionCounts[stationPartitionDrafts[station.id] || station.partition_id || ''] === 0 && <small className="kds-warning">القسم ده مفيهوش أصناف في المنيو، فالشاشة هتفضل فاضية. اختار القسم اللي أصنافك متسجلة عليه، أو حط أصناف القسم تحت القسم ده من إدارة المنيو.</small>}</label>}{station.station_type === 'reception' && <div className="kds-section-picker inline"><small>الأقسام</small><div className="kds-section-options">{allOrderSections.map(section => <label key={section} className={(sectionDrafts[station.id] || []).includes(section) ? 'is-on' : ''}><input type="checkbox" checked={(sectionDrafts[station.id] || []).includes(section)} onChange={() => setSectionDrafts(old => ({ ...old, [station.id]: toggleOrderSection(old[station.id] || normalizeOrderSections(station.order_types), section) }))} />{orderSectionLabel(section)}</label>)}</div></div>}<label>بالطول (صفوف)<input type="text" inputMode="numeric" value={gridDrafts[station.id]?.rows ?? 2} onChange={e => setGridDrafts(old => ({ ...old, [station.id]: { ...(old[station.id] || { columns: 3, rows: 2, alertMinutes: 10 }), rows: Math.min(6, Math.max(1, Number(normalizeIntegerInput(e.target.value)) || 1)) } }))} /></label><label>بالعرض (أعمدة)<input type="text" inputMode="numeric" value={gridDrafts[station.id]?.columns ?? 3} onChange={e => setGridDrafts(old => ({ ...old, [station.id]: { ...(old[station.id] || { columns: 3, rows: 2, alertMinutes: 10 }), columns: Math.min(8, Math.max(1, Number(normalizeIntegerInput(e.target.value)) || 1)) } }))} /></label><label>تنبيه بعد (دقيقة)<input type="text" inputMode="numeric" value={gridDrafts[station.id]?.alertMinutes ?? 10} onChange={e => setGridDrafts(old => ({ ...old, [station.id]: { ...(old[station.id] || { columns: 3, rows: 2, alertMinutes: 10 }), alertMinutes: Math.min(240, Math.max(1, Number(normalizeIntegerInput(e.target.value)) || 1)) } }))} /></label>{station.station_type === 'reception' && <div className="kds-announce-box"><label className="kds-announce-toggle"><input type="checkbox" checked={announceDrafts[station.id] === true} onChange={e => setAnnounceDrafts(old => ({ ...old, [station.id]: e.target.checked }))} /><span>إعلان صوتي</span></label><select value={languageDrafts[station.id] || 'auto'} onChange={e => setLanguageDrafts(old => ({ ...old, [station.id]: e.target.value as AnnouncementLanguagePreference }))}><option value="auto">تلقائي</option><option value="ar">عربي</option><option value="en">إنجليزي</option></select><button type="button" className="kds-voice-test" onClick={() => { const language = resolveAnnouncementLanguage(languageDrafts[station.id] || station.announce_language); void announceOrderReady({ order_number: 105 }, { files: clipFiles, language }).then(result => setVoiceNote(result.spoken ? 'الصوت الاحترافي شغال: ' + (language === 'ar' ? 'اتسمع عربي.' : 'It played in English.') : result.reason === 'clips-missing' ? 'مقاطع الصوت مش متسطّبة في النسخة دي، فضرب جرس بس.' : 'الجهاز ده مايدعمش تشغيل الصوت.') ) }}>جرّب الصوت</button>{announceDrafts[station.id] === true && !(resolveAnnouncementLanguage(languageDrafts[station.id] || station.announce_language) === 'ar' ? clipsAr : clipsEn) && <small className="kds-voice-missing">مقاطع الصوت للغة دي مش متسطّبة: هيتضرب جرس بدل الكلام.</small>}</div>}<button type="button" disabled={busy || !canOpen('pos.view')} onClick={() => void saveGrid(station)}>حفظ الإعدادات</button><small>هيظهر { (gridDrafts[station.id]?.rows ?? 2) * (gridDrafts[station.id]?.columns ?? 3) } أوردر كحد أقصى</small></div></div>
          <div className="kds-station-actions">
            <button type="button" className="kds-open-btn" disabled={!station.is_active || !stationOpen(station)} onClick={() => void openStation(station)}><ExternalLink size={16}/> فتح الشاشة</button>
            <button type="button" className="kds-toggle-btn" disabled={busy || !canOpen('kds.manage')} onClick={() => void toggleStation(station)}><Power size={16}/>{station.is_active ? 'إيقاف' : 'تفعيل'}</button><button type="button" className="kds-delete-btn" disabled={busy || !canOpen('kds.manage')} onClick={() => void deleteStation(station)}><Trash2 size={16}/> حذف</button>
          </div>
        </article>)}
      </div>}
    </section>
  </div>
}
