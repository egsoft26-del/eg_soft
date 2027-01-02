// فحص دخان للفاتورة: الفاتورة الكاملة لازم يكون فيها الإجمالي والـQR وكود النقاط،
// مش بس جدول الأصناف. التشغيل: node --experimental-strip-types --import ./scripts/harness/register-renderer-harness.mjs --test scripts/receipt-smoke.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const { buildCustomerReceiptHtml } = await import('../src/renderer/src/pages/receiptHtml.ts')

test('customer receipt carries the total, the complaint QR and the claim code', () => {
  const html = buildCustomerReceiptHtml({
    paperWidth: 80,
    settings: { layout_sections: [
      { id: 'header', enabled: true, font_size: 14, align: 'center', bold: true },
      { id: 'order', enabled: true, font_size: 12, align: 'right', bold: false },
      { id: 'items', enabled: true, font_size: 12, align: 'right', bold: false },
      { id: 'totals', enabled: true, font_size: 13, align: 'right', bold: false },
      { id: 'payment', enabled: true, font_size: 12, align: 'right', bold: false },
      { id: 'footer', enabled: true, font_size: 12, align: 'center', bold: false }
    ] },
    restaurantName: 'TOTY',
    order: { invoice_number: 110, order_number: 11, order_type: 'dine_in', created_at: '2027-01-02T16:00:00.000Z', subtotal: 800, delivery_fee: 0, wifi_amount: 0, service_amount: 0, tax_amount: 0, discount: 0, total: 800, paid_amount: 800 },
    items: [{ product_name: 'شاي', variant_name: null, quantity: 1, unit_price: 800, line_total: 800, notes: null }],
    paymentMethods: ['كاش'],
    complaintUrl: 'https://egsoft.pages.dev/c/abc123',
    claimCode: 'ABC234',
    claimLink: 'https://egsoft.pages.dev/p'
  })
  assert.match(html, /الإجمالي/)
  assert.match(html, /<svg/)
  assert.match(html, /كود النقاط: ABC234/)
  assert.match(html, /https:\/\/egsoft\.pages\.dev\/p/)
  // الكود قبل الـQR (تحت الإجمالي وفوق كود الشكاوى)
  assert.ok(html.indexOf('كود النقاط') < html.indexOf('class="qr"'))
})
