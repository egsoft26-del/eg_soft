import { supabase } from './supabase'
import { currentDeviceId } from './deviceId'
import { describeDbError, isUniqueViolation } from './dbErrors'
import { lineCharge, resolveChargeRate, type ChargeRule } from './chargeRates'
import { printAssignedOrderItemsInBackground } from '../pages/receiptPrinter'
import type { TableOrder } from './tableOrders'

// قبول طلب طاولة من غير شاشة الطلب الجديد: الأوردر بيتحفظ هنا بنفس خطوات الحفظ العادي —
// نفس الأسعار المحلية (مش أسعار الموقع)، نفس نسب الخدمة والضريبة، خصم خامات الوصفة،
// نفس أرقام الفاتورة والأوردر، وطابعة المطبخ. القرار بيروح للموقع بعد الحفظ بس،
// وبرقم الفاتورة، زي ما كان بيحصل في شاشة الطلب الجديد.

export type AcceptTableOrderInput = {
  order: TableOrder
  tableId: string
  /** الطاولة عليها أوردر مفتوح: الطلب بيتضاف عليه كجولة كمان بدل أوردر تاني */
  existingOrderId?: string
  kitchenOn: boolean
  inventoryOn: boolean
  canPrint: boolean
}

export type AcceptTableOrderResult = {
  ok: boolean
  orderId?: string
  invoiceNumber?: number
  /** خامات ناقصة اتحفظ الأوردر من غيرها — بتتعرض للكاشير بعد الحفظ، مش بتوقفه */
  missingStock?: string[]
  error?: string
}

type Product = { id: string; name: string; base_price: number; category_id: string | null; printer_id: string | null }
type Variant = { id: string; product_id: string; price_delta: number; price_override: number | null; printer_id: string | null }
type StockMissing = { product_id: string; variant_id: string | null; menu_ingredient_id: string; ingredient_name: string; stock_name: string | null; reason: string }

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }

// كل الأصناف والأنواع والنسب اللي الحفظ محتاجها، مرة واحدة.
const loadContext = async () => {
  if (!supabase) return null
  const [restaurant, branch, categories, products, variants, rules] = await Promise.all([
    supabase.from('restaurants').select('id').order('is_active', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('branches').select('id').eq('is_active', true).order('created_at').limit(1).maybeSingle(),
    supabase.from('menu_categories').select('id,partition_id'),
    supabase.from('products').select('id,name,base_price,category_id,printer_id'),
    supabase.from('product_variants').select('id,product_id,price_delta,price_override,printer_id'),
    supabase.from('restaurant_charge_rules').select('charge_type,scope_type,scope_id,order_type,is_enabled,rate'),
  ])
  if (restaurant.error || branch.error || !restaurant.data?.id || !branch.data?.id) return null
  const partitionByCategory: Record<string, string> = {}
  for (const row of (categories.data || []) as { id: string; partition_id: string | null }[]) {
    partitionByCategory[row.id] = row.partition_id || ''
  }
  return {
    restaurantId: restaurant.data.id as string,
    branchId: branch.data.id as string,
    products: (products.data || []) as Product[],
    variants: (variants.data || []) as Variant[],
    rules: (rules.data || []) as ChargeRule[],
    partitionByCategory,
  }
}

export const acceptTableOrderDirect = async (input: AcceptTableOrderInput): Promise<AcceptTableOrderResult> => {
  if (!supabase) return { ok: false, error: 'قاعدة البيانات مش متصلة.' }
  if (!input.order.items.length) return { ok: false, error: 'الطلب وصل من غير أصناف.' }
  const db = supabase
  const context = await loadContext()
  if (!context) return { ok: false, error: 'تعذر قراءة المنيو وإعدادات الفرع.' }

  const productsById = new Map(context.products.map(row => [row.id, row]))
  const variantsById = new Map(context.variants.map(row => [row.id, row]))

  // السطر: سعرنا المحلي هو الصح، وملاحظة العميل على الصنف بتتحفظ مع السطر.
  const lines: {
    productId: string; variantId: string | null; name: string; variantName: string | null
    qty: number; price: number; notes: string | null; serviceRate: number; taxRate: number
    serviceAmount: number; taxAmount: number; kdsPartitionId: string | null; printerId: string | null
  }[] = []

  for (const item of input.order.items) {
    const product = productsById.get(String(item.item_id))
    if (!product) return { ok: false, error: 'الصنف «' + item.name + '» مش موجود في المنيو عندنا. حدّث المنيو وجرّب تاني.' }
    const variant = item.variant_id ? variantsById.get(String(item.variant_id)) : null
    if (item.variant_id && !variant) return { ok: false, error: 'الحجم اللي في «' + item.name + '» مش موجود عندنا. حدّث المنيو وجرّب تاني.' }
    const price = variant
      ? num(variant.price_override ?? num(product.base_price) + num(variant.price_delta))
      : num(product.base_price)
    const categoryId = product.category_id || ''
    const target = { productId: product.id, categoryId, partitionId: context.partitionByCategory[categoryId] || '', orderType: 'dine_in' }
    const serviceRate = resolveChargeRate(context.rules, target, 'service')
    const taxRate = resolveChargeRate(context.rules, target, 'tax')
    const lineTotal = Number((price * item.qty).toFixed(2))
    lines.push({
      productId: product.id,
      variantId: variant?.id || null,
      name: product.name,
      variantName: variant ? (input.order.items.find(row => row.variant_id === variant.id)?.variant_name || null) : null,
      qty: Math.max(1, Math.round(item.qty)),
      price,
      notes: item.note?.trim() ? item.note.trim() : null,
      serviceRate,
      taxRate,
      serviceAmount: lineCharge(lineTotal, serviceRate),
      taxAmount: lineCharge(lineTotal, taxRate),
      // شاشة المطبخ لو مقفولة، الصنف مابيتحطش على قسم تحضير.
      kdsPartitionId: input.kitchenOn ? (context.partitionByCategory[categoryId] || null) : null,
      printerId: variant?.printer_id || product.printer_id || null,
    })
  }

  const subtotal = Number(lines.reduce((sum, line) => sum + line.price * line.qty, 0).toFixed(2))
  const service = Number(lines.reduce((sum, line) => sum + line.serviceAmount, 0).toFixed(2))
  const tax = Number(lines.reduce((sum, line) => sum + line.taxAmount, 0).toFixed(2))

  // المخزن مقفول من إعدادات المحل: مفيش مراجعة خامات ولا تحذير.
  let missing: StockMissing[] = []
  if (input.inventoryOn) {
    const preview = await db.rpc('preview_order_recipe_stock', {
      p_items: lines.map(line => ({ product_id: line.productId, variant_id: line.variantId, quantity: line.qty })),
    })
    if (preview.error) return { ok: false, error: 'تعذر مراجعة المخزون والوصفات: ' + describeDbError(preview.error, 'تعذر تنفيذ العملية') }
    missing = ((preview.data?.missing || []) as StockMissing[])
  }

  // الأوردر: لو الطاولة عليها أوردر مفتوح بنضيف عليه، وإلا بنعمل أوردر جديد.
  let orderId = input.existingOrderId || ''
  // إضافة على أوردر مفتوح: بتفرق في تذكرة المطبخ (بتتطبع «إضافة») وفي الطباعة نفسها.
  let appendedToExisting = Boolean(input.existingOrderId)
  let createdHere = false
  if (!orderId) {
    const openOnTable = await db.from('orders').select('id').eq('table_id', input.tableId).eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (openOnTable.data?.id) { orderId = openOnTable.data.id; appendedToExisting = true }
  }
  if (!orderId) {
    const created = await db.from('orders').insert({
      restaurant_id: context.restaurantId, branch_id: context.branchId, order_type: 'dine_in',
      device_id: await currentDeviceId(),
      table_id: input.tableId,
      subtotal, delivery_fee: 0, wifi_amount: 0, discount: 0,
      service_amount: service, tax_amount: tax, total: Number((subtotal + service + tax).toFixed(2)),
      status: 'open',
      service_enabled: service > 0, service_rate: 0, tax_enabled: tax > 0, tax_rate: 0,
    }).select('id').single()
    if (created.error || !created.data) {
      if (isUniqueViolation(created.error)) {
        const openOnTable = await db.from('orders').select('id').eq('table_id', input.tableId).eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle()
        if (openOnTable.data?.id) { orderId = openOnTable.data.id; appendedToExisting = true }
      }
      if (!orderId) return { ok: false, error: describeDbError(created.error, 'تعذر إنشاء الطلب') }
    } else { orderId = created.data.id; createdHere = true }
  } else {
    const existing = await db.from('orders').select('id,status,order_type').eq('id', orderId).single()
    if (existing.error || !existing.data || existing.data.status === 'cancelled' || (existing.data.order_type === 'dine_in' && existing.data.status === 'paid')) {
      return { ok: false, error: describeDbError(existing.error, 'الطاولة اتقفلت واتسددت، ممنوع تعديل الأوردر.') }
    }
  }

  const rows = lines.map(line => ({
    order_id: orderId, product_id: line.productId, variant_id: line.variantId,
    product_name: line.name, variant_name: line.variantName,
    kds_partition_id: line.kdsPartitionId, printer_id: line.printerId,
    quantity: line.qty, unit_price: line.price, line_total: Number((line.price * line.qty).toFixed(2)),
    service_rate: line.serviceRate, service_amount: line.serviceAmount,
    tax_rate: line.taxRate, tax_amount: line.taxAmount,
    notes: line.notes,
  }))
  const savedLines = await db.from('order_items').insert(rows).select('id')
  if (savedLines.error) {
    if (createdHere) await db.from('orders').delete().eq('id', orderId)
    return { ok: false, error: 'تعذر حفظ أصناف الطلب: ' + describeDbError(savedLines.error, 'تعذر تنفيذ العملية') }
  }

  const insertedIds = (savedLines.data || []).map(row => row.id as string)
  if (input.inventoryOn && insertedIds.length) {
    // الخامات الناقصة بتتخطى بدل ما الحفظ يقف: الكاشير مش قاعد قدام شاشة الطلب الجديد
    // عشان يقرر، والعميل مستني. اللي اتخطى بيتقال للكاشير بعد الحفظ.
    const stock = await db.rpc('apply_order_recipe_stock', {
      p_order_id: orderId,
      p_order_item_ids: insertedIds,
      p_exclusions: missing.map(item => ({ product_id: item.product_id, variant_id: item.variant_id, menu_ingredient_id: item.menu_ingredient_id })),
    })
    if (stock.error || stock.data?.needs_confirmation) {
      await db.from('order_items').delete().in('id', insertedIds)
      if (createdHere) await db.from('orders').delete().eq('id', orderId)
      return {
        ok: false,
        error: stock.data?.needs_confirmation
          ? 'الطلب ما اتحفظش: فيه خامات ناقصة في المخزن، والحفظ من غيرها محتاج تأكيد من شاشة الطلب الجديد.'
          : 'تعذر خصم خامات الوصفة من المخزن: ' + describeDbError(stock.error, 'تعذر تنفيذ العملية'),
      }
    }
  }

  // الإجمالي بيتحسب من سطور الأوردر كلها (القديمة والجديدة)، زي شاشة الطلب الجديد بالظبط.
  const allLines = await db.from('order_items').select('line_total,service_amount,tax_amount,service_rate,tax_rate').eq('order_id', orderId)
  if (allLines.error) return { ok: false, error: 'الأصناف اتحفظت لكن تعذر قراءة إجمالي الأوردر: ' + describeDbError(allLines.error, 'تعذر تنفيذ العملية') }
  const totals = await db.from('orders').select('discount,paid_amount,delivery_fee,wifi_amount').eq('id', orderId).single()
  const updatedSubtotal = Number(((allLines.data || []) as { line_total: number }[]).reduce((sum, row) => sum + num(row.line_total), 0).toFixed(2))
  const updatedService = Number(((allLines.data || []) as { service_amount: number }[]).reduce((sum, row) => sum + num(row.service_amount), 0).toFixed(2))
  const updatedTax = Number(((allLines.data || []) as { tax_amount: number }[]).reduce((sum, row) => sum + num(row.tax_amount), 0).toFixed(2))
  const discount = num(totals.data?.discount)
  const deliveryFee = num(totals.data?.delivery_fee)
  const wifiAmount = num(totals.data?.wifi_amount)
  const updatedTotal = Number((updatedSubtotal + updatedService + updatedTax + deliveryFee + wifiAmount - discount).toFixed(2))
  const singleRate = (values: number[]) => { const unique = [...new Set(values.filter(value => value > 0))]; return unique.length === 1 ? unique[0] : 0 }
  const updated = await db.from('orders').update({
    subtotal: updatedSubtotal,
    service_amount: updatedService,
    tax_amount: updatedTax,
    total: updatedTotal,
    service_enabled: updatedService > 0,
    service_rate: singleRate(((allLines.data || []) as { service_rate: number }[]).map(row => num(row.service_rate))),
    tax_enabled: updatedTax > 0,
    tax_rate: singleRate(((allLines.data || []) as { tax_rate: number }[]).map(row => num(row.tax_rate))),
    updated_at: new Date().toISOString(),
  }).eq('id', orderId)
  if (updated.error) return { ok: false, error: 'الأصناف اتحفظت لكن تعذر تحديث إجمالي الأوردر: ' + describeDbError(updated.error, 'تعذر تنفيذ العملية') }

  // الأوردر اتسجل خلاص: تذاكر المطبخ بتطبع في الخلفية زي أي حفظ عادي.
  if (input.canPrint && insertedIds.length) printAssignedOrderItemsInBackground(orderId, insertedIds, appendedToExisting, 400)

  const invoice = await db.from('orders').select('invoice_number').eq('id', orderId).single()
  const missingStock = Array.from(new Set(missing.map(item => item.ingredient_name || item.stock_name || item.reason))).filter(Boolean)
  return {
    ok: true,
    orderId,
    invoiceNumber: num(invoice.data?.invoice_number),
    missingStock: missingStock.length ? missingStock : undefined,
  }
}
