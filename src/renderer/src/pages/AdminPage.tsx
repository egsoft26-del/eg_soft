import { LayoutDashboard, Store, Users, Package, ShieldCheck, ChevronLeft, LogOut, Printer, Warehouse, Calculator, Clock3, Wallet } from 'lucide-react'

type Props = { onOpenPos: () => void; onOpenMenu: () => void; onOpenPrinters: () => void; onOpenInventory: () => void; onOpenBilling: () => void; onOpenEmployees: () => void; onOpenAttendance: () => void; onOpenRevenue: () => void; onOpenUsers: () => void; onLogout: () => void; canOpen: (permission: string) => boolean }

export default function AdminPage({ onOpenPos, onOpenMenu, onOpenPrinters, onOpenInventory, onOpenBilling, onOpenEmployees, onOpenAttendance, onOpenRevenue, onOpenUsers, onLogout, canOpen }: Props) {
  return <div className="admin-shell" dir="rtl">
    <aside className="admin-sidebar">
      <div className="admin-brand"><img src="/egsoft-logo.svg" alt="EG SOFT" /><div><b>EG SOFT</b><small>نظام إدارة المطاعم</small></div></div>
      <div className="admin-restaurant"><span className="admin-restaurant-icon"><Store size={18}/></span><div><b>مطعم النخيل</b><small>فرع كفر الشيخ</small></div></div>
      <div className="admin-menu-title">القائمة الرئيسية</div>
      {canOpen("pos.view") && <button className="admin-menu-item active" onClick={onOpenPos}><LayoutDashboard size={19}/><span>الإدارة الشاملة</span><ChevronLeft size={16} className="admin-menu-arrow"/></button>}
      <div className="admin-menu-title admin-menu-title-spaced">إعدادات النظام</div>
      {canOpen("menu.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenMenu}><Package size={18}/><span>إدارة المنيو</span><ChevronLeft size={15}/></button>}
      {canOpen("printers.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenPrinters}><Printer size={18}/><span>إدارة الطابعات والطاولات</span><ChevronLeft size={15}/></button>}
      {canOpen("inventory.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenInventory}><Warehouse size={18}/><span>إدارة المخزن</span><ChevronLeft size={15}/></button>}
      {canOpen("billing.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenBilling}><Calculator size={18}/><span>إعدادات الحسابات</span><ChevronLeft size={15}/></button>}
      {canOpen("revenue.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenRevenue}><Wallet size={18}/><span>الإيراد اليومي</span><ChevronLeft size={15}/></button>}
      {canOpen("employees.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenEmployees}><Users size={18}/><span>إدارة الموظفين</span><ChevronLeft size={15}/></button>}
      {canOpen("attendance.view") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenAttendance}><Clock3 size={18}/><span>الحضور والانصراف</span><ChevronLeft size={15}/></button>}
      {canOpen("users.manage") && <button className="admin-menu-static admin-menu-clickable" onClick={onOpenUsers}><ShieldCheck size={18}/><span>المستخدمون والصلاحيات</span><ChevronLeft size={15}/></button>}
      <div className="admin-sidebar-footer"><ShieldCheck size={16}/> لوحة تحكم الإدارة</div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><div><b>لوحة التحكم</b><small>مرحباً بك في نظام EG SOFT لإدارة المطاعم</small></div><div className="admin-user"><span>م</span><div><b>مدير النظام</b><small>Administrator</small></div><button className="admin-logout" onClick={onLogout}><LogOut size={15}/> تسجيل الخروج</button></div></header>
      <section className="admin-welcome"><div className="admin-welcome-copy"><span className="admin-eyebrow">EG SOFT · RESTAURANT POS</span><h1>الإدارة الشاملة</h1><p>من هنا تقدر تدخل على نظام تشغيل المطعم وتتابع إدارة الطلبات والصالة والدليفري والتيك أواي.</p>{canOpen("pos.view") && <button onClick={onOpenPos}>فتح شاشة POS <ChevronLeft size={17}/></button>}</div><div className="admin-welcome-art"><div className="admin-art-circle"><LayoutDashboard size={64}/></div><span>POS MANAGEMENT</span></div></section>
      <section className="admin-shortcuts">
        {canOpen("pos.view") && <button className="admin-shortcut primary" onClick={onOpenPos}><span className="admin-shortcut-icon"><LayoutDashboard size={23}/></span><span><b>الإدارة الشاملة</b><small>فتح شاشة نقاط البيع POS</small></span><ChevronLeft size={18}/></button>}
        {canOpen("menu.view") && <button className="admin-shortcut primary" onClick={onOpenMenu}><span className="admin-shortcut-icon"><Package size={23}/></span><span><b>إدارة المنيو</b><small>إضافة وتعديل أصناف المطعم</small></span><ChevronLeft size={18}/></button>}
        {canOpen("printers.view") && <button className="admin-shortcut primary" onClick={onOpenPrinters}><span className="admin-shortcut-icon"><Printer size={23}/></span><span><b>إدارة الطابعات والطاولات</b><small>الطابعات والصالات والمناطق والطاولات</small></span><ChevronLeft size={18}/></button>}
        {canOpen("inventory.view") && <button className="admin-shortcut primary" onClick={onOpenInventory}><span className="admin-shortcut-icon"><Warehouse size={23}/></span><span><b>إدارة المخزن</b><small>أرصدة الخامات والطلبيات والطباعة</small></span><ChevronLeft size={18}/></button>}
        {canOpen("revenue.view") && <button className="admin-shortcut primary" onClick={onOpenRevenue}><span className="admin-shortcut-icon"><Wallet size={23}/></span><span><b>الإيراد اليومي</b><small>إجمالي المبيعات والكاش والفيزا وإيراد كل بارتشن</small></span><ChevronLeft size={18}/></button>}
        {canOpen("employees.view") && <button className="admin-shortcut primary" onClick={onOpenEmployees}><span className="admin-shortcut-icon"><Users size={23}/></span><span><b>إدارة الموظفين</b><small>بيانات الموظفين والرواتب والحضور</small></span><ChevronLeft size={18}/></button>}
        {canOpen("attendance.view") && <button className="admin-shortcut primary" onClick={onOpenAttendance}><span className="admin-shortcut-icon"><Clock3 size={23}/></span><span><b>الحضور والانصراف</b><small>تسجيل حركات الموظفين ومراجعتها</small></span><ChevronLeft size={18}/></button>}
      </section>
    </main>
  </div>
}
