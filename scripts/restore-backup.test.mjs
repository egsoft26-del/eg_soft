// استرجاع النسخة الاحتياطية: الترتيب، والرجوع لنسخة الأمان لو الاستبدال فشل.
// node --experimental-strip-types --test scripts/restore-backup.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runRestore } from '../src/main/restoreBackup.ts'

const recorder = (overrides = {}) => {
  const steps = []
  const deps = {
    steps,
    safetyBackup: async () => { steps.push('safety'); return { ok: true, path: '/backups/safety.dump', message: '' } },
    stopBackend: async () => { steps.push('stop') },
    replaceDatabase: async () => { steps.push('replace'); return { ok: true, message: '' } },
    recover: async () => { steps.push('recover'); return { ok: true, message: '' } },
    startBackend: async () => { steps.push('start') },
    verify: async () => { steps.push('verify'); return { ok: true, message: '' } },
    log: () => {},
    ...overrides
  }
  return deps
}

test('the restore takes a safety copy, stops the database, replaces, starts and verifies in that order', async () => {
  const deps = recorder()
  const result = await runRestore('/backups/final-2026-12-29-7.dump', deps)
  assert.equal(result.ok, true)
  assert.deepEqual(deps.steps, ['safety', 'stop', 'replace', 'start', 'verify'])
})

test('nothing is touched when the safety copy fails', async () => {
  const deps = recorder({ safetyBackup: async () => { deps.steps.push('safety'); return { ok: false, path: '', message: 'القرص مليان' } } })
  const result = await runRestore('/backups/x.dump', deps)
  assert.equal(result.ok, false)
  assert.equal(result.step, 'safety')
  assert.deepEqual(deps.steps, ['safety'])
})

test('a failed replace brings the safety copy back', async () => {
  const deps = recorder({ replaceDatabase: async () => { deps.steps.push('replace'); return { ok: false, message: 'الملف تالف' } } })
  const result = await runRestore('/backups/x.dump', deps)
  assert.equal(result.ok, false)
  assert.equal(result.step, 'replace')
  assert.deepEqual(deps.steps, ['safety', 'stop', 'replace', 'recover'])
  assert.match(result.message, /رجعت زي ما كانت/)
})

test('a failed recovery says where the safety copy is', async () => {
  const deps = recorder({
    replaceDatabase: async () => { deps.steps.push('replace'); return { ok: false, message: 'الملف تالف' } },
    recover: async () => { deps.steps.push('recover'); return { ok: false, message: 'القاعدة مش بتفتح' } }
  })
  const result = await runRestore('/backups/x.dump', deps)
  assert.equal(result.ok, false)
  assert.equal(result.step, 'recover')
  assert.match(result.message, /safety\.dump/)
})

test('the database is started again when the replace worked but verification failed', async () => {
  const deps = recorder({ verify: async () => { deps.steps.push('verify'); return { ok: false, message: 'مفيش جداول' } } })
  const result = await runRestore('/backups/x.dump', deps)
  assert.equal(result.ok, false)
  assert.equal(result.step, 'verify')
  assert.deepEqual(deps.steps, ['safety', 'stop', 'replace', 'start', 'verify'])
})

test('a restore without a chosen file is refused', async () => {
  const deps = recorder()
  const result = await runRestore('', deps)
  assert.equal(result.ok, false)
  assert.equal(result.step, 'file')
  assert.deepEqual(deps.steps, [])
})
