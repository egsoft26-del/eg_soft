// اللي بيمنع إقفال يوم التشغيل:
//   • أوردر صالة (dine_in) لسه مفتوح.
//   • أوردر دليفري استلمه الطيار ولسه مفتوح.
// وأي حاجة تانية مابتمنعش الإقفال: التيك أواي، وأوردر دليفري لسه ما اداّش لطيار،
// وجلسات الواي فاي الشغالة، وطلبات الإلغاء المستنية (دي لسه بتتعرض في لوحة الإقفال
// للمراجعة، بس مش بتمنع الإقفال).
// نفس القاعدة متكررة في قاعدة البيانات جوه close_business_day_unchecked، عشان
// الإقفال مايبقاش بيمر من الواجهة ويترفض من الدالة.

export type CloseOrderLike = {
  order_type?: string | null
  delivery_driver_received?: boolean | null
  status?: string | null
}

export const orderBlocksDayClose = (order: CloseOrderLike) => {
  if (order.status === 'paid' || order.status === 'cancelled') return false
  if (order.order_type === 'dine_in') return true
  return order.order_type === 'delivery' && order.delivery_driver_received === true
}

export const blockingCloseOrders = <T extends CloseOrderLike>(orders: T[]) => orders.filter(orderBlocksDayClose)

// رسالة واحدة تقول اللي واقف في طريق الإقفال بالاسم، بدل «فيه أوردرات مفتوحة».
export const closeBlockMessage = (blocking: CloseOrderLike[]) => {
  const hall = blocking.filter(order => order.order_type === 'dine_in').length
  const delivery = blocking.filter(order => order.order_type === 'delivery').length
  const parts: string[] = []
  if (hall) parts.push(hall + ' أوردر صالة لسه مفتوح')
  if (delivery) parts.push(delivery + ' أوردر دليفري استلمه الطيار ولسه مفتوح')
  return 'مينفعش تقفل اليوم؛ فيه ' + parts.join('، و') + '. اقفلهم من القائمة اللي تحت.'
}

// الأوردرات اللي القاعدة دي بتسيبها مفتوحة وقت الإقفال: تيك أواي مفتوح، ودليفري
// لسه ما اداّش لطيار. دي بتتقفل مع اليوم، عشان مايفضلش أوردر عالق في يوم مقفول
// ومش بيظهر في أي شاشة بعد كده، وفلوسه تضيع.
export const strandedCloseOrders = <T extends CloseOrderLike>(orders: T[]) =>
  orders.filter(order => order.status !== 'paid' && order.status !== 'cancelled' && !orderBlocksDayClose(order))

export type AutoCloseDisposition = 'paid' | 'cancelled'

// طريقة إقفال الأوردرات دي: مدفوع (يدخل في إيراد اليوم) أو ملغي.
// القيمة دي هي الحاجة الوحيدة اللي بتتغير لما صاحب المحل يختار.
export const AUTO_CLOSE_DISPOSITION: AutoCloseDisposition = 'cancelled'

export const autoClosePatch = (disposition: AutoCloseDisposition, total: number) => disposition === 'paid'
  ? { status: 'paid', paid_amount: Math.max(0, Number(total) || 0) }
  : { status: 'cancelled', cancel_reason: 'إقفال يوم التشغيل' }

// الأوردر اللي بيتقفل كمدفوع لازم يبقى له سداد مسجل، وإلا الدرج والتقرير مايتفقوش.
export const autoClosePayment = (disposition: AutoCloseDisposition, total: number, orderId: string) => {
  const amount = Math.max(0, Number(total) || 0)
  if (disposition !== 'paid' || amount <= 0) return null
  return { order_id: orderId, payment_method: 'cash' as const, amount, notes: 'إقفال يوم التشغيل' }
}

export const autoCloseLabel = (disposition: AutoCloseDisposition) => disposition === 'paid' ? 'مدفوع' : 'ملغي'
