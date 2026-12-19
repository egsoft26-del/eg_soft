import OrdersPage from './OrdersPage'
export default function TakeawayPage({ onAddItems, search }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void; search:string }) { return <OrdersPage kind="تيك أواي" onAddItems={onAddItems} search={search} /> }
