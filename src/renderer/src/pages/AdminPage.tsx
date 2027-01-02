import { useEffect, useState } from 'react'
import { formatBusinessDate } from '../lib/businessDay'
import { MakerContactDialog } from '../components/MakerContact'
import LicenceCard from '../components/LicenceCard'
import { supabase } from '../lib/supabase'
import { LayoutDashboard, Store, Users, Package, ShieldCheck, ChevronLeft, LogOut, Printer, Warehouse, Calculator, Clock3, Wallet, ExternalLink, Monitor, Laptop, BadgeCheck, MessageSquareWarning, DatabaseBackup, IdCard } from 'lucide-react'
import { fetchUnreadComplaints } from '../lib/complaints'
import { useShopScreens } from '../lib/shopScreens'
import logoUrl from '../assets/egsoft-logo.png'

type Props = { onOpenLoyalty: () => void; onOpenDevices: () => void; onOpenBackups: () => void; onOpenPos: () => void; onOpenMenu: () => void; onOpenPrinters: () => void; onOpenInventory: () => void; onOpenEmployees: () => void; onOpenAttendance: () => void; onOpenRevenue: () => void; onOpenUsers: () => void; onOpenKds: () => void; onOpenComplaints: () => void; isOwner: boolean; onOpenInNewWindow: (page: string) => void; onLogout: () => void; canOpen: (permission: string) => boolean }

export default function AdminPage({ onOpenLoyalty, onOpenDevices, onOpenBackups, onOpenPos, onOpenMenu, onOpenPrinters, onOpenInventory, onOpenEmployees, onOpenAttendance, onOpenRevenue, onOpenUsers, onOpenKds, onOpenComplaints, isOwner, onOpenInNewWindow, onLogout, canOpen }: Props) {
  // عدد الشكاوى الجديدة: بيتسأل كل دقيقة، عشان صاحب المحل يشوف إن فيه رسالة مستنية
  // من غير ما يفتح الشاشة.
  const [unreadComplaints, setUnreadComplaints] = useState(0)
  useEffect(() => {
    if (!isOwner) return
    let alive = true
    const ask = () => { void fetchUnreadComplaints().then((count) => { if (alive) setUnreadComplaints(count) }) }
    ask()
    const timer = window.setInterval(ask, 60 * 1000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [isOwner])
  const [makerOpen, setMakerOpen] = useState(false)
  // الشاشات اللي المحل قفلها من الإعدادات: بختفي مدخلها من القايمة ومن الاختصارات.
  const screens = useShopScreens()
  const kdsOn = screens.kitchen || screens.reception
  // اسم المطعم والفرع من قاعدة البيانات، مش مكتوبين في الكود.
  const [restaurantName, setRestaurantName] = useState('')
  const [businessDayDate, setBusinessDayDate] = useState('')
  const [branchName, setBranchName] = useState('')
  // اسم المستخدم اللي داخل بالفعل، بدل ما الشاشة تقول "مدير النظام" لأي حد بيدخل.
  const [currentUser, setCurrentUser] = useState<{ displayName: string; username: string }>({ displayName: '', username: '' })
  useEffect(() => {
    const loadNames = async () => {
      if (!supabase) return
      const [restaurant, branch] = await Promise.all([
        supabase.from('restaurants').select('name').order('is_active',{ascending:false}).limit(1).maybeSingle(),
        supabase.from('branches').select('id,name').eq('is_active', true).order('created_at').limit(1).maybeSingle()
      ])
      setRestaurantName(String((restaurant.data as { name?: string | null } | null)?.name || ''))
      setBranchName(String((branch.data as { name?: string | null } | null)?.name || ''))
      if (branch.data?.id) {
        const day = await supabase.from('business_days').select('business_date').eq('branch_id', (branch.data as { id?: string }).id).eq('status', 'open').order('opened_at', { ascending: false }).limit(1).maybeSingle()
        setBusinessDayDate(String((day.data as { business_date?: string } | null)?.business_date || ''))
      }
    }
    const loadCurrentUser = async () => {
      if (!supabase) return
      const { data } = await supabase.auth.getUser()
      const user = data?.user
      if (!user) return
      const meta = (user.user_metadata || {}) as { display_name?: string; username?: string }
      let displayName = String(meta.display_name || '').trim()
      let username = String(meta.username || '').trim()
      if (!displayName) {
        const profile = await supabase.from('app_users').select('display_name,username').eq('id', user.id).maybeSingle()
        if (profile.data) {
          displayName = String((profile.data as { display_name?: string | null }).display_name || '').trim()
          username = username || String((profile.data as { username?: string | null }).username || '').trim()
        }
      }
      setCurrentUser({ displayName, username })
    }
    void loadNames()
    void loadCurrentUser()
  }, [])
  return <div className="admin-shell" dir="rtl">
    <aside className="admin-sidebar">
      <div className="admin-brand"><img src={logoUrl} alt="EG SOFT" /><div><b>EG SOFT</b><small>نظام إدارة المطاعم</small></div></div>
      <div className="admin-restaurant"><span className="admin-restaurant-icon"><Store size={18}/></span><div><b>{restaurantName || 'مطعم'}</b><small>{branchName || 'فرع رئيسي'}</small></div></div>
      <div className="admin-menu-title">القائمة الرئيسية</div>
      {canOpen("pos.view") && <div className="admin-menu-row"><button className="admin-menu-item active" onClick={onOpenPos}><LayoutDashboard size={19}/><span>الإدارة الشاملة</span><ChevronLeft size={16} className="admin-menu-arrow"/></button><button className="admin-open-window" type="button" title="فتح الإدارة الشاملة في نافذة جديدة" aria-label="فتح الإدارة الشاملة في نافذة جديدة" onClick={() => onOpenInNewWindow('pos')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-title admin-menu-title-spaced">الاستخدام اليومي</div>
      {screens.inventory && canOpen("inventory.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenInventory}><Warehouse size={18}/><span>إدارة المخزن</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة المخزن في نافذة جديدة" aria-label="فتح إدارة المخزن في نافذة جديدة" onClick={() => onOpenInNewWindow('inventory')}><ExternalLink size={15}/></button></div>}
      {isOwner && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenComplaints}><MessageSquareWarning size={18}/><span>شكاوى العملاء</span>{unreadComplaints ? <b className="admin-menu-badge">{unreadComplaints}</b> : null}<ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح الشكاوى في نافذة جديدة" aria-label="فتح الشكاوى في نافذة جديدة" onClick={() => onOpenInNewWindow('complaints')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenLoyalty}><IdCard size={18}/><span>كارت الولاء</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح كارت الولاء في نافذة جديدة" aria-label="فتح كارت الولاء في نافذة جديدة" onClick={() => onOpenInNewWindow('loyalty')}><ExternalLink size={15}/></button></div>
      {canOpen("menu.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenMenu}><Package size={18}/><span>إدارة المنيو</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة المنيو في نافذة جديدة" aria-label="فتح إدارة المنيو في نافذة جديدة" onClick={() => onOpenInNewWindow('menu')}><ExternalLink size={15}/></button></div>}
      {canOpen("revenue.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenRevenue}><Wallet size={18}/><span>الإيراد اليومي</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح الإيراد اليومي في نافذة جديدة" aria-label="فتح الإيراد اليومي في نافذة جديدة" onClick={() => onOpenInNewWindow('revenue')}><ExternalLink size={15}/></button></div>}
      {canOpen("employees.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenEmployees}><Users size={18}/><span>إدارة الموظفين</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة الموظفين في نافذة جديدة" aria-label="فتح إدارة الموظفين في نافذة جديدة" onClick={() => onOpenInNewWindow('employees')}><ExternalLink size={15}/></button></div>}
      {canOpen("attendance.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenAttendance}><Clock3 size={18}/><span>الحضور والانصراف</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح الحضور والانصراف في نافذة جديدة" aria-label="فتح الحضور والانصراف في نافذة جديدة" onClick={() => onOpenInNewWindow('attendance')}><ExternalLink size={15}/></button></div>}
      {kdsOn && canOpen("kds.manage") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenKds}><Monitor size={18}/><span>إدارة شاشات التشغيل</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة شاشات التشغيل في نافذة جديدة" aria-label="فتح إدارة شاشات التشغيل في نافذة جديدة" onClick={() => onOpenInNewWindow('kds')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-title admin-menu-title-spaced">الإعدادات</div>
      {canOpen("users.manage") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenUsers}><ShieldCheck size={18}/><span>المستخدمون والصلاحيات</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح المستخدمون والصلاحيات في نافذة جديدة" aria-label="فتح المستخدمون والصلاحيات في نافذة جديدة" onClick={() => onOpenInNewWindow('users')}><ExternalLink size={15}/></button></div>}
      {canOpen("printers.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenPrinters}><Printer size={18}/><span>إدارة الطابعات والطاولات</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة الطابعات والطاولات في نافذة جديدة" aria-label="فتح إدارة الطابعات والطاولات في نافذة جديدة" onClick={() => onOpenInNewWindow('printers')}><ExternalLink size={15}/></button></div>}
      {isOwner && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenBackups}><DatabaseBackup size={18}/><span>النسخ الاحتياطية</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح النسخ الاحتياطية في نافذة جديدة" aria-label="فتح النسخ الاحتياطية في نافذة جديدة" onClick={() => onOpenInNewWindow('backups')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenDevices}><Laptop size={18}/><span>إعدادات الجهاز ده</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إعدادات الجهاز في نافذة جديدة" aria-label="فتح إعدادات الجهاز في نافذة جديدة" onClick={() => onOpenInNewWindow('devices')}><ExternalLink size={15}/></button></div>
      <button type="button" className="rail-link" onClick={() => setMakerOpen(true)}><ShieldCheck size={16}/> الشركة المصنعة</button>
      <div className="admin-sidebar-footer"><ShieldCheck size={16}/> لوحة تحكم الإدارة</div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><div><b>لوحة التحكم</b><small>مرحباً بك في نظام EG SOFT لإدارة المطاعم</small></div><div className="admin-user"><span>{(currentUser.displayName || 'م').trim().charAt(0)}</span><div><b>{currentUser.displayName || 'مدير النظام'}</b><small dir="ltr">{currentUser.username ? '@' + currentUser.username : 'Administrator'}</small></div><button className="admin-logout" onClick={onLogout}><LogOut size={15}/> تسجيل الخروج</button></div></header>
      <section className="admin-welcome"><div className="admin-welcome-copy"><span className="admin-eyebrow">EG SOFT · RESTAURANT POS</span><h1>الإدارة الشاملة</h1><p className="admin-business-day">يوم التشغيل الحالي: <strong>{businessDayDate ? formatBusinessDate(businessDayDate) : '—'}</strong></p><p>من هنا تقدر تدخل على نظام تشغيل المطعم وتتابع إدارة الطلبات والصالة والدليفري والتيك أواي.</p>{canOpen("pos.view") && <button onClick={onOpenPos}>فتح شاشة POS <ChevronLeft size={17}/></button>}</div><div className="admin-welcome-art"><div className="admin-art-circle"><LayoutDashboard size={64}/></div><span>POS MANAGEMENT</span></div></section>
      <LicenceCard />
      <section className="admin-shortcuts">
        {canOpen("pos.view") && <button className="admin-shortcut primary" onClick={onOpenPos}><span className="admin-shortcut-icon"><LayoutDashboard size={23}/></span><span><b>الإدارة الشاملة</b><small>فتح شاشة نقاط البيع POS</small></span><ChevronLeft size={18}/></button>}
        {canOpen("menu.view") && <button className="admin-shortcut primary" onClick={onOpenMenu}><span className="admin-shortcut-icon"><Package size={23}/></span><span><b>إدارة المنيو</b><small>إضافة وتعديل أصناف المطعم</small></span><ChevronLeft size={18}/></button>}
        {canOpen("printers.view") && <button className="admin-shortcut primary" onClick={onOpenPrinters}><span className="admin-shortcut-icon"><Printer size={23}/></span><span><b>إدارة الطابعات والطاولات</b><small>الطابعات والصالات والمناطق والطاولات</small></span><ChevronLeft size={18}/></button>}
        {kdsOn && canOpen("kds.manage") && <button className="admin-shortcut primary" onClick={onOpenKds}><span className="admin-shortcut-icon"><Monitor size={23}/></span><span><b>إدارة شاشات التشغيل</b><small>إضافة شاشات المطبخ والبار والريسيبشن</small></span><ChevronLeft size={18}/></button>}
        <button className="admin-shortcut primary" onClick={onOpenDevices}><span className="admin-shortcut-icon"><Laptop size={23}/></span><span><b>إعدادات الجهاز ده</b><small>طابعة الجهاز، رفع الفرع، والفتح مع الويندوز</small></span><ChevronLeft size={18}/></button>
        {isOwner && <button className="admin-shortcut primary" onClick={onOpenBackups}><span className="admin-shortcut-icon"><DatabaseBackup size={23}/></span><span><b>النسخ الاحتياطية</b><small>شوف نسخة أي يوم: أوردراتها وإيرادها وإقفالها</small></span><ChevronLeft size={18}/></button>}
        {screens.inventory && canOpen("inventory.view") && <button className="admin-shortcut primary" onClick={onOpenInventory}><span className="admin-shortcut-icon"><Warehouse size={23}/></span><span><b>إدارة المخزن</b><small>أرصدة الخامات والطلبيات والطباعة</small></span><ChevronLeft size={18}/></button>}
        {isOwner && <button className="admin-shortcut primary" onClick={onOpenComplaints}><span className="admin-shortcut-icon"><MessageSquareWarning size={23}/></span><span><b>شكاوى العملاء{unreadComplaints ? ` (${unreadComplaints})` : ''}</b><small>الشكاوى اللي العملاء بيبعتها من الكود اللي على الفاتورة</small></span><ChevronLeft size={18}/></button>}
        {canOpen("revenue.view") && <button className="admin-shortcut primary" onClick={onOpenRevenue}><span className="admin-shortcut-icon"><Wallet size={23}/></span><span><b>الإيراد اليومي</b><small>إجمالي المبيعات والكاش والفيزا وإيراد كل بارتشن</small></span><ChevronLeft size={18}/></button>}
        {canOpen("employees.view") && <button className="admin-shortcut primary" onClick={onOpenEmployees}><span className="admin-shortcut-icon"><Users size={23}/></span><span><b>إدارة الموظفين</b><small>بيانات الموظفين والرواتب والحضور</small></span><ChevronLeft size={18}/></button>}
        {canOpen("attendance.view") && <button className="admin-shortcut primary" onClick={onOpenAttendance}><span className="admin-shortcut-icon"><Clock3 size={23}/></span><span><b>الحضور والانصراف</b><small>تسجيل حركات الموظفين ومراجعتها</small></span><ChevronLeft size={18}/></button>}
      </section>
    </main>
    <MakerContactDialog open={makerOpen} onClose={() => setMakerOpen(false)} />
  </div>
}
