// كلمة سر موقع المالك بتتظبط من الجهاز الرئيسي بس.
// الاختبار ده بيثبت إن الكتابة من جهاز فرعي بتترفض قبل ما أي طلب يخرج، وإن الرئيسي بيكتبها عادي.
// التشغيل: npm run test:owner-password

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ownerSitePasswordRefusal, setOwnerSitePassword, OWNER_SITE_PASSWORD_RPC } from '../src/main/ownerSitePassword.ts'

const mainDevice = { role: 'main', url: '', key: '', link: '', branchName: 'الفرع الرئيسي', currency: 'EGP', problem: '', source: 'test' }
const subDevice = { role: 'sub', url: 'http://192.168.1.20:8000', key: 'gateway-key', link: 'egsoft://connect?url=http://192.168.1.20:8000&key=gateway-key', branchName: '', currency: '', problem: '', source: 'test' }

const request = {
  endpoint: 'https://dashboard.example.co',
  key: 'sb_publishable_test',
  branchId: 'branch-1',
  ingestKey: 'ingest-1',
  password: 'Nakheel2026',
}

// بديل لنداء الشبكة: بيسجّل اللي اتبعت ويرد بالرد اللي الاختبار عايزه.
const recorder = (reply = { status: 200, body: '[{"branch_code":"BR-1234ABCD"}]' }) => {
  const calls = []
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, text: async () => reply.body }
    },
  }
}

test('a sub device cannot set the owner site password', async () => {
  const net = recorder()
  const result = await setOwnerSitePassword(request, subDevice, { fetch: net.fetch })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'sub-device')
  // ولا حتى طلب واحد خرج للنت.
  assert.equal(net.calls.length, 0)
})

test('the refusal is decided from the installer role only', () => {
  assert.match(ownerSitePasswordRefusal(subDevice), /الجهاز الرئيسي/)
  assert.equal(ownerSitePasswordRefusal(mainDevice), '')
  // نسخة بتشتغل من غير ملف مثبّت: بتتعامل كرئيسي زي باقي البرنامج.
  assert.equal(ownerSitePasswordRefusal(null), '')
})

test('the main device sets the password and gets the branch code back', async () => {
  const net = recorder()
  const result = await setOwnerSitePassword(request, mainDevice, { fetch: net.fetch })
  assert.equal(result.ok, true)
  assert.equal(result.branchCode, 'BR-1234ABCD')
  assert.equal(net.calls.length, 1)
  assert.equal(net.calls[0].url, request.endpoint + '/rest/v1/rpc/' + OWNER_SITE_PASSWORD_RPC)
  assert.deepEqual(JSON.parse(net.calls[0].init.body), { p_branch_id: 'branch-1', p_ingest_key: 'ingest-1', p_password: 'Nakheel2026' })
})

test('a rejection from the dashboard is reported and nothing is saved', async () => {
  const net = recorder({ status: 403, body: '{"message":"forbidden"}' })
  const result = await setOwnerSitePassword(request, mainDevice, { fetch: net.fetch })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'rejected')
  assert.equal(result.branchCode, undefined)
})

test('an incomplete request never reaches the network', async () => {
  const net = recorder()
  const result = await setOwnerSitePassword({ ...request, ingestKey: '' }, mainDevice, { fetch: net.fetch })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'incomplete')
  assert.equal(net.calls.length, 0)
})
