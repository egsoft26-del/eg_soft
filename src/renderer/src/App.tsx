import { lazy, Suspense, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
const PosPage = lazy(() => import('./pages/PosPage'))
const NewOrderPage = lazy(() => import('./pages/NewOrderPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const MenuManagementPage = lazy(() => import('./pages/MenuManagementPage'))
const AuthPage = lazy(() => import('./pages/AuthPage'))
const PrinterManagementPage = lazy(() => import('./pages/PrinterManagementPage'))
const InventoryManagementPage = lazy(() => import('./pages/InventoryManagementPage'))
const EmployeesManagementPage = lazy(() => import('./pages/EmployeesManagementPage'))
const AttendanceManagementPage = lazy(() => import('./pages/AttendanceManagementPage'))
const DailyRevenuePage = lazy(() => import('./pages/DailyRevenuePage'))
const UsersPermissionsPage = lazy(() => import('./pages/UsersPermissionsPage'))
const KdsManagementPage = lazy(() => import('./pages/KdsManagementPage'))
const KdsScreenPage = lazy(() => import('./pages/KdsScreenPage'))
import { isSupabaseConfigured, supabase } from './lib/supabase'

export type PosSection = 'hall' | 'takeaway' | 'delivery' | 'all'
type AppPage = 'admin' | 'pos' | 'new-order' | 'menu' | 'printers' | 'inventory' | 'employees' | 'attendance' | 'revenue' | 'users' | 'kds' | 'kds-screen'
const appWindowPages: AppPage[] = ['admin', 'pos', 'menu', 'printers', 'inventory', 'employees', 'attendance', 'revenue', 'users', 'kds', 'kds-screen']

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [page, setPage] = useState<AppPage>(() => { const requested = new URLSearchParams(window.location.search).get('egsoftWindow') as AppPage | null; return requested && appWindowPages.includes(requested) ? requested : 'admin' })
  const [section, setSection] = useState<PosSection>('hall')
  const stationId = new URLSearchParams(window.location.search).get('egsoftStation') || ''
  const [newOrderType, setNewOrderType] = useState<'صالة' | 'تيك أواي' | 'دليفري'>('دليفري')
  const [newOrderTableId, setNewOrderTableId] = useState('')
  const [existingOrderId, setExistingOrderId] = useState('')
  const [globalError, setGlobalError] = useState('')
  const [accessLoading, setAccessLoading] = useState(true)
  const [isOwner, setIsOwner] = useState(false)
  const [permissionKeys, setPermissionKeys] = useState<string[]>([])
  const canOpen = (permission: string) => {
    const hasScope = (scope: string) => permissionKeys.some(key => key.startsWith(scope + '.'));
    if (isOwner || permissionKeys.includes(permission)) return true;
    if (permission === 'users.view') return permissionKeys.includes('users.manage');
    if (permission === 'pos.view') return hasScope('pos');
    if (['pos.hall','pos.takeaway','pos.delivery','pos.all'].includes(permission)) return permissionKeys.includes('pos.view');
    if (permission === 'menu.view') return hasScope('menu') || hasScope('wifi');
    if (permission === 'inventory.view') return hasScope('inventory');
    if (permission === 'printers.view') return hasScope('printers');
    if (permission === 'employees.view') return permissionKeys.some(key => ['employees.view','employees.edit','employees.delete'].includes(key));
    if (permission === 'employees.page.view') return hasScope('employees') || hasScope('attendance');
    if (permission === 'printers.page.view') return hasScope('printers') || hasScope('halls') || hasScope('tables') || hasScope('receipts');
    if (permission === 'attendance.view') return hasScope('attendance');
    if (permission === 'revenue.view') return hasScope('revenue');
    if (permission === 'kds.view') return hasScope('kds');
    if (permission === 'orders.view') return permissionKeys.includes('pos.view') || hasScope('orders');
    if (permission === 'wifi.view') return hasScope('wifi') || permissionKeys.includes('menu.view');
    if (permission === 'menu.products.view') return permissionKeys.includes('menu.view') || hasScope('menu.products');
    if (permission === 'menu.categories.view') return permissionKeys.includes('menu.view') || hasScope('menu.categories');
    if (permission === 'menu.partitions.view') return permissionKeys.includes('menu.view') || hasScope('menu.partitions');
    if (permission === 'menu.ingredients.view') return permissionKeys.includes('menu.view') || hasScope('menu.ingredients');
    if (permission === 'menu.recipes.view') return permissionKeys.includes('menu.view') || hasScope('menu.recipes');
    if (permission === 'menu.charges.view') return permissionKeys.includes('menu.view') || hasScope('menu.charges');
    if (permission === 'inventory.items.view') return permissionKeys.includes('inventory.view') || hasScope('inventory.items') || permissionKeys.includes('inventory.units.manage');
    if (permission === 'inventory.purchases.view') return permissionKeys.includes('inventory.view') || hasScope('inventory.purchases');
    if (permission === 'inventory.stocktake.view') return permissionKeys.includes('inventory.view') || hasScope('inventory.stocktake') || permissionKeys.includes('inventory.stocktake');
    if (permission === 'inventory.waste.view') return permissionKeys.includes('inventory.view') || hasScope('inventory.waste');
    if (permission === 'inventory.movements.view') return permissionKeys.includes('inventory.view') || hasScope('inventory.movements') || permissionKeys.includes('inventory.waste.manage') || permissionKeys.includes('inventory.print');
    if (permission === 'halls.view') return hasScope('halls');
    if (permission === 'tables.view') return hasScope('tables');
    if (permission === 'receipts.view') return hasScope('receipts');
    if (permission === 'employees.salary.view') return permissionKeys.some(key => ['employees.salary.view','employees.salary.edit','employees.payroll.view','employees.payroll.print'].includes(key));
    if (permission === 'employees.payroll.view') return permissionKeys.includes('employees.payroll.view') || permissionKeys.includes('employees.payroll.print');
    if (permission === 'attendance.audit.view') return hasScope('attendance.audit');
    if (permission.startsWith('inventory.items.') && permissionKeys.includes('inventory.items.manage')) return true;
    if (permission.startsWith('inventory.purchases.') && permissionKeys.includes('inventory.purchases.manage')) return true;
    if (permission.startsWith('inventory.stocktake.') && permissionKeys.includes('inventory.stocktake')) return true;
    if (permission.startsWith('menu.') && permission.endsWith('.view') && permissionKeys.includes('menu.view')) return true;
    if (permission.endsWith('.view')) {
      const scope = permission.slice(0, -5);
      if (hasScope(scope)) return true;
    }
    return false;
  }

  useEffect(() => {
    void window.egsoft.setFullscreen(page === 'pos' || page === 'new-order' || page === 'kds-screen')
  }, [page])

  useEffect(() => {
    const pageTitles: Record<AppPage, string> = {
      admin: 'الإدارة',
      pos: ({ hall: 'الصالة', takeaway: 'التيك أواي', delivery: 'الدليفري', all: 'الكل' } as Record<PosSection, string>)[section],
      'new-order': 'طلب جديد',
      menu: 'إدارة المنيو',
      printers: 'الطابعات والطاولات',
      inventory: 'المخزن',
      employees: 'إدارة الموظفين',
      attendance: 'الحضور والانصراف',
      revenue: 'الإيراد اليومي',
      users: 'المستخدمون والصلاحيات',
      kds: 'إدارة شاشات التشغيل',
      'kds-screen': 'شاشة تشغيل القسم'
    }
    void window.egsoft.setWindowTitle(pageTitles[page])
  }, [page, section])

  useEffect(() => {
    const handleDialogEnter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
      const target = event.target
      if (!(target instanceof HTMLElement) || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      if (target.closest('button, a, [role="button"]')) return

      const dialog = document.querySelector<HTMLElement>(
        '[role="dialog"], [aria-modal="true"], .pos-dialog-backdrop, .modal-backdrop, .modal-overlay, .dialog-backdrop'
      )
      const form = target.closest('form')
      const scope = dialog || form
      if (!scope) return

      const primary = scope.querySelector<HTMLButtonElement>(
        'button.primary-btn:not(:disabled), button[type="submit"]:not(:disabled), [data-dialog-primary]:not(:disabled), .pos-dialog-actions button:last-child:not(:disabled), .dialog-actions button:last-child:not(:disabled), .modal-actions button:last-child:not(:disabled), .form-actions button[type="button"]:not(:disabled)'
      ) || (form?.querySelector<HTMLButtonElement>('button:not(:disabled):last-of-type'))

      if (!primary) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      primary.click()
    }
    window.addEventListener('keydown', handleDialogEnter, true)
    return () => window.removeEventListener('keydown', handleDialogEnter, true)
  }, [])

  useEffect(() => {
    const showError = (message: string) => {
      if (!message.trim()) return
      setGlobalError(message)
      window.setTimeout(() => setGlobalError(current => current === message ? '' : current), 6000)
    }
    const onAppError = (event: Event) => showError(String((event as CustomEvent<string>).detail || 'حدث خطأ غير متوقع'))
    const onWindowError = (event: ErrorEvent) => showError(event.message || 'حدث خطأ غير متوقع في التطبيق')
    const onUnhandled = (event: PromiseRejectionEvent) => showError(event.reason instanceof Error ? event.reason.message : String(event.reason || 'حدث خطأ أثناء تنفيذ العملية'))
    window.addEventListener('egsoft:app-error', onAppError)
    window.addEventListener('error', onWindowError)
    window.addEventListener('unhandledrejection', onUnhandled)
    return () => {
      window.removeEventListener('egsoft:app-error', onAppError)
      window.removeEventListener('error', onWindowError)
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  }, [])

  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return }
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthLoading(false) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setAuthLoading(false)
      if (!nextSession) setPage('admin')
    })
    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!supabase || !session) {
      setIsOwner(false); setPermissionKeys([]); setAccessLoading(false);
      return;
    }
    let active = true;
    setAccessLoading(true);
    Promise.all([
      supabase.from('app_users').select('is_owner,is_active').eq('id', session.user.id).maybeSingle(),
      supabase.from('app_user_permissions').select('permission_key').eq('user_id', session.user.id),
    ]).then(([profileResult, permissionsResult]) => {
      if (!active) return;
      if (profileResult.error || !profileResult.data || !profileResult.data.is_active) {
        setGlobalError('الحساب غير مفعل أو لم يتم تسجيله في إدارة المستخدمين.');
        setSession(null);
        void supabase?.auth.signOut();
        setAccessLoading(false);
        return;
      }
      if (permissionsResult.error) {
        setGlobalError('تعذر تحميل صلاحيات المستخدم.');
        setPermissionKeys([]);
      } else {
        setPermissionKeys((permissionsResult.data || []).map(row => row.permission_key));
      }
      setIsOwner(profileResult.data.is_owner === true);
      setAccessLoading(false);
    }).catch(error => {
      if (!active) return;
      setGlobalError(error instanceof Error ? error.message : 'تعذر التحقق من الصلاحيات.');
      setAccessLoading(false);
    });
    return () => { active = false; };
  }, [session?.user.id]);

  const logout = async () => {
    await window.egsoft.closeOtherWindows()
    setPage('admin')
    if (supabase) await supabase.auth.signOut()
  }

  if (authLoading) return <div className="auth-loading" dir="rtl">جارٍ التحقق من تسجيل الدخول...</div>
  if (!isSupabaseConfigured || !session) return <Suspense fallback={<div className="auth-loading" dir="rtl">جارٍ تحميل الشاشة...</div>}><AuthPage /></Suspense>
  if (accessLoading) return <div className="auth-loading" dir="rtl">جارٍ تحميل صلاحيات المستخدم...</div>

  return <Suspense fallback={<div className="auth-loading" dir="rtl">جارٍ تحميل الشاشة...</div>}><div className="app-shell" dir="rtl">
    {globalError && <div className="app-global-error" role="alert"><strong>تعذر تنفيذ العملية</strong><span>{globalError}</span><button type="button" onClick={() => setGlobalError('')} aria-label="إغلاق الرسالة">×</button></div>}
    {page === 'revenue' ? (canOpen('revenue.view') ? <DailyRevenuePage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الإيراد اليومي.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'users' ? (canOpen('users.view') || canOpen('users.manage') ? <UsersPermissionsPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية إدارة المستخدمين.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'attendance' ? (canOpen('attendance.view') ? <AttendanceManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الحضور والانصراف.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'employees' ? (canOpen('employees.page.view') ? <EmployeesManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح إدارة الموظفين.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'inventory' ? (canOpen('inventory.view') ? <InventoryManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح المخزن.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'printers' ? (canOpen('printers.page.view') ? <PrinterManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح الطابعات والطاولات.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'menu' ? (canOpen('menu.view') ? <MenuManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح إدارة المنيو.<button onClick={() => setPage('admin')}>رجوع</button></div>)
      : page === 'kds' ? (canOpen('kds.view') ? <KdsManagementPage onBack={() => setPage('admin')} canOpen={canOpen} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية إدارة شاشات التشغيل.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'kds-screen' ? (canOpen('kds.view') ? <KdsScreenPage stationId={stationId} canReviewCancellation={canOpen('orders.cancel')} canUpdateOrders={canOpen('kds.orders.update')} /> : <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح شاشة التشغيل.<button onClick={() => setPage('admin')}>رجوع</button></div>)
    : page === 'admin' ? <AdminPage onOpenPos={() => setPage('pos')} onOpenMenu={() => setPage('menu')} onOpenPrinters={() => setPage('printers')} onOpenInventory={() => setPage('inventory')} onOpenEmployees={() => setPage('employees')} onOpenAttendance={() => setPage('attendance')} onOpenRevenue={() => setPage('revenue')} onOpenUsers={() => setPage('users')} onOpenKds={() => setPage('kds')} onOpenInNewWindow={(target) => { void window.egsoft.openWindow(target) }} canOpen={canOpen} onLogout={() => void logout()} />
      : (page === 'pos' || page === 'new-order') ? <>
        {page === 'pos' && !canOpen('pos.view')
          ? <div className="access-denied" dir="rtl">ليس لديك صلاحية فتح نقاط البيع.<button onClick={() => setPage('admin')}>رجوع</button></div>
          : <div style={{ display: page === 'pos' ? 'contents' : 'none' }}>
              <PosPage canOpen={canOpen} section={section} onSectionChange={setSection} onNewOrder={(tableId, orderId, requestedType) => { setNewOrderType(requestedType || (section === 'hall' ? 'صالة' : section === 'takeaway' ? 'تيك أواي' : 'دليفري')); setNewOrderTableId(tableId || ''); setExistingOrderId(orderId || ''); setPage('new-order') }} onBackToAdmin={() => setPage('admin')} onOpenInventory={() => setPage('inventory')} />
            </div>}
        {page === 'new-order' && (
          (existingOrderId ? canOpen('orders.edit') : canOpen('orders.create') && (canOpen('pos.hall')||canOpen('pos.takeaway')||canOpen('pos.delivery')||canOpen('pos.all')))
            ? <NewOrderPage canOpen={canOpen} initialType={newOrderType} initialTableId={newOrderTableId} existingOrderId={existingOrderId} onBack={(refresh) => { setExistingOrderId(''); setPage('pos'); if (refresh) window.setTimeout(() => window.dispatchEvent(new Event('egsoft:order-saved')), 350) }} />
            : <div className="access-denied" dir="rtl">ليس لديك صلاحية تنفيذ العملية المطلوبة.<button onClick={() => setPage('pos')}>رجوع</button></div>
        )}
      </> : null}
  </div></Suspense>
}
