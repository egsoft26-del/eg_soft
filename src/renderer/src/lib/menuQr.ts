import { isMainDevice } from './deviceRole'
import {
  claimSyncRequest,
  ensureBranchRegistered,
  fetchMenuLinkFromMain,
  publishMenuLink,
  readSyncConfig,
  saveSyncConfig,
  syncRpc,
} from './branchSync'
import { pushMenu } from './menuPush'
import { qrSvgResult } from './qr'

// رابط صفحة منيو الفرع (اللي العميل بيطلب منه دليفري أو تيك أواي) وكود QR بتاعه.
//
// الرابط بييجي من لوحة الموقع، والتطبيق ما بيكوّنوش بنفسه أبدًا. السلسلة كاملة:
//   1) الفرع بيتسجل على اللوحة (register_branch) وبيرجع معاه menu_slug + menu_url.
//   2) أي سؤال تحديث دوري (claim_sync_request) بيرجع نفس الرابط، فالفرع اللي اتسجل
//      قبل ما الخاصية دي توجد بياخد رابطه من غير ما حد يعمل حاجة.
//   3) المنيو نفسه بيترفع بـ push_menu، والصفحة العامة بترد بـ public_menu.
// لو أي خطوة من دول وقفت، الورقة كانت بتطلع بمكان كود فاضي من غير سبب. الدالة دي
// بتمشي السلسلة بالترتيب، وبترجع سبب عربي واضح لأول خطوة وقفت.

export type MenuLinkResult = {
  url: string
  slug: string
  // سبب عربي لما مفيش رابط أو لما المنيو نفسه مش منشور. فاضي معناها كل حاجة تمام.
  reason: string
  // اللي حصل بالترتيب، بيتكتب في تقرير الفحص وبيتسجل في الكونسول للتشخيص.
  steps: string[]
}

const ok = (url: string, slug: string, steps: string[]): MenuLinkResult => ({ url, slug, reason: '', steps })

// المنيو اللي العميل بيشوفه فعلًا: الرابط لوحده مش كفاية لو الموقع لسه ما استلمش منيو.
export const publicMenuState = async (slug: string): Promise<{ ok: boolean; message: string }> => {
  const value = String(slug || '').trim()
  if (!value) return { ok: false, message: 'مفيش عنوان منيو على الموقع.' }
  const result = await syncRpc('public_menu', { p_slug: value }, readSyncConfig())
  if (!result.ok) return { ok: false, message: result.message }
  const body = (result.data || {}) as { ok?: boolean; error?: string }
  if (body.ok !== true) return { ok: false, message: String(body.error || 'صفحة المنيو مش منشورة على الموقع لسه.') }
  return { ok: true, message: '' }
}

export const ensureMenuLink = async (): Promise<MenuLinkResult> => {
  const steps: string[] = []
  let config = readSyncConfig()
  if (config.menuUrl) {
    steps.push('الرابط محفوظ على الجهاز من قبل.')
    return ok(config.menuUrl, config.menuSlug, steps)
  }

  if (!isMainDevice()) {
    // الجهاز الفرعي مالوش مفتاح رفع، فالرابط بيوصله من الرئيسي زي أكواد الطاولات.
    const fromMain = await fetchMenuLinkFromMain()
    if (fromMain.url) {
      steps.push('الرابط جه من الجهاز الرئيسي.')
      saveSyncConfig({ ...readSyncConfig(), menuSlug: fromMain.slug || config.menuSlug, menuUrl: fromMain.url })
      return ok(fromMain.url, fromMain.slug, steps)
    }
    steps.push('الجهاز الرئيسي لسه ما نشرش الرابط.')
    return {
      url: '',
      slug: '',
      reason: 'رابط صفحة المنيو بيتظبط على الجهاز الرئيسي، والجهاز الرئيسي لسه ما وصلهوش. افتح البرنامج عليه مرة، أو اطبع الكود من هناك.',
      steps,
    }
  }

  // 1) التسجيل: الفرع اللي مش متسجل على اللوحة مالوش رابط ولا منيو عندها.
  if (!config.branchId || !config.ingestKey) {
    const registered = await ensureBranchRegistered()
    steps.push('تسجيل الفرع: ' + (registered.ok ? 'تم' : registered.message))
    if (!registered.ok) {
      return { url: '', slug: '', reason: 'الفرع ما اتسجلش على الموقع، والرابط بييجي من الموقع: ' + registered.message, steps }
    }
    config = readSyncConfig()
  }

  // 2) سؤال اللوحة عن الرابط (نفس السؤال الدوري اللي البرنامج بيعمله كل دقيقة).
  await claimSyncRequest(config)
  config = readSyncConfig()
  if (config.menuUrl) {
    steps.push('اللوحة رجّعت رابط المنيو.')
    publishMenuLink(config)
    return ok(config.menuUrl, config.menuSlug, steps)
  }
  steps.push('اللوحة مردتش برابط منيو.')

  // 3) المنيو لسه ما اترفعش: نرفعه ونسأل تاني، لأن الرابط بيظهر مع منيو منشور.
  const pushed = await pushMenu()
  steps.push('رفع المنيو: ' + (pushed.ok ? 'تم' : pushed.message))
  if (!pushed.ok) {
    return { url: '', slug: '', reason: 'المنيو ما اترفعش على الموقع: ' + pushed.message, steps }
  }
  await claimSyncRequest(readSyncConfig())
  config = readSyncConfig()
  if (config.menuUrl) {
    steps.push('اللوحة رجّعت الرابط بعد رفع المنيو.')
    publishMenuLink(config)
    return ok(config.menuUrl, config.menuSlug, steps)
  }
  return { url: '', slug: '', reason: 'الموقع استلم المنيو بس لسه ما رجّعش رابط صفحة المنيو. جرّب تاني بعد شوية.', steps }
}

// الورقة اللي بتطبع: كود كبير، وتحته سطر بيقول للعميل يطلب دليفري أو تيك أواي،
// ورقم المطعم لو حصلت مشكلة. ولو مفيش كود، الورقة بتقول السبب بالعربي بدل مكان فاضي.
export const menuQrSheet = (options: { url: string; phone?: string; reason?: string; size?: number }): { html: string; error: string } => {
  const url = String(options.url || '').trim()
  const phone = String(options.phone || '').trim()
  const head = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كود QR للمنيو</title><style>'
    + 'body{font-family:Arial,Tahoma,sans-serif;text-align:center;padding:24px}'
    + 'h1{font-size:26px;margin:0 0 6px}p{color:#444;margin:0 0 16px;font-size:16px}'
    + 'svg{width:320px;height:320px}small{display:block;margin-top:12px;color:#666;font-size:11px;word-break:break-all}'
    + 'b.phone{display:block;margin-top:14px;font-size:18px;direction:ltr}'
    + '.why{font-size:18px;line-height:1.7;color:#8a1c1c;background:#fdf2f2;border:1px solid #f0caca;border-radius:10px;padding:18px;margin:18px 0}'
    + '.why b{display:block;font-size:20px;margin-bottom:8px;color:#7a1414}'
    + '@page{size:A4;margin:12mm}</style></head><body>'
  if (!url) {
    const reason = String(options.reason || 'مفيش رابط صفحة منيو محفوظ على الجهاز.').trim()
    const html = head + '<h1>كود QR للمنيو</h1>'
      + '<div class="why"><b>مفيش كود يتطبع</b>' + reason + '</div>'
      + '<p>الورقة دي بديل مؤقت. أول ما صفحة المنيو تتظبط على الموقع، اطبع الكود من نفس الزرار.</p>'
      + '</body></html>'
    return { html, error: reason }
  }
  const qr = qrSvgResult(url, options.size || 320)
  if (!qr.svg) {
    const html = head + '<h1>كود QR للمنيو</h1>'
      + '<div class="why"><b>مفيش كود يتطبع</b>' + qr.error + '</div>'
      + '<small>' + escapeHtml(url) + '</small></body></html>'
    return { html, error: qr.error }
  }
  const html = head + '<h1>امسح الكود واطلب من المنيو</h1><p>دليفري أو تيك أواي · منيو الفرع</p>'
    + qr.svg
    + (phone ? '<b class="phone">' + escapeHtml(phone) + '</b>' : '')
    + '<small>' + escapeHtml(url) + '</small></body></html>'
  return { html, error: '' }
}

export const escapeHtml = (value: string) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
