// الاتصال بموقع المالك على الجهازين: الفرعي ما بيعملش أي طلب على الموقع ولا بيشغّل نبض الوصلة
// ولا رفع الفرع، والرئيسي بيعمل الاتنين زي ما هو.
// التشغيل: npm run test:device-network

import { test } from 'node:test'
import assert from 'node:assert/strict'
import './harness/register-renderer-harness.mjs'

const CONFIG_KEY = 'egsoft.sync.config'

const { probeLink, startLinkWatch } = await import('../src/renderer/src/lib/link.ts')
const { startBranchSync } = await import('../src/renderer/src/lib/branchSync.ts')

const linkedConfig = { shopCode: 'EE0819800E', branchId: 'branch-1', ingestKey: 'key-1', branchCode: 'BR-TEST0001' }

const makeStorage = (entries) => {
  const map = new Map(Object.entries(entries))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    key: index => [...map.keys()][index] ?? null,
    get length() { return map.size },
  }
}

const installBrowser = ({ role = 'main', installerFile = true, savedRole = '', config = null }) => {
  const timers = []
  const calls = []
  const noop = () => {}
  let nextId = 1
  const push = (fn) => { const id = nextId++; timers.push({ id, fn }); return id }
  globalThis.window = {
    localStorage: makeStorage({
      ...(config ? { [CONFIG_KEY]: JSON.stringify(config) } : {}),
      ...(savedRole ? { 'egsoft.device.role': savedRole } : {}),
    }),
    setTimeout: push,
    setInterval: push,
    clearTimeout: noop,
    clearInterval: noop,
    addEventListener: noop,
    removeEventListener: noop,
    egsoft: installerFile
      ? { installerDevice: { role, url: '', key: '', link: '', branchName: '', currency: '', problem: '', source: '' } }
      : undefined,
  }
  globalThis.document = { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop }
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { calls, pendingTimers: () => timers.length }
}

test('الفرعي: مفيش نبض وصلة ولا رفع فرع ولا أي طلب على الموقع', async () => {
  const env = installBrowser({ role: 'sub', config: linkedConfig })
  const stopWatch = startLinkWatch()
  const stopSync = startBranchSync()
  assert.equal(typeof stopWatch, 'function')
  assert.equal(typeof stopSync, 'function')
  assert.equal(env.pendingTimers(), 0, 'الفرعي شغّل مؤقت اتصال بالموقع')
  assert.equal(await probeLink(), 'unknown')
  assert.equal(env.calls.length, 0, 'الفرعي عمل طلب على الموقع')
  stopWatch()
  stopSync()
})

test('جهاز فرعي قديم من غير ملف مثبّت: الدور المحفوظ client بيمنع الاتصال', async () => {
  const env = installBrowser({ installerFile: false, savedRole: 'client', config: linkedConfig })
  const stopWatch = startLinkWatch()
  const stopSync = startBranchSync()
  assert.equal(env.pendingTimers(), 0)
  assert.equal(env.calls.length, 0)
  stopWatch()
  stopSync()
})

test('الرئيسي: نبض الوصلة شغال وبيضرب المشروع، والرفع متجدول', async () => {
  const env = installBrowser({ role: 'main', config: linkedConfig })
  const stopWatch = startLinkWatch()
  assert.ok(env.pendingTimers() > 0, 'الرئيسي ما جدولش نبض الوصلة')
  const stopSync = startBranchSync()
  assert.ok(env.pendingTimers() >= 2, 'الرئيسي ما جدولش رفع الفرع')
  assert.equal(await probeLink(), 'ok')
  assert.ok(env.calls.some(url => url.includes('/auth/v1/settings')), 'نبض الوصلة ما ضربش المشروع: ' + env.calls.join(', '))
  stopWatch()
  stopSync()
})
