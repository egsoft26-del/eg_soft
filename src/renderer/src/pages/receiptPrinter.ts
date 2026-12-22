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

export async function printModernReceipt(orderId: string, tableLabel?: string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')

  const restaurant = await supabase.from('restaurants').select('id,name').limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) {
    throw new Error(restaurant.error?.message || 'بيانات المطعم غير متاحة')
  }

  const [printer, order, items, payments, branch, receiptSettings] = await Promise.all([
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
        'id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,service_amount,tax_amount,discount,total,paid_amount,customer_name,customer_phone,customer_address,delivery_driver_id'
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

  if (printer.error || !printer.data) throw new Error(printer.error?.message || 'لا توجد طابعة كاشير مفعلة')
  if (order.error || !order.data) throw new Error(order.error?.message || 'بيانات الفاتورة غير متاحة')
  if (items.error) throw new Error(items.error.message)
  if (payments.error) throw new Error(payments.error.message)

  const o = order.data
  let deliveryDriverName = ''
  let deliveryDriverPhone = ''
  if (o.delivery_driver_id) {
    const driver = await supabase.from('employees').select('name,phone').eq('id', o.delivery_driver_id).maybeSingle()
    if (driver.error) throw new Error(driver.error.message)
    deliveryDriverName = driver.data?.name || ''
    deliveryDriverPhone = driver.data?.phone || ''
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
    totals: `<section class="totals">${meta('المجموع', money(Number(o.subtotal)), true)}${Number(o.delivery_fee) > 0 ? meta('التوصيل', money(Number(o.delivery_fee)), true) : ''}${meta('الخصم', money(Number(o.discount)), true)}${meta('الخدمة', money(Number(o.service_amount)), true)}${meta('ضريبة القيمة المضافة', money(Number(o.tax_amount)), true)}${meta('الإجمالي', money(total), true, 'grand')}</section><div class="rule"></div>`,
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

  const result = await window.egsoft.printReceipt({
    html,
    ipAddress: printer.data.ip_address,
    port: printer.data.port,
    paperWidth: Number(printer.data.paper_width),
    copies: Number(printer.data.copies),
  })

  if (!result.ok) throw new Error(result.message)

  await supabase
    .from('orders')
    .update({ printed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', orderId)
}
