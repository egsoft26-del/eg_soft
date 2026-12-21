import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import PosPage from './pages/PosPage'
import NewOrderPage from './pages/NewOrderPage'
import AdminPage from './pages/AdminPage'
import MenuManagementPage from './pages/MenuManagementPage'
import AuthPage from './pages/AuthPage'
import PrinterManagementPage from './pages/PrinterManagementPage'
import InventoryManagementPage from './pages/InventoryManagementPage'
import BillingSettingsPage from './pages/BillingSettingsPage'
import EmployeesManagementPage from './pages/EmployeesManagementPage'
import AttendanceManagementPage from './pages/AttendanceManagementPage'
import DailyRevenuePage from './pages/DailyRevenuePage'
import { isSupabaseConfigured, supabase } from './lib/supabase'

export type PosSection = 'hall' | 'takeaway' | 'delivery' | 'all'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [page, setPage] = useState<'admin' | 'pos' | 'new-order' | 'menu' | 'printers' | 'inventory' | 'billing' | 'employees' | 'attendance' | 'revenue'>('admin')
  const [section, setSection] = useState<PosSection>('hall')
  const [newOrderType, setNewOrderType] = useState<'صالة' | 'تيك أواي' | 'دليفري'>('دليفري')
  const [newOrderTableId, setNewOrderTableId] = useState('')
  const [existingOrderId, setExistingOrderId] = useState('')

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

  const logout = async () => { if (supabase) await supabase.auth.signOut() }

  if (authLoading) return <div className="auth-loading" dir="rtl">جارٍ التحقق من تسجيل الدخول...</div>
  if (!isSupabaseConfigured || !session) return <AuthPage />

  return <div className="app-shell" dir="rtl">
    {page === 'revenue' ? <DailyRevenuePage onBack={() => setPage('admin')} />
    : page === 'attendance' ? <AttendanceManagementPage onBack={() => setPage('admin')} />
    : page === 'employees' ? <EmployeesManagementPage onBack={() => setPage('admin')} />
    : page === 'billing' ? <BillingSettingsPage onBack={() => setPage('admin')} onOpenMenu={() => setPage('menu')} />
    : page === 'inventory' ? <InventoryManagementPage onBack={() => setPage('admin')} />
      : page === 'printers' ? <PrinterManagementPage onBack={() => setPage('admin')} />
      : page === 'menu' ? <MenuManagementPage onBack={() => setPage('admin')} />
      : page === 'admin' ? <AdminPage onOpenPos={() => setPage('pos')} onOpenMenu={() => setPage('menu')} onOpenPrinters={() => setPage('printers')} onOpenInventory={() => setPage('inventory')} onOpenBilling={() => setPage('billing')} onOpenEmployees={() => setPage('employees')} onOpenAttendance={() => setPage('attendance')} onOpenRevenue={() => setPage('revenue')} onLogout={() => void logout()} />
      : page === 'pos' ? <PosPage section={section} onSectionChange={setSection} onNewOrder={(tableId, orderId, requestedType) => { setNewOrderType(requestedType || (section === 'hall' ? 'صالة' : section === 'takeaway' ? 'تيك أواي' : 'دليفري')); setNewOrderTableId(tableId || ''); setExistingOrderId(orderId || ''); setPage('new-order') }} onBackToAdmin={() => setPage('admin')} onOpenInventory={() => setPage('inventory')} />
      : <NewOrderPage initialType={newOrderType} initialTableId={newOrderTableId} existingOrderId={existingOrderId} onBack={() => { setExistingOrderId(''); setPage('pos') }} />}
  </div>
}
