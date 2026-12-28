// تسجيل أول مطعم على الموقع: الاختبار ده بيثبت إن الطلب اللي بيتبعت للموقع بالشكل اللي
// الموقع مستنيه، وإن رد الموقع بيتحوّل صح (كود المطعم وبيانات الفرع)، وإن الرفض بيوصل
// كنص مفهوم بدل ما يتقال «رد مش مفهوم».
// التشغيل: npm run test:restaurant-signup

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NEW_RESTAURANT_RPC, newRestaurantRequest, readNewRestaurantResponse } from '../src/renderer/src/lib/restaurantSignup.ts'

test('اسم الدالة والبارامترات زي عقد الموقع', () => {
  assert.equal(NEW_RESTAURANT_RPC, 'register_new_restaurant')
  const body = newRestaurantRequest({
    restaurantName: ' مطعم النخيل ',
    branchName: ' فرع كفر الشيخ ',
    branchCode: 'br-1234abcd',
    currency: 'egp',
    timezone: 'Africa/Cairo',
    deviceRef: 'device-1'
  })
  assert.deepEqual(body, {
    p_restaurant_name: 'مطعم النخيل',
    p_branch_name: 'فرع كفر الشيخ',
    p_branch_code: 'BR-1234ABCD',
    p_currency: 'EGP',
    p_timezone: 'Africa/Cairo',
    p_device_ref: 'device-1'
  })
})

test('القيم الافتراضية: عملة EGP وتوقيت القاهرة', () => {
  const body = newRestaurantRequest({ restaurantName: 'مطعم', branchName: 'فرع', branchCode: 'BR-1', currency: '', timezone: '', deviceRef: 'd' })
  assert.equal(body.p_currency, 'EGP')
  assert.equal(body.p_timezone, 'Africa/Cairo')
})

test('رد ناجح: كود المطعم وبيانات الفرع والمفتاح', () => {
  const result = readNewRestaurantResponse({
    ok: true,
    existing: false,
    shop_id: 'shop-1',
    shop_name: 'مطعم النخيل',
    shop_code: '5133CE67DD',
    branch_id: 'branch-1',
    branch_name: 'فرع كفر الشيخ',
    branch_code: 'BR-1234ABCD',
    currency: 'EGP',
    ingest_key: 'ingest-1',
    menu_slug: 'nakheel',
    menu_url: 'https://egsoft-owner-dashboard.pages.dev/m/nakheel'
  })
  assert.equal(result.ok, true)
  assert.equal(result.shopCode, '5133CE67DD')
  assert.equal(result.branchId, 'branch-1')
  assert.equal(result.ingestKey, 'ingest-1')
  assert.equal(result.branchCode, 'BR-1234ABCD')
  assert.equal(result.menuSlug, 'nakheel')
  assert.equal(result.existing, false)
})

test('إعادة المحاولة بنفس المرجع: الموقع بيرجع نفس المطعم مع existing', () => {
  const result = readNewRestaurantResponse({ ok: true, existing: true, shop_code: 'ABC123', branch_id: 'b', ingest_key: 'k' })
  assert.equal(result.ok, true)
  assert.equal(result.existing, true)
  assert.equal(result.shopCode, 'ABC123')
})

test('رد مصفوفة (زي ما PostgREST بيرجع أحيانًا) بيتقرا زي الكائن', () => {
  const result = readNewRestaurantResponse([{ ok: true, shop_code: 'ABC123', branch_id: 'b', ingest_key: 'k' }])
  assert.equal(result.ok, true)
  assert.equal(result.shopCode, 'ABC123')
})

test('رفض الموقع: نص الموقع بالعربي هو اللي بيوصل', () => {
  const result = readNewRestaurantResponse({ ok: false, error: 'كود الفرع مستخدم قبل كده.' })
  assert.equal(result.ok, false)
  assert.equal(result.message, 'كود الفرع مستخدم قبل كده.')
  assert.equal(result.shopCode, '')
})

test('رد ناقص أو مش مفهوم بيتقال صريح', () => {
  const missing = readNewRestaurantResponse({ ok: true, shop_code: 'ABC123' })
  assert.equal(missing.ok, false)
  assert.match(missing.message, /ناقص/)
  const junk = readNewRestaurantResponse('not json')
  assert.equal(junk.ok, false)
  assert.match(junk.message, /مش مفهوم/)
})
