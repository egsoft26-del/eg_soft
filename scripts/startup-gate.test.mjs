// شاشة التشغيل وكلمة سر المالك الأولى: مرة واحدة في التشغيل، ومش في نوافذ الشاشات خالص.
//
// اللي بنقفله هنا:
// - شاشة التشغيل بتتقفل على مستوى التشغيل كله، مش على مستوى النافذة (كانت كل نافذة بتعيد الخطوات).
// - نافذة شاشة (كاشير، مطبخ، عرض) بتفتح على طول: مفيش خطوات تشغيل ولا خانة باسورد.
// - أول ما المالك يبقى عنده باسورده هو، الباسورد المؤقت ما بيتعرضش تاني ولا بيتفضل في ذاكرة البرنامج.
// التشغيل: npm run test:startup-gate

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const { startupGateDone, finishStartupGate, resetStartupGate } = await import('../src/main/launchGate.ts')

test('شاشة التشغيل بتعلّم التشغيل كله، مش نافذة واحدة', () => {
  resetStartupGate()
  assert.equal(startupGateDone(), false)
  assert.equal(finishStartupGate(), true)
  assert.equal(startupGateDone(), true)
  // نداء تاني (نافذة تانية) ما بيرجّعهاش false.
  assert.equal(finishStartupGate(), true)
  resetStartupGate()
  assert.equal(startupGateDone(), false)
})

test('حالة التشغيل اللي بتتبعت للنوافذ فيها علامة شاشة التشغيل', () => {
  const backend = read('src/main/backend.ts')
  assert.match(backend, /const stateSnapshot = \(\): BackendState => \(\{ \.\.\.state, startupGateDone: startupGateDone\(\) \}\)/)
  assert.match(backend, /export const backendState = \(\) => stateSnapshot\(\)/)
  // البث بيبعت نفس الحالة، فكل نافذة بتعرف إن الشاشة خلصت من غير ما تسأل.
  assert.match(backend, /webContents\.send\('egsoft:backend-progress', snapshot\)/)
})

test('أول نافذة تخلص شاشة التشغيل بتشيل كلمة السر الأولى من الحالة', () => {
  const backend = read('src/main/backend.ts')
  const finish = backend.slice(backend.indexOf('export const finishLaunchStartup'))
  assert.ok(finish.length > 0, 'finishLaunchStartup مش موجود')
  assert.match(finish, /finishStartupGate\(\)/)
  assert.match(finish, /ownerPasswordOnScreen = ''/)
  assert.match(finish, /setState\(\{ ownerPassword: ''/)

  const main = read('src/main/index.ts')
  assert.match(main, /ipcMain\.handle\('egsoft:startup-gate-done'/)
  assert.match(main, /finishLaunchStartup\(\)/)
  assert.match(read('src/preload/index.ts'), /startupGateDone: \(\): Promise<\{ ok: boolean \}> => ipcRenderer\.invoke\('egsoft:startup-gate-done'\)/)
})

test('الباسورد المؤقت ما يتعرضش تاني بعد ما المالك يبقى عنده باسورده', () => {
  const backend = read('src/main/backend.ts')
  const reconcile = backend.slice(backend.indexOf('const reconcileOwnerPassword'), backend.indexOf('export const resetOwnerPasswordFromFile'))
  // القاعدة هي اللي بتقول إن المالك عنده باسوره: بنثبّت العلامة وما بنعرضش حاجة.
  assert.match(reconcile, /if \(check\.ownerHasOwnPassword\) \{[\s\S]*?markOwnerPasswordChanged\(\)[\s\S]*?return/)
  // بعد تغيير الباسورد بنسأل القاعدة من جديد، مش بنفضل على اللي في الذاكرة.
  assert.match(backend, /export const refreshOwnerPasswordState/)
  assert.match(read('src/main/index.ts'), /await refreshOwnerPasswordState\(\)/)
})

test('نافذة الشاشة ما بتعيدش خطوات التشغيل ولا بتسأل عن باسورد', () => {
  const app = read('src/renderer/src/App.tsx')
  // نافذة الشاشة معروفة من معامل الفتح.
  assert.match(app, /const openedAsScreen = \(\) => Boolean\(new URLSearchParams\(window\.location\.search\)\.get\('egsoftWindow'\)\)/)
  // شاشة التشغيل مربوطة بـ!screenWindow.
  assert.match(app, /if \(!screenWindow && backend && backend\.startupGateDone !== true/)
  // شاشة الدخول بتتستبدل بشاشة استنى الدخول في نوافذ الشاشات.
  assert.match(app, /return screenWindow\s*\? <ScreenAwaitingSignIn\/>\s*: <AuthPage/)
  // وطلب تغيير الباسورد الأول كمان.
  assert.match(app, /if \(!screenWindow && mustChangePassword\)/)
  // مفيش خانة باسورد في شاشة الانتظار.
  const waiting = app.slice(app.indexOf('function ScreenAwaitingSignIn'), app.indexOf('export default function App'))
  assert.ok(waiting.length > 0, 'ScreenAwaitingSignIn مش موجود')
  assert.doesNotMatch(waiting, /<input/)
  assert.match(waiting, /supabase\?\.auth\.getSession\(\)/)
})
