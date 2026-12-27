import { useEffect, useState } from 'react'
import { MakerContactDialog } from '../components/MakerContact'
import { supabase } from '../lib/supabase'
import { LayoutDashboard, Store, Users, Package, ShieldCheck, ChevronLeft, LogOut, Printer, Warehouse, Calculator, Clock3, Wallet, ExternalLink, Monitor, Laptop, BadgeCheck } from 'lucide-react'

type Props = { onOpenDevices: () => void; onOpenSubscription: () => void; onOpenPos: () => void; onOpenMenu: () => void; onOpenPrinters: () => void; onOpenInventory: () => void; onOpenBilling: () => void; onOpenEmployees: () => void; onOpenAttendance: () => void; onOpenRevenue: () => void; onOpenUsers: () => void; onOpenKds: () => void; onOpenInNewWindow: (page: string) => void; onLogout: () => void; canOpen: (permission: string) => boolean }

export default function AdminPage({ onOpenDevices, onOpenSubscription, onOpenPos, onOpenMenu, onOpenPrinters, onOpenInventory, onOpenBilling, onOpenEmployees, onOpenAttendance, onOpenRevenue, onOpenUsers, onOpenKds, onOpenInNewWindow, onLogout, canOpen }: Props) {
  const [makerOpen, setMakerOpen] = useState(false)
  // اسم المطعم والفرع من قاعدة البيانات، مش مكتوبين في الكود.
  const [restaurantName, setRestaurantName] = useState('')
  const [branchName, setBranchName] = useState('')
  // اسم المستخدم اللي داخل بالفعل، بدل ما الشاشة تقول "مدير النظام" لأي حد بيدخل.
  const [currentUser, setCurrentUser] = useState<{ displayName: string; username: string }>({ displayName: '', username: '' })
  useEffect(() => {
    const loadNames = async () => {
      if (!supabase) return
      const [restaurant, branch] = await Promise.all([
        supabase.from('restaurants').select('name').order('is_active',{ascending:false}).limit(1).maybeSingle(),
        supabase.from('branches').select('name').eq('is_active', true).order('created_at').limit(1).maybeSingle()
      ])
      setRestaurantName(String((restaurant.data as { name?: string | null } | null)?.name || ''))
      setBranchName(String((branch.data as { name?: string | null } | null)?.name || ''))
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
      <div className="admin-brand"><img src="/egsoft-logo.svg" alt="EG SOFT" /><div><b>EG SOFT</b><small>نظام إدارة المطاعم</small></div></div>
      <div className="admin-restaurant"><span className="admin-restaurant-icon"><Store size={18}/></span><div><b>{restaurantName || 'مطعم'}</b><small>{branchName || 'فرع رئيسي'}</small></div></div>
      <div className="admin-menu-title">القائمة الرئيسية</div>
      {canOpen("pos.view") && <div className="admin-menu-row"><button className="admin-menu-item active" onClick={onOpenPos}><LayoutDashboard size={19}/><span>الإدارة الشاملة</span><ChevronLeft size={16} className="admin-menu-arrow"/></button><button className="admin-open-window" type="button" title="فتح الإدارة الشاملة في نافذة جديدة" aria-label="فتح الإدارة الشاملة في نافذة جديدة" onClick={() => onOpenInNewWindow('pos')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-title admin-menu-title-spaced">إعدادات النظام</div>
      {canOpen("menu.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenMenu}><Package size={18}/><span>إدارة المنيو</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة المنيو في نافذة جديدة" aria-label="فتح إدارة المنيو في نافذة جديدة" onClick={() => onOpenInNewWindow('menu')}><ExternalLink size={15}/></button></div>}
      {canOpen("printers.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenPrinters}><Printer size={18}/><span>إدارة الطابعات والطاولات</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة الطابعات والطاولات في نافذة جديدة" aria-label="فتح إدارة الطابعات والطاولات في نافذة جديدة" onClick={() => onOpenInNewWindow('printers')}><ExternalLink size={15}/></button></div>}
      {canOpen("kds.manage") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenKds}><Monitor size={18}/><span>إدارة شاشات التشغيل</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة شاشات التشغيل في نافذة جديدة" aria-label="فتح إدارة شاشات التشغيل في نافذة جديدة" onClick={() => onOpenInNewWindow('kds')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenDevices}><Laptop size={18}/><span>إعدادات الجهاز ده</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إعدادات الجهاز في نافذة جديدة" aria-label="فتح إعدادات الجهاز في نافذة جديدة" onClick={() => onOpenInNewWindow('devices')}><ExternalLink size={15}/></button></div>
      {canOpen("inventory.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenInventory}><Warehouse size={18}/><span>إدارة المخزن</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة المخزن في نافذة جديدة" aria-label="فتح إدارة المخزن في نافذة جديدة" onClick={() => onOpenInNewWindow('inventory')}><ExternalLink size={15}/></button></div>}
      {canOpen("billing.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenBilling}><Calculator size={18}/><span>إعدادات الحسابات</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إعدادات الحسابات في نافذة جديدة" aria-label="فتح إعدادات الحسابات في نافذة جديدة" onClick={() => onOpenInNewWindow('billing')}><ExternalLink size={15}/></button></div>}
      {canOpen("revenue.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenRevenue}><Wallet size={18}/><span>الإيراد اليومي</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح الإيراد اليومي في نافذة جديدة" aria-label="فتح الإيراد اليومي في نافذة جديدة" onClick={() => onOpenInNewWindow('revenue')}><ExternalLink size={15}/></button></div>}
      {canOpen("employees.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenEmployees}><Users size={18}/><span>إدارة الموظفين</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح إدارة الموظفين في نافذة جديدة" aria-label="فتح إدارة الموظفين في نافذة جديدة" onClick={() => onOpenInNewWindow('employees')}><ExternalLink size={15}/></button></div>}
      {canOpen("attendance.view") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenAttendance}><Clock3 size={18}/><span>الحضور والانصراف</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح الحضور والانصراف في نافذة جديدة" aria-label="فتح الحضور والانصراف في نافذة جديدة" onClick={() => onOpenInNewWindow('attendance')}><ExternalLink size={15}/></button></div>}
      <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenSubscription}><BadgeCheck size={18}/><span>اشتراك البرنامج</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح اشتراك البرنامج في نافذة جديدة" aria-label="فتح اشتراك البرنامج في نافذة جديدة" onClick={() => onOpenInNewWindow('subscription')}><ExternalLink size={15}/></button></div>
      {canOpen("users.manage") && <div className="admin-menu-row"><button className="admin-menu-static admin-menu-clickable" onClick={onOpenUsers}><ShieldCheck size={18}/><span>المستخدمون والصلاحيات</span><ChevronLeft size={15}/></button><button className="admin-open-window" type="button" title="فتح المستخدمون والصلاحيات في نافذة جديدة" aria-label="فتح المستخدمون والصلاحيات في نافذة جديدة" onClick={() => onOpenInNewWindow('users')}><ExternalLink size={15}/></button></div>}
      <button type="button" className="rail-link" onClick={() => setMakerOpen(true)}><ShieldCheck size={16}/> الشركة المصنعة</button>
      <div className="admin-sidebar-footer"><ShieldCheck size={16}/> لوحة تحكم الإدارة</div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><div><b>لوحة التحكم</b><small>مرحباً بك في نظام EG SOFT لإدارة المطاعم</small></div><div className="admin-user"><span>{(currentUser.displayName || 'م').trim().charAt(0)}</span><div><b>{currentUser.displayName || 'مدير النظام'}</b><small dir="ltr">{currentUser.username ? '@' + currentUser.username : 'Administrator'}</small></div><button className="admin-logout" onClick={onLogout}><LogOut size={15}/> تسجيل الخروج</button></div></header>
      <section className="admin-welcome"><div className="admin-welcome-copy"><span className="admin-eyebrow">EG SOFT · RESTAURANT POS</span><h1>الإدارة الشاملة</h1><p>من هنا تقدر تدخل على نظام تشغيل المطعم وتتابع إدارة الطلبات والصالة والدليفري والتيك أواي.</p>{canOpen("pos.view") && <button onClick={onOpenPos}>فتح شاشة POS <ChevronLeft size={17}/></button>}</div><div className="admin-welcome-art"><div className="admin-art-circle"><LayoutDashboard size={64}/></div><span>POS MANAGEMENT</span></div></section>
      <section className="admin-shortcuts">
        {canOpen("pos.view") && <button className="admin-shortcut primary" onClick={onOpenPos}><span className="admin-shortcut-icon"><LayoutDashboard size={23}/></span><span><b>الإدارة الشاملة</b><small>فتح شاشة نقاط البيع POS</small></span><ChevronLeft size={18}/></button>}
        {canOpen("menu.view") && <button className="admin-shortcut primary" onClick={onOpenMenu}><span className="admin-shortcut-icon"><Package size={23}/></span><span><b>إدارة المنيو</b><small>إضافة وتعديل أصناف المطعم</small></span><ChevronLeft size={18}/></button>}
        {canOpen("printers.view") && <button className="admin-shortcut primary" onClick={onOpenPrinters}><span className="admin-shortcut-icon"><Printer size={23}/></span><span><b>إدارة الطابعات والطاولات</b><small>الطابعات والصالات والمناطق والطاولات</small></span><ChevronLeft size={18}/></button>}
        {canOpen("kds.manage") && <button className="admin-shortcut primary" onClick={onOpenKds}><span className="admin-shortcut-icon"><Monitor size={23}/></span><span><b>إدارة شاشات التشغيل</b><small>إضافة شاشات المطبخ والبار والريسيبشن</small></span><ChevronLeft size={18}/></button>}
        <button className="admin-shortcut primary" onClick={onOpenDevices}><span className="admin-shortcut-icon"><Laptop size={23}/></span><span><b>إعدادات الجهاز ده</b><small>طابعة الجهاز، رفع الفرع، النسخ الاحتياطية، والفتح مع الويندوز</small></span><ChevronLeft size={18}/></button>
        {canOpen("inventory.view") && <button className="admin-shortcut primary" onClick={onOpenInventory}><span className="admin-shortcut-icon"><Warehouse size={23}/></span><span><b>إدارة المخزن</b><small>أرصدة الخامات والطلبيات والطباعة</small></span><ChevronLeft size={18}/></button>}
        {canOpen("revenue.view") && <button className="admin-shortcut primary" onClick={onOpenRevenue}><span className="admin-shortcut-icon"><Wallet size={23}/></span><span><b>الإيراد اليومي</b><small>إجمالي المبيعات والكاش والفيزا وإيراد كل بارتشن</small></span><ChevronLeft size={18}/></button>}
        {canOpen("employees.view") && <button className="admin-shortcut primary" onClick={onOpenEmployees}><span className="admin-shortcut-icon"><Users size={23}/></span><span><b>إدارة الموظفين</b><small>بيانات الموظفين والرواتب والحضور</small></span><ChevronLeft size={18}/></button>}
        {canOpen("attendance.view") && <button className="admin-shortcut primary" onClick={onOpenAttendance}><span className="admin-shortcut-icon"><Clock3 size={23}/></span><span><b>الحضور والانصراف</b><small>تسجيل حركات الموظفين ومراجعتها</small></span><ChevronLeft size={18}/></button>}
      </section>
    </main>
    <MakerContactDialog open={makerOpen} onClose={() => setMakerOpen(false)} />
  </div>
}
