import OrdersPage from './OrdersPage'
export default function TakeawayPage({ onAddItems, search, canOpen }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void; search:string; canOpen:(permission:string)=>boolean }) { return <OrdersPage kind="تيك أواي" onAddItems={onAddItems} search={search} canOpen={canOpen} /> }
