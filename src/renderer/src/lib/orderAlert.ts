// نغمة تنبيه الطلبات الجاية من منيو QR (توصيل / تيك أواي / صالة).
// الجهاز بيختار نغمة من ست، والاختيار محفوظ على الجهاز نفسه عشان مايتغيرش لوحده.
import bell from '../assets/tones/1-classic-bell.mp3'
import rising from '../assets/tones/2-rising-two-tone.mp3'
import doubleDing from '../assets/tones/3-double-ding.mp3'
import tripleBeep from '../assets/tones/4-fast-triple-beep.mp3'
import deepBell from '../assets/tones/5-deep-bell.mp3'
import dingDong from '../assets/tones/6-ding-dong.mp3'
import { playReadyChime } from './readyAnnouncement'

export type OrderToneId = 'classic-bell' | 'rising-two-tone' | 'double-ding' | 'fast-triple-beep' | 'deep-bell' | 'ding-dong'

export const ORDER_TONES: { id: OrderToneId; label: string; url: string }[] = [
  { id: 'classic-bell', label: 'جرس كلاسيكي', url: bell },
  { id: 'rising-two-tone', label: 'نغمة صاعدة', url: rising },
  { id: 'double-ding', label: 'دينج دينج', url: doubleDing },
  { id: 'fast-triple-beep', label: 'تلات نقرات سريعة', url: tripleBeep },
  { id: 'deep-bell', label: 'جرس واطي', url: deepBell },
  { id: 'ding-dong', label: 'دينج دونج', url: dingDong },
]

const STORAGE_KEY = 'egsoft.orderAlertTone'
// الافتراضي «دينج دينج» — ده اللي صاحب المحل اختاره، وبيتكرر مرتين مع كل طلب.
export const DEFAULT_ORDER_TONE: OrderToneId = 'double-ding'
// كل طلب جديد بينبّه مرتين ورا بعض، عشان اللي بعيد ياخد باله.
export const ORDER_ALERT_REPEATS = 2
const REPEAT_GAP_SECONDS = 0.35

export const readOrderTone = (): OrderToneId => {
  try {
    const saved = String(window.localStorage.getItem(STORAGE_KEY) || '')
    return (ORDER_TONES.some(tone => tone.id === saved) ? saved : DEFAULT_ORDER_TONE) as OrderToneId
  } catch { return DEFAULT_ORDER_TONE }
}

export const writeOrderTone = (id: OrderToneId) => {
  try { window.localStorage.setItem(STORAGE_KEY, id) } catch { /* التخزين مقفول: النغمة الافتراضية */ }
}

export const orderToneUrl = (id: OrderToneId): string => (ORDER_TONES.find(tone => tone.id === id) || ORDER_TONES[0]).url

type AudioContextLike = {
  currentTime: number
  destination: unknown
  decodeAudioData: (data: ArrayBuffer) => Promise<AudioBuffer>
  createBufferSource: () => { buffer: AudioBuffer | null; connect: (node: unknown) => void; start: (at?: number) => void }
  createGain: () => { gain: { setValueAtTime: (value: number, at: number) => void }; connect: (node: unknown) => void }
  close?: () => void
}

const cachedBuffers = new Map<string, AudioBuffer>()

// بيشغّل النغمة المختارة. لو الصوت مش مدعوم أو الملف مش موجود، بيرجع للجرس القديم
// بدل ما الطلب يعدي من غير أي صوت.
export const playOrderAlert = async (id: OrderToneId = readOrderTone()): Promise<boolean> => {
  const api = (typeof window === 'undefined' ? null : window) as unknown as { AudioContext?: new () => AudioContextLike }
  if (!api?.AudioContext) return playReadyChime()
  const url = orderToneUrl(id)
  try {
    const context = new api.AudioContext()
    let buffer = cachedBuffers.get(url)
    if (!buffer) {
      const response = await fetch(url)
      buffer = await context.decodeAudioData(await response.arrayBuffer())
      cachedBuffers.set(url, buffer)
    }
    const gain = context.createGain()
    gain.gain.setValueAtTime(1, context.currentTime)
    gain.connect(context.destination)
    const length = Number(buffer.duration) || 1
    for (let repeat = 0; repeat < ORDER_ALERT_REPEATS; repeat += 1) {
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      source.start(context.currentTime + repeat * (length + REPEAT_GAP_SECONDS))
    }
    const durationMs = Math.round((length + REPEAT_GAP_SECONDS) * ORDER_ALERT_REPEATS * 1000) + 400
    window.setTimeout(() => { try { context.close?.() } catch { /* القفل مش مشكلة */ } }, durationMs)
    return true
  } catch {
    return playReadyChime()
  }
}
