// اختبارات جاهزية الخدمات المحلية: المنفذ مفتوح مش معناه إن الخدمة بترد، والمفتاح القديم
// بعد تنصيب جديد بيرجع 401. الاختبارات دي بتثبت السلوك اللي الشاشات بتعتمد عليه.
// التشغيل: npm run test:backend-ready

import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { listeningPidsOnPort, stopListenerOnPort, waitForHttpReady } from '../src/main/startup.ts'
import { isTransientDbError } from '../src/renderer/src/lib/dbErrors.ts'

// خدمة بترد 503 الأول (زي PostgREST وهو بيحمّل كاش السكيما) وبعدها 200.
const startFakeService = async ({ failures = 0 } = {}) => {
  let calls = 0
  const server = http.createServer((_req, res) => {
    calls++
    if (calls <= failures) {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"swagger":"2.0"}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    calls: () => calls,
    close: () => new Promise(resolve => server.close(resolve))
  }
}

test('readiness waits until the service answers 200, not just until the port opens', async () => {
  const service = await startFakeService({ failures: 3 })
  try {
    const result = await waitForHttpReady(service.url, { timeoutMs: 5000, intervalMs: 20 })
    assert.equal(result.ok, true)
    assert.equal(result.status, 200)
    assert.ok(service.calls() >= 4, 'the probe must keep asking until it gets 200')
  } finally { await service.close() }
})

test('readiness reports the last HTTP status instead of pretending the service is up', async () => {
  const service = await startFakeService({ failures: 999 })
  try {
    const result = await waitForHttpReady(service.url, { timeoutMs: 300, intervalMs: 50 })
    assert.equal(result.ok, false)
    assert.equal(result.status, 503)
    assert.match(result.message, /PGRST002|schema cache/i)
  } finally { await service.close() }
})

test('readiness gives up when the service never opens at all', async () => {
  const result = await waitForHttpReady('http://127.0.0.1:1/', { timeoutMs: 200, intervalMs: 50 })
  assert.equal(result.ok, false)
  assert.equal(result.status, 0)
})

test('the pid listening on a port is read from netstat so a service left by an earlier install can be stopped', () => {
  const output = [
    '',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    127.0.0.1:3001         0.0.0.0:0              LISTENING       8124',
    '  TCP    127.0.0.1:8000         0.0.0.0:0              LISTENING       9910',
    '  TCP    127.0.0.1:3001         127.0.0.1:51544        ESTABLISHED     8124',
    '  TCP    127.0.0.1:54329        0.0.0.0:0              LISTENING       4412',
    ''
  ].join('\r\n')
  assert.deepEqual(listeningPidsOnPort(output, 3001), ['8124'])
  assert.deepEqual(listeningPidsOnPort(output, 8000), ['9910'])
  assert.deepEqual(listeningPidsOnPort(output, 1234), [])
})

test('stopping the listener runs netstat then taskkill on that pid only', async () => {
  const calls = []
  const run = async (command, args) => {
    calls.push(command + ' ' + args.join(' '))
    if (command === 'netstat') {
      return { code: 0, output: '  TCP    127.0.0.1:3001   0.0.0.0:0   LISTENING   8124\r\n' }
    }
    return { code: 0, output: '' }
  }
  const result = await stopListenerOnPort(3001, run, 'win32')
  assert.deepEqual(result.pids, ['8124'])
  assert.equal(result.stopped, true)
  assert.deepEqual(calls, ['netstat -ano -p tcp', 'taskkill /PID 8124 /F'])
})

test('stopping is a no-op when nothing listens on the port', async () => {
  const calls = []
  const run = async (command, args) => { calls.push(command); return { code: 0, output: '' } }
  const result = await stopListenerOnPort(3001, run, 'win32')
  assert.equal(result.stopped, false)
  assert.deepEqual(calls, ['netstat'])
})

test('"service not ready yet" errors are transient, real data errors are not', () => {
  // خدمة الاتصال لسه بتقوم: الشاشة تعيد المحاولة لوحدها.
  assert.equal(isTransientDbError({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }), true)
  assert.equal(isTransientDbError({ code: '503', message: 'Service Unavailable' }), true)
  assert.equal(isTransientDbError({ message: 'Failed to fetch' }), true)
  assert.equal(isTransientDbError({ message: 'TypeError: fetch failed' }), true)
  // خطأ حقيقي في البيانات: مفيش فايدة من إعادة المحاولة.
  assert.equal(isTransientDbError({ code: '42501', message: 'permission denied for table dining_tables' }), false)
  assert.equal(isTransientDbError({ code: '23505', message: 'duplicate key value violates unique constraint' }), false)
  assert.equal(isTransientDbError(null), false)
})
