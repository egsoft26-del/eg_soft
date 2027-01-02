import { supabase } from '../lib/supabase'
import { formatBusinessDate, formatDateValue } from '../lib/businessDay'
import { recalcWifiLinesForOrder } from '../lib/wifiSlices'
import { describeDbError } from '../lib/dbErrors'
import { readLocalReceiptPrinter } from '../lib/devicePrinter'
import { readSyncConfig, resolveComplaintUrl } from '../lib/branchSync'
import { claimLink } from '../lib/loyalty'
import { buildCustomerReceiptHtml, type CustomerReceiptSettings } from './receiptHtml'
import { printHeaderName } from '../lib/restaurantName'

const money = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  )

// الطابعة مش متاحة والورقة اتحفظت في طابور الطباعة: الكاشير لازم يعرف إن الورقة مش ضايعة،
// وإنها هتطبع لوحدها أول ما الطابعة ترجع، عشان ما يطبعش بإيده ولا يكتب الفاتورة تاني.
const noteQueued = (label: string, count: number) => {
  if (count <= 0) return
  window.dispatchEvent(new CustomEvent('egsoft:print-queued', { detail: { label, count } }))
}

export async function printAssignedOrderItems(orderId: string, orderItemIds: string[], isAddition = false) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  if (!orderItemIds.length) return { printed: 0 }

  const itemsResult = await supabase
    .from('order_items')
    .select('id,printer_id,product_id,product_name,variant_name,quantity,notes')
    .eq('order_id', orderId)
    .in('id', orderItemIds)
    .order('created_at')
  if (itemsResult.error) throw new Error('مش قادر أحمّل أصناف الطباعة: ' + describeDbError(itemsResult.error, 'تعذر تنفيذ العملية'))

  // الصنف ممكن يكون متوزّع على أكتر من طابعة تحضير (product_printers). لو الجدول
  // لسه ما اتعملش أو الصنف مش متسجل فيه، بنرجع لعمود الطابعة القديم على السطر.
  const productIds = Array.from(new Set((itemsResult.data || []).map(item => String(item.product_id || '')).filter(Boolean)))
  const printersByProduct = new Map<string, string[]>()
  if (productIds.length) {
    const links = await supabase.from('product_printers').select('product_id,printer_id').in('product_id', productIds)
    for (const row of ((links.error ? [] : links.data) || []) as { product_id: string; printer_id: string }[]) {
      printersByProduct.set(row.product_id, [...(printersByProduct.get(row.product_id) || []), row.printer_id])
    }
  }

  const groups = new Map<string, typeof itemsResult.data>()
  for (const item of itemsResult.data || []) {
    const assigned = printersByProduct.get(String(item.product_id || '')) || []
    const targets = assigned.length ? assigned : (item.printer_id ? [item.printer_id] : [])
    for (const printerId of new Set(targets)) {
      if (!printerId) continue
      const group = groups.get(printerId) || []
      group.push(item)
      groups.set(printerId, group)
    }
  }
  if (!groups.size) return { printed: 0 }

  const printerIds = Array.from(groups.keys())
  const [printersResult, orderResult, restaurantResult] = await Promise.all([
    supabase.from('printers')
      .select('id,name,ip_address,port,paper_width,copies,is_active')
      .in('id', printerIds),
    supabase.from('orders')
      .select('invoice_number,order_number,order_type,customer_name,table_id,created_at,business_day_id')
      .eq('id', orderId)
      .single(),
    // اسم المطعم المسجل في الأبلكيشن هو اللي بيتكتب في هيدر ورقة التحضير، مش اسم البرنامج.
    supabase.from('restaurants').select('name').order('is_active', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (printersResult.error) throw new Error('تعذر تحميل الطابعات: ' + describeDbError(printersResult.error, 'تعذر تنفيذ العملية'))
  if (orderResult.error || !orderResult.data) throw new Error(orderResult.error ? describeDbError(orderResult.error, 'بيانات طباعة الأوردر مش متاحة.') : 'بيانات طباعة الأوردر مش متاحة.')
  const printerMap = new Map((printersResult.data || []).map(printer => [printer.id, printer]))
  const shopName = printHeaderName((restaurantResult.data as { name?: string | null } | null)?.name)
  const typeLabel = orderResult.data.order_type === 'dine_in' ? 'صالة' : orderResult.data.order_type === 'takeaway' ? 'تيك أواي' : 'دليفري'
  let tableLabel = ''
  if (orderResult.data.table_id) {
    const tableResult = await supabase.from('dining_tables').select('table_number,table_name').eq('id', orderResult.data.table_id).maybeSingle()
    if (tableResult.error) throw new Error('مش قادر أحمّل بيانات الطاولة: ' + describeDbError(tableResult.error, 'تعذر تنفيذ العملية'))
    if (tableResult.data) tableLabel = tableResult.data.table_name || 'طاولة ' + tableResult.data.table_number
  }

  const failures: string[] = []
  let printedCount = 0
  let queuedCount = 0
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
    // تاريخ يوم التشغيل بتاع الوردية (تاريخ فحص البيع) — بيتطبع فوق، وتاريخ الجهاز تحت.
    let dayDate = ''
    if (orderResult.data.business_day_id) {
      const day = await supabase.from('business_days').select('business_date').eq('id', orderResult.data.business_day_id).maybeSingle()
      dayDate = String(day.data?.business_date || '').slice(0, 10)
    }
    const deviceStamp = formatDateValue(new Date()) +
      ' - ' + new Date().toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })
    const itemCount = printerItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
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
.shop-name{text-transform:uppercase;letter-spacing:1px}
.dept-box{border:2px solid #000;padding:8px 5px;margin:8px 0 6px;text-align:center;font-size:1.3em;font-weight:900}
.ticket-boxes{display:flex;gap:8px;margin:6px 0}
.ticket-boxes .box{flex:1;border:1px solid #000;padding:6px 4px;text-align:center}
.ticket-boxes .box.heavy{border-width:3px}
.ticket-boxes .box span{display:block;font-size:.82em}
.ticket-boxes .box b{display:block;font-size:1.5em}
.sales-check{text-align:center;font-size:.95em;margin:6px 0}
.count{margin-top:6px}
.printed-at{margin-top:10px;font-size:.95em;font-weight:700}
.footer{text-align:center;margin-top:12px;font-size:.9em;font-weight:bold}
</style>
</head>
<body>
<main class="receipt">
  <header class="head">
    <strong class="shop-name">${esc(shopName)}</strong>
  </header>
  <div class="dept-box">${esc(printer.name)}</div>
  <div class="ticket-boxes">
    ${tableLabel ? '<div class="box light"><span>الطاولة</span><b>' + esc(String(tableLabel).replace(/[^0-9]/g, '') || tableLabel) + '</b></div>' : ''}
    <div class="box heavy"><span>رقم الطلب</span><b>${esc(orderResult.data.order_number)}</b></div>
  </div>
  ${dayDate ? '<div class="sales-check">تاريخ فحص البيع (يوم العمل): ' + esc(formatBusinessDate(dayDate)) + '</div>' : ''}
  <div class="meta"><span class="label">نوع الطلب</span><b class="value">${typeLabel}</b></div>
  ${orderResult.data.customer_name ? '<div class="meta"><span class="label">العميل</span><b class="value">' + esc(orderResult.data.customer_name) + '</b></div>' : ''}
  <div class="rule"></div>
  ${isAddition ? '<div class="addition-banner">إضافة أصناف على أوردر قائم</div>' : '<div class="items-title">طلب تحضير جديد</div>'}
  ${isAddition ? '<div class="items-title">الأصناف المضافة حاليًا</div>' : '<div class="items-title">الأصناف المطلوبة</div>'}
  ${rows}
  <div class="meta count"><span class="label">عدد الأصناف</span><b class="value num">${esc(itemCount)}</b></div>
  <footer class="footer"><div class="printed-at">${esc(deviceStamp)}</div></footer>
</main>
</body>
</html>`
    const result = await window.egsoft.printReceipt({
      html,
      ipAddress: printer.ip_address,
      port: Number(printer.port),
      paperWidth,
      copies: Number(printer.copies || 1),
      // نفس الأوردر ونفس الأصناف ونفس الطابعة = نفس الورقة: ما تتحفظش في الطابور مرتين.
      key: 'items:' + orderId + ':' + printerId + ':' + printerItems.map(item => item.id).sort().join(',') + (isAddition ? ':add' : ''),
      label: 'أصناف المطبخ - ' + printer.name,
    })
    // رسالة الطابعة ممكن تيجي من الشبكة بالإنجليزي؛ بنعرض اللي بالعربي بس.
    if (!result.ok) failures.push('فشل الطباعة على ' + printer.name + (/[\u0600-\u06FF]/.test(String(result.message || '')) ? ': ' + result.message : ''))
    else {
      printedCount += 1
      if (result.queued) queuedCount += 1
    }
  }
  noteQueued('أصناف المطبخ', queuedCount)
  if (failures.length && !printedCount) throw new Error(failures.join(' | '))
  return { printed: printedCount, failures }
}

export async function printModernReceipt(orderId: string, tableLabel?: string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')

  const restaurant = await supabase.from('restaurants').select('id,name').order('is_active',{ascending:false}).limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) {
    throw new Error(restaurant.error ? describeDbError(restaurant.error, 'بيانات المطعم غير متاحة') : 'بيانات المطعم غير متاحة')
  }

  // الأرقام بتتحسب لحظة الطباعة: دقايق الواي فاي المستخدمة لحد دلوقتي هي اللي بتتطبع.
  await recalcWifiLinesForOrder(supabase, orderId)
  // طابعة فاتورة العميل: إعداد الجهاز ده الأول. لو الجهاز لسه ماتظبطش، بنرجع لطابعة الكاشير المشتركة
  // زي ما كان بيحصل قبل كده، فالمحل اللي على جهاز واحد شغال زي ما هو.
  const localPrinter = readLocalReceiptPrinter()
  const [printer, order, items, payments, branch, receiptSettings] = await Promise.all([
    // طابعة الكاشير المشتركة: منها عنوان الطباعة لو الجهاز مالوش طابعة محلية، ومنها مقاس ورق
    // الفاتورة للمحل كله (الجهاز المحلي بيستخدم نفس المقاس برضه).
    supabase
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
        'id,status,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,wifi_amount,service_amount,tax_amount,discount,total,paid_amount,customer_name,customer_phone,customer_address,delivery_driver_id,service_enabled,tax_enabled,service_rate,tax_rate,business_day_id'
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
  ])

  // مقاس ورق الفاتورة ملك المحل كله، مش ملك الجهاز: بيتقرا من طابعة الكاشير المشتركة في
  // القاعدة. الإعداد المحلي على الجهاز بيحدد العنوان والمنفذ والنسخ بس — قبل كده كان
  // بيغيّر المقاس كمان، فجهاز بيطلع فاتورة بخط 15px وجهاز تاني بخط 21px على نفس الورق،
  // والطابعة بتصغّر صورة 512 نقطة لـ384 فالكلام يطلع صغير.
  // مقاس الورق ملك المحل كله: نفس المقاس على الجهاز الرئيسي والفرعي، عشان الفاتورة تطلع
  // متطابقة من أي جهاز. مقاس طابعة الجهاز المحلية مش بيدخل في رسم الفاتورة.
  const shopPaperWidth = Number(printer.data?.paper_width) === 58 ? 58 : 80
  const printerEndpoint = localPrinter
    ? { ip_address: localPrinter.ip_address, port: localPrinter.port, paper_width: shopPaperWidth, copies: localPrinter.copies }
    : printer.data
      ? { ip_address: printer.data.ip_address, port: printer.data.port, paper_width: shopPaperWidth, copies: Number(printer.data.copies) }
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
  const receiptConfig = (receiptSettings.data?.customer_settings || {}) as CustomerReceiptSettings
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

  const methodMap: Record<string, string> = {
    cash: 'كاش',
    card: 'فيزا',
    wallet: 'محفظة إلكترونية',
    instapay: 'انستا باي',
    bank_transfer: 'تحويل بنكي',
  }
  const methods = [...new Set((payments.data || []).map((p) => methodMap[p.payment_method] || p.payment_method))]

  // كود QR على الفاتورة بقى رابط صفحة الشكوى بتاعة الفرع. الرابط بييجي من لوحة المالك
  // وبيتحفظ على الجهاز، فلو النت قطع الفاتورة بتطبع بآخر رابط معروف.
  const complaintUrl = await resolveComplaintUrl()

  // تاريخ يوم التشغيل بتاع الوردية: سطر «تاريخ فحص البيع» في التصميم المعتمد. لو الأوردر
  // مالوش يوم تشغيل (أوردر قديم) السطر مابيتطبعش خالص.
  let businessDate = ''
  if (o.business_day_id) {
    const day = await supabase.from('business_days').select('business_date').eq('id', o.business_day_id).maybeSingle()
    businessDate = String(day.data?.business_date || '').slice(0, 10)
  }

  // كود النقاط: لو الأوردر فوق الحد وكود النقاط مفعّل في إعدادات الولاء، بنطلب كود الأوردر
  // (نفس الكود بيرجع في إعادة الطباعة، ما بيتولدش كود تاني).
  let claimCode = ''
  try {
    const { loadSettings, issueClaimCode } = await import('../lib/loyalty')
    const loyaltySettings = await loadSettings()
    if (loyaltySettings.receipt_code_enabled && Number(o.total) >= loyaltySettings.min_order_egp) {
      const issued = await issueClaimCode(orderId, Number(o.total))
      claimCode = issued?.code || ''
    }
  } catch (error) { console.warn('[loyalty] claim code not issued', error) }

  const html = buildCustomerReceiptHtml({
    paperWidth: Number(printerEndpoint.paper_width),
    claimCode,
    claimLink: claimCode ? claimLink(complaintUrl, readSyncConfig().menuUrl) : '',
    businessDate,
    serviceRate: Number(o.service_rate || 0),
    taxRate: Number(o.tax_rate || 0),
    settings: receiptConfig,
    restaurantName: String(restaurant.data.name || ''),
    branch: branch.data ?? null,
    order: {
      invoice_number: o.invoice_number,
      order_number: o.order_number,
      order_type: o.order_type,
      created_at: o.created_at,
      subtotal: Number(o.subtotal),
      delivery_fee: Number(o.delivery_fee),
      wifi_amount: Number(o.wifi_amount),
      service_amount: Number(o.service_amount),
      tax_amount: Number(o.tax_amount),
      discount: Number(o.discount),
      total: Number(o.total),
      paid_amount: Number(o.paid_amount),
      customer_name: o.customer_name,
      customer_phone: o.customer_phone,
      customer_address: o.customer_address,
      service_enabled: o.service_enabled !== false,
      tax_enabled: o.tax_enabled !== false,
      cancelled: o.status === 'cancelled',
    },
    items: (items.data || []).map((item) => ({
      product_name: item.product_name,
      variant_name: item.variant_name,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      line_total: Number(item.line_total),
      notes: item.notes,
    })),
    paymentMethods: methods,
    cashierName,
    tableLabel,
    driver: deliveryDriverName || deliveryDriverPhone ? { name: deliveryDriverName, phone: deliveryDriverPhone } : null,
    complaintUrl,
    footerLine,
  })

  const result = await window.egsoft.printReceipt({
    html,
    ipAddress: printerEndpoint.ip_address,
    port: printerEndpoint.port,
    paperWidth: Number(printerEndpoint.paper_width),
    // الفاتورة بتترسم بتصميم واحد بعرض 80 مم على كل الأجهزة، ومقاس طابعة الجهاز
    // بيصغّر الصورة بس. كده فاتورة كل جهاز طالعة زي التانية بالظبط.
    layoutWidth: 576,
    copies: Number(printerEndpoint.copies),
    key: 'receipt:' + orderId,
    label: 'فاتورة العميل',
  })

  if (!result.ok) throw new Error(result.message)
  // الطابعة مقفولة أو الشبكة قطعت: الورقة اتحفظت في طابور الطباعة، ودي مش فشل —
  // الطابور مضمون إنه يطبعها أول ما الطابعة ترجع، فبنكمّل تسجيل إن الأوردر اتطبع
  // عشان الشاشات ما تفضلش تقول إنه مستني طباعة.
  noteQueued('فاتورة العميل', result.queued ? 1 : 0)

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
