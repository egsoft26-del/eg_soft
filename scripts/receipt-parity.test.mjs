// الفاتورة لازم تطلع زي بعضها من كل جهاز في المحل: نفس المقاسات ونفس الشكل ونفس كود الـQR.
// اللي كان بيحصل: التصميم كان بيتغيّر مع مقاس طابعة كل جهاز (58 أو 80 مم)، والرابط اللي
// بيتحول لكود QR كان على الجهاز الرئيسي بس، ففاتورة الجهاز الفرعي كانت بتطلع بخط مختلف
// ومن غير كود. التشغيل: npm run test:receipt-parity

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8')

const { buildCustomerReceiptHtml } = await import('../src/renderer/src/pages/receiptHtml.ts')

const order = {
  invoice_number: 1001,
  order_number: 2042,
  order_type: 'dine_in',
  created_at: '2026-12-30T10:00:00.000Z',
  subtotal: 120,
  delivery_fee: 0,
  wifi_amount: 0,
  service_amount: 0,
  tax_amount: 0,
  discount: 0,
  total: 120,
  paid_amount: 120,
  customer_name: 'عميل',
  customer_phone: '',
  customer_address: '',
}
const items = [{ product_name: 'شوربة عدس', variant_name: null, quantity: 2, unit_price: 60, line_total: 120, notes: null }]
const settings = {
  layout_sections: [
    { id: 'header', label: 'بيانات المطعم', enabled: true, font_size: 14, align: 'center', bold: true },
    { id: 'order', label: 'بيانات الطلب والعميل', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'items', label: 'جدول الأصناف', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'totals', label: 'الإجماليات', enabled: true, font_size: 13, align: 'right', bold: false },
    { id: 'payment', label: 'بيانات الدفع', enabled: true, font_size: 12, align: 'right', bold: false },
    { id: 'footer', label: 'التذييل والأكواد', enabled: true, font_size: 12, align: 'center', bold: false },
  ],
  footer_lines: ['شكراً لزيارتكم'],
  complaint_qr_enabled: true,
}

const build = (paperWidth) => buildCustomerReceiptHtml({
  paperWidth,
  settings,
  restaurantName: 'مطعم النخيل',
  branch: { name: 'الفرع', address: 'شارع', phone: '0100' },
  order,
  items,
  paymentMethods: ['كاش'],
  cashierName: 'الكاشير',
  tableLabel: 'طاولة 3',
  driver: null,
  complaintUrl: 'https://owner.example/shop/complaints?t=abc',
  footerLine: 'شكراً لزيارتكم',
})

test('نفس الفاتورة بالحرف على طابعة 58 مم وطابعة 80 مم', () => {
  assert.equal(build(58), build(80), 'شكل الفاتورة بيتغيّر مع مقاس الطابعة، فلازم يكون تصميم واحد')
})

test('كود الـQR بيتطبع على الفاتورة مهما كان مقاس الطابعة', () => {
  for (const paperWidth of [58, 80]) {
    const html = build(paperWidth)
    assert.match(html, /<svg/, 'الفاتورة طلعت من غير كود QR')
    assert.ok(html.includes('qr'), 'مفيش حاوية كود QR في الفاتورة')
  }
})

test('فاتورة العميل بتترسم بعرض واحد، ومقاس الطابعة بيصغّر الصورة بس', () => {
  const printer = read('src/main/printer.ts')
  assert.match(printer, /const width = Number\(args\.layoutWidth\) > 0/, 'الرسم مش بياخد عرض الورقة من اللي بنى الورقة')
  assert.match(printer, /const targetWidth = args\.paperWidth === 58 \? 384 : 576/, 'مفيش تصغير لعرض ورق 58 مم')
  assert.match(printer, /resize\(\{ width: targetWidth/, 'الصورة مش بتتصغّر لعرض الطابعة')
  const receipt = read('src/renderer/src/pages/receiptPrinter.ts')
  assert.match(receipt, /layoutWidth: 576/, 'فاتورة العميل مش بتترسم بعرض رأس الطباعة 576 نقطة على كل الأجهزة')
  const index = read('src/main/index.ts')
  assert.match(index, /layoutWidth: args\.layoutWidth/, 'عرض الرسم مابيوصلش لطابور الطباعة')
})

test('رابط كود الـQR بيتجاب على كل جهاز، مش على الجهاز الرئيسي بس', () => {
  const receipt = read('src/renderer/src/pages/receiptPrinter.ts')
  assert.match(receipt, /await resolveComplaintUrl\(\)/, 'الفاتورة مش بتجيب رابط الشكوى على كل جهاز')
  const sync = read('src/renderer/src/lib/branchSync.ts')
  assert.match(sync, /export const resolveComplaintUrl/, 'مفيش دالة واحدة بتجيب الرابط على أي جهاز')
  assert.match(sync, /fetchMenuLinkFromMain\(\)/, 'الجهاز الفرعي مش بياخد الرابط من الرئيسي')
})
