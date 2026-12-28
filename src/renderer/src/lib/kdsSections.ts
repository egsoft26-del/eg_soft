// أقسام الطلبات اللي شاشة الريسيبشن بتخدمها: صالة، تيك أواي، دليفري.
// كل شاشة ريسيبشن ليها اختيارها (قسم واحد أو أي تركيبة)، والشاشة ما بتعرضش
// غير أوردرات الأقسام دي. شاشة قديمة من غير اختيار = التلاتة، فمفيش محل
// بيتغيّر عليه حاجة لوحده، والكاشير وشاشات الأقسام مش من الاختيار ده خالص.

export type OrderSection = 'dine_in' | 'takeaway' | 'delivery'

export const allOrderSections: OrderSection[] = ['dine_in', 'takeaway', 'delivery']

export const orderSectionLabel = (section: OrderSection) =>
  section === 'dine_in' ? 'صالة' : section === 'takeaway' ? 'تيك أواي' : 'دليفري'

const isOrderSection = (value: unknown): value is OrderSection =>
  value === 'dine_in' || value === 'takeaway' || value === 'delivery'

// اللي جاي من القاعدة بيتنضف: الأقسام المعروفة بس، من غير تكرار، وبترتيب ثابت.
// لو مفيش ولا قسم (عمود فاضي أو شاشة قديمة) بنرجع التلاتة، عشان الشاشة تفضل شغالة زي ما كانت.
export const normalizeOrderSections = (raw: unknown): OrderSection[] => {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  const cleaned = list.filter(isOrderSection).filter((section, index, all) => all.indexOf(section) === index)
  return cleaned.length ? allOrderSections.filter(section => cleaned.includes(section)) : [...allOrderSections]
}

// الاختيار في الشاشة: بنشيل أو بنضيف، وبيرجع بترتيب ثابت. ومابيرجعش فاضي لوحده:
// الشاشة بتقول للمستخدم يختار قسم واحد على الأقل بدل ما تحفظ شاشة مالهاش أوردرات.
export const toggleOrderSection = (sections: OrderSection[], section: OrderSection): OrderSection[] => {
  const next = sections.includes(section) ? sections.filter(item => item !== section) : [...sections, section]
  return allOrderSections.filter(item => next.includes(item))
}

export const sectionsLabel = (sections: OrderSection[]) => sections.map(orderSectionLabel).join('، ')

// هل الأوردر ده من أقسام الشاشة؟ ده الفلتر الوحيد اللي بيحدد إيه اللي يظهر على شاشة الريسيبشن.
export const orderInSections = (order: { order_type?: string | null }, sections: OrderSection[]) =>
  sections.includes((order.order_type || '') as OrderSection)
