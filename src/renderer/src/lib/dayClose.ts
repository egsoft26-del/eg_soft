// اللي بيمنع إقفال يوم التشغيل:
//   • أي أوردر صالة (dine_in) لسه مفتوح.
//   • أي أوردر دليفري لسه مفتوح، سواء الطيار استلمه أو لسه. الدليفري بيتقفل لما
//     يحصل حساب مع الطيار، والحساب ده هو اللي بيحوّل أوردراته لمدفوع.
// اللي مابيمنعش الإقفال: التيك أواي، وجلسات الواي فاي الشغالة، وطلبات الإلغاء
// المستنية (دي لسه بتتعرض في لوحة الإقفال للمراجعة، بس مش بتمنع).
// التيك أواي المفتوح بيتقفل مع اليوم كمدفوع كاش، وده بيحصل في DailyRevenuePage.
// نفس القاعدة متكررة في قاعدة البيانات جوه close_business_day_unchecked، عشان
// الإقفال مايبقاش بيمر من الواجهة ويترفض من الدالة.

export type CloseOrderLike = {
  order_type?: string | null
  delivery_driver_received?: boolean | null
  status?: string | null
}

export const orderBlocksDayClose = (order: CloseOrderLike) => {
  if (order.status === 'paid' || order.status === 'cancelled') return false
  return order.order_type === 'dine_in' || order.order_type === 'delivery'
}

export const blockingCloseOrders = <T extends CloseOrderLike>(orders: T[]) => orders.filter(orderBlocksDayClose)

// رسالة واحدة تقول اللي واقف في طريق الإقفال بالاسم، بدل «فيه أوردرات مفتوحة».
export const closeBlockMessage = (blocking: CloseOrderLike[]) => {
  const hall = blocking.filter(order => order.order_type === 'dine_in').length
  const delivery = blocking.filter(order => order.order_type === 'delivery').length
  const parts: string[] = []
  if (hall) parts.push(hall + ' أوردر صالة لسه مفتوح')
  if (delivery) parts.push(delivery + ' أوردر دليفري لسه مفتوح (اتحاسب مع الطيار الأول)')
  return 'مينفعش تقفل اليوم؛ فيه ' + parts.join('، و') + '. اقفلهم من القائمة اللي تحت.'
}

// الأوردرات اللي بتتقفل مع اليوم: التيك أواي المفتوح بس.
// (الصالة والدليفري بيمنعوا الإقفال، فمابيتبقاش غير التيك أواي.)
export const strandedCloseOrders = <T extends CloseOrderLike>(orders: T[]) =>
  orders.filter(order => order.status !== 'paid' && order.status !== 'cancelled' && !orderBlocksDayClose(order))

export type AutoCloseDisposition = 'paid' | 'cancelled'

// طريقة إقفال التيك أواي المفتوح مع اليوم: مدفوع (يدخل في إيراد اليوم) أو ملغي.
export const AUTO_CLOSE_DISPOSITION: AutoCloseDisposition = 'paid'

export const autoClosePatch = (disposition: AutoCloseDisposition, total: number) => disposition === 'paid'
  ? { status: 'paid', paid_amount: Math.max(0, Number(total) || 0) }
  : { status: 'cancelled', cancel_reason: 'إقفال يوم التشغيل' }

// الأوردر اللي بيتقفل كمدفوع لازم يبقى له سداد مسجل بقيمته، وإلا الدرج والتقرير مايتفقوش.
// لو الأوردر عليه سداد مسجل بالفعل، بنسجل الفرق بس كاش (اللي اتدفع فعلاً بطريقة تانية بيفضل مكانه)،
// ولو مفيش أي سداد مسجل، بيتسجل الكل كاش.
export const autoClosePayment = (disposition: AutoCloseDisposition, total: number, orderId: string, alreadyPaid = 0) => {
  if (disposition !== 'paid') return null
  const remaining = Math.max(0, Number(((Number(total) || 0) - (Number(alreadyPaid) || 0)).toFixed(2)))
  if (remaining <= 0) return null
  return { order_id: orderId, payment_method: 'cash' as const, amount: remaining, notes: 'إقفال يوم التشغيل' }
}

export const autoCloseLabel = (disposition: AutoCloseDisposition) => disposition === 'paid' ? 'مدفوع' : 'ملغي'
