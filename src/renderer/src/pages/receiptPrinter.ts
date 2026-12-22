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
  const o=order.data, width=Number(printer.data.paper_width)===58?384:576
  const type=o.order_type==='dine_in'?'صالة':o.order_type==='takeaway'?'تيك أواي':'دليفري'
  const paid=Number(o.paid_amount||0), total=Number(o.total||0)
  const methods=[...new Set((payments.data||[]).map(p=>({cash:'كاش',card:'فيزا',wallet:'محفظة إلكترونية'} as Record<string,string>)[p.payment_method]||p.payment_method))]
  const rows=(items.data||[]).map(i=>`<tr><td colspan="3" class="name">${esc(i.product_name)}${i.variant_name?' - '+esc(i.variant_name):''}<small>${i.notes?'ملاحظة: '+esc(i.notes):''}</small></td></tr><tr class="numbers"><td>${i.quantity} × ${money(Number(i.unit_price))}</td><td colspan="2">${money(Number(i.line_total))}</td></tr>`).join('')
  const meta=(label:string,value:unknown)=>`<div class="meta"><span>${label}</span><b>${esc(value||'—')}</b></div>`
  const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
  @page{size:80mm auto;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;width:${width}px;min-width:${width}px;max-width:${width}px;overflow:hidden;background:#fff;color:#000;font-family:Tahoma,Arial,sans-serif}
  body{width:${width}px;min-width:${width}px;max-width:${width}px;padding:0 ${Math.round(width*4/80)}px;font-size:12px;line-height:1.4}.head{text-align:left;margin-bottom:10px}.head strong{font-size:15px}.small{font-size:10px}
  .meta{display:grid;grid-template-columns:1fr auto;gap:5px;margin:4px 0}.meta b{direction:ltr;text-align:left;font-family:Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap}
  .rule{border-top:1px solid #000;margin:8px 0}table{width:100%;border-collapse:collapse;table-layout:fixed}th{border-bottom:1px solid #000;padding:4px 1px;font-size:10px}td{padding:3px 1px;vertical-align:top}.name{font-weight:bold;text-align:right}.name small{display:block;font-size:10px;font-weight:normal;padding-right:8px}.numbers td{font-family:Consolas,monospace;font-variant-numeric:tabular-nums;direction:ltr;text-align:left;border-bottom:1px solid #aaa;white-space:nowrap}.totals{border:1px solid #000;padding:6px;margin-top:8px}.grand{font-size:20px;font-weight:bold;border-top:2px solid #000;margin-top:6px;padding-top:5px}.footer{text-align:center;margin-top:12px;font-size:11px}
  </style></head><body><header class="head"><strong>${esc(restaurant.data.name||'المطعم')}</strong><div class="small">${esc(branch.data?.name||'')}</div><div class="small">${esc(branch.data?.address||'')}</div><div class="small">${esc(branch.data?.phone||'')}</div></header>
  <div class="rule"></div>${meta('نوع الطلب',type)}${tableLabel?meta('الطاولة',tableLabel):''}${meta('رقم الفاتورة','SH'+o.invoice_number)}${meta('رقم الطلب',o.order_number)}${meta('التاريخ',new Date(o.created_at).toLocaleDateString('ar-EG'))}${meta('الوقت',new Date(o.created_at).toLocaleTimeString('ar-EG'))}${o.customer_name?meta('العميل',o.customer_name):''}${o.customer_phone?meta('الهاتف',o.customer_phone):''}${o.customer_address?meta('العنوان',o.customer_address):''}
  <div class="rule"></div><table><thead><tr><th>الصنف والكمية</th><th colspan="2">السعر والقيمة</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="totals">${meta('المجموع',money(Number(o.subtotal)))}${Number(o.delivery_fee)>0?meta('التوصيل',money(Number(o.delivery_fee))):''}${meta('الخصم',money(Number(o.discount)))}${meta('Service',money(Number(o.service_amount)))}${meta('ضريبة القيمة المضافة',money(Number(o.tax_amount)))}<div class="meta grand"><span>الإجمالي</span><b>${money(total)}</b></div></div>
  <div class="rule"></div>${meta('طريقة الدفع',methods.join(' + ')||'غير مسدد')}${meta('المدفوع',money(paid))}${meta('الباقي',money(Math.max(0,total-paid)))}
  <footer class="footer">شكراً لزيارتكم<div class="small">EGSOFT</div><div style="width:22mm;height:22mm;border:1px solid #000;margin:8px auto 0"></div></footer></body></html>`
  const result=await window.egsoft.printReceipt({html,ipAddress:printer.data.ip_address,port:printer.data.port,paperWidth:Number(printer.data.paper_width),copies:Number(printer.data.copies)})
  if(!result.ok) throw new Error(result.message)
  await supabase.from('orders').update({printed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',orderId)
}
