import { barcodeSvg } from '../lib/barcode'
import { formatBusinessDate, formatDateValue } from '../lib/businessDay'
import { qrSvg, qrSvgResult } from '../lib/qr'

// بناء HTML لفاتورة العميل.
// الملف ده مافيهوش أي اتصال بقاعدة البيانات ولا بالطابعة: بياخد البيانات الجاهزة ويرجّع الورقة.
// الفصل ده مقصود — نفس الورقة اللي بتطبع هي اللي بتتعرض في المعاينة وفي الاختبارات،
// فمفيش نسختين من التصميم تفرقوا عن بعض مع الوقت.

export type LayoutSection = {
  id: string
  enabled: boolean
  font_size: number
  align: 'right' | 'center' | 'left'
  bold: boolean
}

/**
 * حساب تواصل على الفاتورة: اسم الحساب والمنصة اللي هو عليها.
 * الاسم بس هو اللي بيتطبع — مفيش روابط كاملة على الورق، لأن اللينك الطويل
 * مش بيتقري على 58 مم وأغلب الناس بتدور بالاسم جوه التطبيق.
 */
export type SocialAccount = { platform: string; name: string }

/** إعدادات إيصال العميل زي ما هي متخزنة في receipt_print_settings.customer_settings */
export type CustomerReceiptSettings = {
  place_number?: string
  place_name?: string
  branch_name?: string
  address?: string
  phone?: string
  tax_number?: string
  footer_lines?: string[]
  footer_rotation_index?: number
  footer_rotation_orders?: Record<string, number>
  /** كود QR على الفاتورة: بقى بيفتح صفحة الشكوى بتاعة الفرع. */
  complaint_qr_enabled?: boolean
  /**
   * كود QR القديم اللي كان بيتطبع قبل صفحة الشكاوى. الشاشة ما بقتش بتكتبه،
   * بس القيم اللي متخزنة عند العملاء القدام لسه موجودة، وبنطبعها كبديل
   * لو الفرع لسه ما جابلوش رابط شكوى — أحسن من فاتورة من غير كود خالص.
   */
  qr_enabled?: boolean
  qr_value?: string
  /** حسابات التواصل اللي بتطبع تحت الكود، بالترتيب اللي اتكتبت بيه. */
  social_accounts?: SocialAccount[]
  barcode_enabled?: boolean
  barcode_value?: string
  /** سطر العملة اللي بيتطبع تحت بيانات الفرع («الأسعار بالجنيه المصري»). */
  currency_note?: string
  layout_sections?: LayoutSection[]
}

export type ReceiptItem = {
  product_name: string
  variant_name: string | null
  quantity: number
  unit_price: number
  line_total: number
  notes: string | null
}

export type ReceiptOrder = {
  invoice_number: string | number
  order_number: string | number
  order_type: string
  created_at: string
  subtotal: number
  delivery_fee: number
  wifi_amount: number
  service_amount: number
  tax_amount: number
  discount: number
  total: number
  paid_amount: number
  customer_name?: string | null
  customer_phone?: string | null
  customer_address?: string | null
  /** أوردر ملغي: نفس الفاتورة بالظبط وبيتزود بس «لاغي» في أولها. */
  cancelled?: boolean
  /** الخدمة والضريبة مفعّلة على الأوردر ولا لأ: السطر بيتطبع بس لو مفعّل وقيمته أكبر من صفر. */
  service_enabled?: boolean
  tax_enabled?: boolean
}

export type CustomerReceiptInput = {
  paperWidth: number
  settings: CustomerReceiptSettings
  restaurantName: string
  branch?: { name?: string | null; address?: string | null; phone?: string | null } | null
  order: ReceiptOrder
  items: ReceiptItem[]
  /** أسماء طرق الدفع زي ما بتتعرض للعميل، مش أكوادها. */
  paymentMethods: string[]
  cashierName?: string
  tableLabel?: string
  driver?: { name: string; phone: string } | null
  /** رابط صفحة الشكوى بتاعة الفرع. هو ده اللي بيتحول لكود QR. */
  complaintUrl?: string
  /** تاريخ يوم التشغيل بتاع الوردية (YYYY-MM-DD): سطر «تاريخ فحص البيع» فوق. */
  businessDate?: string
  /** معدل الخدمة والضريبة اللي بيتطبع جنب السطر (نسبة مئوية). */
  serviceRate?: number
  taxRate?: number
  /** جملة التذييل المختارة من الدورة. */
  footerLine?: string
  /** كود النقاط المطبوع على الفاتورة (كود فاتورة واحد لكل أوردر). */
  claimCode?: string
  /** رابط قصير يفتح خانة الكود في صفحة الولاء. */
  claimLink?: string
}

const money = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  )

const CAIRO_TZ = 'Africa/Cairo'

const orderTypeLabel = (type: string) =>
  type === 'dine_in' ? 'صالة' : type === 'takeaway' ? 'تيك أواي' : 'دليفري'

/**
 * حسابات التواصل: سطر لكل حساب، المنصة الأول والاسم بعدها.
 * اسم الحساب هو اللي بيتطبع، مش اللينك.
 */
const socialHtml = (accounts: SocialAccount[] | undefined) => {
  const rows = (accounts || [])
    .map((row) => ({ platform: String(row?.platform || '').trim(), name: String(row?.name || '').trim() }))
    .filter((row) => row.name)
  if (!rows.length) return ''
  return (
    '<div class="social">' +
    rows
      .map(
        (row) =>
          '<div class="social-row">' +
          (row.platform ? '<span class="social-platform">' + esc(row.platform) + ':</span> ' : '') +
          '<span class="social-name">' +
          esc(row.name) +
          '</span></div>'
      )
      .join('') +
    '</div>'
  )
}

/**
 * الورقة كاملة. عرض 58 مم أو 80 مم بس، والاتنين بنفس التصميم مع فروق في المقاسات
 * عشان أي طابعة إيصالات في السوق تشتغل من غير ما صاحب المحل يظبط حاجة.
 */
export function buildCustomerReceiptHtml(input: CustomerReceiptInput): string {
  const settings = input.settings || {}
  const o = input.order
  // تصميم واحد لكل الأجهزة: الورقة بتترسم بعرض 80 مم (512 نقطة) على كل جهاز، ومهما كان
  // مقاس طابعة الجهاز (58 أو 80) الصورة بتتصغّر بنفس النسبة وقت الإرسال للطابعة.
  // قبل كده التصميم كان بيتغيّر مع مقاس طابعة كل جهاز، فجهازين في نفس المحل بيطلعوا
  // فاتورتين مختلفتين: خط كبير وخط صغير. مقاس الطابعة بقى بيأثر في عرض الورقة بس،
  // مش في شكل الفاتورة.
  const is58 = false
  const width = 576
  const pad = Math.round((width * 3) / 80)

  const paid = Number(o.paid_amount || 0)
  const total = Number(o.total || 0)

  const qtyWidth = is58 ? 34 : 54
  const unitWidth = is58 ? 62 : 100
  const totalWidth = is58 ? 72 : 118

  const rows = (input.items || [])
    .map((i) => {
      const nameHtml = `${esc(i.product_name)}${i.variant_name ? ' - ' + esc(i.variant_name) : ''}${
        i.notes ? `<small>ملاحظة: ${esc(i.notes)}</small>` : ''
      }`

      if (is58) {
        return `
          <tr class="item-name-row">
            <td class="item" colspan="4">${nameHtml}</td>
          </tr>
          <tr class="numbers-row">
            <td></td>
            <td class="num">${esc(i.quantity)}</td>
            <td class="num">${money(Number(i.unit_price))}</td>
            <td class="num">${money(Number(i.line_total))}</td>
          </tr>
        `
      }

      return `
        <tr>
          <td class="item">${nameHtml}</td>
          <td class="num">${esc(i.quantity)}</td>
          <td class="num">${money(Number(i.unit_price))}</td>
          <td class="num">${money(Number(i.line_total))}</td>
        </tr>
      `
    })
    .join('')

  const meta = (label: string, value: unknown, numeric = false, extraClass = '') =>
    `<div class="meta ${extraClass}">
      <span class="label">${label}</span>
      <b class="value ${numeric ? 'num' : ''}">${esc(value ?? '—')}</b>
    </div>`

  const createdAt = new Date(o.created_at)
  const defaultLayout: LayoutSection[] = [
    { id: 'header', enabled: true, font_size: 14, align: 'center', bold: true },
    { id: 'order', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'items', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'totals', enabled: true, font_size: 13, align: 'right', bold: false },
    { id: 'payment', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'footer', enabled: true, font_size: 12, align: 'center', bold: false },
  ]
  const layout = Array.isArray(settings.layout_sections) && settings.layout_sections.length
    ? settings.layout_sections
    : defaultLayout

  const complaintUrl = String(input.complaintUrl || '').trim()
  // كود QR واحد بس على الفاتورة: صفحة الشكوى. أكتر من كود على ورق 58 مم بيتلخبط،
  // فلينكات السوشيال بتطبع نص تحت الكود.
  // لو الفرع لسه ما جابلوش رابط الشكوى، بنطبع كود الفاتورة القديم اللي في إعدادات
  // الفاتورة بدل ما نطبع فاتورة من غير كود خالص. مفيش الاتنين = مفيش كود.
  const fallbackQr = settings.qr_enabled !== false ? String(settings.qr_value || '').trim() : ''
  const complaintQrOn = settings.complaint_qr_enabled !== false && Boolean(complaintUrl)
  const qrValue = complaintQrOn ? complaintUrl : fallbackQr
  const qrOn = Boolean(qrValue)
  // مقاس الكود محسوب بنقط الطباعة (الطابعة 8 نقط/مم): الكود بيطلع 34 مم على ورق
  // 58 مم و40 مم على ورق 80 مم، وكل مربع بيتطلع بعدد نقط صحيح (مش مقاس نسبي
  // بيتقسم على كسور) عشان الكود يتقري من الورق مش من الشاشة بس. حواليه هامش
  // أبيض 4 مربعات زي ما مواصفة QR بتطلب، والكود كله بيفضل جوه عرض الطباعة.
  // 58 مم بياخد كود أكبر شوية (25 مم) عشان يتقري من الورق الصغير، و80 مم على مقاس التصميم.
  const qrDots = is58 ? 200 : 168
  const qrBuilt = qrOn ? qrSvgResult(qrValue, qrDots) : { svg: '', modules: 0, dimension: 0, error: '' }
  const qrCell = qrBuilt.modules ? Math.max(2, Math.floor(qrDots / qrBuilt.modules)) : 0
  const qrQuiet = qrCell * 4
  const socialAccounts = socialHtml(settings.social_accounts)

  const sections: Record<string, string> = {
    header: `<header class="head">${o.cancelled ? '<div class="receipt-cancelled">لاغي</div>' : ''}<strong class="shop-name">${esc(settings.place_name || input.restaurantName || 'المطعم')}</strong><div class="receipt-kind">فاتورة كاشير</div>${
      settings.place_number ? `<div>${esc(settings.place_number)}</div>` : ''
    }</header><div class="rule"></div>`,
    // التصميم المعتمد: صندوق الطاولة (أفتح) وجنبه صندوق رقم الطلب (تقيل)، وتحته سطر
    // «تاريخ فحص البيع» = تاريخ يوم التشغيل بتاع الوردية، مش تاريخ الجهاز.
    order: `<section><div class="ticket-boxes">${
      input.tableLabel ? `<div class="box light"><span>الطاولة</span><b>${esc(input.tableLabel.replace(/[^0-9]/g, '') || input.tableLabel)}</b></div>` : ''
    }<div class="box heavy"><span>رقم الطلب</span><b>${esc(o.order_number)}</b></div></div>${
      input.businessDate ? `<div class="sales-check">تاريخ فحص البيع (يوم العمل): ${esc(formatBusinessDate(String(input.businessDate)))}</div>` : ''
    }${meta('نوع الطلب', orderTypeLabel(o.order_type))}${
      o.order_type === 'delivery' && input.driver?.name ? meta('اسم الطيار', input.driver.name) : ''
    }${o.order_type === 'delivery' && input.driver?.phone ? meta('رقم الطيار', input.driver.phone) : ''}${
      meta('رقم الفاتورة', 'SH' + o.invoice_number)
    }${meta(
      'الكاشير',
      input.cashierName || '—'
    )}${o.customer_name ? meta('العميل', o.customer_name) : ''}${
      o.customer_phone ? meta('الهاتف', o.customer_phone) : ''
    }${o.customer_address ? meta('العنوان', o.customer_address) : ''}</section><div class="rule"></div>`,
    items: `<table><colgroup><col><col style="width:${qtyWidth}px"><col style="width:${unitWidth}px"><col style="width:${totalWidth}px"></colgroup><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>`,
    totals: (() => {
      const extras = Number(o.delivery_fee) > 0 || Number(o.wifi_amount) > 0 || Number(o.discount) > 0 ||
        (Number(o.service_amount) > 0 && o.service_enabled !== false) || (Number(o.tax_amount) > 0 && o.tax_enabled !== false)
      const count = (input.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0)
      return `<section class="totals">${
        count > 0 ? meta('عدد الأصناف', String(count)) : ''
      }${
        // المجموع بيتطبع بس لما يكون فيه حاجة فوقه؛ لو هو هو الإجمالي مايتكررش.
        extras ? meta('المجموع', money(Number(o.subtotal)), true) : ''
      }${
        Number(o.delivery_fee) > 0 ? meta('التوصيل', money(Number(o.delivery_fee)), true) : ''
      }${
        // الواي فاي بقى سطور أصناف عادية في الفاتورة، والسطر ده للمبلغ القديم بس (أوردرات قبل التحديث).
        Number(o.wifi_amount) > 0 ? meta('الواي فاي', money(Number(o.wifi_amount)), true) : ''
      }${
        // أي سطر فلوس صفر أو مقفول مابيتطبعش خالص — مش 0.00.
        Number(o.discount) > 0 ? meta('الخصم', money(Number(o.discount)), true) : ''
      }${
        Number(o.service_amount) > 0 && o.service_enabled !== false
          ? meta('الخدمة' + (Number(input.serviceRate) > 0 ? ' (' + Number(input.serviceRate) + '%)' : ''), money(Number(o.service_amount)), true)
          : ''
      }${
        Number(o.tax_amount) > 0 && o.tax_enabled !== false
          ? meta('ضريبة القيمة المضافة' + (Number(input.taxRate) > 0 ? ' (' + Number(input.taxRate) + '%)' : ''), money(Number(o.tax_amount)), true)
          : ''
      }${meta('الإجمالي', money(total), true, 'grand')}</section><div class="rule"></div>`
    })(),
    payment: `<section>${meta('طريقة الدفع', input.paymentMethods.join(' + ') || 'غير مسدد')}${meta(
      'المدفوع',
      money(paid),
      true
    )}${
      // الباقي بيظهر بس لما يكون فيه باقي فعلاً — الصفر مايتطبعش.
      Math.max(0, total - paid) > 0 ? meta('الباقي', money(Math.max(0, total - paid)), true) : ''
    }</section>`,
    // جملة التذييل بقت من إعدادات صاحب المحل بس (footer_lines): مفيش جملة ثابتة في الكود.
    footer: `<footer class="footer">${input.footerLine ? `<div class="small">${esc(input.footerLine)}</div>` : ''}${
      qrOn
        ? `<div class="qr">${complaintQrOn ? '<div class="qr-note">للشكاوى والاقتراحات: امسح الكود</div>' : ''}${
            qrBuilt.svg
          }</div>`
        : ''
    }<div class="shop-lines">${
      settings.branch_name || input.branch?.name ? `<div>${esc(settings.branch_name || input.branch?.name)}</div>` : ''
    }${
      settings.address || input.branch?.address ? `<div class="small">${esc(settings.address || input.branch?.address)}</div>` : ''
    }${
      settings.phone || input.branch?.phone ? `<div class="small">${esc(settings.phone || input.branch?.phone)}</div>` : ''
    }${
      settings.tax_number ? `<div class="small tax">الرقم الضريبي: <span class="tax-num">${esc(settings.tax_number)}</span></div>` : ''
    }${
      settings.currency_note ? `<div class="small">${esc(settings.currency_note)}</div>` : ''
    }</div>${socialAccounts}${
      settings.barcode_enabled && settings.barcode_value
        ? barcodeSvg(settings.barcode_value, is58 ? 352 : 460, is58 ? 38 : 46)
          ? `<div class="barcode">${barcodeSvg(settings.barcode_value, is58 ? 352 : 460, is58 ? 38 : 46)}</div>`
          : `<div class="small">${esc(settings.barcode_value)}</div>`
        : ''
    }<div class="printed-at">${esc(
      formatDateValue(new Date())
    )} - ${esc(
      new Date().toLocaleTimeString('ar-EG', { timeZone: CAIRO_TZ, hour: '2-digit', minute: '2-digit' })
    )}</div></footer>`,
  }

  const fontScale = is58 ? 1.3 : 1.6
  // كود النقاط: سطرين تحت الإجمالي وفوق كود الشكاوى، بنفس ستايل نص الفاتورة، من غير صندوق.
  const claimHtml = input.claimCode
    ? `<section class="claim-block"><div>كود النقاط: ${esc(input.claimCode)}</div>${
        input.claimLink ? `<div>افتح ${esc(input.claimLink)} واكتب الكود</div>` : ''
      }</section>`
    : ''
  const renderedSections = layout
    .filter((section) => section.enabled && sections[section.id])
    .map(
      (section) =>
        (section.id === 'footer' ? claimHtml : '') +
        `<div style="font-size:${Math.round(
          Math.max(8, Math.min(24, Number(section.font_size) || 12)) * fontScale
        )}px;text-align:${section.align};font-weight:${section.bold ? '900' : '700'}">${
          sections[section.id]
        }</div>`
    )
    .join('')

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <style>
    @page { size: ${is58 ? '58mm' : '80mm'} auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: ${width}px;
      min-width: ${width}px;
      max-width: ${width}px;
      background: #fff;
      color: #000;
      font-family: Tahoma, Arial, sans-serif;
      direction: rtl;
      font-weight: 700;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt {
      width: ${width}px;
      max-width: ${width}px;
      padding: 14px ${pad}px 20px;
      font-size: ${is58 ? 15 : 21}px;
      line-height: 1.5;
      font-weight: 700;
    }
    .head {
      text-align: center;
      margin-bottom: 8px;
    }
    .head strong {
      display: block;
      font-size: 1.4em;
    }
    .tax {
      white-space: nowrap;
    }
    .tax-num {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline-block;
    }
    .small {
      font-size: 0.85em;
      overflow-wrap: break-word;
      word-break: normal;
    }
    .meta {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      margin: 4px 0;
      width: 100%;
    }
    .label {
      flex: 1 1 auto;
      min-width: 0;
      text-align: right;
      overflow-wrap: break-word;
      word-break: normal;
    }
    .value {
      flex: 0 0 auto;
      max-width: 62%;
      text-align: left;
      overflow-wrap: break-word;
      word-break: normal;
      font-weight: bold;
    }
    .num {
      direction: ltr;
      unicode-bidi: isolate;
      text-align: left;
      white-space: nowrap;
      font-family: Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 1.22em;
      font-weight: 700;
    }
    td.num { font-size: 1.22em; font-weight: 700; }
    .rule {
      border-top: 1px dashed #000;
      margin: 9px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      direction: rtl;
    }
    th, td {
      padding: 5px 3px;
      vertical-align: top;
      border-bottom: 1px solid #000;
    }
    th {
      font-size: 0.85em;
      text-align: center;
    }
    th:first-child { text-align: right; }
    .item {
      text-align: right;
      font-weight: bold;
      overflow-wrap: break-word;
      word-break: normal;
    }
    .item small {
      display: block;
      font-size: 0.8em;
      font-weight: normal;
      padding-right: 6px;
      margin-top: 2px;
    }
    .item-name-row td {
      border-bottom: none;
      padding-bottom: 2px;
    }
    .numbers-row td {
      border-bottom: 1px solid #000;
    }
    .totals {
      width: 100%;
      border: 1px solid #000;
      padding: 7px;
      margin-top: 9px;
    }
    .grand {
      font-size: 1.45em;
      font-weight: bold;
      border-top: 2px solid #000;
      margin-top: 7px;
      padding-top: 7px;
    }
    .footer {
      text-align: center;
      margin-top: 12px;
      font-size: 0.95em;
    }
    .shop-name { text-transform: uppercase; letter-spacing: 1px; }
    .receipt-kind { font-size: 0.95em; margin-top: 2px; }
    .claim-block { margin: 6px 0 2px; direction: rtl; }
    .receipt-cancelled { font-size: 1.5em; font-weight: 800; letter-spacing: 2px; border: 2px solid #000; padding: 3px 0; margin-bottom: 4px; }
    .ticket-boxes { display: flex; gap: 8px; margin: 8px 0 6px; }
    .ticket-boxes .box { flex: 1; border: 1px solid #000; padding: 6px 4px; text-align: center; }
    .ticket-boxes .box.heavy { border-width: 3px; }
    .ticket-boxes .box span { display: block; font-size: 0.82em; }
    .ticket-boxes .box b { display: block; font-size: 1.5em; }
    .sales-check { text-align: center; font-size: 0.9em; margin: 4px 0 6px; }
    .shop-lines { margin-top: 6px; }
    .printed-at { margin-top: 8px; font-size: 0.95em; font-weight: 700; }
    .qr {
      display: table;
      margin: 8px auto 0;
      padding: ${qrQuiet}px;
    }
    .qr-note {
      font-size: 0.72em;
      line-height: 1.25;
      padding: 2px 1px 0;
    }
    .qr svg {
      display: block;
      width: ${qrBuilt.dimension}px;
      height: ${qrBuilt.dimension}px;
      margin: 1px auto 0;
    }
    .social {
      margin: 6px auto 0;
      text-align: center;
    }
    .social-row {
      font-size: 0.82em;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
    .social-platform {
      font-weight: 900;
    }
    .social-name {
      font-weight: 700;
    }
    .barcode {
      margin-top: 6px;
    }
  </style>
</head>
<body>
  <main class="receipt">
    ${renderedSections}
  </main>
</body>
</html>`
}
