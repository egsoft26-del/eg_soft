// الإعلان الصوتي على شاشة الريسيبشن: لما أوردر يخلص في كل أقسامه الشاشة تقوله بصوت.
// الصوت بيطلع من الجهاز اللي فاتح الشاشة بنفس محرك الكلام اللي في ويندوز، فمفيش
// أي إنترنت ولا خدمة خارجية ولا ملف صوت محتاج يتحمّل.
//
// اللغة: المحل بيختار «تلقائي» (يمشي على لغة الويندوز اللي الجهاز متسطّب بيها)،
// أو عربي، أو إنجليزي. التلقائي بيقرا لغة واجهة الجهاز نفسه (navigator.language)،
// مش عملة المحل ولا توقيته، لأن اللي بيفرق في الصوت هو لغة الويندوز.
//
// الخطر الحقيقي: ويندوز ماعندهوش صوت عربي إلا لو اللغة العربية اتضافت للجهاز.
// على جهاز متسطّب إنجليزي مفيش صوت عربي، وساعتها الكلام العربي يا إما يطلع ساكت
// يا إما يطلع بصوت إنجليزي مشوّه. عشان كده: لو مفيش صوت للغة المطلوبة بنقولها
// بجرس قصير بدل ما نسيب الشاشة ساكتة من غير ما حد يعرف، وشاشة الإعدادات بتقول
// للمحل إن الصوت ناقص وإزاي يضيفه.

export type AnnouncementLanguage = 'ar' | 'en'
export type AnnouncementLanguagePreference = 'auto' | 'ar' | 'en'
export type AnnouncementOrder = { order_number: number | string | null; table_number?: number | null }

// لغة واجهة الجهاز: عربي لو ويندوز نفسه عربي، وغير كده إنجليزي.
export const deviceLanguage = (): AnnouncementLanguage => {
  const locale = (typeof navigator !== 'undefined' && navigator.language) || 'en'
  return /^ar/i.test(locale) ? 'ar' : 'en'
}

// «تلقائي» أو أي قيمة غير معروفة = لغة الجهاز. الاختيار الصريح بيكسب دايمًا.
export const resolveAnnouncementLanguage = (preference?: string | null): AnnouncementLanguage =>
  preference === 'ar' || preference === 'en' ? preference : deviceLanguage()

// نص الإعلان في اللغتين. الصيغة الافتراضية: رقم الأوردر بس.
export const readyAnnouncementText = (order: AnnouncementOrder, options?: { withTable?: boolean; language?: AnnouncementLanguage }) => {
  const language = options?.language || 'ar'
  const number = String(order.order_number ?? '')
  const table = order.table_number
  if (language === 'en') return options?.withTable && table ? 'Order ' + number + ', table ' + String(table) + ', is ready' : 'Order ' + number + ' is ready'
  return options?.withTable && table ? 'أوردر رقم ' + number + '، ترابيزة ' + String(table) + '، جاهز' : 'أوردر رقم ' + number + ' جاهز'
}

export const languageLabel = (preference: string | null | undefined) =>
  preference === 'ar' ? 'عربي' : preference === 'en' ? 'إنجليزي' : 'تلقائي (لغة الجهاز)'

type SpeechWindow = {
  speechSynthesis?: {
    getVoices: () => { lang?: string; name?: string }[]
    speak: (utterance: unknown) => void
    cancel?: () => void
  }
  SpeechSynthesisUtterance?: new (text: string) => { lang: string; voice: unknown; rate: number }
  AudioContext?: new () => {
    currentTime: number
    destination: unknown
    createOscillator: () => { type: string; frequency: { value: number }; connect: (node: unknown) => void; start: (at: number) => void; stop: (at: number) => void }
    createGain: () => { gain: { setValueAtTime: (value: number, at: number) => void; exponentialRampToValueAtTime: (value: number, at: number) => void }; connect: (node: unknown) => void }
    close?: () => void
  }
}

const speechWindow = () => (typeof window === 'undefined' ? null : (window as unknown as SpeechWindow))

// صوت متاح على الجهاز للغة المطلوبة (ar أو en).
export const voiceFor = (language: AnnouncementLanguage) => {
  const api = speechWindow()?.speechSynthesis
  if (!api || typeof api.getVoices !== 'function') return null
  const voices = api.getVoices() || []
  return voices.find(voice => new RegExp('^' + language, 'i').test(String(voice.lang || ''))) || null
}

export const canSpeak = (language: AnnouncementLanguage) => Boolean(voiceFor(language))

// جرس قصير بدل الكلام لما مفيش صوت للغة المطلوبة: نغمتين صاعدين، بيتسمعوا من بعيد.
export const playReadyChime = () => {
  const api = speechWindow()
  if (!api?.AudioContext) return false
  try {
    const context = new api.AudioContext()
    const start = context.currentTime
    for (const [index, frequency] of [880, 1180].entries()) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const at = start + index * 0.22
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2)
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(at)
      oscillator.stop(at + 0.22)
    }
    window.setTimeout(() => { try { context.close?.() } catch { /* القفل مش مشكلة */ } }, 900)
    return true
  } catch { return false }
}

export type AnnounceResult = { spoken: boolean; chime: boolean; language: AnnouncementLanguage; reason?: 'no-voice' | 'speech-failed' | 'unsupported' }

// الإعلان نفسه: بنتكلم لو فيه صوت للغة المطلوبة، وإلا بنضرب الجرس ونرجّع السبب.
export const announceOrderReady = (order: AnnouncementOrder, options?: { withTable?: boolean; language?: AnnouncementLanguagePreference }): AnnounceResult => {
  const language = resolveAnnouncementLanguage(options?.language)
  const text = readyAnnouncementText(order, { withTable: options?.withTable, language })
  const api = speechWindow()
  const Utterance = api?.SpeechSynthesisUtterance
  if (!api?.speechSynthesis || !Utterance) return { spoken: false, chime: playReadyChime(), language, reason: 'unsupported' }
  const voice = voiceFor(language)
  if (!voice) return { spoken: false, chime: playReadyChime(), language, reason: 'no-voice' }
  try {
    const utterance = new Utterance(text)
    utterance.lang = String(voice.lang || (language === 'ar' ? 'ar-EG' : 'en-US'))
    utterance.voice = voice
    utterance.rate = 0.95
    api.speechSynthesis.speak(utterance)
    return { spoken: true, chime: false, language }
  } catch {
    return { spoken: false, chime: playReadyChime(), language, reason: 'speech-failed' }
  }
}

// تسخين قائمة الأصوات: كروم بيجيبها بعد أول نداء أو بعد حدث voiceschanged،
// فبنسأل بدري عشان أول أوردر مايتكلمش بالجرس بالغلط.
export const warmUpVoices = (onChange?: () => void) => {
  const api = speechWindow()?.speechSynthesis
  if (!api || typeof api.getVoices !== 'function') return () => {}
  try { api.getVoices() } catch { /* مش مشكلة */ }
  const target = window.speechSynthesis as unknown as EventTarget
  const handler = () => { try { api.getVoices() } catch { /* مش مشكلة */ } onChange?.() }
  try { target.addEventListener('voiceschanged', handler) } catch { /* مش مشكلة */ }
  return () => { try { target.removeEventListener('voiceschanged', handler) } catch { /* مش مشكلة */ } }
}
