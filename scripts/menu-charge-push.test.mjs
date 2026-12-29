// الخدمة والضريبة اللي العميل بيشوفها على صفحة الطاولة بتيجي من المنيو اللي البرنامج
// بيرفعه للموقع: كل صنف بياخد نسبته وقت الرفع. يعني تغيير قواعد النسب لازم يعيد رفع
// المنيو، والتنصيب الجديد ما يبدأش بقاعدة خدمة 12% هو ما طلبهاش.
// التشغيل: npm run test:menu-charge-push

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const charges = read('../src/renderer/src/pages/MenuChargesPage.tsx')
const menuPage = read('../src/renderer/src/pages/MenuManagementPage.tsx')
const app = read('../src/renderer/src/App.tsx')
const seed = read('../resources/backend/sql/03-data-inserts.sql')

test('تغيير قاعدة النسبة بيعيد رفع المنيو للموقع', () => {
  assert.match(charges, /import \{ markMenuDirty \} from '\.\.\/lib\/menuPush'/)
  // الحفظ والحذف: الاتنين بيعلّموا المنيو إنه محتاج رفع تاني، عشان صفحة العميل تاخد النسب الجديدة.
  const saveBranch = charges.slice(charges.indexOf('if(resultError)setError(resultError)'))
  assert.match(saveBranch, /markMenuDirty\(\)/)
  const removeBranch = charges.slice(charges.indexOf('const remove=async'))
  assert.match(removeBranch, /markMenuDirty\(\)/)
})

test('رفع المنيو بيبدأ مع البرنامج نفسه، مش مع شاشة المنيو بس', () => {
  assert.match(app, /import \{ startMenuPush \} from '\.\/lib\/menuPush'/)
  // الرفع بيبدأ بعد الدخول: قبل كده مفيش جلسة تقرا المنيو أصلاً.
  assert.match(app, /if \(!session\) return\s*\n\s*const stop = startMenuPush\(\)/)
  assert.ok(!/startMenuPush\(\)/.test(menuPage), 'شاشة المنيو ما تبدأش رفع تاني، البرنامج هو اللي بيبدأه')
})

test('التنصيب الجديد ما بيبدأش بخدمة ولا ضريبة', () => {
  const billing = seed.match(/INSERT INTO "public"\."restaurant_billing_settings"[^;]+;/)
  assert.ok(billing, 'صف إعدادات الحساب لازم يكون موجود')
  assert.match(billing[0], /'11925e75-7099-45dc-a2a0-a8fca6bce86c', 'f', '0\.0000', 'f', '0\.0000'/)
  assert.ok(!/restaurant_charge_rules" \("id"/.test(seed), 'مفيش قواعد خدمة أو ضريبة بتتزرع في التنصيب الجديد')
  assert.ok(!/'service', 'all', NULL, NULL, 't', '12\.000'/.test(seed), 'قاعدة الخدمة 12% القديمة لازم تتشال')
})
