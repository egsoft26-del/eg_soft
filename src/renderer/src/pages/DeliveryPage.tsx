import OrdersPage from './OrdersPage'
export default function DeliveryPage({ onAddItems, search }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void; search:string }) { return <OrdersPage kind="دليفري" onAddItems={onAddItems} search={search} /> }
