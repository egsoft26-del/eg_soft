// درج الكاشير: العهدة اللي الدرج اتفتح بيها، والمعدود اللي الكاشير عده فعليًا وقت القفل.
//
// الحالة بتتحفظ على الجهاز اللي فيه الدرج (الجهاز الرئيسي، وهو الوحيد اللي بيرفع للوحة)،
// وبتتبعت بعقد ingest_drawer: صف واحد لكل فرع في كل يوم تشغيلي.
//
// قاعدة مهمة: البرنامج ما بيبعتش «المتوقع» غير لما يكون معاه «المعدود». اللوحة بتحسب الفرق
// بين المتوقع والمعدود، فلو المتوقع اتبعت لوحده (والمعدود لسه ما اتعدش) الفرق يطلع رقم
// كبير مش حقيقي، والمحل يبان كأن فيه عجز في الدرج وهو مش عارف السبب.

export type DrawerRecord = {
  businessDate: string
  // وقت فتح الدرج. فاضي معناها إن الدرج ما اتفتحش، ومفيش صف بيتبعت للوحة.
  openedAt: string
  openedBy: string
  // العهدة اللي بدأ بيها الدرج.
  openingFloat: number
  // المتوقع في الدرج لحظة القفل: العهدة + المحصل نقدي.
  expected: number | null
  // اللي الكاشير عده فعليًا.
  counted: number | null
  closedAt: string
  closedBy: string
  note: string
}

const DRAWER_KEY = (businessDate: string) => 'egsoft.drawer.' + businessDate
// اسم الكاشير بيتحفظ مرة واحدة عشان ما يتكتبش كل يوم من الأول.
const CASHIER_KEY = 'egsoft.drawer.cashier'

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100

const storage = (): Storage | null => (typeof window === 'undefined' ? null : window.localStorage || null)

export const readDrawer = (businessDate: string): DrawerRecord | null => {
  const store = storage()
  const date = String(businessDate || '').slice(0, 10)
  if (!store || !date) return null
  try {
    const raw = store.getItem(DRAWER_KEY(date))
    if (!raw) return null
    const saved = JSON.parse(raw) as Partial<DrawerRecord>
    if (!saved || String(saved.businessDate || '').slice(0, 10) !== date) return null
    return {
      businessDate: date,
      openedAt: String(saved.openedAt || ''),
      openedBy: String(saved.openedBy || ''),
      openingFloat: round2(Number(saved.openingFloat || 0)),
      expected: saved.expected === null || saved.expected === undefined ? null : round2(Number(saved.expected)),
      counted: saved.counted === null || saved.counted === undefined ? null : round2(Number(saved.counted)),
      closedAt: String(saved.closedAt || ''),
      closedBy: String(saved.closedBy || ''),
      note: String(saved.note || ''),
    }
  } catch { return null }
}

export const saveDrawer = (record: DrawerRecord): DrawerRecord => {
  const store = storage()
  const date = String(record.businessDate || '').slice(0, 10)
  const saved: DrawerRecord = { ...record, businessDate: date, openingFloat: round2(record.openingFloat) }
  if (store && date) {
    try { store.setItem(DRAWER_KEY(date), JSON.stringify(saved)) } catch { /* مساحة ممتلئة */ }
  }
  return saved
}

export const readCashierName = (): string => {
  const store = storage()
  try { return store ? String(store.getItem(CASHIER_KEY) || '') : '' } catch { return '' }
}

export const saveCashierName = (name: string) => {
  const store = storage()
  const value = String(name || '').trim()
  if (!store || !value) return
  try { store.setItem(CASHIER_KEY, value) } catch { /* مساحة ممتلئة */ }
}

// الدرج بيتفتح بمبلغ العهدة، واسم اللي فتحه بيتسجل معاه.
export const openDrawer = (businessDate: string, options: { by?: string; openingFloat: number; at?: Date }): DrawerRecord => {
  const date = String(businessDate || '').slice(0, 10)
  const at = options.at || new Date()
  return saveDrawer({
    businessDate: date,
    openedAt: at.toISOString(),
    openedBy: String(options.by || '').trim(),
    openingFloat: round2(options.openingFloat),
    expected: null,
    counted: null,
    closedAt: '',
    closedBy: '',
    note: '',
  })
}

// القفل بيسجل المتوقع والمعدود مع بعض، عشان الفرق على اللوحة يبقى رقم حقيقي.
export const closeDrawer = (record: DrawerRecord, options: { by?: string; counted: number; expected: number; at?: Date }): DrawerRecord => {
  const at = options.at || new Date()
  return saveDrawer({
    ...record,
    expected: round2(options.expected),
    counted: round2(options.counted),
    closedAt: at.toISOString(),
    closedBy: String(options.by || record.openedBy || '').trim(),
  })
}

// المتوقع في الدرج = العهدة + المحصل نقدي. المصروفات النقدية بتتخصم لو اتحسبت على الشاشة.
export const expectedDrawerCash = (input: { openingFloat: number; cashCollected: number; cashExpenses?: number }) =>
  round2(Math.max(0, (Number(input.openingFloat) || 0) + (Number(input.cashCollected) || 0) - (Number(input.cashExpenses) || 0)))

// الحمولة اللي بتتبعت في p_drawer. أي حقل مش معانا ما بيتبعتش خالص، لأن الدالة على اللوحة
// بتسيب القيمة القديمة زي ما هي لما الحقل ييجي فاضي.
export const drawerPayload = (record: DrawerRecord): Record<string, unknown> => {
  const payload: Record<string, unknown> = {}
  if (record.openedAt) {
    payload.opened_at = record.openedAt
    payload.opening_float = round2(record.openingFloat)
    if (record.openedBy) payload.opened_by = record.openedBy
  }
  // المتوقع والمعدود بيتبعتوا مع بعض بس (شوف أول الملف).
  if (record.closedAt && record.counted !== null && record.expected !== null) {
    payload.expected = round2(record.expected)
    payload.counted = round2(record.counted)
    payload.closed_at = record.closedAt
    if (record.closedBy) payload.closed_by = record.closedBy
  }
  if (record.note) payload.note = record.note
  return payload
}

export const drawerHasData = (record: DrawerRecord | null): record is DrawerRecord => Boolean(record && record.openedAt)
