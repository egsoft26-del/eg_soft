// وصلة الموقع: الملف اللي connect-site.bat وشاشة الجهاز بيكتبوه، وقراءته، وفحص المشروع.
// الاختبار بيشتغل على مجلد مؤقت و على سيرفر محلي: مفيش أي مشروع Supabase حقيقي هنا.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkSiteProject,
  normalizeSiteUrl,
  readSiteConnection,
  siteConfigPaths,
  validSiteKey,
  validSiteUrl,
  writeSiteConnection
} from '../src/main/siteConfig.ts'

const tempDir = () => mkdtempSync(join(tmpdir(), 'egsoft-site-'))

test('الرابط بيتظبط: مسافات، سلاش في الآخر، وhttps لو ناقصة', () => {
  assert.equal(normalizeSiteUrl('  https://abc.supabase.co/  '), 'https://abc.supabase.co')
  assert.equal(normalizeSiteUrl('abc.supabase.co'), 'https://abc.supabase.co')
  assert.equal(normalizeSiteUrl('https://abc.supabase.co///'), 'https://abc.supabase.co')
  assert.equal(normalizeSiteUrl(''), '')
})

test('الرابط الغلط بيترفض', () => {
  assert.equal(validSiteUrl('https://abc.supabase.co'), true)
  assert.equal(validSiteUrl('http://localhost:8000'), true)
  assert.equal(validSiteUrl('https://abc.supabase.co/api'), false)
  assert.equal(validSiteUrl('مش رابط'), false)
  assert.equal(validSiteUrl('ftp://abc.supabase.co'), false)
})

test('المفتاح: المنشور مقبول، والقصير أو اللي فيه مسافة مرفوض', () => {
  assert.equal(validSiteKey('sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x'), true)
  assert.equal(validSiteKey('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.abc'), true)
  assert.equal(validSiteKey('short'), false)
  assert.equal(validSiteKey('sb publishable 8aHsd5DnAks7qAY'), false)
})

test('الكتابة والقراءة: نفس الملف اللي الاتنين بيستخدموه', () => {
  const root = tempDir()
  const paths = siteConfigPaths({ dataRoot: join(root, 'data'), programData: join(root, 'pd'), installDir: join(root, 'app') })
  assert.equal(readSiteConnection(paths).url, '')
  const saved = writeSiteConnection(paths, ' https://abc.supabase.co/ ', ' sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x ')
  assert.equal(saved.ok, true)
  assert.equal(saved.connection.url, 'https://abc.supabase.co')
  const read = readSiteConnection(paths)
  assert.equal(read.url, 'https://abc.supabase.co')
  assert.equal(read.key, 'sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x')
  assert.equal(read.source, saved.connection.source)
  const text = readFileSync(saved.connection.source, 'utf8')
  assert.match(text, /\[site\]/)
  assert.match(text, /url=https:\/\/abc\.supabase\.co/)
})

test('الكتابة بترفض القيم الغلط وما بتكتبش حاجة', () => {
  const root = tempDir()
  const paths = siteConfigPaths({ dataRoot: join(root, 'data'), programData: join(root, 'pd'), installDir: join(root, 'app') })
  const badUrl = writeSiteConnection(paths, 'not a url', 'sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x')
  assert.equal(badUrl.ok, false)
  assert.match(badUrl.message, /الرابط/)
  const badKey = writeSiteConnection(paths, 'https://abc.supabase.co', 'nope')
  assert.equal(badKey.ok, false)
  assert.match(badKey.message, /المفتاح/)
  assert.equal(readSiteConnection(paths).url, '')
  assert.equal(existsSync(join(root, 'data', 'site.ini')), false)
})

test('ملف تاني في المسار التالي بيتقرا لو الأول مش موجود، والملف الخربان بيتخطى', () => {
  const root = tempDir()
  const programData = join(root, 'pd')
  const paths = siteConfigPaths({ dataRoot: join(root, 'data'), programData, installDir: join(root, 'app') })
  // ملف خربان في أول مسار (مفتاح ناقص) — لازم يتخطى ويكمّل
  mkdirSync(join(root, 'data'), { recursive: true })
  writeFileSync(join(root, 'data', 'site.ini'), '[site]\nurl=https://one.supabase.co\nkey=\n', 'utf8')
  mkdirSync(join(programData, 'EGSOFT'), { recursive: true })
  writeFileSync(join(programData, 'EGSOFT', 'site.ini'), '[site]\r\nurl=https://two.supabase.co\r\nkey=sb_publishable_8aHsd5DnAks7qAY-aLQfzw_GsNS0f2x\r\n', 'utf8')
  const read = readSiteConnection(paths)
  assert.equal(read.url, 'https://two.supabase.co')
})

test('الفحص: مشروع بيرد 200 = تمام، 401 = المفتاح مرفوض، عنوان غلط = مش قادر أوصل', async () => {
  const server = http.createServer((request, response) => {
    if (request.url !== '/auth/v1/settings') { response.writeHead(404); response.end('no'); return }
    const key = String(request.headers.apikey || '')
    if (key === 'good_key_1234567890') { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{}'); return }
    response.writeHead(401); response.end('{"message":"invalid api key"}')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const url = 'http://127.0.0.1:' + port
  try {
    const ok = await checkSiteProject(url, 'good_key_1234567890')
    assert.equal(ok.ok, true)
    const refused = await checkSiteProject(url, 'bad_key_1234567890')
    assert.equal(refused.ok, false)
    assert.match(refused.message, /المفتاح مرفوض/)
    const unreachable = await checkSiteProject('http://127.0.0.1:1', 'good_key_1234567890', 1500)
    assert.equal(unreachable.ok, false)
    assert.match(unreachable.message, /مش قادر أوصل/)
  } finally {
    server.close()
  }
})
