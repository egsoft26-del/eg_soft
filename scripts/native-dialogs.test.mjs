// الخانات اللي مش بتاخد كتابة: السبب واللي بيمنعه يرجع.
//
// المشكلة على ويندوز: بعد أي صندوق من النظام (alert / confirm) النافذة بتفضل شغالة بس مش
// ماسكة التركيز، فالخانة بتفتح وبتوريك المؤشر ومفيش حرف بيتكتب — في البرنامج كله، لحد ما
// النافذة تفقد التركيز وترجّعه أو أدوات المطور تتفتح. فالحل حاجتين:
// 1) مفيش أي صندوق من النظام في الواجهة: الرسالة والتأكيد بقوا عنصر في الشاشة (lib/dialogs.ts).
// 2) التركيز بيترجع بالنافذة نفسها (blur + focus) لو حصل أي صندوق من بره، وكل نافذة بتفتح
//    بتمسك التركيز والكتابة.
// التشغيل: npm run test:native-dialogs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const walk = (dir) => readdirSync(dir).flatMap(name => {
  const full = join(dir, name)
  return statSync(full).isDirectory() ? walk(full) : [full]
})

const rendererFiles = () => walk(join(root, 'src/renderer/src'))
  .filter(file => /\.(ts|tsx)$/.test(file))

test('مفيش أي صندوق رسالة من النظام في الواجهة', () => {
  const offenders = []
  for (const file of rendererFiles()) {
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n')
    lines.forEach((line, index) => {
      // تعليق أو ذكر في شرح مش نداء فعلي
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
      if (/\b(window\.)?(alert|confirm|prompt)\s*\(/.test(line)) offenders.push(file.replace(root + '/', '') + ':' + (index + 1) + ' ' + line.trim())
    })
  }
  assert.deepEqual(offenders, [], 'فيه نداء لصندوق من النظام، وهو اللي بيكسر الكتابة على ويندوز:\n' + offenders.join('\n'))
})

test('شاشة الرسالة والتأكيد مركّبة في البرنامج، والرسالة بتتحل لما المستخدم يقفلها', async () => {
  const main = read('src/renderer/src/main.tsx')
  assert.match(main, /<AppDialogHost \/>/)
  assert.match(main, /startWindowFocusGuard\(\)/)

  const { showMessage, askConfirm, currentDialog, settleDialog, subscribeDialogs, resetDialogs } = await import('../src/renderer/src/lib/dialogs.ts')
  resetDialogs()

  const seen = []
  const stop = subscribeDialogs(request => seen.push(request ? request.kind : null))

  let messageDone = false
  const message = showMessage('تم حفظ الطلب بنجاح').then(() => { messageDone = true })
  assert.equal(currentDialog().kind, 'message')
  assert.equal(currentDialog().message, 'تم حفظ الطلب بنجاح')
  assert.equal(messageDone, false, 'الرسالة ما بتقفلش لوحدها')
  settleDialog(true)
  await message
  assert.equal(messageDone, true)
  assert.equal(currentDialog(), null)

  // التأكيد بيرجع قرار المستخدم نفسه: «إلغاء» = false.
  const refused = askConfirm('حذف الصنف؟')
  assert.equal(currentDialog().kind, 'confirm')
  assert.equal(currentDialog().cancelLabel, 'إلغاء')
  settleDialog(false)
  assert.equal(await refused, false)

  const accepted = askConfirm('تأكيد إقفال اليوم؟')
  settleDialog(true)
  assert.equal(await accepted, true)

  // رسالتين ورا بعض: التانية بتستنى دورها، وما بتغطيش على الأولى.
  const first = showMessage('الأولى')
  const second = askConfirm('التانية')
  assert.equal(currentDialog().message, 'الأولى')
  settleDialog(true)
  await first
  assert.equal(currentDialog().message, 'التانية')
  settleDialog(true)
  assert.equal(await second, true)
  assert.equal(currentDialog(), null)

  stop()
  assert.ok(seen.length >= 4)
  resetDialogs()
})

test('الشاشات اللي بتسأل قبل الحذف أو الإقفال بتستعمل التأكيد بتاع البرنامج', () => {
  const pages = ['DailyRevenuePage', 'DiningManagementPage', 'EmployeesManagementPage', 'InventoryManagementPage', 'KdsManagementPage', 'MenuChargesPage', 'MenuManagementPage', 'MenuMaterialsPage', 'MenuRecipesPage', 'PreparedItemsPanel', 'PrinterManagementPage']
  for (const page of pages) {
    const text = read('src/renderer/src/pages/' + page + '.tsx')
    assert.match(text, /from '\.\.\/lib\/dialogs'/, page + ' لسه بيسأل بصندوق من النظام')
    assert.match(text, /await askConfirm\(/, page + ' مش بيستعمل تأكيد البرنامج')
  }
  // رسالة نجاح الحفظ في شاشة الطلب بقت جوه الشاشة كمان.
  assert.match(read('src/renderer/src/pages/NewOrderPage.tsx'), /await showMessage\(/)
})
