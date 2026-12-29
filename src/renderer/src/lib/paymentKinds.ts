// تصنيف طريقة السداد زي ما بتتخزن في order_payments: الاسم الإنجليزي أو العربي.
// مستخدم في شاشة الإيراد اليومي وشاشة عرض النسخة الاحتياطية، عشان الرقم يطلع واحد في الاتنين.
export type PaymentKind = 'cash' | 'visa' | 'wallet' | 'instapay' | 'bank' | 'other'

export const paymentKind = (method: string): PaymentKind | null => {
  if (method === 'driver_commission') return null
  const value = method.toLowerCase()
  if (value === 'cash' || value.includes('نقد')) return 'cash'
  if (['visa', 'card', 'credit_card', 'debit_card', 'bank_card'].includes(value) || value.includes('فيزا') || value.includes('بطاق')) return 'visa'
  if (['wallet', 'vodafone_cash', 'vodafone', 'mobile_wallet'].includes(value) || value.includes('محفظ') || value.includes('فودافون')) return 'wallet'
  if (['instapay', 'insta_pay', 'insta-pay', 'ipn'].includes(value) || value.includes('انستا') || value.includes('إنستا')) return 'instapay'
  if (['bank_transfer', 'bank-transfer', 'banktransfer', 'bank', 'transfer', 'wire'].includes(value) || value.includes('تحويل') || value.includes('بنك')) return 'bank'
  return 'other'
}
