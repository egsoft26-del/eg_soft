// كود الفرع: مالوش خانة في المثبّت خالص. البرنامج بيولّده على الجهاز نفسه، وشاشة إعدادات الجهاز
// بتعرضه جاهز للقراءة بس، فالفرع الواحد ما يبقاش ليه كودين.
// التشغيل: npm run test:branch-code

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const nsh = read('../build/installer.nsh')
const page = read('../src/renderer/src/pages/DevicesSettingsPage.tsx')
const branchSync = read('../src/renderer/src/lib/branchSync.ts')

const functionBody = (source, name) => {
  const start = source.indexOf(`Function ${name}`)
  assert.notEqual(start, -1, `الدالة ${name} مش موجودة`)
  return source.slice(start, source.indexOf('FunctionEnd', start))
}

test('المثبّت ما بيسألش عن كود الفرع خالص', () => {
  // مفيش خانة ولا ليبل بكود الفرع على أي صفحة في المثبّت (التعليقات اللي بتشرح السبب مش خانة).
  assert.ok(!/NSD_Create(Label|Text)[^\n]*كود الفرع/.test(nsh), 'المثبّت ما ينفعش يكون فيه خانة لكود الفرع')
  assert.ok(!nsh.includes('EgsoftBranchCodeInput'), 'خانة كود الفرع القديمة لازم تتشال')
  assert.ok(!nsh.includes('EgsoftBranchCode'))
})

test('المثبّت بيسأل عن اسم الفرع بس، وما بيكتبش كود فرع في ملف التسطيب', () => {
  const devicePage = functionBody(nsh, 'EgsoftDevicePageCreate')
  assert.match(devicePage, /اسم الفرع \/ المكان/)
  assert.ok(!/branchCode=/.test(nsh), 'ملف installer-device.ini ما ينفعش فيه سطر branchCode')
  assert.ok(!/EgsoftBranchCode/.test(nsh))
})

test('الجهاز الفرعي ما بيسألش عن اسم المطعم ولا الفرع ولا العملة', () => {
  // الصفحة دي بتترسم للجهاز الرئيسي بس: الفرعي بيتخطاها قبل ما تترسم، لأنه بياخد الاسم
  // والعملة من الجهاز الرئيسي (اسم الفرع والعملة جوّه كود الاتصال، واسم المطعم من قاعدته).
  const devicePage = functionBody(nsh, 'EgsoftDevicePageCreate')
  const subGuard = devicePage.indexOf('$EgsoftRole == "sub"')
  const firstDraw = devicePage.indexOf('nsDialogs::Create')
  assert.notEqual(subGuard, -1, 'الصفحة لازم تعرف إن الجهاز فرعي')
  assert.ok(subGuard < firstDraw, 'الفرعي لازم يتخطى الصفحة قبل ما تترسم')
  assert.match(devicePage.slice(subGuard, firstDraw), /Abort/, 'الفرعي لازم يقفل الصفحة')
})

test('البرنامج بيولّد كود الفرع على شاشة إعدادات الجهاز', () => {
  // الشاشة بتتأكد من الهوية أول ما تفتح، وده اللي بيولّد الكود لو مفيش.
  assert.match(page, /useEffect\(\(\) => \{ void ensureBranchIdentity\(\)/)
  // والكود بيتعرض للقراءة بس، فاللي بيتعرض هو اللي الفرع هيتسجل بيه، ومفيش خانة كتابة ليه.
  assert.match(page, /<small>كود الفرع<\/small><b dir="ltr">\{sync\.branchCode\}<\/b>/, 'كود الفرع مش ظاهر في شاشة الأجهزة')
  assert.doesNotMatch(page, /<input[^>]*value=\{sync\.branchCode\}/, 'كود الفرع بقى ليه خانة كتابة')
})

test('المولّد في ملفه، والكود جاي من رقم الجهاز', () => {
  const generator = read('../src/renderer/src/lib/branchCode.ts')
  // الكود = BR- وجزء من رقم الجهاز نفسه: جهازين ما ياخدوش نفس الكود.
  assert.match(generator, /BR-/)
  assert.match(generator, /deviceId/)
  // الكود المحفوظ من تسطيب قديم بيفضل زي ما هو (الترقية ما تغيّرش كود فرع اتسجل على الموقع).
  assert.match(branchSync, /const branchCode = existing\?\.branchCode \|\| newBranchCode\(deviceId, machineId\)/)
})
