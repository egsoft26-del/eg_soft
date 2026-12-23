import { supabase } from '../lib/supabase'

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
  if (itemsResult.error) throw new Error('تعذر تحميل أصناف الطباعة: ' + itemsResult.error.message)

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
  if (printersResult.error) throw new Error('تعذر تحميل الطابعات المسؤولة: ' + printersResult.error.message)
  if (orderResult.error || !orderResult.data) throw new Error(orderResult.error?.message || 'بيانات الأوردر غير متاحة للطباعة')
  const printerMap = new Map((printersResult.data || []).map(printer => [printer.id, printer]))
  const typeLabel = orderResult.data.order_type === 'dine_in' ? 'صالة' : orderResult.data.order_type === 'takeaway' ? 'تيك أواي' : 'دليفري'
  let tableLabel = ''
  if (orderResult.data.table_id) {
    const tableResult = await supabase.from('dining_tables').select('table_number,table_name').eq('id', orderResult.data.table_id).maybeSingle()
    if (tableResult.error) throw new Error('تعذر تحميل بيانات الطاولة: ' + tableResult.error.message)
    if (tableResult.data) tableLabel = tableResult.data.table_name || 'طاولة ' + tableResult.data.table_number
  }

  for (const [printerId, printerItems] of groups) {
    const printer = printerMap.get(printerId)
    if (!printer || !printer.is_active) throw new Error('الطابعة المسؤولة عن بعض الأصناف غير موجودة أو غير مفعلة.')
    if (!printer.ip_address || !printer.port || ![58, 80].includes(Number(printer.paper_width))) {
      throw new Error('راجع إعدادات الاتصال والطباعة للطابعة: ' + printer.name)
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
html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif;direction:rtl}
.receipt{width:${width}px;max-width:${width}px;padding:14px ${pad}px 20px;font-size:${is58 ? 11 : 14}px;line-height:1.45}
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
    const result = await window.egsoft.enqueueReceiptPrint({
      id: 'prep:' + orderId + ':' + printerId + ':' + printerItems.map(item => item.id).sort().join(',') + ':' + (isAddition ? 'addition' : 'new'),
      args: { html, ipAddress: printer.ip_address, port: Number(printer.port), paperWidth, copies: Number(printer.copies || 1) },
    })
    if (!result.ok) throw new Error(result.message || 'تعذر إضافة تذكرة التحضير لقائمة الطباعة')
  }
  return { printed: groups.size }
}

export async function printModernReceipt(orderId: string, tableLabel?: string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')

  const restaurant = await supabase.from('restaurants').select('id,name').limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) {
    throw new Error(restaurant.error?.message || 'بيانات المطعم غير متاحة')
  }

  const [printer, order, items, payments, branch, receiptSettings, wifiSessionResult] = await Promise.all([
    supabase
      .from('printers')
      .select('ip_address,port,paper_width,copies')
      .eq('restaurant_id', restaurant.data.id)
      .eq('printer_type', 'cashier')
      .eq('is_active', true)
      .order('created_at')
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
    supabase.from('wifi_sessions').select('started_at,ended_at,billing_scope,device_count,charged_amount').eq('order_id', orderId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ])

  if (printer.error || !printer.data) throw new Error(printer.error?.message || 'لا توجد طابعة كاشير مفعلة')
  if (order.error || !order.data) throw new Error(order.error?.message || 'بيانات الفاتورة غير متاحة')
  if (items.error) throw new Error(items.error.message)
  if (payments.error) throw new Error(payments.error.message)
  if (wifiSessionResult.error) throw new Error(wifiSessionResult.error.message)

  const o = order.data
  let deliveryDriverName = ''
  let deliveryDriverPhone = ''
  if (o.delivery_driver_id) {
    const driver = await supabase.from('employees').select('name,phone').eq('id', o.delivery_driver_id).maybeSingle()
    if (driver.error) throw new Error(driver.error.message)
    deliveryDriverName = driver.data?.name || ''
    deliveryDriverPhone = driver.data?.phone || ''
  }
  const wifiSession = wifiSessionResult.data
  let wifiLines: { name: string; minutes: number; minutePrice: number; amount: number }[] = []
  if (wifiSession) {
    const settings = await supabase.from('wifi_settings').select('id').eq('restaurant_id', restaurant.data.id).maybeSingle()
    if (settings.error) throw new Error(settings.error.message)
    if (settings.data?.id) {
      const tiersResult = await supabase.from('wifi_price_tiers').select('from_minute,to_minute,price,is_free,sort_order').eq('settings_id', settings.data.id).order('sort_order')
      if (tiersResult.error) throw new Error(tiersResult.error.message)
      const elapsed = Math.max(0, Math.floor(((wifiSession.ended_at ? new Date(wifiSession.ended_at).getTime() : Date.now()) - new Date(wifiSession.started_at).getTime()) / 60000))
      const multiplier = wifiSession.billing_scope === 'device' ? Math.max(1, Number(wifiSession.device_count) || 1) : 1
      wifiLines = (tiersResult.data || []).map((tier, index) => {
        const from = Math.max(0, Number(tier.from_minute) || 0)
        const configuredTo = tier.to_minute === null ? null : Number(tier.to_minute)
        const to = configuredTo === null ? elapsed : configuredTo
        const minutes = Math.max(0, Math.min(elapsed, to) - from)
        const duration = configuredTo === null ? 0 : Math.max(0, configuredTo - from)
        const minutePrice = duration > 0 ? Number(tier.price) / duration : 0
        return { name: 'واي فاي — الشريحة ' + (index + 1), minutes, minutePrice, amount: Number(((tier.is_free ? 0 : minutes * minutePrice) * multiplier).toFixed(2)) }
      }).filter(line => line.minutes > 0)
    }
  }
  if (!wifiLines.length && Number(o.wifi_amount || 0) > 0) {
    wifiLines = [{ name: 'خدمة الإنترنت', minutes: 0, minutePrice: 0, amount: Number(o.wifi_amount) }]
  }
  const receiptConfig = (receiptSettings.data?.customer_settings || {}) as { place_number?: string; place_name?: string; branch_name?: string; address?: string; phone?: string; tax_number?: string; footer_lines?: string[]; qr_enabled?: boolean; qr_value?: string; barcode_enabled?: boolean; barcode_value?: string; layout_sections?: {id:string;enabled:boolean;font_size:number;align:'right'|'center'|'left';bold:boolean}[] }
  const is58 = Number(printer.data.paper_width) === 58
  const width = is58 ? 384 : 512
  const pad = Math.round(width * 4 / 80)

  const type =
    o.order_type === 'dine_in' ? 'صالة' : o.order_type === 'takeaway' ? 'تيك أواي' : 'دليفري'

  const paid = Number(o.paid_amount || 0)
  const total = Number(o.total || 0)

  const methodMap: Record<string, string> = {
    cash: 'كاش',
    card: 'فيزا',
    wallet: 'محفظة إلكترونية',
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
  const wifiReceiptRows = wifiLines.map(line => meta(line.name + (line.minutes > 0 ? ' (' + line.minutes + ' دقيقة' + (line.minutePrice > 0 ? ' × ' + money(line.minutePrice) + ' / دقيقة' : '') + ')' : ''), money(line.amount), true)).join('')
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
    header: `<header class="head"><strong>${esc(receiptConfig.place_name || restaurant.data.name || 'المطعم')}</strong>${receiptConfig.place_number ? `<div>${esc(receiptConfig.place_number)}</div>` : ''}${(receiptConfig.branch_name || branch.data?.name) ? `<div>${esc(receiptConfig.branch_name || branch.data?.name)}</div>` : ''}${(receiptConfig.address || branch.data?.address) ? `<div class="small">${esc(receiptConfig.address || branch.data?.address)}</div>` : ''}${(receiptConfig.phone || branch.data?.phone) ? `<div class="small">${esc(receiptConfig.phone || branch.data?.phone)}</div>` : ''}</header><div class="rule"></div>`,
    order: `<section>${meta('نوع الطلب', type)}${o.order_type === 'delivery' && deliveryDriverName ? meta('اسم الطيار', deliveryDriverName) : ''}${o.order_type === 'delivery' && deliveryDriverPhone ? meta('رقم الطيار', deliveryDriverPhone) : ''}${tableLabel ? meta('الطاولة', tableLabel) : ''}${meta('رقم الفاتورة', 'SH' + o.invoice_number)}${meta('رقم الطلب', o.order_number)}${meta('التاريخ', createdAt.toLocaleDateString('ar-EG'))}${meta('الوقت', createdAt.toLocaleTimeString('ar-EG'))}${meta('الكاشير', '—')}${o.customer_name ? meta('العميل', o.customer_name) : ''}${o.customer_phone ? meta('الهاتف', o.customer_phone) : ''}${o.customer_address ? meta('العنوان', o.customer_address) : ''}</section><div class="rule"></div>`,
    items: `<table><colgroup><col><col style="width:${qtyWidth}px"><col style="width:${unitWidth}px"><col style="width:${totalWidth}px"></colgroup><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>`,
    totals: `<section class="totals">${meta('المجموع', money(Number(o.subtotal)), true)}${Number(o.delivery_fee) > 0 ? meta('التوصيل', money(Number(o.delivery_fee)), true) : ''}${wifiReceiptRows}${meta('الخصم', money(Number(o.discount)), true)}${meta('الخدمة', money(Number(o.service_amount)), true)}${meta('ضريبة القيمة المضافة', money(Number(o.tax_amount)), true)}${meta('الإجمالي', money(total), true, 'grand')}</section><div class="rule"></div>`,
    payment: `<section>${meta('طريقة الدفع', methods.join(' + ') || 'غير مسدد')}${meta('المدفوع', money(paid), true)}${meta('الباقي', money(Math.max(0, total - paid)), true)}</section>`,
    footer: `<footer class="footer">شكراً لزيارتكم${receiptConfig.tax_number ? `<div class="small">الرقم الضريبي: ${esc(receiptConfig.tax_number)}</div>` : ''}${(receiptConfig.footer_lines || []).filter(Boolean).map(line => `<div class="small">${esc(line)}</div>`).join('')}${receiptConfig.qr_enabled && receiptConfig.qr_value ? `<div class="small">QR: ${esc(receiptConfig.qr_value)}</div>` : ''}${receiptConfig.barcode_enabled && receiptConfig.barcode_value ? `<div class="small">Barcode: ${esc(receiptConfig.barcode_value)}</div>` : ''}</footer>`
  }
  const renderedSections = layout.filter(section => section.enabled && sections[section.id]).map(section => `<div style="font-size:${Math.max(8,Math.min(24,Number(section.font_size)||12))}px;text-align:${section.align};font-weight:${section.bold?'bold':'normal'}">${sections[section.id]}</div>`).join('')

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
    }
    .receipt {
      width: ${width}px;
      max-width: ${width}px;
      padding: 14px ${pad}px 20px;
      font-size: ${is58 ? 11 : 14}px;
      line-height: 1.45;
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
    /* Keep item rows clean and consistent; only the table header has a separator. */
    tbody td,
    .numbers-row td:first-child {
      border-bottom: none;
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
      width: 22mm;
      height: 22mm;
      border: 1px solid #000;
      margin: 8px auto 0;
    }
  </style>
</head>
<body>
  <main class="receipt">
    ${renderedSections}
  </main>
</body>
</html>`

  const result = await window.egsoft.enqueueReceiptPrint({
    id: 'receipt:' + orderId,
    args: {
      html,
      ipAddress: printer.data.ip_address,
      port: printer.data.port,
      paperWidth: Number(printer.data.paper_width),
      copies: Number(printer.data.copies),
    },
  })

  if (!result.ok) throw new Error(result.message || 'تعذر إضافة الفاتورة لقائمة الطباعة')
}


export async function printWifiSessionReceipt(sessionId: string, tableLabel: string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')

  const [restaurant, session] = await Promise.all([
    supabase.from('restaurants').select('id,name').limit(1).maybeSingle(),
    supabase.from('wifi_sessions').select('id,branch_id,table_id,started_at,ended_at,status,billing_scope,device_count,charged_amount,printed_at').eq('id', sessionId).single(),
  ])
  if (restaurant.error || !restaurant.data?.id) throw new Error(restaurant.error?.message || 'بيانات المطعم غير متاحة')
  if (session.error || !session.data) throw new Error(session.error?.message || 'جلسة الإنترنت غير متاحة للطباعة')

  const [printer, branch] = await Promise.all([
    supabase.from('printers').select('ip_address,port,paper_width,copies').eq('restaurant_id', restaurant.data.id).eq('printer_type', 'cashier').eq('is_active', true).order('created_at').limit(1).maybeSingle(),
    supabase.from('branches').select('name,address,phone').eq('id', session.data.branch_id).maybeSingle(),
  ])
  if (printer.error || !printer.data) throw new Error(printer.error?.message || 'لا توجد طابعة كاشير مفعلة')
  if (branch.error) throw new Error(branch.error.message)

  const settings = await supabase.from('wifi_settings').select('id').eq('restaurant_id', restaurant.data.id).maybeSingle()
  if (settings.error) throw new Error(settings.error.message)
  const tiersResult = settings.data?.id
    ? await supabase.from('wifi_price_tiers').select('from_minute,to_minute,price,is_free,sort_order').eq('settings_id', settings.data.id).order('sort_order')
    : { data: [], error: null }
  if (tiersResult.error) throw new Error(tiersResult.error.message)

  const s = session.data
  const elapsed = Math.max(0, Math.floor(((s.ended_at ? new Date(s.ended_at).getTime() : Date.now()) - new Date(s.started_at).getTime()) / 60000))
  const multiplier = s.billing_scope === 'device' ? Math.max(1, Number(s.device_count) || 1) : 1
  const lines = (tiersResult.data || []).map((tier, index) => {
    const from = Math.max(0, Number(tier.from_minute) || 0)
    const to = tier.to_minute === null ? elapsed : Number(tier.to_minute)
    const minutes = Math.max(0, Math.min(elapsed, to) - from)
    const duration = tier.to_minute === null ? 0 : Math.max(0, Number(tier.to_minute) - from)
    const minutePrice = duration > 0 ? Number(tier.price) / duration : 0
    return { name: 'واي فاي — الشريحة ' + (index + 1), minutes, minutePrice, amount: Number(((tier.is_free ? 0 : minutes * minutePrice) * multiplier).toFixed(2)) }
  }).filter(line => line.minutes > 0)
  if (!lines.length) lines.push({ name: 'خدمة الإنترنت', minutes: elapsed, minutePrice: 0, amount: Number(s.charged_amount || 0) })
  const calculated = Number(lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2))
  const total = calculated > 0 ? calculated : Number(s.charged_amount || 0)
  const is58 = Number(printer.data.paper_width) === 58
  const width = is58 ? 384 : 512
  const pad = Math.round(width * 4 / 80)
  const rows = lines.map(line => `<div class="line"><span>${esc(line.name)}${line.minutes ? ' (' + line.minutes + ' دقيقة)' : ''}</span><b>${money(line.amount)}</b></div>`).join('')
  const started = new Date(s.started_at)
  const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
@page{size:${is58 ? '58mm' : '80mm'} auto;margin:0}*{box-sizing:border-box}
html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif;direction:rtl}
.receipt{width:${width}px;padding:14px ${pad}px 20px;font-size:${is58 ? 11 : 14}px;line-height:1.5}
header{text-align:center;margin-bottom:10px}header strong{display:block;font-size:1.4em}
.rule{border-top:1px dashed #000;margin:9px 0}.line{display:flex;justify-content:space-between;gap:8px;margin:7px 0}
.line span{flex:1}.line b{white-space:nowrap}.total{font-size:1.25em;font-weight:bold;border-top:2px solid #000;padding-top:8px;margin-top:10px;display:flex;justify-content:space-between}
.footer{text-align:center;margin-top:12px;font-size:.9em}
</style></head><body><main class="receipt">
<header><strong>${esc(restaurant.data.name || 'المطعم')}</strong><div>${esc(branch.data?.name || '')}</div><b>فاتورة خدمة الإنترنت</b></header>
<div class="rule"></div>
<div class="line"><span>الطاولة</span><b>${esc(tableLabel)}</b></div>
<div class="line"><span>بداية الجلسة</span><b>${started.toLocaleString('ar-EG')}</b></div>
<div class="line"><span>المدة</span><b>${elapsed} دقيقة</b></div>
<div class="line"><span>عدد الأجهزة</span><b>${multiplier}</b></div>
<div class="rule"></div>${rows}
<div class="total"><span>الإجمالي</span><b>${money(total)} ج.م</b></div>
<div class="footer">شكراً لزيارتكم</div>
</main></body></html>`

  const result = await window.egsoft.enqueueReceiptPrint({
    id: 'wifi-receipt:' + sessionId,
    args: { html, ipAddress: printer.data.ip_address, port: printer.data.port, paperWidth: Number(printer.data.paper_width), copies: Number(printer.data.copies || 1) },
  })
  if (!result.ok) throw new Error(result.message || 'تعذر إضافة فاتورة الإنترنت لقائمة الطباعة')
}
