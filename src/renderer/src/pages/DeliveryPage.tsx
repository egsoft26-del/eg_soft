import OrdersPage from './OrdersPage'
export default function DeliveryPage({ onAddItems }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void }) { return <OrdersPage kind="دليفري" onAddItems={onAddItems} /> }
