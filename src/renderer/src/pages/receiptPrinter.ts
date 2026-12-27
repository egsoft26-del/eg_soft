import { supabase } from '../lib/supabase'
import { describeDbError } from '../lib/dbErrors'
import { readLocalReceiptPrinter } from '../lib/devicePrinter'
import { barcodeSvg } from '../lib/barcode'
import { qrSvg } from '../lib/qr'

const money = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  )

export async function printAssignedOrderItems(orderId: string, orderItemIds: string[], isAddition = false) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  if (!orderItemIds.length) return { printed: 0 }

  const itemsResult = await supabase
    .from('order_items')
    .select('id,printer_id,product_name,variant_name,quantity,notes')
    .eq('order_id', orderId)
    .in('id', orderItemIds)
    .order('created_at')
  if (itemsResult.error) throw new Error('مش قادر أحمّل أصناف الطباعة: ' + describeDbError(itemsResult.error, 'تعذر تنفيذ العملية'))

  const groups = new Map<string, typeof itemsResult.data>()
  for (const item of itemsResult.data || []) {
    if (!item.printer_id) continue
    const group = groups.get(item.printer_id) || []
    group.push(item)
    groups.set(item.printer_id, group)
  }
  if (!groups.size) return { printed: 0 }

  const printerIds = Array.from(groups.keys())
  const [printersResult, orderResult] = await Promise.all([
    supabase.from('printers')
      .select('id,name,ip_address,port,paper_width,copies,is_active')
      .in('id', printerIds),
    supabase.from('orders')
      .select('invoice_number,order_number,order_type,customer_name,table_id,created_at')
      .eq('id', orderId)
      .single(),
  ])
  if (printersResult.error) throw new Error('تعذر تحميل الطابعات: ' + describeDbError(printersResult.error, 'تعذر تنفيذ العملية'))
  if (orderResult.error || !orderResult.data) throw new Error(orderResult.error ? describeDbError(orderResult.error, 'بيانات طباعة الأوردر مش متاحة.') : 'بيانات طباعة الأوردر مش متاحة.')
  const printerMap = new Map((printersResult.data || []).map(printer => [printer.id, printer]))
  const typeLabel = orderResult.data.order_type === 'dine_in' ? 'صالة' : orderResult.data.order_type === 'takeaway' ? 'تيك أواي' : 'دليفري'
  let tableLabel = ''
  if (orderResult.data.table_id) {
    const tableResult = await supabase.from('dining_tables').select('table_number,table_name').eq('id', orderResult.data.table_id).maybeSingle()
    if (tableResult.error) throw new Error('مش قادر أحمّل بيانات الطاولة: ' + describeDbError(tableResult.error, 'تعذر تنفيذ العملية'))
    if (tableResult.data) tableLabel = tableResult.data.table_name || 'طاولة ' + tableResult.data.table_number
  }

  const failures: string[] = []
  let printedCount = 0
  for (const [printerId, printerItems] of groups) {
    const printer = printerMap.get(printerId)
    if (!printer || !printer.is_active) { failures.push('طابعة أصناف غير موجودة أو غير مفعلة.'); continue }
    if (!printer.ip_address || !printer.port || ![58, 80].includes(Number(printer.paper_width))) {
      failures.push('راجع إعدادات الاتصال والطباعة للطابعة: ' + printer.name); continue
    }
    const paperWidth = Number(printer.paper_width)
    const is58 = paperWidth === 58
    const width = is58 ? 384 : 512
    const pad = Math.round(width * 4 / 80)
    const rows = printerItems.map(item => `
      <article class="item">
        <div class="item-main">
          <strong class="item-name">${esc(item.product_name)}${item.variant_name ? ' - ' + esc(item.variant_name) : ''}</strong>
          <strong class="quantity">× ${esc(item.quantity)}</strong>
        </div>
        ${item.notes ? '<div class="note">ملاحظات: ' + esc(item.notes) + '</div>' : ''}
      </article>`).join('')
    const createdAt = new Date(orderResult.data.created_at)
    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
@page{size:${paperWidth}mm auto;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif;direction:rtl;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.receipt{width:${width}px;max-width:${width}px;padding:14px ${pad}px 20px;font-size:${is58 ? 15 : 21}px;line-height:1.5;font-weight:700}
.head{text-align:center;margin-bottom:8px}
.head strong{display:block;font-size:1.4em;font-weight:900}
.head .subtitle{font-size:1.05em;font-weight:bold;margin-top:3px}
.rule{border-top:1px dashed #000;margin:9px 0}
.meta{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin:4px 0;width:100%}
.label{flex:1 1 auto;min-width:0;text-align:right}
.value{flex:0 0 auto;max-width:65%;text-align:left;font-weight:bold;overflow-wrap:anywhere}
.num{direction:ltr;unicode-bidi:isolate;font-family:Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap}
.items-title{text-align:center;font-size:1.12em;font-weight:900;margin:7px 0}.addition-banner{text-align:center;border:2px solid #000;padding:8px 5px;margin:8px 0;font-size:1.15em;font-weight:900}
.item{padding:9px 0;border-bottom:1px dashed #777;break-inside:avoid}
.item-main{display:flex;justify-content:space-between;align-items:flex-start;gap:9px}
.item-name{flex:1;min-width:0;font-size:1.12em;font-weight:900;overflow-wrap:anywhere}
.quantity{flex:0 0 auto;font-size:1.2em;white-space:nowrap;direction:ltr;unicode-bidi:isolate}
.note{margin-top:5px;padding-right:7px;font-size:1em;font-weight:bold;overflow-wrap:anywhere}
.footer{text-align:center;margin-top:12px;font-size:.9em;font-weight:bold}
</style>
</head>
<body>
<main class="receipt">
  <header class="head">
    <strong>EGSOFT</strong>
    <div class="subtitle">فاتورة تحضير</div>
    <div>${esc(printer.name)}</div>
  </header>
  <div class="rule"></div>
  <div class="meta"><span class="label">رقم الفاتورة</span><b class="value num">SH${esc(orderResult.data.invoice_number)}</b></div>
  <div class="meta"><span class="label">رقم الأوردر</span><b class="value num">${esc(orderResult.data.order_number)}</b></div>
  <div class="meta"><span class="label">نوع الطلب</span><b class="value">${typeLabel}</b></div>
  ${tableLabel ? '<div class="meta"><span class="label">الطاولة</span><b class="value">' + esc(tableLabel) + '</b></div>' : ''}
  ${orderResult.data.customer_name ? '<div class="meta"><span class="label">العميل</span><b class="value">' + esc(orderResult.data.customer_name) + '</b></div>' : ''}
  <div class="meta"><span class="label">التاريخ</span><b class="value">${createdAt.toLocaleDateString('ar-EG')}</b></div>
  <div class="meta"><span class="label">الوقت</span><b class="value">${createdAt.toLocaleTimeString('ar-EG')}</b></div>
  <div class="rule"></div>
  ${isAddition ? '<div class="addition-banner">إضافة أصناف على أوردر قائم</div>' : '<div class="items-title">طلب تحضير جديد</div>'}
  ${isAddition ? '<div class="items-title">الأصناف المضافة حاليًا</div>' : '<div class="items-title">الأصناف المطلوبة</div>'}
  ${rows}
  <footer class="footer">يرجى تجهيز الأصناف</footer>
</main>
</body>
</html>`
    const result = await window.egsoft.printReceipt({
      html,
      ipAddress: printer.ip_address,
      port: Number(printer.port),
      paperWidth,
      copies: Number(printer.copies || 1),
    })
    // رسالة الطابعة ممكن تيجي من الشبكة بالإنجليزي؛ بنعرض اللي بالعربي بس.
    if (!result.ok) failures.push('فشل الطباعة على ' + printer.name + (/[\u0600-\u06FF]/.test(String(result.message || '')) ? ': ' + result.message : ''))
    else printedCount += 1
  }
  if (failures.length && !printedCount) throw new Error(failures.join(' | '))
  return { printed: printedCount, failures }
}

export async function printModernReceipt(orderId: string, tableLabel?: string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')

  const restaurant = await supabase.from('restaurants').select('id,name').order('is_active',{ascending:false}).limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) {
    throw new Error(restaurant.error ? describeDbError(restaurant.error, 'بيانات المطعم غير متاحة') : 'بيانات المطعم غير متاحة')
  }

  // طابعة فاتورة العميل: إعداد الجهاز ده الأول. لو الجهاز لسه ماتظبطش، بنرجع لطابعة الكاشير المشتركة
  // زي ما كان بيحصل قبل كده، فالمحل اللي على جهاز واحد شغال زي ما هو.
  const localPrinter = readLocalReceiptPrinter()
  const [printer, order, items, payments, branch, receiptSettings, wifiSessions] = await Promise.all([
    localPrinter
      ? Promise.resolve({ data: null as { ip_address: string; port: number; paper_width: number; copies: number } | null, error: null as { message?: string; code?: string; details?: string } | null })
      : supabase
          .from('printers')
          .select('ip_address,port,paper_width,copies')
          .eq('restaurant_id', restaurant.data.id)
          .eq('printer_type', 'cashier')
          .eq('is_active', true)
          // آخر طابعة اتعدّلت هي اللي تطبع: قبل كده كان بياخد الأقدم، فتغيير عنوان IP مكانش بيسري
          // والفاتورة تفضل رايحة على العنوان القديم وتفشل.
          .order('updated_at', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
    supabase
      .from('orders')
      .select(
        'id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,wifi_amount,service_amount,tax_amount,discount,total,paid_amount,customer_name,customer_phone,customer_address,delivery_driver_id'
      )
      .eq('id', orderId)
      .single(),
    supabase
      .from('order_items')
      .select('product_name,variant_name,quantity,unit_price,line_total,notes')
      .eq('order_id', orderId)
      .order('created_at'),
    supabase
      .from('order_payments')
      .select('payment_method,amount')
      .eq('order_id', orderId)
      .order('created_at'),
    supabase.from('branches').select('name,address,phone').eq('is_active', true).order('created_at').limit(1).maybeSingle(),
    supabase.from('receipt_print_settings').select('customer_settings').eq('restaurant_id', restaurant.data.id).maybeSingle(),
    supabase.from('wifi_sessions').select('id,status,started_at,ended_at,charged_amount').eq('order_id', orderId).order('started_at'),
  ])

  const printerEndpoint = localPrinter
    ? { ip_address: localPrinter.ip_address, port: localPrinter.port, paper_width: localPrinter.paper_width, copies: localPrinter.copies }
    : printer.data
      ? { ip_address: printer.data.ip_address, port: printer.data.port, paper_width: Number(printer.data.paper_width), copies: Number(printer.data.copies) }
      : null
  if (!printerEndpoint) throw new Error(printer.error ? describeDbError(printer.error, 'مفيش طابعة كاشير مفعّلة.') : 'مفيش طابعة كاشير مفعّلة.')
  if (order.error || !order.data) throw new Error(order.error ? describeDbError(order.error, 'بيانات الفاتورة مش متاحة.') : 'بيانات الفاتورة مش متاحة.')
  if (items.error) throw new Error(describeDbError(items.error, 'تعذر قراءة أصناف الفاتورة.'))
  if (payments.error) throw new Error(describeDbError(payments.error, 'تعذر قراءة مدفوعات الفاتورة.'))

  const o = order.data
  let deliveryDriverName = ''
  let deliveryDriverPhone = ''
  if (o.delivery_driver_id) {
    // نفس السبب: جدول الموظفين مش بيدي القراءة لكل الأعمدة، فالاسم والتليفون
    // بيقروا من واجهة الطيارين اللي بتتفتح لمن معاه صلاحية تعيين طيار.
    const driver = await supabase.from('employee_driver_assignment_directory').select('name,phone').eq('id', o.delivery_driver_id).maybeSingle()
    if (driver.error) throw new Error(describeDbError(driver.error, 'تعذر قراءة بيانات الطيار.'))
    deliveryDriverName = driver.data?.name || ''
    deliveryDriverPhone = driver.data?.phone || ''
  }
  let cashierName = ''
  const currentUser = await supabase.auth.getUser()
  if (currentUser.data?.user?.id) {
    const cashier = await supabase.from('app_users').select('display_name').eq('id', currentUser.data.user.id).maybeSingle()
    if (!cashier.error) cashierName = cashier.data?.display_name || ''
  }
  const receiptConfig = (receiptSettings.data?.customer_settings || {}) as { place_number?: string; place_name?: string; branch_name?: string; address?: string; phone?: string; tax_number?: string; footer_lines?: string[]; qr_enabled?: boolean; qr_value?: string; barcode_enabled?: boolean; barcode_value?: string; footer_rotation_index?: number; footer_rotation_orders?: Record<string, number>; layout_sections?: {id:string;enabled:boolean;font_size:number;align:'right'|'center'|'left';bold:boolean}[] }
  // جمل أسفل الفاتورة بتطبع بالترتيب اللي اتحفظت بيه: فاتورة أول جملة، اللي بعدها تانية...
  // الموضع محفوظ مع إعدادات الطباعة في الدورة، وبيتقدم مرة واحدة مع كل فاتورة عميل بتطبع فعلاً.
  // إعادة طباعة نفس الأوردر مش بتاخد موضع جديد وبتطبع نفس الجملة اللي طبعت قبل كده.
  const footerLines = (receiptConfig.footer_lines || []).filter(Boolean)
  const footerOrders = (receiptConfig.footer_rotation_orders || {}) as Record<string, number>
  const rememberedFooter = footerOrders[orderId]
  const clampIndex = (value: number) => Math.min(Math.max(value, 0), footerLines.length - 1)
  const footerIndex = footerLines.length ? clampIndex(Number.isInteger(rememberedFooter) ? rememberedFooter : Number(receiptConfig.footer_rotation_index) || 0) : 0
  const footerLine = footerLines.length ? footerLines[footerIndex] : ''
  const isReprint = Number.isInteger(rememberedFooter)
  // الرقم الضريبي بيتطبع تحت اسم المكان والعنوان في أول الفاتورة، ولو الخانة فاضية ما بيتطبعش خالص.
  const taxNumber = String(receiptConfig.tax_number || '').trim()

  const is58 = Number(printerEndpoint.paper_width) === 58
  const width = is58 ? 384 : 512
  const pad = Math.round(width * 4 / 80)

  const type =
    o.order_type === 'dine_in' ? 'صالة' : o.order_type === 'takeaway' ? 'تيك أواي' : 'دليفري'

  const paid = Number(o.paid_amount || 0)
  const total = Number(o.total || 0)
  const hasWifiSession = !wifiSessions.error && (wifiSessions.data || []).length > 0

  const methodMap: Record<string, string> = {
    cash: 'كاش',
    card: 'فيزا',
    wallet: 'محفظة إلكترونية',
    instapay: 'انستا باي',
    bank_transfer: 'تحويل بنكي',
  }
  const methods = [...new Set((payments.data || []).map((p) => methodMap[p.payment_method] || p.payment_method))]

  const qtyWidth = is58 ? 34 : 48
  const unitWidth = is58 ? 62 : 88
  const totalWidth = is58 ? 72 : 100

  const rows = (items.data || [])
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
  const defaultLayout = [
    {id:'header',enabled:true,font_size:14,align:'center' as const,bold:true},
    {id:'order',enabled:true,font_size:12,align:'right' as const,bold:false},
    {id:'items',enabled:true,font_size:12,align:'right' as const,bold:false},
    {id:'totals',enabled:true,font_size:13,align:'right' as const,bold:false},
    {id:'payment',enabled:true,font_size:12,align:'right' as const,bold:false},
    {id:'footer',enabled:true,font_size:12,align:'center' as const,bold:false},
  ]
  const layout = Array.isArray(receiptConfig.layout_sections) ? receiptConfig.layout_sections : defaultLayout
  const sections: Record<string,string> = {
    header: `<header class="head"><strong>${esc(receiptConfig.place_name || restaurant.data.name || 'المطعم')}</strong>${receiptConfig.place_number ? `<div>${esc(receiptConfig.place_number)}</div>` : ''}${(receiptConfig.branch_name || branch.data?.name) ? `<div>${esc(receiptConfig.branch_name || branch.data?.name)}</div>` : ''}${(receiptConfig.address || branch.data?.address) ? `<div class="small">${esc(receiptConfig.address || branch.data?.address)}</div>` : ''}${(receiptConfig.phone || branch.data?.phone) ? `<div class="small">${esc(receiptConfig.phone || branch.data?.phone)}</div>` : ''}${taxNumber ? `<div class="small tax">الرقم الضريبي: <span class="tax-num">${esc(taxNumber)}</span></div>` : ''}</header><div class="rule"></div>`,
    order: `<section>${meta('نوع الطلب', type)}${o.order_type === 'delivery' && deliveryDriverName ? meta('اسم الطيار', deliveryDriverName) : ''}${o.order_type === 'delivery' && deliveryDriverPhone ? meta('رقم الطيار', deliveryDriverPhone) : ''}${tableLabel ? meta('الطاولة', tableLabel) : ''}${meta('رقم الفاتورة', 'SH' + o.invoice_number)}${meta('رقم الطلب', o.order_number)}${meta('التاريخ', createdAt.toLocaleDateString('ar-EG'))}${meta('الوقت', createdAt.toLocaleTimeString('ar-EG'))}${meta('الكاشير', cashierName || '—')}${o.customer_name ? meta('العميل', o.customer_name) : ''}${o.customer_phone ? meta('الهاتف', o.customer_phone) : ''}${o.customer_address ? meta('العنوان', o.customer_address) : ''}</section><div class="rule"></div>`,
    items: `<table><colgroup><col><col style="width:${qtyWidth}px"><col style="width:${unitWidth}px"><col style="width:${totalWidth}px"></colgroup><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>`,
    totals: `<section class="totals">${meta('المجموع', money(Number(o.subtotal)), true)}${Number(o.delivery_fee) > 0 ? meta('التوصيل', money(Number(o.delivery_fee)), true) : ''}${(Number(o.wifi_amount) > 0 || hasWifiSession) ? meta('الواي فاي', money(Number(o.wifi_amount)), true) : ''}${meta('الخصم', money(Number(o.discount)), true)}${meta('الخدمة', money(Number(o.service_amount)), true)}${meta('ضريبة القيمة المضافة', money(Number(o.tax_amount)), true)}${meta('الإجمالي', money(total), true, 'grand')}</section><div class="rule"></div>`,
    payment: `<section>${meta('طريقة الدفع', methods.join(' + ') || 'غير مسدد')}${meta('المدفوع', money(paid), true)}${meta('الباقي', money(Math.max(0, total - paid)), true)}</section>`,
    footer: `<footer class="footer">شكراً لزيارتكم${footerLine ? `<div class="small">${esc(footerLine)}</div>` : ''}${receiptConfig.qr_enabled && receiptConfig.qr_value ? `<div class="qr">${qrSvg(receiptConfig.qr_value, is58 ? 88 : 112) || `<div class="small">${esc(receiptConfig.qr_value)}</div>`}</div>` : ''}${receiptConfig.barcode_enabled && receiptConfig.barcode_value ? (barcodeSvg(receiptConfig.barcode_value, is58 ? 352 : 460, is58 ? 38 : 46) ? `<div class="barcode">${barcodeSvg(receiptConfig.barcode_value, is58 ? 352 : 460, is58 ? 38 : 46)}</div>` : `<div class="small">${esc(receiptConfig.barcode_value)}</div>`) : ''}</footer>`
  }
  const fontScale = is58 ? 1.3 : 1.6
  const renderedSections = layout.filter(section => section.enabled && sections[section.id]).map(section => `<div style="font-size:${Math.round(Math.max(8,Math.min(24,Number(section.font_size)||12)) * fontScale)}px;text-align:${section.align};font-weight:${section.bold?'900':'700'}">${sections[section.id]}</div>`).join('')

  const html = `<!doctype html>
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
    .small {
      font-size: 0.85em;
      overflow-wrap: break-word;
      word-break: normal;
    }
    .head .tax {
      margin-top: 3px;
    }
    .tax-num {
      direction: ltr;
      unicode-bidi: isolate;
      font-family: Consolas, monospace;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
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
      font-size: 0.92em;
    }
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
      border-bottom: 1px solid #777;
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
    .numbers-row td:first-child {
      border-bottom: 1px solid #777;
    }
    .totals {
      width: 100%;
      border: 1px solid #000;
      padding: 7px;
      margin-top: 9px;
    }
    .grand {
      font-size: 1.25em;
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
    .qr {
      width: 24mm;
      min-height: 24mm;
      border: 1px solid #000;
      margin: 8px auto 0;
      padding: 2px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr svg {
      display: block;
      width: 100%;
      height: auto;
    }
  </style>
</head>
<body>
  <main class="receipt">
    ${renderedSections}
  </main>
</body>
</html>`

  const result = await window.egsoft.printReceipt({
    html,
    ipAddress: printerEndpoint.ip_address,
    port: printerEndpoint.port,
    paperWidth: Number(printerEndpoint.paper_width),
    copies: Number(printerEndpoint.copies),
  })

  if (!result.ok) throw new Error(result.message)

  await supabase
    .from('orders')
    .update({ printed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', orderId)

  // الموضع بيتقدم بعد ما الفاتورة تطبع فعلاً. إعادة طباعة أوردر اتطبع قبل كده بتطبع نفس الجملة
  // ومش بتاخد موضع جديد، عشان ما تزحلقش الترتيب على الفواتير اللي بعدها.
  if (footerLines.length > 1) {
    const settingsRow = await supabase.from('receipt_print_settings').select('id,customer_settings').eq('restaurant_id', restaurant.data.id).maybeSingle()
    if (!settingsRow.error && settingsRow.data?.id) {
      const current = (settingsRow.data.customer_settings || {}) as Record<string, unknown>
      const orders = { ...((current.footer_rotation_orders || {}) as Record<string, number>), [orderId]: footerIndex }
      const keys = Object.keys(orders)
      for (const stale of keys.slice(0, Math.max(0, keys.length - 50))) delete orders[stale]
      const nextIndex = isReprint ? Number(current.footer_rotation_index) || 0 : (footerIndex + 1) % footerLines.length
      const written = await supabase.from('receipt_print_settings').update({ customer_settings: { ...current, footer_rotation_index: nextIndex, footer_rotation_orders: orders } }).eq('id', settingsRow.data.id)
      if (written.error) console.warn('[print] footer rotation not saved', written.error)
    }
  }
}

// الطباعة بتتنفذ في الخلفية بعد ما العملية اللي طلبتها تخلص، وأي مشكلة في الطابعة بتتكتب في الكونسول بس،
// عشان طابعة مش متوصلة ما توقفش حفظ الأوردر ولا السداد ولا تطلع رسالة للمستخدم.
export function printInBackground(label: string, task: () => Promise<unknown>, delayMs = 0) {
  window.setTimeout(() => {
    void task().catch(error => {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[print] ' + label, error)
      // إشعار صغير غير معطّل: الطباعة فشلت، من غير ما نوقف أو نغيّر نتيجة العملية نفسها.
      window.dispatchEvent(new CustomEvent('egsoft:print-failed', { detail: { label, message } }))
    })
  }, delayMs)
}

export function printModernReceiptInBackground(orderId: string, tableLabel?: string, delayMs = 0) {
  printInBackground('فاتورة العميل', () => printModernReceipt(orderId, tableLabel), delayMs)
}

export function printAssignedOrderItemsInBackground(orderId: string, orderItemIds: string[], isAddition = false, delayMs = 0) {
  printInBackground('أصناف المطبخ', () => printAssignedOrderItems(orderId, orderItemIds, isAddition), delayMs)
}
