// الإعلان الصوتي على شاشة الريسيبشن: لما أوردر يخلص في كل أقسامه الشاشة تقوله بصوت.
// الصوت ده صوت احترافي مسجّل (زي إعلانات البنوك): جرس قصير، وبعده الجملة متجمّعة من
// مقاطع ثابتة، فبتسمع زي بعضها على أي جهاز ومابتعتمدش على أي صوت متسطّب في ويندوز.
//
// اللغة: «تلقائي» بيمشي على لغة واجهة الجهاز (مش عملة المحل ولا توقيته)، أو عربي،
// أو إنجليزي. لو مقاطع اللغة المطلوبة مش متسطّبة، الشاشة بتضرب الجرس بس ومابتسكتش،
// والإعدادات بتقول للمحل إن المقاطع ناقصة.

import { announcementClips, clipUrl, clipsAvailable, type AnnouncementLanguage, type ClipFileMap } from './announcerClips'

export type { AnnouncementLanguage, ClipFileMap }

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

export const languageLabel = (preference: string | null | undefined) =>
  preference === 'ar' ? 'عربي' : preference === 'en' ? 'إنجليزي' : 'تلقائي (لغة الجهاز)'

// الجملة المكتوبة، زي ما بتتسمع بالظبط. بتستخدم في اختبار الصوت وفي أي نص للمحل.
export const readyAnnouncementText = (order: AnnouncementOrder, options?: { withTable?: boolean; language?: AnnouncementLanguage }) => {
  const language = options?.language || 'ar'
  const number = String(order.order_number ?? '')
  const table = order.table_number
  if (language === 'en') return options?.withTable && table ? 'Order ' + number + ', table ' + String(table) + ', is ready' : 'Order ' + number + ' is ready'
  return options?.withTable && table ? 'أوردر رقم ' + number + '، ترابيزة ' + String(table) + '، جاهز' : 'أوردر رقم ' + number + ' جاهز'
}

type AudioContextLike = {
  currentTime: number
  destination: unknown
  createOscillator: () => { type: string; frequency: { value: number }; connect: (node: unknown) => void; start: (at: number) => void; stop: (at: number) => void }
  createGain: () => { gain: { setValueAtTime: (value: number, at: number) => void; exponentialRampToValueAtTime: (value: number, at: number) => void }; connect: (node: unknown) => void }
  createBufferSource: () => { buffer: unknown; connect: (node: unknown) => void; start: (at: number) => void }
  decodeAudioData: (data: ArrayBuffer) => Promise<{ duration: number }>
  close?: () => void
}

type AudioWindow = { AudioContext?: new () => AudioContextLike }

const audioWindow = () => (typeof window === 'undefined' ? null : (window as unknown as AudioWindow))

// جرس قصير: نغمتين صاعدين، بيتسمعوا من بعيد. هو نفسه بداية الإعلان الاحترافي.
const scheduleChime = (context: AudioContextLike, startAt: number) => {
  for (const [index, frequency] of [880, 1180].entries()) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const at = startAt + index * 0.22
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
}

export const playReadyChime = () => {
  const api = audioWindow()
  if (!api?.AudioContext) return false
  try {
    const context = new api.AudioContext()
    scheduleChime(context, context.currentTime)
    window.setTimeout(() => { try { context.close?.() } catch { /* القفل مش مشكلة */ } }, 900)
    return true
  } catch { return false }
}

const clipCache = new Map<string, { duration: number }>()

// تشغيل المقاطع ورا بعضها بنفس السياق: جرس، سكتة قصيرة، وبعدها الكلام.
const playClips = async (files: ClipFileMap, clips: string[], language: AnnouncementLanguage): Promise<boolean> => {
  const api = audioWindow()
  if (!api?.AudioContext) return false
  const urls = clips.map(key => clipUrl(files, language, key))
  if (urls.some(url => !url)) return false
  try {
    const context = new api.AudioContext()
    const buffers: { duration: number }[] = []
    for (const url of urls as string[]) {
      const cached = clipCache.get(url)
      if (cached) { buffers.push(cached); continue }
      const response = await fetch(url)
      const decoded = await context.decodeAudioData(await response.arrayBuffer())
      clipCache.set(url, decoded)
      buffers.push(decoded)
    }
    const chimeStart = context.currentTime + 0.05
    scheduleChime(context, chimeStart)
    let at = chimeStart + 0.65
    for (const buffer of buffers) {
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.start(at)
      at += buffer.duration
    }
    window.setTimeout(() => { try { context.close?.() } catch { /* القفل مش مشكلة */ } }, Math.max(0, (at - context.currentTime) * 1000) + 800)
    return true
  } catch { return false }
}

export type AnnounceResult = {
  spoken: boolean
  chime: boolean
  language: AnnouncementLanguage
  reason?: 'clips-missing' | 'unsupported'
}

// الإعلان نفسه. بيرجع اللي حصل بالظبط عشان شاشة الإعدادات تقوله للمحل.
export const announceOrderReady = async (
  order: AnnouncementOrder,
  options: { files: ClipFileMap; withTable?: boolean; language?: AnnouncementLanguagePreference }
): Promise<AnnounceResult> => {
  const language = resolveAnnouncementLanguage(options.language)
  const clips = announcementClips(order, { language, withTable: options.withTable })
  if (!clipsAvailable(options.files, language) || !clips.every(key => clipUrl(options.files, language, key))) {
    return { spoken: false, chime: playReadyChime(), language, reason: 'clips-missing' }
  }
  const played = await playClips(options.files, clips, language)
  if (!played) return { spoken: false, chime: playReadyChime(), language, reason: 'unsupported' }
  return { spoken: true, chime: true, language }
}

export const canAnnounce = (files: ClipFileMap, language: AnnouncementLanguage) => clipsAvailable(files, language)
