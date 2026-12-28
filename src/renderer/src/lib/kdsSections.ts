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

// حالة كل قسم من أقسام التحضير جوه الأوردر، عشان شاشة الريسيبشن تقول
// «خلص في المطبخ ولسه في البار» بدل ما تسيب المستلم يفتح الأصناف واحد واحد.
// خلص = كل أصناف القسم اتسلّمت للريسيبشن، جاهز = كلها جاهزة ولسه التسليم،
// لسه = فيه صنف لسه بيتجهز أو لسه ما بدأش.
export type SectionItem = { kds_partition_id?: string | null; kds_status?: string | null; kds_ready_at?: string | null; kds_delivered_at?: string | null }
export type SectionState = 'done' | 'ready' | 'pending'
export type OrderSectionState = { id: string; name: string; state: SectionState; finishedAt: number }

export const sectionStateLabel = (state: SectionState) =>
  state === 'done' ? 'خلص' : state === 'ready' ? 'جاهز' : 'لسه'

export const orderSectionStates = (items: SectionItem[], names: Record<string, string>): OrderSectionState[] => {
  const order: string[] = []
  const done: Record<string, boolean> = {}
  const ready: Record<string, boolean> = {}
  const finishedAt: Record<string, number> = {}
  for (const item of items) {
    const id = item.kds_partition_id
    if (!id) continue
    if (!(id in done)) { order.push(id); done[id] = true; ready[id] = true; finishedAt[id] = 0 }
    if (item.kds_status !== 'delivered') done[id] = false
    if (item.kds_status !== 'ready' && item.kds_status !== 'delivered') ready[id] = false
    // آخر لحظة القسم خلص فيها: وقت التسليم، ولو مش مسجل وقت الجاهزية.
    const at = Date.parse(item.kds_delivered_at || item.kds_ready_at || '')
    if (!Number.isNaN(at) && at > finishedAt[id]) finishedAt[id] = at
  }
  return order.map(id => ({ id, name: names[id] || 'قسم', state: done[id] ? 'done' : ready[id] ? 'ready' : 'pending', finishedAt: finishedAt[id] }))
}

// الأوردر خلص لما كل أقسامه خلصت. من غير أقسام (أصناف مش مربوطة بقسم) مفيش حاجة مستنية،
// فبيتعامل كأنه خلص عشان الشاشة مايفضلش فيها أوردر ميقفلش أبدًا.
export const orderAllSectionsDone = (sections: OrderSectionState[]) => sections.length === 0 || sections.every(section => section.state === 'done')

// قسم واحد على الأقل خلص = الأوردر يستحق يظهر على شاشة الريسيبشن.
export const orderHasFinishedSection = (sections: OrderSectionState[]) => sections.length === 0 || sections.some(section => section.state === 'done')

// وقت ما الأوردر خلص فعلاً: آخر قسم خلص. ولو مفيش وقت مسجل نرجع وقت إنشاء الأوردر.
export const orderFinishedAt = (sections: OrderSectionState[], createdAt: string) => {
  const times = sections.map(section => section.finishedAt).filter(at => at > 0)
  return times.length ? Math.max(...times) : Date.parse(createdAt) || 0
}

// ترتيب شاشة الريسيبشن: اللي خلص في كل أقسامه بيطلع فوق الشاشة كلها، والأقدم في
// الخلاص الأول (اللي خلص الأول ياخد رقم أقل)، وبعده اللي لسه بيخلص بترتيب وصوله.
export const compareReceptionOrders = (
  a: { isFullyPrepared: boolean; completedAt: number; created_at: string },
  b: { isFullyPrepared: boolean; completedAt: number; created_at: string }
) => {
  if (a.isFullyPrepared !== b.isFullyPrepared) return a.isFullyPrepared ? -1 : 1
  if (a.isFullyPrepared && b.isFullyPrepared) return a.completedAt - b.completedAt
  return Date.parse(a.created_at) - Date.parse(b.created_at)
}

// ---- قسم الصنف بيتعرف من المنيو، مش من لحظة الأوردر ----
// شاشة القسم بتعرض أصناف قسمها زي ما هو متسجل في المنيو دلوقتي:
// المنتج ← القسم (menu_categories) ← البارتشن (menu_partitions).
// ده اللي بيخلّي الشاشة تشتغل لوحدها من غير أي طابعة، وبيخلّي الصنف يظهر على شاشته
// حتى لو القسم المسجل عليه وقت الأوردر فاضي أو قديم (أوردر اتفتح قبل ما القسم يتظبط،
// أو أصناف اتنقلت لقسم تاني بعدها، أو أوردر جاي من جهاز فرعي).

export type MenuProductRow = { id?: string | null; category_id?: string | null }
export type MenuCategoryRow = { id?: string | null; partition_id?: string | null }

// خريطة: المنتج ← البارتشن، مبنية من أقسام المنيو.
export const buildProductSections = (products: MenuProductRow[], categories: MenuCategoryRow[]): Map<string, string> => {
  const categorySection = new Map<string, string>()
  for (const category of categories) {
    if (category.id && category.partition_id) categorySection.set(category.id, category.partition_id)
  }
  const sections = new Map<string, string>()
  for (const product of products) {
    if (!product.id) continue
    const section = product.category_id ? categorySection.get(product.category_id) : ''
    if (section) sections.set(product.id, section)
  }
  return sections
}

// قسم الصنف: من المنيو، ولو المنيو مش معروف (صنف اتشال أو مش مقروء) بنرجع للقسم المسجل.
// الصنف اللي لسه ما بدأش بيتحرك مع المنيو لو قسمه اتغيّر، واللي بدأ تحضير خلاص بيفضل على قسمه
// عشان مايتنقلش وهو بيتعمل.
export const resolveItemSection = (
  item: { product_id?: string | null; kds_partition_id?: string | null; kds_status?: string | null },
  productSections: Map<string, string>
): string | null => {
  const stored = item.kds_partition_id || null
  const fromMenu = item.product_id ? productSections.get(item.product_id) || null : null
  if (!fromMenu) return stored
  if (!stored || stored === fromMenu) return fromMenu
  return (item.kds_status || 'pending') === 'pending' ? fromMenu : stored
}

// أصناف شاشة قسم: قسمها هو قسم الشاشة ولسه ما اتسلمتش للريسيبشن.
export const itemsForSection = <T extends { product_id?: string | null; kds_partition_id?: string | null; kds_status?: string | null }>(
  items: T[],
  sectionId: string,
  productSections: Map<string, string>
): T[] => sectionId
  ? items.filter(item => resolveItemSection(item, productSections) === sectionId && item.kds_status !== 'delivered')
  : []

// كام صنف في المنيو على القسم ده: بيتقال على شاشة القسم لما تكون فاضية،
// عشان يعرف إن القسم نفسه مفيهوش أصناف بدل ما يفضل مستني أوردر مش جاي.
export const countItemsInSection = (productSections: Map<string, string>, sectionId: string): number => {
  if (!sectionId) return 0
  let total = 0
  for (const section of productSections.values()) if (section === sectionId) total += 1
  return total
}

// عدد أصناف المنيو في كل قسم، مرة واحدة، عشان إدارة الشاشات تقول جنب كل قسم فيه كام صنف.
export const countItemsPerSection = (productSections: Map<string, string>): Record<string, number> => {
  const counts: Record<string, number> = {}
  for (const section of productSections.values()) counts[section] = (counts[section] || 0) + 1
  return counts
}
