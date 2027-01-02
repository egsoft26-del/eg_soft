import { supabase } from './supabase'
import { describeDbError } from './dbErrors'
import { syncRpc, readSyncConfig } from './branchSync'
import { isMainDevice } from './deviceRole'

// كارت الولاء — القواعد كلها هنا، والأرقام كلها من إعدادات المحل (loyalty_settings):
// أقل قيمة أوردر، عدد الختمات، نوع الهدية وقيمتها، أقصى رسائل في اليوم، وصلاحية كود الفاتورة.
// الختمة بتيجي بس من كود فاتورة الزبون بيكتبه في صفحته (على السحابة)، والكاشير هنا بيفتح الكارت
// وبيسلم الهدية. تغيير الإعدادات ما بيمسحش ختمات اتكسبت.

export type RewardType = 'freeItem' | 'freeOrder' | 'discount'
export type OfferAudience = 'all' | 'minStamps' | 'minSpend' | 'inactiveDays' | 'hasReward'

export type LoyaltySettings = {
  id: number
  min_order_egp: number
  stamps_per_card: number
  reward_type: RewardType
  reward_cap_egp: number
  reward_label: string | null
  max_messages_per_day: number
  claim_code_valid_hours: number
  receipt_code_enabled: boolean
  // شكل الكارت وكلامه — كله من الإعدادات ومتخزن في قاعدة البيانات
  card_title: string
  card_subtitle: string
  card_bg_color: string
  card_fg_color: string
  card_accent_color: string
  card_logo_url: string
  reward_banner_text: string
  join_message: string
  qr_poster_title: string
  qr_poster_text: string
}

export type LoyaltyMember = {
  id: string
  code: string
  name: string | null
  stamps: number
  total_spend: number
  visits: number
  reward_pending: boolean
  redemptions: number
  created_at: string
  last_visit_at: string | null
  last_message: string | null
}

export type LoyaltyOffer = {
  id: string
  text: string
  audience: string
  audience_value: number
  sent_at: string
  delivered: number
  skipped: number
}

export type ClaimCode = { code: string; order_id: string; amount: number; expires_at: string; reused: boolean }

export const DEFAULT_SETTINGS: LoyaltySettings = {
  id: 1, min_order_egp: 50, stamps_per_card: 10, reward_type: 'freeItem', reward_cap_egp: 40,
  reward_label: 'مشروب مجاني لحد 40 جنيه', max_messages_per_day: 3, claim_code_valid_hours: 72, receipt_code_enabled: true,
  card_title: 'كارت الولاء', card_subtitle: 'ختمة على كل أوردر، والهدية لما الكارت يكمل',
  card_bg_color: '#ffffff', card_fg_color: '#263244', card_accent_color: '#1478d4', card_logo_url: '',
  reward_banner_text: 'عندك هدية', join_message: 'اعمل كارت الولاء وخد ختمة على كل أوردر',
  qr_poster_title: 'كارت الولاء', qr_poster_text: 'امسح الكود واعمل كارتك'
}

export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export const newCode = (length: number): string => {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

export const normalizeCode = (input: string | null | undefined): string =>
  String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '')

export const prettyCode = (code: string): string =>
  code.length === 8 ? code.slice(0, 4) + '-' + code.slice(4) : code

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const trim = (value: string | null | undefined, max: number): string | null => {
  const text = String(value ?? '').trim()
  if (!text) return null
  return text.length <= max ? text : text.slice(0, max)
}
const fail = (error: { message?: string; details?: string; hint?: string; code?: string } | null, what: string): string => error ? describeDbError(error, what) : ''
// الخطأ بياخد نص قاعدة البيانات الخام معاه، عشان الشاشة تعرضه في سطر صغير.
const dbError = (error: { message?: string; details?: string; hint?: string; code?: string } | null, what: string): Error => {
  const raw = error ? [error.message, error.code, error.details, error.hint].filter(Boolean).join(' | ') : ''
  const wrapped = new Error(fail(error, what)) as Error & { raw?: string }
  wrapped.raw = raw
  return wrapped
}

export const normalizeSettings = (row: Record<string, unknown> | null | undefined): LoyaltySettings => {
  const r = row || {}
  const type = String(r.reward_type ?? 'freeItem')
  const numOr = (value: unknown, fallback: number) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
  return {
    id: 1,
    min_order_egp: Math.max(0, numOr(r.min_order_egp, DEFAULT_SETTINGS.min_order_egp)),
    stamps_per_card: clamp(Math.round(numOr(r.stamps_per_card, DEFAULT_SETTINGS.stamps_per_card)), 2, 20),
    reward_type: (type === 'freeOrder' || type === 'discount' ? type : 'freeItem') as RewardType,
    reward_cap_egp: Math.max(0, numOr(r.reward_cap_egp, DEFAULT_SETTINGS.reward_cap_egp)),
    reward_label: (r.reward_label as string | null) ?? null,
    max_messages_per_day: clamp(Math.round(numOr(r.max_messages_per_day, DEFAULT_SETTINGS.max_messages_per_day)), 1, 3),
    claim_code_valid_hours: clamp(Math.round(numOr(r.claim_code_valid_hours, DEFAULT_SETTINGS.claim_code_valid_hours)), 1, 720),
    receipt_code_enabled: r.receipt_code_enabled !== false,
    card_title: text(r.card_title, DEFAULT_SETTINGS.card_title),
    card_subtitle: text(r.card_subtitle, DEFAULT_SETTINGS.card_subtitle),
    card_bg_color: text(r.card_bg_color, DEFAULT_SETTINGS.card_bg_color),
    card_fg_color: text(r.card_fg_color, DEFAULT_SETTINGS.card_fg_color),
    card_accent_color: text(r.card_accent_color, DEFAULT_SETTINGS.card_accent_color),
    card_logo_url: text(r.card_logo_url, ''),
    reward_banner_text: text(r.reward_banner_text, DEFAULT_SETTINGS.reward_banner_text),
    join_message: text(r.join_message, DEFAULT_SETTINGS.join_message),
    qr_poster_title: text(r.qr_poster_title, DEFAULT_SETTINGS.qr_poster_title),
    qr_poster_text: text(r.qr_poster_text, DEFAULT_SETTINGS.qr_poster_text),
  }
}
const text = (value: unknown, fallback: string): string => {
  const s = String(value ?? '').trim()
  return s ? s : fallback
}

const SETTINGS_COLS = 'id,min_order_egp,stamps_per_card,reward_type,reward_cap_egp,reward_label,max_messages_per_day,claim_code_valid_hours,receipt_code_enabled,card_title,card_subtitle,card_bg_color,card_fg_color,card_accent_color,card_logo_url,reward_banner_text,join_message,qr_poster_title,qr_poster_text'
const MEMBER_COLS = 'id,code,name,stamps,total_spend,visits,reward_pending,redemptions,created_at,last_visit_at,last_message'

export const loadSettings = async (): Promise<LoyaltySettings> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  // limit(1) بدل maybeSingle: لو الصف اتكرر لأي سبب القراءة تفضل شغالة بدل ما ترمي خطأ.
  const result = await supabase.from('loyalty_settings').select(SETTINGS_COLS).eq('id', 1).order('id').limit(1)
  if (result.error) {
    console.error('[loyalty] loadSettings', JSON.stringify(result.error))
    throw dbError(result.error, 'تعذر قراءة إعدادات الولاء')
  }
  const row = ((result.data || []) as Record<string, unknown>[])[0]
  return normalizeSettings(row)
}

export const rewardText = (settings: LoyaltySettings): string => {
  if (settings.reward_label && settings.reward_label.trim()) return settings.reward_label.trim()
  const cap = settings.reward_cap_egp > 0 ? ' لحد ' + Number(settings.reward_cap_egp).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' جنيه' : ''
  if (settings.reward_type === 'freeOrder') return 'طلب مجاني' + cap
  if (settings.reward_type === 'discount') return 'خصم' + cap
  return 'صنف مجاني' + cap
}

export const updateSettings = async (next: Partial<LoyaltySettings>): Promise<LoyaltySettings> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const current = await loadSettings()
  const merged = normalizeSettings({
    ...current,
    ...next,
    reward_label: next.reward_label !== undefined ? trim(next.reward_label, 120) : current.reward_label,
  })
  const written = await supabase.from('loyalty_settings').upsert({ ...merged, id: 1, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (written.error) {
    console.error('[loyalty] saveSettings', JSON.stringify(written.error))
    throw new Error(fail(written.error, 'تعذر حفظ إعدادات الولاء'))
  }
  await enqueue('settings', '1', { ...merged, updated_at: new Date().toISOString() })
  return merged
}

export const listMembers = async (take = 200): Promise<LoyaltyMember[]> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const result = await supabase.from('loyalty_members').select(MEMBER_COLS).order('last_visit_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(take)
  if (result.error) throw dbError(result.error, 'تعذر قراءة أعضاء الولاء')
  return (result.data || []) as LoyaltyMember[]
}

export const findMember = async (codeInput: string | null | undefined): Promise<LoyaltyMember | null> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const code = normalizeCode(codeInput)
  if (!code) return null
  const result = await supabase.from('loyalty_members').select(MEMBER_COLS).eq('code', code).maybeSingle()
  if (result.error) throw dbError(result.error, 'تعذر قراءة الكارت')
  return (result.data as LoyaltyMember | null) || null
}

// كود الفاتورة: كود واحد لكل أوردر مدى الحياة. لو اتطلب تاني (إعادة طباعة أو محاولة فاشلة)
// بيرجع نفس الكود. الكود بيتولد عشوائي آمن (مش مشتق من رقم الأوردر) وبيتفعّل لفترة
// صلاحية الإعدادات، وبيتقفل أول ما الزبون يستخدمه في صفحته.
export const issueClaimCode = async (orderId: string, amount: number): Promise<ClaimCode | null> => {
  const id = String(orderId || '').trim()
  if (!id) return null
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const settings = await loadSettings()
  if (!settings.receipt_code_enabled) return null
  const existing = await supabase.from('loyalty_claim_codes').select('code,order_id,amount,expires_at').eq('order_id', id).maybeSingle()
  if (existing.error) throw new Error(fail(existing.error, 'تعذر قراءة كود النقاط'))
  if (existing.data) {
    const row = existing.data as { code: string; order_id: string; amount: number; expires_at: string }
    return { ...row, amount: Number(row.amount), reused: true }
  }
  const now = new Date()
  const expiresAt = new Date(now.getTime() + settings.claim_code_valid_hours * 3600 * 1000).toISOString()
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = newCode(6)
    const clash = await supabase.from('loyalty_claim_codes').select('code,claimed_at,expires_at').eq('code', code).maybeSingle()
    if (clash.error) throw new Error(fail(clash.error, 'تعذر قراءة كود النقاط'))
    if (clash.data) {
      const row = clash.data as { claimed_at: string | null; expires_at: string }
      if (!row.claimed_at && new Date(row.expires_at).getTime() > now.getTime()) continue
      // كود قديم منتهي أو مستخدم: نسيبه وناخد غيره (الرمز نفسه مش هيتكرر للجديد).
      continue
    }
    const inserted = await supabase.from('loyalty_claim_codes').insert({ code, order_id: id, amount, created_at: now.toISOString(), expires_at: expiresAt }).select('code,order_id,amount,expires_at').single()
    if (inserted.error) {
      // أوردر اتطلب في نفس اللحظة من مكان تاني: نرجع الكود الموجود بدل ما نعمل واحد تاني.
      const again = await supabase.from('loyalty_claim_codes').select('code,order_id,amount,expires_at').eq('order_id', id).maybeSingle()
      if (again.data) { const row = again.data as { code: string; order_id: string; amount: number; expires_at: string }; return { ...row, amount: Number(row.amount), reused: true } }
      throw new Error(fail(inserted.error, 'تعذر حفظ كود النقاط'))
    }
    const row = inserted.data as { code: string; order_id: string; amount: number; expires_at: string }
    await enqueue('claim', row.code, { code: row.code, order_id: id, amount, created_at: now.toISOString(), expires_at: expiresAt })
    return { ...row, amount: Number(row.amount), reused: false }
  }
  throw new Error('تعذر توليد كود نقاط')
}

export type RedeemOutcome = { ok: boolean; member?: LoyaltyMember; error?: string }

// الكاشير بيسلم الهدية: الكارت يتصفّر ويتسجل إن الهدية اتسلمت. القرار محلي، والحدث بيترفع
// للسحابة كـ redeem (مش استبدال للكارت)، فكارت بياخد ختمة في نفس اللحظة ما بيتلغيش.
export const redeemReward = async (codeInput: string | null | undefined): Promise<RedeemOutcome> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const member = await findMember(codeInput)
  if (!member) return { ok: false, error: 'not_found' }
  if (!member.reward_pending) return { ok: false, member, error: 'no_reward' }
  const settings = await loadSettings()
  const label = rewardText(settings)
  const now = new Date().toISOString()
  const logged = await supabase.from('loyalty_redemptions').insert({ member_id: member.id, label, at: now })
  if (logged.error) throw new Error(fail(logged.error, 'تعذر تسجيل الهدية'))
  const updated = await supabase.from('loyalty_members').update({ reward_pending: false, stamps: 0, redemptions: member.redemptions + 1 }).eq('id', member.id).select(MEMBER_COLS).single()
  if (updated.error || !updated.data) throw new Error(fail(updated.error, 'تعذر تحديث الكارت'))
  const next = updated.data as LoyaltyMember
  await enqueue('redeem', next.code, { code: next.code, label, at: now })
  return { ok: true, member: next }
}

export const recentOffers = async (take = 20): Promise<LoyaltyOffer[]> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const result = await supabase.from('loyalty_offers').select('id,text,audience,audience_value,sent_at,delivered,skipped').order('sent_at', { ascending: false }).limit(take)
  if (result.error) throw new Error(fail(result.error, 'تعذر قراءة العروض'))
  return (result.data || []) as LoyaltyOffer[]
}

export const audienceMatches = (member: LoyaltyMember, audience: OfferAudience, value: number, now: number): boolean => {
  if (audience === 'all') return true
  if (audience === 'minStamps') return member.stamps >= value
  if (audience === 'minSpend') return Number(member.total_spend) >= value
  if (audience === 'inactiveDays') return !!member.last_visit_at && now - new Date(member.last_visit_at).getTime() >= value * 24 * 3600 * 1000
  if (audience === 'hasReward') return member.reward_pending
  return false
}

export type OfferOutcome = { ok: boolean; delivered: number; skipped: number; error?: string }

export const sendOffer = async (textInput: string, audience: OfferAudience, audienceValue: number): Promise<OfferOutcome> => {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const text = trim(textInput, 220)
  if (!text) return { ok: false, delivered: 0, skipped: 0, error: 'empty_text' }
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const settings = await loadSettings()
  const cap = clamp(settings.max_messages_per_day, 1, 3)
  const members = await listMembers(5000)
  const targets = members.filter(member => audienceMatches(member, audience, audienceValue, nowMs))
  const dayAgo = new Date(nowMs - 24 * 3600 * 1000).toISOString()
  let delivered = 0
  let skipped = 0
  for (const member of targets) {
    const recent = await supabase.from('loyalty_messages').select('id').eq('member_id', member.id).gte('sent_at', dayAgo)
    if (recent.error) throw new Error(fail(recent.error, 'تعذر قراءة رسائل الكارت'))
    if ((recent.data || []).length >= cap) { skipped++; continue }
    const sent = await supabase.from('loyalty_messages').insert({ member_id: member.id, text, sent_at: nowIso })
    if (sent.error) throw new Error(fail(sent.error, 'تعذر إرسال العرض'))
    const updated = await supabase.from('loyalty_members').update({ last_message: text }).eq('id', member.id)
    if (updated.error) throw new Error(fail(updated.error, 'تعذر تحديث الكارت'))
    delivered++
  }
  const offer = await supabase.from('loyalty_offers').insert({ text, audience, audience_value: audienceValue, sent_at: nowIso, delivered, skipped }).select('id').single()
  if (offer.error || !offer.data) throw new Error(fail(offer.error, 'تعذر حفظ العرض'))
  const offerId = String((offer.data as { id: string }).id)
  await enqueue('offer', offerId, { id: offerId, text, audience, audience_value: audienceValue, sent_at: nowIso, delivered, skipped })
  return { ok: true, delivered, skipped }
}

const enqueue = async (kind: 'claim' | 'redeem' | 'offer' | 'settings', key: string, payload: Record<string, unknown>): Promise<void> => {
  if (!supabase) return
  const result = await supabase.from('loyalty_sync_queue').insert({ kind, key, payload, created_at: new Date().toISOString() })
  if (result.error) console.warn('[loyalty] sync queue', result.error)
}

// رفع طابور الولاء للسحابة بنفس طبقة الرفع: الجهاز الرئيسي بس، وRPC بالمفتاح المنشور
// (مفيش أي مفتاح service في التطبيق). الفشل بيتسجل ومش بيوقف أي شاشة.
export const drainLoyaltySyncQueue = async (batch = 50): Promise<number> => {
  if (!supabase || !isMainDevice()) return 0
  let sent = 0
  try {
    const pending = await supabase.from('loyalty_sync_queue').select('id,kind,key,payload').is('sent_at', null).lt('attempts', 10).order('created_at').limit(batch)
    if (pending.error || !(pending.data || []).length) return 0
    const config = readSyncConfig()
    if (!config.branchId || !config.ingestKey) return 0
    for (const row of pending.data as Array<{ id: string; kind: string; key: string; payload: Record<string, unknown> }>) {
      try {
        const pushed = await syncRpc('ingest_loyalty_item', { p_branch_id: config.branchId, p_ingest_key: config.ingestKey, p_kind: row.kind, p_key: row.key, p_payload: row.payload }, config)
        if (!pushed.ok) {
          const missing = pushed.status === 404 || /does not exist|not find/i.test(pushed.message || '')
          if (missing) {
            // الدالة لسه ما اتعملتش على مشروع المالك: الطابور يستسلم بهدوء بدل ما يعيد المحاولة للأبد.
            await supabase.from('loyalty_sync_queue').update({ attempts: 10, last_error: 'ingest_loyalty_item missing on owner project' }).eq('id', row.id)
            continue
          }
          throw new Error(pushed.message || 'رفض من اللوحة')
        }
        await supabase.from('loyalty_sync_queue').update({ sent_at: new Date().toISOString() }).eq('id', row.id)
        sent++
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 400)
        const current = await supabase.from('loyalty_sync_queue').select('attempts').eq('id', row.id).maybeSingle()
        const attempts = Number((current.data as { attempts?: number } | null)?.attempts || 0) + 1
        await supabase.from('loyalty_sync_queue').update({ attempts, last_error: message }).eq('id', row.id)
      }
    }
  } catch (error) {
    console.warn('[loyalty] sync run', error)
  }
  return sent
}

// رابط صفحة الكود: نفس دومين موقع المحل (رابط صفحة الشكاوى أو المنيو)، بمسار قصير /p
// يتكتب من الورقة بسهولة.
export const claimLink = (complaintUrl: string | null | undefined, menuUrl: string | null | undefined): string => {
  const source = String(complaintUrl || menuUrl || '').trim()
  if (!/^https?:\/\//i.test(source)) return ''
  try {
    const origin = new URL(source).origin
    return origin + '/p'
  } catch { return '' }
}
