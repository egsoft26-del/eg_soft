// الصوت الاحترافي: مش صوت الجهاز، ومش نغمة بديلة. إعلان مركّب من مقاطع صوتية
// مسجّلة (زي إعلانات البنوك والشركات) بيتجمّع بنفس الترتيب كل مرة، فبيسمع زي بعضه
// على أي جهاز مهما كان ويندوز مركّب عليه إيه.
//
// الأرقام بتتجمّع من قطع صغيرة بدل ما يتسجل رقم لكل حالة:
//   • من 0 لـ 19: قطعة لكل رقم.
//   • العشرات 20..90: قطعة لكل واحدة.
//   • الميات 100..900: قطعة لكل واحدة.
//   • «و» واحدة للوصل.
// فمية وخمسة = مية + و + خمسة، ومية وخمسة وعشرين = مية + و + خمسة + و + عشرين.
// ده بيغطي 0..999 بأقل عدد قطع ممكن (37 قطعة أرقام في كل لغة) بدل 1000 قطعة.
//
// لو المقاطع مش موجودة، الصوت الاحترافي مابيشتغلش ومابيتحولش لصوت الجهاز من غير
// ما حد يعرف: الشاشة بتضرب الجرس وبس، والإعدادات بتقول إن المقاطع مش متسطّبة.

export type AnnouncementLanguage = 'ar' | 'en'

const AR_UNITS = ['صفر', 'واحد', 'اتنين', 'تلاتة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'تمانية', 'تسعة',
  'عشرة', 'حداشر', 'اتناشر', 'تلتاشر', 'أربعتاشر', 'خمستاشر', 'ستاشر', 'سبعتاشر', 'تمانتاشر', 'تسعتاشر']
const AR_TENS = ['عشرين', 'تلاتين', 'أربعين', 'خمسين', 'ستين', 'سبعين', 'تمانين', 'تسعين']
const AR_HUNDREDS = ['مية', 'ميتين', 'تلتمية', 'ربعمية', 'خمسمية', 'ستمية', 'سبعمية', 'تمنمية', 'تسعمية']

const EN_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const EN_HUNDREDS = ['one hundred', 'two hundred', 'three hundred', 'four hundred', 'five hundred',
  'six hundred', 'seven hundred', 'eight hundred', 'nine hundred']

const unitKey = (n: number) => 'n' + String(n).padStart(2, '0')
const tensKey = (n: number) => 't' + String(n)
const hundredsKey = (n: number) => 'h' + String(n / 100)
const AND_KEY = 'and'
const PHRASE_ORDER = 'phrase-order'
const PHRASE_READY = 'phrase-ready'
const PHRASE_TABLE = 'phrase-table'

// النص اللي بيتسجل لكل مقطع. ده اللي بيتقال لمولّد الصوت، وبيتطابق مع أسماء الملفات.
export const clipTexts = (language: AnnouncementLanguage): Record<string, string> => {
  const texts: Record<string, string> = {}
  const units = language === 'ar' ? AR_UNITS : EN_UNITS
  const tens = language === 'ar' ? AR_TENS : EN_TENS
  const hundreds = language === 'ar' ? AR_HUNDREDS : EN_HUNDREDS
  units.forEach((text, index) => { texts[unitKey(index)] = text })
  tens.forEach((text, index) => { texts[tensKey((index + 2) * 10)] = text })
  hundreds.forEach((text, index) => { texts[hundredsKey((index + 1) * 100)] = text })
  if (language === 'ar') texts[AND_KEY] = 'و'
  texts[PHRASE_ORDER] = language === 'ar' ? 'أوردر رقم' : 'Order number'
  texts[PHRASE_READY] = language === 'ar' ? 'جاهز' : 'ready'
  texts[PHRASE_TABLE] = language === 'ar' ? 'ترابيزة' : 'table'
  return texts
}

// ترتيب قطع الرقم من 0 لـ 999. نفس القواعد في اللغتين، بس الإنجليزي بيقول
// «one hundred five» من غير «and».
export const numberClips = (value: number, language: AnnouncementLanguage): string[] => {
  const n = Math.max(0, Math.min(999, Math.floor(Number(value) || 0)))
  if (n < 20) return [unitKey(n)]
  const join = language === 'ar' ? [AND_KEY] : []
  if (n < 100) {
    const tens = n - (n % 10)
    if (n % 10 === 0) return [tensKey(tens)]
    // العربي بيقول «خمسة وعشرين»، والإنجليزي بيقول «twenty five».
    return language === 'ar' ? [unitKey(n % 10), AND_KEY, tensKey(tens)] : [tensKey(tens), unitKey(n % 10)]
  }
  const hundreds = n - (n % 100)
  const rest = n % 100
  const head = [hundredsKey(hundreds)]
  if (!rest) return head
  return [...head, ...join, ...numberClips(rest, language)]
}

// الإعلان كامل: «أوردر رقم» + الرقم + («ترابيزة» + رقم الترابيزة) + «جاهز».
export const announcementClips = (
  order: { order_number: number | string | null; table_number?: number | null },
  options: { language: AnnouncementLanguage; withTable?: boolean }
): string[] => {
  const number = Number(order.order_number)
  const clips = [PHRASE_ORDER, ...numberClips(Number.isFinite(number) ? number : 0, options.language)]
  if (options.withTable && order.table_number) {
    clips.push(PHRASE_TABLE, ...numberClips(Number(order.table_number), options.language))
  }
  clips.push(PHRASE_READY)
  return clips
}

// خريطة الملفات جاية من announcerClipFiles.ts (فيت)، وبتتبعت كمعامل عشان الكود يفضل قابل للاختبار.
export type ClipFileMap = Record<string, string>

const extensions = ['opus', 'ogg', 'mp3', 'wav', 'm4a']

export const clipUrl = (files: ClipFileMap, language: AnnouncementLanguage, key: string): string | null => {
  for (const extension of extensions) {
    const path = '../assets/announcer/' + language + '/' + key + '.' + extension
    if (files[path]) return files[path]
  }
  return null
}

// هل كل مقاطع لغة معينة موجودة؟ لو ناقص أي مقطع، الإعلان بيتحول لجرس بدل ما ينطق نص ناقص.
export const clipsAvailable = (files: ClipFileMap, language: AnnouncementLanguage): boolean =>
  Object.keys(clipTexts(language)).every(key => Boolean(clipUrl(files, language, key)))

export const clipCount = (language: AnnouncementLanguage) => Object.keys(clipTexts(language)).length
