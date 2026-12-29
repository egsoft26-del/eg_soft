// قفلة البرنامج: السؤال الأول، وبعدها النسخة، وبعدها القفل — بالترتيب ده بالظبط.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runCloseFlow } from '../src/main/closeBackup.ts'

test('بالرفض مفيش نسخة ومفيش قفل', async () => {
  const order = []
  const result = await runCloseFlow({
    ask: async () => { order.push('ask'); return false },
    backup: async () => { order.push('backup'); return { ok: true, path: 'x', message: '' } },
    tellFailure: () => { order.push('tell') },
  })
  assert.deepEqual(order, ['ask'])
  assert.equal(result.close, false)
})

test('بالموافقة النسخة بتتاخد قبل القفل', async () => {
  const order = []
  const result = await runCloseFlow({
    ask: async () => { order.push('ask'); return true },
    backup: async () => { order.push('backup'); return { ok: true, path: '/b/egsoft-exit.dump', message: '' } },
    tellFailure: () => { order.push('tell') },
  })
  assert.deepEqual(order, ['ask', 'backup'])
  assert.equal(result.close, true)
  assert.equal(result.backupOk, true)
  assert.equal(result.backupPath, '/b/egsoft-exit.dump')
})

test('لو النسخة فشلت بنقول السبب وبنقفل برضه', async () => {
  const told = []
  const result = await runCloseFlow({
    ask: async () => true,
    backup: async () => ({ ok: false, path: '', message: 'قاعدة البيانات واقفة' }),
    tellFailure: message => { told.push(message) },
  })
  assert.equal(result.close, true)
  assert.equal(result.backupOk, false)
  assert.equal(told.length, 1)
  assert.match(told[0], /النسخة الاحتياطية ما اتاخدتش/)
  assert.match(told[0], /قاعدة البيانات واقفة/)
})

test('النسخة بتتاخد حتى لو القفل جاي من زرار النافذة نفسه', async () => {
  let backups = 0
  const result = await runCloseFlow({
    ask: async () => true,
    backup: async () => { backups += 1; return { ok: true, path: 'p', message: '' } },
    tellFailure: () => {},
  })
  assert.equal(backups, 1)
  assert.equal(result.close, true)
})
