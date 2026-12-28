// كود الفرع في المثبّت: بيتولد أول ما صفحة بيانات المطعم والفرع تفتح، وبيتعرض في خانة للقراءة بس،
// واللي بيتعرض هو نفسه اللي بيتحفظ في installer-device.ini. الاختبار ده بيقفل التلاتة على نص المثبّت
// نفسه، لأن السلوك ده كله جوه build/installer.nsh ومفيش حاجة تانية بتشغّله.
// التشغيل: npm run test:branch-code

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const nsh = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')

const functionBody = (name) => {
  const start = nsh.indexOf(`Function ${name}`)
  assert.notEqual(start, -1, `الدالة ${name} مش موجودة في المثبّت`)
  const end = nsh.indexOf('FunctionEnd', start)
  return nsh.slice(start, end)
}

test('الصفحة بتولّد كود الفرع لو مفيش كود محفوظ من تسطيب قديم', () => {
  const page = functionBody('EgsoftDevicePageCreate')
  // القراءة من ملف التسطيب القديم، وبعدها التوليد لو الخانة فاضية.
  const readAt = page.indexOf('"branchCode"')
  const generateAt = page.indexOf('Call EgsoftBranchCodeGenerate')
  assert.ok(readAt !== -1, 'الصفحة لازم تقرا كود الفرع المحفوظ')
  assert.ok(generateAt > readAt, 'التوليد لازم يجي بعد قراءة الكود المحفوظ')
  // التوليد جوّه شرط «مفيش كود»، عشان الترقية ما تغيّرش كود فرع اتسجل على الموقع.
  const before = page.slice(Math.max(0, generateAt - 200), generateAt)
  assert.match(before, /\$\{If\} \$EgsoftBranchCode == ""/, 'التوليد لازم يبقى على الشرط إن الكود فاضي')
})

test('الخانة بتفتح بالكود اللي اتولد وبتتعرض للقراءة بس', () => {
  const page = functionBody('EgsoftDevicePageCreate')
  const createAt = page.indexOf('${NSD_CreateText} 52% 72u 48% 12u "$EgsoftBranchCode"')
  assert.notEqual(createAt, -1, 'خانة كود الفرع لازم تتعرض بالكود المحسوب')
  const lockAt = page.indexOf('SendMessage $EgsoftBranchCodeInput ${EGSOFT_EM_SETREADONLY} 1 0')
  assert.ok(lockAt > createAt, 'الخانة لازم تتقفل للقراءة بعد ما تتعرض')
})

test('الكود اللي بيتحفظ في الملف هو اللي اتولد في الصفحة', () => {
  const leave = functionBody('EgsoftDevicePageLeave')
  assert.match(leave, /\$\{NSD_GetText\} \$EgsoftBranchCodeInput \$EgsoftBranchCode/)
  assert.match(nsh, /FileWriteUTF16LE \$0 "branchCode=\$EgsoftBranchCode/)
  // ومفيش رسالة بتطلب من المستخدم يكتب الكود بإيده تاني.
  assert.ok(!leave.includes('اكتب كود الفرع'), 'مفيش رسالة بتطلب كتابة الكود بإيد')
})

test('المولّد بيكتب الشكل القديم BR-XXXXXXXX', () => {
  const generate = functionBody('EgsoftBranchCodeGenerate')
  assert.match(generate, /StrCpy \$EgsoftBranchCode "BR-\$EgsoftHexOut"/)
  // 8 خانات: أربع بايت = 8 حروف hex.
  assert.match(generate, /StrLen \$1 \$EgsoftHexOut/)
  assert.match(generate, /\$\{If\} \$1 == 8/)
})
