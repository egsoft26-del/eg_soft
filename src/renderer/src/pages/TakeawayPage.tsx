import OrdersPage from './OrdersPage'
export default function TakeawayPage({ onAddItems }: { onAddItems: (orderId:string, kind:'دليفري'|'تيك أواي')=>void }) { return <OrdersPage kind="تيك أواي" onAddItems={onAddItems} /> }
