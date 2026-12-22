import { supabase } from '../lib/supabase'

const money = (n:number) => Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const esc = (v:unknown) => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c))

export async function printModernReceipt(orderId:string, tableLabel?:string) {
  if (!supabase) throw new Error('قاعدة البيانات غير متصلة')
  const restaurant = await supabase.from('restaurants').select('id,name').limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) throw new Error(restaurant.error?.message||'بيانات المطعم غير متاحة')
  const [printer,order,items,payments,branch] = await Promise.all([
    supabase.from('printers').select('ip_address,port,paper_width,copies').eq('restaurant_id',restaurant.data.id).eq('printer_type','cashier').eq('is_active',true).order('created_at').limit(1).maybeSingle(),
    supabase.from('orders').select('id,invoice_number,order_number,order_type,created_at,subtotal,delivery_fee,service_amount,tax_amount,discount,total,paid_amount,customer_name,customer_phone,customer_address').eq('id',orderId).single(),
    supabase.from('order_items').select('product_name,variant_name,quantity,unit_price,line_total,notes').eq('order_id',orderId).order('created_at'),
    supabase.from('order_payments').select('payment_method,amount').eq('order_id',orderId).order('created_at'),
    supabase.from('branches').select('name,address,phone').eq('is_active',true).order('created_at').limit(1).maybeSingle()
  ])
  if(printer.error||!printer.data) throw new Error(printer.error?.message||'لا توجد طابعة كاشير مفعلة')
  if(order.error||!order.data) throw new Error(order.error?.message||'بيانات الفاتورة غير متاحة')
  if(items.error) throw new Error(items.error.message)
  if(payments.error) throw new Error(payments.error.message)
  const o=order.data, width=Number(printer.data.paper_width)===58?360:576
  const type=o.order_type==='dine_in'?'صالة':o.order_type==='takeaway'?'تيك أواي':'دليفري'
  const paid=Number(o.paid_amount||0), total=Number(o.total||0)
  const methods=[...new Set((payments.data||[]).map(p=>({cash:'كاش',card:'فيزا',wallet:'محفظة إلكترونية'} as Record<string,string>)[p.payment_method]||p.payment_method))]
  const rows=(items.data||[]).map(i=>width===360?`<tr class="item-name-row"><td class="item" colspan="4">${esc(i.product_name)}${i.variant_name?' - '+esc(i.variant_name):''}${i.notes?`<small>ملاحظة: ${esc(i.notes)}</small>`:''}</td></tr><tr class="numbers-row"><td></td><td class="num">${esc(i.quantity)}</td><td class="num">${money(Number(i.unit_price))}</td><td class="num">${money(Number(i.line_total))}</td></tr>`:`<tr><td class="item">${esc(i.product_name)}${i.variant_name?' - '+esc(i.variant_name):''}${i.notes?`<small>ملاحظة: ${esc(i.notes)}</small>`:''}</td><td class="num">${esc(i.quantity)}</td><td class="num">${money(Number(i.unit_price))}</td><td class="num">${money(Number(i.line_total))}</td></tr>`).join('')
  const meta=(label:string,value:unknown,numeric=false)=>`<div class="meta"><span class="label">${label}</span><b class="value${numeric?' num':''}">${esc(value||'—')}</b></div>`
  const pad=Math.round(width*4/80)
  const qtyWidth=width===576?44:30, unitWidth=width===576?82:54, totalWidth=width===576?92:62
  const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
  @page{size:${Number(printer.data.paper_width)===58?'58mm':'80mm'} auto;margin:0}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif}
  body{overflow:visible}
  .receipt{width:${width}px;max-width:${width}px;padding:14px ${pad}px 20px;overflow:visible;font-size:${Number(printer.data.paper_width)===58?10:14}px;line-height:1.45}
  .head{text-align:center;margin-bottom:8px;overflow-wrap:anywhere}.head strong{font-size:1.45em}.small{font-size:.82em;overflow-wrap:anywhere}
  .meta{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto);gap:6px;margin:4px 0;align-items:start;width:100%;max-width:100%}
  .label{min-width:0;overflow-wrap:anywhere;white-space:normal}
  .value{min-width:0;max-width:100%;overflow-wrap:anywhere;white-space:normal;font-weight:bold}
  .num{direction:ltr;unicode-bidi:isolate;text-align:left;white-space:nowrap;font-family:Consolas,monospace;font-variant-numeric:tabular-nums}
  .rule{border-top:1px dashed #000;margin:9px 0}
  table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;direction:rtl}
  th,td{padding:5px 2px;vertical-align:top;border-bottom:1px solid #777}
  th{font-size:.82em}
  .item{min-width:0;overflow-wrap:anywhere;word-break:normal;white-space:normal;font-weight:bold;text-align:right}.item-name-row td{width:100%;text-align:right;padding:7px 3px}.numbers-row td:first-child{border-bottom:1px solid #777}
  .item small{display:block;font-size:.78em;font-weight:normal;padding-right:6px;overflow-wrap:anywhere;white-space:normal}
  .num{direction:ltr;unicode-bidi:isolate;text-align:center;white-space:nowrap;font-family:Consolas,monospace;font-variant-numeric:tabular-nums;font-size:.9em}
  .totals{width:100%;max-width:100%;border:1px solid #000;padding:7px;margin-top:9px}
  .grand{font-size:1.35em;font-weight:bold;border-top:2px solid #000;margin-top:7px;padding-top:7px}
  .footer{text-align:center;margin-top:12px;font-size:.95em;overflow-wrap:anywhere}
  .qr{width:22mm;height:22mm;max-width:100%;border:1px solid #000;margin:8px auto 0}
  </style></head><body><main class="receipt"><header class="head"><strong>${esc(restaurant.data.name||'المطعم')}</strong><div>${esc(branch.data?.name||'')}</div><div class="small">${esc(branch.data?.address||'')}</div><div class="small">${esc(branch.data?.phone||'')}</div></header>
  <div class="rule"></div>${meta('نوع الطلب',type)}${tableLabel?meta('الطاولة',tableLabel):''}${meta('رقم الفاتورة','SH'+o.invoice_number)}${meta('رقم الطلب',o.order_number)}${meta('التاريخ',new Date(o.created_at).toLocaleDateString('ar-EG'))}${meta('الوقت',new Date(o.created_at).toLocaleTimeString('ar-EG'))}${meta('الكاشير', '—')}${o.customer_name?meta('العميل',o.customer_name):''}${o.customer_phone?meta('الهاتف',o.customer_phone):''}${o.customer_address?meta('العنوان',o.customer_address):''}
  <div class="rule"></div><table><colgroup><col style="width:${itemWidth}px"><col style="width:${qtyWidth}px"><col style="width:${unitWidth}px"><col style="width:${totalWidth}px"></colgroup><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
  <section class="totals">${meta('المجموع',money(Number(o.subtotal)),true)}${Number(o.delivery_fee)>0?meta('التوصيل',money(Number(o.delivery_fee)),true):''}${meta('الخصم',money(Number(o.discount)),true)}${meta('Service',money(Number(o.service_amount)),true)}${meta('ضريبة القيمة المضافة',money(Number(o.tax_amount)),true)}<div class="meta grand"><span class="label">الإجمالي</span><b class="value num">${money(total)}</b></div></section>
  <div class="rule"></div>${meta('طريقة الدفع',methods.join(' + ')||'غير مسدد')}${meta('المدفوع',money(paid),true)}${meta('الباقي',money(Math.max(0,total-paid)),true)}
  <footer class="footer">شكراً لزيارتكم<div class="small">الرقم الضريبي: —</div><div class="qr"></div></footer></main></body></html>`
  const result=await window.egsoft.printReceipt({html,ipAddress:printer.data.ip_address,port:printer.data.port,paperWidth:Number(printer.data.paper_width),copies:Number(printer.data.copies)})
  if(!result.ok) throw new Error(result.message)
  await supabase.from('orders').update({printed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',orderId)
}
