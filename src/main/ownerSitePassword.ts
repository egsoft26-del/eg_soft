// الامتداد مكتوب صريح عشان الاختبار (scripts/owner-site-password.test.mjs) يحمّل الملف مباشرة بـnode.
import { deviceIsMain, type InstallerDevice } from './installerDevice.ts'

// كلمة سر موقع المالك: بتتظبط من الجهاز الرئيسي بس.
// الشاشة بتخفي الخانات على الفرعي، والكتابة نفسها بتمر من هنا كمان، عشان الفرعي يترفض
// حتى لو حد نادى النداء ده من الواجهة على طول. الفرعي مالوش أي مسار يغيّر كلمة السر.
//
// اسم الدالة جايّ من عقد اللوحة، وبيتغيّر من المكان الواحد ده.
export const OWNER_SITE_PASSWORD_RPC = 'set_branch_password'

const SUB_DEVICE_MESSAGE = 'الجهاز ده فرعي: كلمة سر موقع المالك بتتظبط من الجهاز الرئيسي، ومش بتتغيّر من هنا.'

export type OwnerSitePasswordRequest = {
  endpoint?: string
  key?: string
  branchId?: string
  ingestKey?: string
  password?: string
}

export type OwnerSitePasswordResult = {
  ok: boolean
  message: string
  // سبب الرفض لما يكون ok=false، عشان الشاشة تفرّق بين جهاز فرعي وموقع رفض أو نت واقف.
  code?: 'sub-device' | 'incomplete' | 'rejected' | 'offline'
  // كود الفرع اللي اللوحة بترجعه بعد الحفظ، وهو اللي بيتعرض لصاحب المحل.
  branchCode?: string
}

// فاضي معناه الجهاز ده يقدر يظبط كلمة السر. غير فاضي: سبب الرفض اللي بيتعرض للمستخدم.
export const ownerSitePasswordRefusal = (device: InstallerDevice | null): string =>
  deviceIsMain(device) ? '' : SUB_DEVICE_MESSAGE

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>

export const setOwnerSitePassword = async (
  request: OwnerSitePasswordRequest,
  device: InstallerDevice | null,
  deps: { fetch?: FetchLike; timeoutMs?: number } = {}
): Promise<OwnerSitePasswordResult> => {
  // الرفض قبل أي قراءة أو أي طلب شبكة: الفرعي ما بيبعتش حاجة أصلاً.
  const refusal = ownerSitePasswordRefusal(device)
  if (refusal) return { ok: false, code: 'sub-device', message: refusal }

  const endpoint = String(request?.endpoint || '').trim().replace(/\/+$/, '')
  const key = String(request?.key || '').trim()
  const branchId = String(request?.branchId || '').trim()
  const ingestKey = String(request?.ingestKey || '').trim()
  const password = String(request?.password || '')
  if (!/^https?:\/\/[^\s]+$/i.test(endpoint) || !key || !branchId || !ingestKey || !password) {
    return { ok: false, code: 'incomplete', message: 'بيانات كلمة السر ناقصة. سجّل الفرع الأول وجرب تاني.' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 15000)
  const send = deps.fetch || (globalThis.fetch as unknown as FetchLike)
  try {
    const response = await send(endpoint + '/rest/v1/rpc/' + OWNER_SITE_PASSWORD_RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: key, authorization: 'Bearer ' + key },
      body: JSON.stringify({ p_branch_id: branchId, p_ingest_key: ingestKey, p_password: password }),
      signal: controller.signal,
    })
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      return {
        ok: false,
        code: 'rejected',
        message: response.status === 401 || response.status === 403
          ? 'الموقع رفض كلمة السر. اتأكد إن الفرع متسجل على حسابك.'
          : 'الموقع ماقبلش كلمة السر دلوقتي. جرب تاني بعد شوية.',
      }
    }
    let data: unknown = null
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    const row = (Array.isArray(data) ? data[0] : data) as { branch_code?: string } | null
    return { ok: true, message: 'اتظبطت كلمة سر الفرع.', branchCode: String(row?.branch_code || '').trim() }
  } catch (error) {
    return {
      ok: false,
      code: 'offline',
      message: controller.signal.aborted
        ? 'موقع المالك ماردش في الوقت المتوقع. جرب تاني.'
        : 'مش قادر أوصل لموقع المالك دلوقتي. اتأكد من النت وجرب تاني.',
    }
  } finally {
    clearTimeout(timer)
  }
}
