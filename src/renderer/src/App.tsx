import { useState } from 'react'
import PosPage from './pages/PosPage'
import NewOrderPage from './pages/NewOrderPage'
import AdminPage from './pages/AdminPage'

export type PosSection = 'hall' | 'takeaway' | 'delivery' | 'all'

export default function App() {
  const [page, setPage] = useState<'admin' | 'pos' | 'new-order'>('admin')
  const [section, setSection] = useState<PosSection>('hall')

  return (
    <div className="app-shell" dir="rtl">
      {page === 'admin' ? (
        <AdminPage onOpenPos={() => setPage('pos')} />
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
