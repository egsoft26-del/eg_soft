import { useState } from 'react'
import PosPage from './pages/PosPage'
import NewOrderPage from './pages/NewOrderPage'
import AdminPage from './pages/AdminPage'
import MenuManagementPage from './pages/MenuManagementPage'

export type PosSection = 'hall' | 'takeaway' | 'delivery' | 'all'

export default function App() {
  const [page, setPage] = useState<'admin' | 'pos' | 'new-order' | 'menu'>('admin')
  const [section, setSection] = useState<PosSection>('hall')

  return (
    <div className="app-shell" dir="rtl">
      {page === 'menu' ? (
        <MenuManagementPage onBack={() => setPage('admin')} />
      ) : page === 'admin' ? (
        <AdminPage onOpenPos={() => setPage('pos')} onOpenMenu={() => setPage('menu')} />
      ) : page === 'pos' ? (
        <PosPage
          section={section}
          onSectionChange={setSection}
          onNewOrder={() => setPage('new-order')}
        />
      ) : (
        <NewOrderPage onBack={() => setPage('pos')} />
      )}
    </div>
  )
}
