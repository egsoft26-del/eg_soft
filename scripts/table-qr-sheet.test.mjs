// أكواد QR للطاولات: الزر في «إدارة الصالات والطاولات» لازم يجيب الروابط من لوحة الموقع
// (زي دوال طلبات الطاولات)، مش من قاعدة الجهاز — الدالة دي مش موجودة محليًا أبدًا،
// وده اللي كان بيخلي الزر يضرب 404 من غير أي رسالة على الشاشة.
// التشغيل: npm run test:table-qr

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  },
  setTimeout,
  clearTimeout,
}

const { buildTableQrSheetHtml, fetchTableQrRows, QR_SHEET_PER_PAGE } = await import('../src/renderer/src/lib/tableQr.ts')
const { SYNC_DEFAULTS } = await import('../src/renderer/src/lib/branchSync.ts')

const saveConfig = () => store.set('egsoft.sync.config', JSON.stringify({ shopCode: 'EE0819800E', branchId: 'branch-1', ingestKey: 'key-1' }))
const forgetPrinted = () => store.delete('egsoft.tableqr.printed')

// اللوحة بترد بالطاولات اللي عايزينها، وكل طاولة ليها رابط بتوكن ثابت.
const siteAnswer = (tables) => async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, created: 0, tables }) })

test('لو الفرع مش مربوط بالموقع بنقول السبب ومش بنبعت أي طلب', async () => {
  store.clear()
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('must not be called') }
  const result = await fetchTableQrRows(['1', '2'])
  assert.equal(result.ok, false)
  assert.match(result.message, /مش مربوط/)
  assert.equal(called, false)
})

test('من غير طاولات بنقول مفيش أكواد بدل طلب فاضي', async () => {
  saveConfig()
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('must not be called') }
  const result = await fetchTableQrRows([' ', ''])
  assert.equal(result.ok, false)
  assert.match(result.message, /مفيش طاولات/)
  assert.equal(called, false)
})

test('الطلب بيروح للوحة الموقع مش لقاعدة الجهاز، وبيرجّع الروابط زي ما هي', async () => {
  saveConfig()
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        created: 1,
        tables: [
          { label: '1', url: 'https://site.example/t/aaa', active: true },
          { label: '2', url: 'https://site.example/t/bbb', active: false },
        ],
      }),
    }
  }
  const result = await fetchTableQrRows(['1', '2'])
  assert.equal(result.ok, true)
  assert.equal(result.created, 1)
  assert.equal(result.rows.length, 2)
  assert.equal(result.rows[1].active, false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, SYNC_DEFAULTS.url + '/rest/v1/rpc/sync_dining_tables')
  assert.deepEqual(calls[0].body.p_labels, ['1', '2'])
  assert.equal(calls[0].body.p_branch_id, 'branch-1')
  assert.equal(calls[0].body.p_ingest_key, 'key-1')
})

test('لو الدالة مش موجودة على الموقع الرسالة تقول كده بصراحة', async () => {
  saveConfig()
  globalThis.fetch = async () => ({
    ok: false,
    status: 404,
    text: async () => JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.sync_dining_tables' }),
  })
  const result = await fetchTableQrRows(['1'])
  assert.equal(result.ok, false)
  assert.match(result.message, /مش موجودة على لوحة الموقع/)
})

test('رد الموقع بالرفض بيتقال زي ما هو', async () => {
  saveConfig()
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: false, error: 'مفتاح الفرع غير صحيح' }) })
  const result = await fetchTableQrRows(['1'])
  assert.equal(result.ok, false)
  assert.equal(result.message, 'مفتاح الفرع غير صحيح')
})

test('طاولات 1..10 بتفضل بنفس الأكواد لما نضيف 10 كمان: مفيش أي تحذير تغيير', async () => {
  saveConfig(); forgetPrinted()
  const ten = Array.from({ length: 10 }, (_, i) => ({ label: String(i + 1), url: 'https://site.example/t/table-' + (i + 1), active: true }))
  globalThis.fetch = siteAnswer(ten)
  const first = await fetchTableQrRows(ten.map(row => row.label))
  assert.equal(first.ok, true)
  assert.deepEqual(first.changed, [])
  first.remember()

  const twenty = Array.from({ length: 20 }, (_, i) => ({ label: String(i + 1), url: 'https://site.example/t/table-' + (i + 1), active: true }))
  globalThis.fetch = siteAnswer(twenty)
  const second = await fetchTableQrRows(twenty.map(row => row.label))
  assert.equal(second.rows.length, 20)
  assert.deepEqual(second.changed, [])
  assert.deepEqual(second.missing, [])
  // نفس الروابط بالحرف للعشرة الأولانيين.
  for (const row of first.rows) {
    assert.equal(second.rows.find(next => next.label === row.label).url, row.url)
  }
})

test('لو الموقع رجّع كود مختلف لطاولة مطبوعة، التحذير بيسمي الطاولة', async () => {
  saveConfig(); forgetPrinted()
  globalThis.fetch = siteAnswer([{ label: '3', url: 'https://site.example/t/old', active: true }])
  const before = await fetchTableQrRows(['3'])
  before.remember()
  globalThis.fetch = siteAnswer([{ label: '3', url: 'https://site.example/t/new', active: true }])
  const after = await fetchTableQrRows(['3'])
  assert.deepEqual(after.changed, ['3'])
})

test('لو الطباعة اتلغت مفيش كود بيتسجل، فمفيش تحذير كدب بعدها', async () => {
  saveConfig(); forgetPrinted()
  globalThis.fetch = siteAnswer([{ label: '5', url: 'https://site.example/t/a', active: true }])
  await fetchTableQrRows(['5'])
  globalThis.fetch = siteAnswer([{ label: '5', url: 'https://site.example/t/b', active: true }])
  const second = await fetchTableQrRows(['5'])
  assert.deepEqual(second.changed, [])
})

test('الموقع لما ميرجعش كود لطاولة، أو يرجع طاولة مش في الفرع', async () => {
  saveConfig(); forgetPrinted()
  globalThis.fetch = siteAnswer([
    { label: '1', url: 'https://site.example/t/1', active: true },
    { label: '99', url: 'https://site.example/t/99', active: true },
  ])
  const result = await fetchTableQrRows(['1', '2'])
  assert.deepEqual(result.missing, ['2'])
  assert.deepEqual(result.unknown, ['99'])
  assert.deepEqual(result.rows.map(row => row.label), ['1'])
})

test('الورقة فيها اسم المطعم مرة واحدة، والأكواد المتقفلة ما بتتطبعش', () => {
  const rows = Array.from({ length: QR_SHEET_PER_PAGE + 1 }, (_, index) => ({ label: String(index + 1), url: 'https://site.example/t/' + index, active: true }))
  rows.push({ label: 'مقفولة', url: 'https://site.example/t/closed', active: false })
  const html = buildTableQrSheetHtml({ shopName: 'مطعم الأصيل', rows })
  assert.equal(html.split('مطعم الأصيل').length - 1, 1)
  assert.equal(html.split('class="sheet"').length - 1, 2)
  assert.equal(html.split('class="cell"').length - 1, QR_SHEET_PER_PAGE + 1)
  assert.equal(html.includes('مقفولة'), false)
  assert.match(html, /<svg[^>]*>/)
  assert.match(html, /repeat\(3,1fr\)/)
})
