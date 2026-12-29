// شاشة المستخدمين كانت بتقول «تعذر الاتصال بخدمة المستخدمين» على أي خطأ، فاسم مستخدم
// متاخد كان بيبان مشكلة شبكة. الاختبار ده بيقفل تلات حاجات:
// 1) البوابة بتقول للمستخدم إن الاسم متاخد، بالعربي، بدل خطأ قاعدة بيانات انجليزي.
// 2) صف auth.users اللي مالوش بروفايل (زي «نادر» اللي كان بيتزرع مع بيانات العرض)
//    بيتستخدم بدل ما يمنع الاسم للأبد.
// 3) الشاشة بتقرا سبب الخدمة الحقيقي من رد الخطأ بدل ما تستبدله برسالة اتصال عامة.
// التشغيل: npm run test:user-admin

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const gateway = read('resources/backend/gateway/server.js')
const usersPage = read('src/renderer/src/pages/UsersPermissionsPage.tsx')

test('اسم المستخدم المتاخد بيرجع رسالة عربية مفهومة', () => {
  assert.match(gateway, /const USERNAME_TAKEN = 'اسم المستخدم ده مستخدم بالفعل/, 'مفيش رسالة عربية للاسم المتاخد')
  // الفحص قبل الإنشاء: الاسم اللي ليه بروفايل شغال ما بيوصلش لصف جديد خالص.
  assert.match(gateway, /existing && existing\.has_profile\) return sendJson\(res, 400, \{ error: USERNAME_TAKEN \}\)/)
})

test('خطأ قاعدة البيانات بتاع التكرار ما بيوصلش للشاشة زي ما هو', () => {
  assert.match(gateway, /const isDuplicateKeyError = \(error\) =>/, 'مفيش تحويل لخطأ التكرار')
  assert.match(gateway, /if \(isDuplicateKeyError\(error\)\) return sendJson\(res, 400, \{ error: USERNAME_TAKEN \}\)/)
  // نفس التحويل في التعديل كمان: تغيير الاسم لاسم متاخد.
  const updateCatch = gateway.slice(gateway.indexOf('user-admin update error'))
  assert.match(updateCatch, /isDuplicateKeyError\(error\)/, 'تعديل المستخدم لسه بيرجع خطأ قاعدة البيانات')
})

test('صف auth.users القديم من غير بروفايل بيتستخدم بدل ما يقفل الاسم', () => {
  assert.match(gateway, /async function existingAuthUser\(email\)/, 'مفيش فحص لصف auth.users القديم')
  assert.match(gateway, /exists \(select 1 from public\.app_users a where a\.id = u\.id\) as has_profile/)
  assert.match(gateway, /let newId = existing \? existing\.id : null/)
  assert.match(gateway, /update auth\.users set raw_user_meta_data = \$2::jsonb, updated_at = now\(\) where id = \$1/)
})

test('الشاشة بتعرض سبب الخدمة الحقيقي مش رسالة اتصال عامة', () => {
  assert.match(usersPage, /const invokeErrorMessage = useCallback/, 'الشاشة لسه بتبدّل كل خطأ برسالة الاتصال')
  assert.match(usersPage, /context\.clone\(\)\.json\(\)/, 'الشاشة مش بتقرا جسم رد الخطأ')
  assert.match(usersPage, /if \(invokeError\) throw new Error\(await invokeErrorMessage\(invokeError\)\)/)
})
