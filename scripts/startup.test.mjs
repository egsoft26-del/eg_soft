// اختبارات تشغيل قاعدة البيانات: بتشغّل سيرفر TCP حقيقي على المنفذ بدل ما تحاكي الشبكة،
// عشان الحالة اللي فشلت عند الكاشير (منفذ مفتوح قبل ما السيرفر يبقى جاهز) تتكرر زي ما هي.
// التشغيل: npm run test:startup

import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bringUpDatabase,
  classifyPortOwner,
  clearStalePidFile,
  inspectPidFile,
  runWithRetries,
  waitUntil,
  StartupError
} from '../src/main/startup.ts'

// سيرفر بيقبل اتصال TCP على طول، وبيرفض أي جلسة لحد ما يبقى جاهز: نفس اللي بوستجريس بيعمله
// وقت ما بيقوم (المنفذ مفتوح والسيرفر بيرد «النظام بيقوم»).
const startFakeDatabase = async ({ port = 0, readyAfterMs = 0, accepts = true } = {}) => {
  const readyAt = Date.now() + readyAfterMs
  let connections = 0
  const server = net.createServer(socket => {
    socket.on('error', () => {})
    socket.once('data', () => {
      connections++
      socket.end(Date.now() >= readyAt && accepts ? 'R' : 'E')
    })
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  return {
    server,
    port: server.address().port,
    connections: () => connections,
    close: () => new Promise(resolve => server.close(resolve))
  }
}

const isListening = (port) => new Promise(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port })
  const done = (value) => { socket.removeAllListeners(); socket.destroy(); resolve(value) }
  socket.setTimeout(800)
  socket.once('connect', () => done(true))
  socket.once('timeout', () => done(false))
  socket.once('error', () => done(false))
})

// فحص الجاهزية زي pg_isready: اتصال حقيقي ورد السيرفر هو اللي بيحدد، مش فتح المنفذ.
const readyProbe = (port) => new Promise(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port })
  socket.setTimeout(1200)
  socket.once('connect', () => socket.write('startup packet'))
  socket.once('data', chunk => { socket.destroy(); resolve(chunk.toString() === 'R') })
  socket.once('timeout', () => { socket.destroy(); resolve(false) })
  socket.once('error', () => { socket.destroy(); resolve(false) })
})

const baseDeps = (port) => ({
  dataDir: 'C:\\ProgramData\\EGSOFT\\backend\\pgdata',
  isListening: () => isListening(port),
  readServerDataDir: async () => null,
  stopPreviousInstall: async () => { throw new Error('no earlier install should be stopped here') },
  clearStalePidFile: () => {},
  startDaemon: () => {},
  isDaemonRunning: () => true,
  isReady: () => readyProbe(port),
  waitForPortClosed: async () => true,
  log: () => {}
})

test('a database that needs 25 seconds to accept connections still starts with no one pressing retry', async () => {
  const fake = await startFakeDatabase({ readyAfterMs: 25000 })
  let startedAt = Date.now()
  const result = await bringUpDatabase({
    ...baseDeps(fake.port),
    readyTimeoutMs: 45000,
    intervalMs: 500
  })
  const elapsedMs = Date.now() - startedAt
  assert.equal(result.startedDaemon, false, 'the port was already open, so nothing new is spawned')
  assert.equal(result.stoppedPreviousInstall, false)
  assert.ok(result.waitedMs >= 24000, 'it really waited for the database, waited ' + result.waitedMs + 'ms')
  assert.ok(elapsedMs >= 24000 && elapsedMs < 45000, 'came up by itself inside the window, took ' + elapsedMs + 'ms')
  // كذا محاولة ورا بعض، مش محاولة واحدة: ده الفرق بين «المنفذ مفتوح» و«جاهز».
  assert.ok(fake.connections() > 20, 'probed the database repeatedly, got ' + fake.connections() + ' probes')
  await fake.close()
})

test('a database left running by an earlier install is stopped, then ours comes up on the same port', async () => {
  const earlier = await startFakeDatabase({ accepts: true })
  const port = earlier.port
  const steps = []
  let stoppedDir = ''
  let replacement = null

  const result = await bringUpDatabase({
    dataDir: 'D:\\EGSOFT-data\\backend\\pgdata',
    isListening: () => isListening(port),
    // القاعدة القديمة بترد على الاستعلامات وبتقول مكان بياناتها في مجلد التثبيت القديم.
    readServerDataDir: async () => 'C:\\ProgramData\\EGSOFT\\backend\\pgdata',
    stopPreviousInstall: async (dir) => {
      stoppedDir = dir
      steps.push('stop ' + dir)
      await earlier.close()
    },
    clearStalePidFile: () => { steps.push('clear stale pid file') },
    startDaemon: async () => {
      steps.push('start ours')
      replacement = await startFakeDatabase({ port, readyAfterMs: 3000 })
    },
    isDaemonRunning: () => Boolean(replacement),
    isReady: () => readyProbe(port),
    waitForPortClosed: async () => !await isListening(port),
    log: () => {},
    readyTimeoutMs: 20000,
    intervalMs: 300
  })

  assert.equal(stoppedDir, 'C:\\ProgramData\\EGSOFT\\backend\\pgdata')
  assert.equal(result.stoppedPreviousInstall, true)
  assert.equal(result.startedDaemon, true)
  assert.ok(result.waitedMs >= 2000, 'waited for the replacement to accept connections')
  assert.deepEqual(steps, ['stop C:\\ProgramData\\EGSOFT\\backend\\pgdata', 'clear stale pid file', 'start ours'])
  await replacement.close()
})

test('a database process we started that never answers is stopped before the next attempt', async () => {
  const stuck = await startFakeDatabase({ accepts: false })
  let stopped = 0
  await assert.rejects(
    () => bringUpDatabase({
      ...baseDeps(stuck.port),
      isDaemonRunning: () => true,
      stopDaemon: () => { stopped++ },
      readyTimeoutMs: 1200,
      intervalMs: 200
    }),
    (error) => {
      assert.equal(error.code, 'not-ready')
      assert.equal(error.retryable, true, 'the next attempt should be allowed to start it again')
      return true
    }
  )
  assert.equal(stopped, 1, 'the process that never answered was stopped once')
  await stuck.close()
})

const freePort = async () => {
  const probe = net.createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  return port
}

test('a database process that dies straight away fails fast instead of waiting the whole window', async () => {
  const port = await freePort()
  let running = false
  const startedAt = Date.now()
  await assert.rejects(
    () => bringUpDatabase({
      ...baseDeps(port),
      startDaemon: () => { running = true; setTimeout(() => { running = false }, 60) },
      isDaemonRunning: () => running,
      abortWait: () => !running,
      readyTimeoutMs: 20000,
      intervalMs: 200
    }),
    (error) => {
      assert.equal(error.code, 'not-ready')
      return true
    }
  )
  assert.ok(Date.now() - startedAt < 4000, 'gave up in ' + (Date.now() - startedAt) + 'ms instead of waiting 20s')
})

test('a database that belongs to another program is never stopped and is reported as port in use', async () => {
  const foreign = await startFakeDatabase({ accepts: true })
  let stopped = false
  await assert.rejects(
    () => bringUpDatabase({
      ...baseDeps(foreign.port),
      readServerDataDir: async () => 'C:\\Program Files\\PostgreSQL\\17\\data',
      stopPreviousInstall: async () => { stopped = true },
      readyTimeoutMs: 3000,
      intervalMs: 200
    }),
    (error) => {
      assert.ok(error instanceof StartupError)
      assert.equal(error.code, 'port-in-use')
      assert.equal(error.retryable, false, 'retrying will not free someone else\'s port')
      return true
    }
  )
  assert.equal(stopped, false, 'another program\'s database must not be shut down')
  await foreign.close()
})

test('the port owner is read from the server itself, not assumed', () => {
  const ours = 'C:\\ProgramData\\EGSOFT\\backend\\pgdata'
  assert.deepEqual(classifyPortOwner({ listening: false, dataDir: null }, { dataDir: ours }), { kind: 'free' })
  assert.equal(classifyPortOwner({ listening: true, dataDir: null }, { dataDir: ours }).kind, 'unknown')
  // نفس المسار بشرطات مختلفة وحروف كابيتال: لسه بتاعتنا.
  assert.equal(classifyPortOwner({ listening: true, dataDir: 'c:/programdata/egsoft/backend/pgdata/' }, { dataDir: ours }).kind, 'ours')
  assert.equal(classifyPortOwner({ listening: true, dataDir: 'C:\\EGSOFT-data\\backend\\pgdata' }, { dataDir: ours }).kind, 'previous-install')
  assert.equal(classifyPortOwner({ listening: true, dataDir: 'C:\\Program Files\\PostgreSQL\\17\\data' }, { dataDir: ours }).kind, 'other-program')
})

test('a stale postmaster.pid is removed and the data folder is left alone', () => {
  const root = mkdtempSync(join(tmpdir(), 'egsoft-pgdata-'))
  const dataDir = join(root, 'pgdata')
  mkdirSync(join(dataDir, 'base'), { recursive: true })
  writeFileSync(join(dataDir, 'PG_VERSION'), '17\n')
  writeFileSync(join(dataDir, 'base', '1'), 'data')
  const pidFile = join(dataDir, 'postmaster.pid')

  // العملية اللي كتبت الملف مش موجودة (رقم مش مستخدم).
  writeFileSync(pidFile, ['999999', dataDir, '1700000000', '54329', '', '127.0.0.1', '', 'ready'].join('\n'))
  const logLines = []
  const cleared = clearStalePidFile({
    dataDir,
    isAlive: () => false,
    isPostgresProcess: () => false,
    log: line => logLines.push(line)
  })
  assert.equal(cleared, true)
  assert.equal(existsSync(pidFile), false)
  assert.equal(readFileSync(join(dataDir, 'PG_VERSION'), 'utf8').trim(), '17')
  assert.equal(readFileSync(join(dataDir, 'base', '1'), 'utf8'), 'data')
  assert.match(logLines.join('\n'), /removing a stale postmaster\.pid/)

  // رقم العملية بقى بتاع برنامج تاني بعد إعادة الاستخدام: الملف قديم برضه.
  writeFileSync(pidFile, ['4242', dataDir, '1700000000', '54329', '', '127.0.0.1', '', 'ready'].join('\n'))
  assert.equal(inspectPidFile(readFileSync(pidFile, 'utf8'), { dataDir, isAlive: () => true, isPostgresProcess: () => false }).state, 'stale')

  // بوستجريس حقيقي شغال على نفس المجلد: الملف بيتساب زي ما هو.
  writeFileSync(pidFile, ['4242', dataDir, '1700000000', '54329', '', '127.0.0.1', '', 'ready'].join('\n'))
  const kept = clearStalePidFile({ dataDir, isAlive: () => true, isPostgresProcess: () => true, log: () => {} })
  assert.equal(kept, false)
  assert.equal(existsSync(pidFile), true, 'a running database keeps its lock file')
  rmSync(root, { recursive: true, force: true })
})

test('retries back off and stop after five attempts, and never retry a fatal step', async () => {
  const waits = []
  let calls = 0
  await assert.rejects(
    () => runWithRetries({
      task: async () => { calls++; throw new StartupError('تشغيل قاعدة البيانات', 'still starting') },
      sleep: async (ms) => { waits.push(ms) }
    }),
    /still starting/
  )
  assert.equal(calls, 5, 'five attempts before the failure screen')
  assert.deepEqual(waits, [2000, 4000, 8000, 15000])

  let fatalCalls = 0
  await assert.rejects(
    () => runWithRetries({
      task: async () => { fatalCalls++; throw new StartupError('تجهيز قاعدة البيانات', 'migration failed', { retryable: false }) },
      isRetryable: error => !(error instanceof StartupError) || error.retryable,
      sleep: async () => {}
    }),
    /migration failed/
  )
  assert.equal(fatalCalls, 1, 'a broken migration is not retried')
})

test('the first attempt can succeed straight away and the deadline is respected', async () => {
  let calls = 0
  const value = await runWithRetries({ task: async () => { calls++; return 'up' } })
  assert.equal(value, 'up')
  assert.equal(calls, 1)

  // الساعة بتتقدم مع الانتظار: من غير كده السقف الزمني مش بيتقاس في الاختبار.
  let clock = 0
  const waits = []
  let failed = 0
  await assert.rejects(
    () => runWithRetries({
      task: async () => { failed++; throw new Error('nope') },
      deadlineMs: 5000,
      now: () => clock,
      sleep: async (ms) => { waits.push(ms); clock += ms }
    })
  )
  assert.ok(waits.reduce((sum, ms) => sum + ms, 0) <= 5000, 'total waiting stayed inside the deadline')
  assert.deepEqual(waits, [2000, 3000], 'the deadline cut the last waits short')
  assert.equal(failed, 5)

  assert.equal(await waitUntil(async () => true, { timeoutMs: 1000 }), true)
  assert.equal(await waitUntil(async () => false, { timeoutMs: 300, intervalMs: 100 }), false)
})
