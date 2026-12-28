// تركيز النافذة: الحاجة اللي بتخلي الكتابة ترجع بعد أي صندوق من ويندوز، وكل نافذة بتفتح ماسكة الكتابة.
// التشغيل: npm run test:window-focus

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const { focusWindow, repairWindowFocus } = await import('../src/main/windowFocus.ts')

const fakeWindow = (overrides = {}) => {
  const calls = []
  const win = {
    calls,
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: () => calls.push('restore'),
    blur: () => calls.push('blur'),
    focus: () => calls.push('focus'),
    webContents: { focus: () => calls.push('web-contents-focus'), isDestroyed: () => false },
    ...overrides
  }
  return win
}

test('على ويندوز: إصلاح التركيز بيشيله ويرجّعه، وبعدها الصفحة هي اللي بتاخد الكتابة', () => {
  const win = fakeWindow()
  const steps = repairWindowFocus(win, 'win32')
  assert.deepEqual(win.calls, ['blur', 'focus', 'web-contents-focus'])
  assert.deepEqual(steps, ['blur', 'focus', 'web-contents-focus'])
})

test('على غير ويندوز: مفيش blur، بس تركيز عادي', () => {
  const win = fakeWindow()
  repairWindowFocus(win, 'linux')
  assert.deepEqual(win.calls, ['focus', 'web-contents-focus'])
})

test('نافذة مقفولة أو مصغّرة: مفيش كراش، والمصغّرة بترجع الأول', () => {
  assert.deepEqual(repairWindowFocus(null, 'win32'), [])
  const destroyed = fakeWindow({ isDestroyed: () => true })
  assert.deepEqual(repairWindowFocus(destroyed, 'win32'), [])
  assert.deepEqual(destroyed.calls, [])

  const minimized = fakeWindow({ isMinimized: () => true })
  repairWindowFocus(minimized, 'win32')
  assert.deepEqual(minimized.calls, ['blur', 'restore', 'focus', 'web-contents-focus'])
})

test('كل نافذة بتفتح بتمسك التركيز والكتابة', () => {
  const win = fakeWindow()
  focusWindow(win)
  assert.deepEqual(win.calls, ['focus', 'web-contents-focus'])
})

test('البرنامج بيطلب إصلاح التركيز، والنافذة بتاخده لما تفتح', () => {
  const main = read('src/main/index.ts')
  // الطلب من الواجهة
  assert.match(main, /ipcMain\.on\('egsoft:focus-fix'/)
  assert.match(main, /repairWindowFocus\(win\)/)
  // كل نافذة بتفتح: show وبعدها تركيز
  assert.match(main, /win\.show\(\)\s*\n(\s*\/\/[^\n]*\n)*\s*focusWindow\(win\)/)
  // بعد ما نافذة كود التثبيت تتقفل، التركيز بيرجع للشاشة الرئيسية
  assert.match(main, /installGate\.close\(\)\s*\n(\s*\/\/[^\n]*\n)*\s*focusWindow\(mainWindow\)/)
  // صناديق النظام اللي لسه موجودة (الحفظ والطباعة) بترجّع التركيز بعدها
  assert.match(main, /repairWindowFocus\(BrowserWindow\.fromWebContents\(event\.sender\)\)/)
  assert.match(main, /repairWindowFocus\(requester\)/)

  const preload = read('src/preload/index.ts')
  assert.match(preload, /focusFix: \(\): void => ipcRenderer\.send\('egsoft:focus-fix'\)/)

  const guard = read('src/renderer/src/lib/focusGuard.ts')
  assert.match(guard, /document\.hasFocus\(\)/)
  assert.match(guard, /bridge\(\)\.focusFix\?\.\(\)/)
  assert.match(read('src/renderer/src/main.tsx'), /startWindowFocusGuard\(\)/)
})
