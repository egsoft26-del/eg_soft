// عنوان الجهاز الرئيسي في كود الاتصال: المنفذ لازم يفضل في مكانه.
//
// اللي حصل عند صاحب المحل: كود الاتصال فيه url=http://skyserver:8000 وip=http://192.168.1.13:8000،
// والجهاز الفرعي خزّن http://skyserver-8000 — اسم فيه شرطة بدل النقطتين ومن غير منفذ، فمفيش
// عنوان يترجم أصلاً والفرع بيقول «مش قادر أوصل». الاختبار ده بيقفل الشكل ده بالظبط:
// المنفذ بيتشال من الاسم قبل التنضيف، والعنوان بيتبني تاني http://اسم:منفذ، والاحتياطي (ip)
// بيتجرّب لما الاسم ماردّش.
// التشغيل: npm run test:device-address

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addressCandidates, cleanHost, normalizeServerUrl, splitHostPort, urlForHost } from '../src/main/netAddress.ts'
import { parseConnectLink, readInstallerDevice, installerDevicePaths } from '../src/main/installerDevice.ts'

// نفس كود الاتصال اللي الجهاز الرئيسي بيعمله: الاسم بحروف صغيرة ومن غير نطاق، والمنفذ جواه.
const MAIN_CODE = 'egsoft://connect?url=' + encodeURIComponent('http://skyserver:8000')
  + '&key=' + encodeURIComponent('anon-jwt')
  + '&ip=' + encodeURIComponent('http://192.168.1.13:8000')
  + '&shop=26eba8b6b78d&branch=nader1&currency=EGP'

const tempRoot = () => mkdtempSync(join(tmpdir(), 'egsoft-device-address-'))

const writeIni = (root, lines) => {
  const body = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(lines.join('\r\n') + '\r\n', 'utf16le')
  ])
  writeFileSync(installerDevicePaths(root)[0], body)
}

test('كود الاتصال بالشكل الحقيقي: الاسم بحروف صغيرة من غير نطاق، والمنفذ جوه الـurl', () => {
  const parsed = parseConnectLink(MAIN_CODE)
  assert.ok(parsed, 'الكود المفروض يتقبل')
  assert.equal(parsed.url, 'http://skyserver:8000')
  assert.equal(parsed.fallbackUrl, 'http://192.168.1.13:8000')
  assert.equal(parsed.shopId, '26eba8b6b78d')
  assert.equal(parsed.branchName, 'nader1')
  assert.equal(parsed.currency, 'EGP')
})

test('نفس الكود من غير تشفير في الرابط: المنفذ لسه بيتقرا صح', () => {
  const parsed = parseConnectLink('egsoft://connect?url=http://skyserver:8000&key=anon-jwt&ip=http://192.168.1.13:8000')
  assert.ok(parsed)
  assert.equal(parsed.url, 'http://skyserver:8000')
  assert.equal(parsed.fallbackUrl, 'http://192.168.1.13:8000')
})

test('كود من غير منفذ: المنفذ الافتراضي بيتضاف بدل ما العنوان يبقى ناقص', () => {
  const parsed = parseConnectLink('egsoft://connect?url=' + encodeURIComponent('http://skyserver') + '&key=k')
  assert.ok(parsed)
  assert.equal(parsed.url, 'http://skyserver:8000')
})

test('المنفذ بيتشال من الاسم قبل التنضيف: skyserver:8000 مش skyserver8000', () => {
  assert.deepEqual(splitHostPort('skyserver:8000', 8000), { host: 'skyserver', port: 8000 })
  assert.equal(cleanHost('skyserver:8000'), 'skyserver')
  assert.equal(cleanHost('http://skyserver:8000/'), 'skyserver')
  assert.equal(urlForHost('skyserver:8000', 8000), 'http://skyserver:8000')
  assert.equal(urlForHost('http://skyserver:8000/', 8000), 'http://skyserver:8000')
  assert.equal(urlForHost('192.168.1.13', 8000), 'http://192.168.1.13:8000')
})

test('عنوان قديم اتخزن ناقص بيتصلح لـhttp://اسم:منفذ', () => {
  assert.equal(normalizeServerUrl('http://skyserver-8000'), 'http://skyserver-8000:8000')
  assert.equal(normalizeServerUrl('skyserver'), 'http://skyserver:8000')
  assert.equal(normalizeServerUrl('skyserver:8123'), 'http://skyserver:8123')
  assert.equal(normalizeServerUrl('http://skyserver:8000/gateway/announce'), 'http://skyserver:8000')
  assert.equal(normalizeServerUrl(''), '')
})

test('كاش مكسور ما يقدمش على كود الاتصال السليم', () => {
  // الكاش القديم لاسم تاني (أو عنوان اتخزن مكسور): الكود والاحتياطي بيتجرّبوا قبله.
  const order = addressCandidates('http://skyserver:8000', 'http://192.168.1.13:8000', 'http://skyserver-8000')
  assert.deepEqual(order.map(entry => entry.url), ['http://skyserver:8000', 'http://skyserver-8000:8000', 'http://192.168.1.13:8000'])
  assert.equal(order[0].source, 'code')
  // الكاش على نفس اسم الجهاز اللي في الكود بيفضل الأول (أسرع في التشغيل العادي).
  const same = addressCandidates('http://skyserver:8000', 'http://192.168.1.13:8000', 'http://skyserver:8000')
  assert.deepEqual(same.map(entry => entry.source), ['cache', 'fallback'])
})

test('ملف المثبّت بالكود الحقيقي: الفرع بياخد الاسم والعنوان الرقمي صح', () => {
  const root = tempRoot()
  writeIni(root, ['[device]', 'role=sub', 'link=' + MAIN_CODE, 'branchName=', 'currency=', 'restaurantName='])
  const device = readInstallerDevice(root)
  assert.equal(device.role, 'sub')
  assert.equal(device.url, 'http://skyserver:8000')
  assert.equal(device.fallbackUrl, 'http://192.168.1.13:8000')
  assert.equal(device.shopId, '26eba8b6b78d')
  assert.equal(device.problem, '')
})
