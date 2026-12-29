// إشعار النسخة الاحتياطية: بيظهر لحظة ما النسخة بتتعمل وقت إقفال اليوم، بيقول إنها
// اتعملت، وبيختفي لوحده. مفيش أي حاجة بتتحفظ على الجهاز، فمابيظهرش تاني لما البرنامج يفتح.
// التشغيل: npm run test:backup-notice

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import './harness/register-renderer-harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const { BACKUP_NOTICE_EVENT, BACKUP_NOTICE_HIDE_MS, BACKUP_NOTICE_OFF_HIDE_MS, backupNotice, publishBackupNotice, subscribeBackupNotice } =
  await import('../src/renderer/src/lib/backupNotice.ts')

test('النسخة اللي اتعملت بتطلع رسالة نجاح وبتختفي لوحدها', () => {
  const notice = backupNotice({ enabled: true, skipped: false, error: '' })
  assert.equal(notice.kind, 'ok')
  assert.equal(notice.hideAfterMs, BACKUP_NOTICE_HIDE_MS)
  assert.ok(notice.hideAfterMs > 0)
  assert.match(notice.text, /اتعملت نسخة احتياطية/)
})

test('نسخة اليوم اللي كانت موجودة بتقول إن مفيش نسخة جديدة اتاخدت', () => {
  const notice = backupNotice({ enabled: true, skipped: true, error: '' })
  assert.equal(notice.kind, 'exists')
  assert.ok(notice.hideAfterMs > 0)
  assert.match(notice.text, /كانت موجودة بالفعل/)
})

test('النسخة اللي ما اتعملتش بتفضل لحد ما الكاشير يقفلها، وبتقول السبب', () => {
  const notice = backupNotice({ enabled: true, skipped: false, error: 'النسخة ما كملتش.' })
  assert.equal(notice.kind, 'failed')
  assert.equal(notice.hideAfterMs, 0)
  assert.match(notice.text, /ما اتعملتش/)
  assert.match(notice.text, /النسخة ما كملتش/)
})

test('لو الشاشة مش على جهاز الكاشير الرئيسي بتقول كده وبتختفي', () => {
  for (const result of [{ enabled: false }, null, undefined]) {
    const notice = backupNotice(result)
    assert.equal(notice.kind, 'off')
    assert.equal(notice.hideAfterMs, BACKUP_NOTICE_OFF_HIDE_MS)
    assert.ok(notice.hideAfterMs > 0)
  }
})

test('لو الطلب نفسه فشل بتطلع رسالة فشل فيها السبب', () => {
  const notice = backupNotice(null, new Error('IPC down'))
  assert.equal(notice.kind, 'failed')
  assert.equal(notice.hideAfterMs, 0)
  assert.match(notice.text, /IPC down/)
})

test('الرسالة بتوصل للشاشة بالحدث، ومفيش حاجة بتتحفظ على الجهاز', () => {
  class FakeCustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail } }
  globalThis.CustomEvent = FakeCustomEvent
  const listeners = new Map()
  globalThis.window = {
    addEventListener: (name, fn) => { listeners.set(name, fn) },
    removeEventListener: (name) => { listeners.delete(name) },
    dispatchEvent: (event) => { const fn = listeners.get(event.type); if (fn) fn(event); return true }
  }
  const seen = []
  const unsubscribe = subscribeBackupNotice(notice => seen.push(notice))
  publishBackupNotice(backupNotice({ enabled: true }))
  assert.equal(seen.length, 1)
  assert.equal(seen[0].kind, 'ok')
  unsubscribe()
  publishBackupNotice(backupNotice({ enabled: true }))
  assert.equal(seen.length, 1)
  assert.equal(BACKUP_NOTICE_EVENT, 'egsoft:backup-notice')
})

test('مفيش حالة متخزنة في كود الإشعار ولا في الشاشة', () => {
  for (const file of ['src/renderer/src/lib/backupNotice.ts', 'src/renderer/src/components/BackupNotice.tsx']) {
    const source = readFileSync(join(root, file), 'utf8')
    assert.doesNotMatch(source, /localStorage|sessionStorage|backupQuitReport|ipcRenderer/, file)
  }
})
