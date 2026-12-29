import OrdersPage from './OrdersPage'
export default function DeliveryPage({ onAddItems, search, canOpen }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void; search:string; canOpen:(permission:string)=>boolean }) { return <OrdersPage kind="دليفري" onAddItems={onAddItems} search={search} canOpen={canOpen} /> }
