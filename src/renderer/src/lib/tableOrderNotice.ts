// رسالة شريط طلبات الطاولات في شاشة الكاشير.
// الجهاز الفرعي بياخد كل طلباته من قاعدة الجهاز الرئيسي، فمالوش أي رسالة عن موقع المالك:
// لا انقطاع ولا إعداد، لأن مفيش حاجة عنده بتستنى الموقع.
// الرئيسي بس هو اللي بيقول: «مش واصلة» لما السؤال يفشل، أو «هتشتغل بعد الربط» وهو لسه مش مربوط.
export type TableOrderNotice = '' | 'unreachable' | 'setup'

export const tableOrderNotice = (input: { mainDevice: boolean; linked: boolean; unreachable: boolean }): TableOrderNotice => {
  if (!input.mainDevice) return ''
  // الربط حالة إعداد: الرسالة بتشرح اللي ناقص، ومش بتقول إن حاجة واقفة.
  if (!input.linked) return 'setup'
  return input.unreachable ? 'unreachable' : ''
}
