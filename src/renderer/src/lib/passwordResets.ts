// طلبات استعادة كلمة سر المالك: الموقع بيسجّل الطلب، والجهاز الرئيسي هو اللي بيقراه
// (branch_password_resets بكود الفرع ومفتاح الرفع) وبيعرضه كتنبيه. صاحب المحل بيغيّر
// كلمة السر من خانة باسورد المالك اللي موجودة أصلًا في إعدادات الجهاز، وأول ما تتغير
// الموقع بيقفل الطلب لوحده — مفيش شاشة استعادة ولا خانة جديدة في البرنامج.
//
// الرد: مصفوفة من {id, username, asked_text, asked_at, expires_at}، والطلبات المنتهية
// الموقع بيقفلها بنفسه قبل ما يرد.

export const PASSWORD_RESETS_RPC = 'branch_password_resets'

export type PasswordResetRequest = {
  id: string
  username: string
  // اللي اتكتب على الموقع وقت الطلب (إيميل أو اسم مستخدم أو كود مطعم).
  askedText: string
  askedAt: string
  expiresAt: string
}

export const passwordResetsRequest = (branchId: string, ingestKey: string) => ({
  p_branch_id: String(branchId || '').trim(),
  p_ingest_key: String(ingestKey || '').trim(),
})

const text = (value: unknown) => String(value ?? '').trim()

export const readPasswordResets = (data: unknown): PasswordResetRequest[] => {
  const rows = Array.isArray(data) ? data : (data ? [data] : [])
  const requests: PasswordResetRequest[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const id = text(item.id)
    if (!id) continue
    requests.push({
      id,
      username: text(item.username),
      askedText: text(item.asked_text),
      askedAt: text(item.asked_at),
      expiresAt: text(item.expires_at)
    })
  }
  return requests
}

// «من ٣ دقايق» بنفس أسلوب الكلام. الوقت جاي من السيرفر بالتوقيت العالمي.
export const askedAgoText = (askedAt: string, now = Date.now()): string => {
  const at = Date.parse(String(askedAt || ''))
  if (!Number.isFinite(at)) return ''
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 1) return 'دلوقتي'
  if (minutes < 60) return 'من ' + minutes + ' دقيقة'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return 'من ' + hours + ' ساعة'
  const days = Math.floor(hours / 24)
  return 'من ' + days + ' يوم'
}
