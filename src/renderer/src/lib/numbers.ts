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
