// طابور الطباعة: الورقة اللي الطابعة كانت مقفولة عليها بتتحفظ، وبتطبع مرة واحدة وبالترتيب
// أول ما الطابعة ترجع، وبيفضل محفوظ لو البرنامج اتقفل واتفتح.
// التشغيل: npm run test:print-queue

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { createPrintQueue } = await import('../src/main/printQueue.ts')

const sheet = (name, ip = '192.168.1.50') => ({
  html: '<p>' + name + '</p>',
  ipAddress: ip,
  port: 9100,
  paperWidth: 80,
  copies: 1,
})

const tempFile = () => join(mkdtempSync(join(tmpdir(), 'egsoft-print-')), 'print-queue.json')

// طابعة بنتحكم فيها: مقفولة (بترفض) أو شغالة (بتسجل الورقة اللي وصلتها).
const printer = () => {
  const state = { online: false, printed: [], failures: 0 }
  const send = async (args) => {
    if (!state.online) {
      state.failures += 1
      return { ok: false, message: 'الطابعة مش متاحة.' }
    }
    state.printed.push(args.html.replace(/<\/?p>/g, ''))
    return { ok: true, message: 'تم.' }
  }
  return { state, send }
}

test('a sheet that cannot reach the printer is kept and prints once when it returns', async () => {
  let clock = 1_000
  const { state, send } = printer()
  const queue = createPrintQueue({ filePath: tempFile(), send, now: () => clock })
  const result = await queue.enqueue({ key: 'receipt:1', label: 'فاتورة العميل', args: sheet('order-1') })
  assert.equal(result.ok, true)
  assert.equal(result.queued, true)
  assert.equal(state.printed.length, 0)
  assert.equal(queue.size(), 1)
  // لسه الطابعة مقفولة: المحاولة بترجع تفشل والورقة بتفضل محفوظة.
  clock += 60_000
  await queue.drain()
  assert.equal(queue.size(), 1)
  // الطابعة رجعت: الورقة بتطلع مرة واحدة، والطابور بيفضى.
  state.online = true
  clock += 60_000
  const after = await queue.drain()
  assert.equal(after.printed, 1)
  assert.deepEqual(state.printed, ['order-1'])
  assert.equal(queue.size(), 0)
  queue.close()
})

test('sheets waiting for the same printer print in the order they were made', async () => {
  let clock = 1_000
  const { state, send } = printer()
  const queue = createPrintQueue({ filePath: tempFile(), send, now: () => clock })
  await queue.enqueue({ key: 'items:1:a', label: 'أصناف', args: sheet('first') })
  clock += 1
  await queue.enqueue({ key: 'items:2:a', label: 'أصناف', args: sheet('second') })
  clock += 1
  await queue.enqueue({ key: 'items:3:a', label: 'أصناف', args: sheet('third') })
  assert.equal(queue.size(), 3)
  state.online = true
  clock += 120_000
  await queue.drain()
  assert.deepEqual(state.printed, ['first', 'second', 'third'])
  assert.equal(queue.size(), 0)
  queue.close()
})

test('the same sheet is not queued twice', async () => {
  let clock = 1_000
  const { state, send } = printer()
  const queue = createPrintQueue({ filePath: tempFile(), send, now: () => clock })
  await queue.enqueue({ key: 'receipt:9', label: 'فاتورة العميل', args: sheet('order-9') })
  const again = await queue.enqueue({ key: 'receipt:9', label: 'فاتورة العميل', args: sheet('order-9') })
  assert.equal(again.ok, true)
  assert.equal(again.duplicate, true)
  assert.equal(queue.size(), 1)
  state.online = true
  clock += 60_000
  await queue.drain()
  assert.deepEqual(state.printed, ['order-9'])
  queue.close()
})

test('the queue survives a restart', async () => {
  const filePath = tempFile()
  let clock = 1_000
  const offline = printer()
  const first = createPrintQueue({ filePath, send: offline.send, now: () => clock })
  await first.enqueue({ key: 'receipt:5', label: 'فاتورة العميل', args: sheet('before-restart') })
  first.close()
  // الملف على القرص فيه الورقة كاملة، مش مفتاح بس.
  const saved = JSON.parse(readFileSync(filePath, 'utf8'))
  assert.equal(saved.jobs.length, 1)
  assert.equal(saved.jobs[0].args.html, '<p>before-restart</p>')

  const online = printer()
  online.state.online = true
  const second = createPrintQueue({ filePath, send: online.send, now: () => clock })
  second.start()
  await second.drain()
  assert.deepEqual(online.state.printed, ['before-restart'])
  assert.equal(second.size(), 0)
  second.close()
})

test('a dead printer does not hold up a printer that works', async () => {
  let clock = 1_000
  const dead = printer()
  const alive = printer()
  alive.state.online = true
  const send = (args) => (args.ipAddress === '192.168.1.50' ? dead.send(args) : alive.send(args))
  const queue = createPrintQueue({ filePath: tempFile(), send, now: () => clock })
  await queue.enqueue({ key: 'receipt:1', label: 'فاتورة', args: sheet('hall', '192.168.1.50') })
  await queue.enqueue({ key: 'items:1:b', label: 'أصناف', args: sheet('kitchen', '192.168.1.60') })
  assert.equal(queue.size(), 1)
  assert.deepEqual(alive.state.printed, ['kitchen'])
  // والورقة بتاعة الطابعة المقفولة لسه في الطابور، مش ضايعة.
  assert.equal(queue.list()[0].endpoint, '192.168.1.50:9100')
  queue.close()
})

test('a sheet that printed from the queue is announced once', async () => {
  let clock = 1_000
  const { state, send } = printer()
  const recovered = []
  const queue = createPrintQueue({ filePath: tempFile(), send, now: () => clock, onRecovered: (count) => recovered.push(count) })
  await queue.enqueue({ key: 'receipt:1', label: 'فاتورة', args: sheet('one') })
  await queue.enqueue({ key: 'receipt:2', label: 'فاتورة', args: sheet('two') })
  state.online = true
  clock += 60_000
  await queue.drain()
  assert.deepEqual(recovered, [2])
  clock += 60_000
  await queue.drain()
  assert.deepEqual(recovered, [2])
  queue.close()
})
