// قواعد الخدمة والضريبة: نفس ترتيب الأولوية اللي شاشة الطلب الجديد بتحسب بيه
// (صنف، قسم، بارتشن، نوع طلب، الكل). الموقع بياخد النسبة المحسوبة هنا مع المنيو،
// فالصفحة اللي العميل بيشوفها والكاشير بيحسبوا بنفس الأرقام.
export type ChargeType = 'service' | 'tax'
export type ChargeScope = 'all' | 'order_type' | 'partition' | 'category' | 'product'
export type ChargeRule = {
  charge_type: ChargeType
  scope_type: ChargeScope
  scope_id: string | null
  order_type: string | null
  is_enabled: boolean
  rate: number
}
export type ChargeTarget = { productId: string; categoryId: string; partitionId: string; orderType: string }

// الأعلى أولوية بيكسب: قاعدة الصنف قبل القسم قبل البارتشن قبل نوع الطلب قبل «الكل».
const PRIORITY: Record<ChargeScope, number> = { product: 4, category: 3, partition: 2, order_type: 1, all: 0 }

export const resolveChargeRate = (rules: ChargeRule[], target: ChargeTarget, charge: ChargeType): number => {
  const matching = rules
    .filter(rule => rule.charge_type === charge
      && (!rule.order_type || rule.order_type === target.orderType)
      && (rule.scope_type === 'all'
        || (rule.scope_type === 'order_type' && rule.order_type === target.orderType)
        || (rule.scope_type === 'product' && rule.scope_id === target.productId)
        || (rule.scope_type === 'category' && rule.scope_id === target.categoryId)
        || (rule.scope_type === 'partition' && rule.scope_id === target.partitionId)))
    .sort((a, b) => PRIORITY[b.scope_type] - PRIORITY[a.scope_type] || Number(Boolean(b.order_type)) - Number(Boolean(a.order_type)))
  if (!matching.length) return 0
  // القاعدة الموجودة والمقفولة معناها صفر، مش إننا ندور على قاعدة أقل أولوية.
  return matching[0].is_enabled ? Number(matching[0].rate) || 0 : 0
}

/** مبلغ الخدمة أو الضريبة على سطر واحد، بنفس تقريب شاشة الطلب الجديد. */
export const lineCharge = (amount: number, rate: number): number =>
  Number(((Number(amount) || 0) * (Number(rate) || 0) / 100).toFixed(2))
