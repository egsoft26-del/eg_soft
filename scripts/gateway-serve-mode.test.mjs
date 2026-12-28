// البوابة لازم تفضل بترد على الأجهزة الفرعية في أي حالة نافذة: مصغّرة، ورا برنامج تاني،
// أو على سطح مكتب تاني. الاختبار ده بيقفل الحاجتين اللي بيعتمدوا عليهم:
// 1) البوابة بتشتغل كعملية مستقلة مالهاش علاقة بنافذة البرنامج (مش جوه عملية البرنامج).
// 2) عملية البرنامج نفسها مالهاش تبطيء ولا تعليق من ويندوز/كروم وهي في الخلفية.
// التشغيل: npm run test:gateway-serve-mode

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const main = read('src/main/index.ts')
const daemon = read('src/main/gateway-daemon.ts')

// القسم اللي بيبدأ عند اسم معين لحد أول تصدير بعده (بيشتغل مع const بيصدّر دالة).
const sectionOf = (source, name) => {
  const start = source.indexOf(name)
  assert.notEqual(start, -1, 'مش لاقي ' + name)
  const next = source.indexOf('\nexport ', start + name.length)
  return source.slice(start, next === -1 ? source.length : next)
}

// جسم دالة معينة من ملف مصدري: من أول تعريفها لحد آخر قوس في السطر اللي بيقفلها.
const bodyOf = (source, name) => {
  const start = source.indexOf(name)
  assert.notEqual(start, -1, 'مش لاقي ' + name)
  let depth = 0
  let opened = false
  for (let index = source.indexOf('{', start); index < source.length; index++) {
    const char = source[index]
    if (char === '{') { depth++; opened = true }
    if (char === '}') { depth--; if (opened && depth === 0) return source.slice(start, index + 1) }
  }
  throw new Error('مش لاقي آخر ' + name)
}

test('كروم مابيبطّئش البرنامج وهو في الخلفية: المؤقتات، الواجهة، والنوافذ المتغطية', () => {
  const switches = [
    'disable-background-timer-throttling',
    'disable-renderer-backgrounding',
    'disable-backgrounding-occluded-windows'
  ]
  for (const name of switches) {
    assert.ok(
      main.includes("app.commandLine.appendSwitch('" + name + "')"),
      'ناقص ' + name + ': من غيره كروم بيبطّئ الطلبات والنافذة مش قدام'
    )
  }
  // ويندوز بيعتبر النافذة المتغطية «مخفية» من حسابه هو، والحساب ده هو اللي بيوقف الشاشة
  // لما حد يفتح كروم فوقها.
  assert.match(main, /appendSwitch\('disable-features',[^\n]*CalculateNativeWinOcclusion/)
})

test('العملية نفسها محمية من التعليق: حارس powerSaveBlocker بيقوم مع البرنامج', () => {
  assert.match(main, /import \{[^}]*powerSaveBlocker[^}]*\} from 'electron'/)
  assert.match(main, /powerSaveBlocker\.start\('prevent-app-suspension'\)/)
  const ready = bodyOf(main, 'app.whenReady().then(async () => {')
  assert.ok(ready.includes('keepProcessRunning()'), 'الحارس مش بيتشغّل مع البرنامج')
})

test('البوابة بتشتغل كعملية مستقلة، والاحتياطي جوه البرنامج آخر حل بس', () => {
  const only = sectionOf(daemon, 'export const runGatewayOnlyMode')
  const standalone = only.indexOf('spawnGatewayDaemon()')
  const inProcess = only.indexOf('startGatewayInProcess()')
  assert.notEqual(standalone, -1, 'وضع «البوابة بس» لازم يشغّل العملية المستقلة')
  assert.notEqual(inProcess, -1, 'لازم يفضل احتياطي لو العملية المستقلة ماقامتش')
  assert.ok(standalone < inProcess, 'العملية المستقلة الأول، والاحتياطي بعدها')
})

test('العملية المستقلة مالهاش علاقة بالبرنامج: بتقرا موديولاتها وبتنطق سبب موتها', () => {
  assert.ok(daemon.includes("ELECTRON_RUN_AS_NODE: '1'"), 'العملية لازم تقوم كـNode مش كنسخة برنامج تانية')
  assert.ok(daemon.includes('NODE_PATH'), 'العملية محتاجة مسار الموديولات')
  assert.match(daemon, /child\.once\('exit'/, 'خروج العملية لازم يتسجّل')
  assert.match(daemon, /gateway log tail:/, 'لوج البوابة لازم يتسجّل مع الخروج عشان السبب يبان')
})

test('وضع «البوابة بس» بيقفل بعد ما العملية المستقلة تقوم، وبيفضل عايش لو بيخدم جوه العملية', () => {
  const ready = bodyOf(main, 'app.whenReady().then(async () => {')
  const runs = ready.indexOf('runGatewayOnlyMode()')
  assert.notEqual(runs, -1, 'وضع البوابة مش بيشغّل الخدمة')
  const branch = ready.slice(ready.lastIndexOf('if (gatewayOnly)', runs), runs + 400)
  assert.ok(branch.includes('app.quit()'), 'العملية كانت بتفضل عايشة من غير نافذة ولا شغل بعد كل تشغيل مهمة')
  assert.ok(branch.includes('gatewayProcessInfo().inProcess'), 'لو بتخدم جوه العملية ماينفعش تقفل')
})

test('الترقية بتحل أي بوابة قديمة: بصمة النسخة بتخلي اللي ماسك المنفذ يقوم من جديد', () => {
  const backend = read('src/main/backend.ts')
  assert.match(backend, /gateway-build\.txt/)
  assert.match(backend, /previousGatewayBuild !== gatewayBuild/)
  assert.match(backend, /GATEWAY_SERVING_REVISION/)
  // نفس المسار اللي بيوقف السامع القديم ويقوم بواحد جديد
  assert.match(backend, /gatewayScriptChanged/)
})

test('اختبار الاتصال بيقول البوابة شغالة إزاي: عملية مستقلة ولا جوه البرنامج', () => {
  const test = read('src/main/connectionTest.ts')
  assert.match(test, /gatewayProcessInfo/)
  assert.match(test, /'gateway process: '/)
})
