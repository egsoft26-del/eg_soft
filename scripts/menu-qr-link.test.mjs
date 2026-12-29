// كود QR للمنيو: الورقة ما تطلعش أبدًا بمكان كود فاضي.
// السبب اللي اتشاف في المحل: الشاشة كانت بترفض تطبع لو الرابط مش محفوظ على الجهاز،
// والزرار كان مقفول، فصاحب المحل شاف ورقة بمكان فاضي/زرار مش شغال من غير سبب.
// الورقة دلوقتي: كود حقيقي لو الرابط موجود، أو سبب عربي واضح لو مش موجود.
// التشغيل: npm run test:menu-qr
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = read('../src/renderer/src/pages/MenuManagementPage.tsx')
const sync = read('../src/renderer/src/lib/branchSync.ts')
const menuQr = read('../src/renderer/src/lib/menuQr.ts')
const qr = read('../src/renderer/src/lib/qr.ts')
const gateway = read('../resources/backend/gateway/server.js')
const main = read('../src/main/index.ts')

const { menuQrSheet } = await import('../src/renderer/src/lib/menuQr.ts')
const { qrSvgResult } = await import('../src/renderer/src/lib/qr.ts')

const URL_SAMPLE = 'https://egsoft-site.pages.dev/#/menu/a875an69'

test('الورقة فيها كود حقيقي لما الرابط موجود', () => {
  const sheet = menuQrSheet({ url: URL_SAMPLE, phone: '01028808164' })
  assert.equal(sheet.error, '')
  assert.match(sheet.html, /<svg[^>]+viewBox/)
  assert.match(sheet.html, /<path d="M/)
  assert.match(sheet.html, /01028808164/)
  assert.match(sheet.html, /دليفري أو تيك أواي/)
})

test('الورقة بتقول السبب بالعربي لما مفيش رابط، ومفيش مكان كود فاضي', () => {
  const sheet = menuQrSheet({ url: '', reason: 'الفرع ما اتسجلش على الموقع، والرابط بييجي من الموقع: كود المتجر غلط' })
  assert.match(sheet.html, /مفيش كود يتطبع/)
  assert.match(sheet.html, /كود المتجر غلط/)
  assert.equal(/<svg/.test(sheet.html), false, 'مفيش كود فاضي في الورقة')
  assert.match(sheet.error, /كود المتجر غلط/)
})

test('توليد الكود بيرجع سبب بدل ما يبلع الخطأ', () => {
  assert.equal(qrSvgResult('').svg, '')
  assert.match(qrSvgResult('').error, /مفيش نص/)
  const long = qrSvgResult('https://example.com/#/menu/' + 'a'.repeat(4000))
  assert.equal(long.svg, '')
  assert.match(long.error, /مش قادر يستوعب/)
  const normal = qrSvgResult(URL_SAMPLE, 320)
  assert.ok(normal.svg.length > 1000)
  assert.equal(normal.error, '')
})

test('الزرار بيجوز السلسلة لوحده، ومش مقفول على رابط ناقص', () => {
  assert.match(page, /const link = await ensureMenuLink\(\)/)
  assert.equal(/disabled=\{!menuLink\.url\}/.test(page), false, 'الزرار ما يبقاش مقفول من غير تفسير')
  assert.match(page, /\{qrError &&/)
  assert.match(page, /publicMenuState\(link\.slug\)/)
})

test('السلسلة بتغطي التسجيل والرفع وسؤال اللوحة', () => {
  assert.match(menuQr, /ensureBranchRegistered\(\)/)
  assert.match(menuQr, /claimSyncRequest\(config\)/)
  assert.match(menuQr, /pushMenu\(\)/)
  assert.match(menuQr, /public_menu/)
})

test('الجهاز الفرعي بياخد الرابط من الرئيسي مش من الموقع', () => {
  assert.match(sync, /export const fetchMenuLinkFromMain/)
  assert.match(sync, /\/gateway\/menu-link/)
  assert.match(sync, /export const publishMenuLink/)
  assert.match(gateway, /url\.pathname === '\/gateway\/menu-link'/)
  assert.match(main, /egsoft:menu-link-publish/)
})
