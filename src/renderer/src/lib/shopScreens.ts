import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { describeDbError } from './dbErrors'

// شاشات المحل: مفتاح واحد للمحل كله. مقفول = شاشة المطبخ والريسيبشن والمخزن بيتقفلوا مع بعض،
// ومفتوح = بيرجعوا كلهم مع بعض. الكاشير (نقاط البيع) مش من الشاشات دي: شغال دايمًا ومابيتقفلش.
// التخزين على 3 أعمدة في صف المطعم (كل شاشة عمودها)، والمفتاح الواحد بيكتبهم كلهم بنفس القيمة،
// فكل أجهزة المحل بتقرا نفس الحاجة، وأي جهاز لسه بيقرا الأعمدة لوحدها بيلاقيها متفقة.
// نسخة محلية بتتحفظ على الجهاز عشان الشاشة تفتح صح حتى لو النت أو الرئيسي مش متاح.

export type ShopScreenKey = 'kitchen' | 'reception' | 'inventory'
export type ShopScreens = Record<ShopScreenKey, boolean>

const CACHE_KEY = 'egsoft.shop.screens'
const CHANGE_EVENT = 'egsoft:shop-screens'
// أي حاجة مش معروفة = مفتوحة. المحل اللي مش بيلعب في الإعداد دي مش بيتغيّر عنده حاجة.
export const allScreensOn: ShopScreens = { kitchen: true, reception: true, inventory: true }
const allScreensOff: ShopScreens = { kitchen: false, reception: false, inventory: false }

const uniform = (on: boolean): ShopScreens => on ? allScreensOn : allScreensOff

// صف قاعدة البيانات: 3 أعمدة، والمفتاح واحد فالحالة وحدة: مفتوحة بس لما التلاتة مفتوحين،
// وأي عمود مقفول = مقفولة كلها (الأعمدة القديمة ممكن يكون فيها حالة مختلفة لكل شاشة).
const normalizeRow = (raw: unknown): ShopScreens => {
  const row = (raw || {}) as Record<string, unknown>
  return uniform(row.kitchen_screen_enabled !== false && row.reception_screen_enabled !== false && row.inventory_enabled !== false)
}

// النسخة المحلية على الجهاز بنفس شكل اللي بنكتبه: مفتاح لكل شاشة بنفس القيمة.
const normalizeCache = (raw: unknown): ShopScreens => {
  const row = (raw || {}) as Record<string, unknown>
  return uniform(row.kitchen !== false && row.reception !== false && row.inventory !== false)
}

const sameScreens = (a: ShopScreens, b: ShopScreens) => a.kitchen === b.kitchen && a.reception === b.reception && a.inventory === b.inventory

export const readShopScreens = (): ShopScreens => {
  if (typeof window === 'undefined') return allScreensOn
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return allScreensOn
    return normalizeCache(JSON.parse(raw))
  } catch { return allScreensOn }
}

// المفتاح الواحد: المحل كله مفتوح ولا مقفول.
export const shopScreensOn = (screens: ShopScreens = readShopScreens()) => screens.kitchen && screens.reception && screens.inventory

// قراءة سريعة من غير انتظار شبكة: بقت مستخدمة في مسارات الحفظ والإلغاء.
export const screenEnabled = (key: ShopScreenKey) => readShopScreens()[key]

const writeShopScreens = (screens: ShopScreens) => {
  const current = readShopScreens()
  if (sameScreens(current, screens)) return
  try { window.localStorage.setItem(CACHE_KEY, JSON.stringify(screens)) } catch { /* مش قادر أحفظ: بنكمل */ }
  window.dispatchEvent(new CustomEvent<ShopScreens>(CHANGE_EVENT, { detail: screens }))
}

export const subscribeShopScreens = (listener: (screens: ShopScreens) => void) => {
  const onLocal = (event: Event) => listener((event as CustomEvent<ShopScreens>).detail || readShopScreens())
  // نافذة تانية على نفس الجهاز (كاشير في نافذة وشاشة مطبخ في نافذة) بتاخد التغيير من التخزين المحلي.
  const onStorage = (event: StorageEvent) => { if (event.key === CACHE_KEY) listener(readShopScreens()) }
  window.addEventListener(CHANGE_EVENT, onLocal)
  window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(CHANGE_EVENT, onLocal); window.removeEventListener('storage', onStorage) }
}

// آخر مرة قارنا فيها مع قاعدة البيانات: الشاشات بتسأل من وقت للتاني، مش مع كل رسم.
let lastLoadAt = 0

// قراءة الإعداد من قاعدة البيانات. الفشل مش بيمسح اللي محفوظ على الجهاز.
export const loadShopScreens = async (): Promise<ShopScreens> => {
  if (!supabase) return readShopScreens()
  const result = await supabase.from('restaurants')
    .select('kitchen_screen_enabled,reception_screen_enabled,inventory_enabled')
    .order('is_active', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (result.error || !result.data) return readShopScreens()
  lastLoadAt = Date.now()
  const screens = normalizeRow(result.data)
  writeShopScreens(screens)
  return screens
}

// أي شاشة بتستخدم الإعداد بتسأل عنه أول ما تفتح لو الفحص الأخير بقى قديم،
// فجهاز جديد بيفتح على القيمة الصح من غير ما يستنى الشاشة الرئيسية.
export const ensureShopScreensFresh = () => {
  if (Date.now() - lastLoadAt < 15000) return
  lastLoadAt = Date.now()
  void loadShopScreens()
}

// الحفظ: المفتاح الواحد بيكتب التلات أعمدة مع بعض في قاعدة البيانات، وبعدها بيتطبق على الشاشة وعلى كل الأجهزة.
export const saveShopScreens = async (on: boolean): Promise<{ error?: string; screens?: ShopScreens }> => {
  if (!supabase) return { error: 'قاعدة البيانات غير متصلة' }
  const next: ShopScreens = on ? allScreensOn : allScreensOff
  const columns = {
    kitchen_screen_enabled: on,
    reception_screen_enabled: on,
    inventory_enabled: on,
  }
  const restaurant = await supabase.from('restaurants').select('id').order('is_active', { ascending: false }).limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) return { error: describeDbError(restaurant.error, 'تعذر قراءة بيانات المطعم.') }
  const result = await supabase.from('restaurants').update({ ...columns, updated_at: new Date().toISOString() }).eq('id', restaurant.data.id)
  if (result.error) return { error: describeDbError(result.error, 'تعذر حفظ إعداد الشاشات.') }
  writeShopScreens(next)
  return { screens: next }
}

// المتابعة: قراءة أول ما البرنامج يفتح، وكل دقيقة، وكل مرة النافذة ترجع تبان.
// عشان جهاز فاتح شاشة مطبخ يحس فورًا لو المحل قفل الشاشات من جهاز تاني.
export const startShopScreensWatch = () => {
  void loadShopScreens()
  const timer = window.setInterval(() => { if (!document.hidden) void loadShopScreens() }, 60000)
  const onVisibility = () => { if (!document.hidden) void loadShopScreens() }
  document.addEventListener('visibilitychange', onVisibility)
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility) }
}

export const useShopScreens = (): ShopScreens => {
  const [screens, setScreens] = useState<ShopScreens>(() => readShopScreens())
  useEffect(() => {
    ensureShopScreensFresh()
    return subscribeShopScreens(setScreens)
  }, [])
  return screens
}
