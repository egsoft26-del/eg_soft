// الأرقام العربية (٠-٩) والفارسية (۰-۹) بتتحول لأرقام إنجليزي قبل أي حساب،
// عشان لوحة المفاتيح العربية ما تمنعش كتابة المبالغ والكميات في حقول الفلوس.
const arabicIndic = '٠١٢٣٤٥٦٧٨٩'
const easternArabicIndic = '۰۱۲۳۴۵۶۷۸۹'

export const normalizeDigits = (value: unknown) =>
  String(value ?? '').replace(/[٠-٩۰-۹]/g, digit => {
    const index = arabicIndic.indexOf(digit)
    return String(index >= 0 ? index : easternArabicIndic.indexOf(digit))
  })

// حقل مبلغ أو كمية: بيقبل الأرقام العربية، وبيشيل الفواصل وأي حرف تاني، وبيسيب علامة عشرية واحدة.
export const normalizeAmountInput = (value: unknown) => {
  const cleaned = normalizeDigits(value).replace(/,/g, '').replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  return rest.length ? whole + '.' + rest.join('') : whole
}

// نفس الشيء لكن للأرقام الصحيحة (عدد الأجهزة، رقم الطاولة، عدد النسخ).
export const normalizeIntegerInput = (value: unknown) => normalizeDigits(value).replace(/[^\d]/g, '')

// قراءة آمنة لرقم من حقل نصي فيه أرقام عربية أو إنجليزية.
export const toNumber = (value: unknown, fallback = 0) => {
  const parsed = Number(normalizeDigits(value).replace(/[^\d.-]/g, ''))
  return Number.isFinite(parsed) ? parsed : fallback
}

// العملة بقت أي كود بيكتبه المستخدم وقت التثبيت (مش EGP و SAR بس)، فمينفعش نمرّر الكود
// لـ Intl.NumberFormat على العميان: أي كود Intl مايعرفهوش بيرمي RangeError وبيقفل الشاشة.
// بنعرض الكود كنص جنب الرقم زي ما كان، وأي حاجة شكلها مش كود عملة بترجع للافتراضي ج.م.
const CURRENCY_CODE = /^[A-Za-z]{2,8}$/

export const currencyLabel = (currency: unknown): string => {
  const code = String(currency ?? '').trim().toUpperCase()
  return CURRENCY_CODE.test(code) ? code : 'ج.م'
}

export const formatMoney = (value: number, currency?: unknown): string => {
  const amount = Number(value)
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(Number.isFinite(amount) ? amount : 0) + ' ' + currencyLabel(currency)
}
