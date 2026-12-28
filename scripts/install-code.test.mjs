// كود التثبيت: المثبّت بيسأل عنه أول حاجة، والكود هو نفسه باسورد اللايسنس.
// الاختبار ده بيثبت إن الإثبات اللي المثبّت بيكتبه هو اللي البرنامج بيقبله، وإن أي إثبات
// تاني (أو مفيش إثبات خالص) بيترفض — يعني فكّ المثبّت وتشغيل الملفات لوحدها مش بيفتح البرنامج.
// التشغيل: npm run test:install-code

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  INSTALL_CODE_FILE,
  expectedInstallProof,
  installCodeAccepted,
  installProofFor,
  writeInstallCodeProof
} from '../src/main/installProof.ts'
import { licencePasswordKey, verifyLicencePassword } from '../src/main/licence-password.ts'

const tempRoot = () => mkdtempSync(join(tmpdir(), 'egsoft-install-code-'))

// نفس اللي بيعمله سكربت PowerShell في المثبّت: الإثبات = HMAC-SHA256 بمفتاح = هاش الباسورد.
const proofOf = (key) => createHmac('sha256', key).update('egsoft-install-v1').digest('hex')

test('الإثبات 64 حرف hex ومبني على هاش باسورد اللايسنس نفسه', () => {
  const proof = expectedInstallProof()
  assert.match(proof, /^[0-9a-f]{64}$/)
  assert.equal(proof, proofOf(licencePasswordKey()))
  assert.equal(installProofFor(licencePasswordKey()), proof)
})

test('جهاز لسه ما اتدفعش فيه الكود: مفيش إثبات = البرنامج هيسأل', () => {
  assert.equal(installCodeAccepted(tempRoot()), false)
})

test('بعد ما الكود الصح يتقبل، الإثبات بيتقبل في كل تشغيل', () => {
  const root = tempRoot()
  assert.equal(writeInstallCodeProof(root), true)
  assert.equal(installCodeAccepted(root), true)
  assert.match(readFileSync(join(root, INSTALL_CODE_FILE), 'utf8'), /^\[install\]\r\nproof=[0-9a-f]{64}\r\n$/)
})

test('ملف الإثبات اللي المثبّت بيكتبه (UTF-16LE مع BOM) بيتقرا صح', () => {
  const root = tempRoot()
  const body = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('[install]\r\nproof=' + expectedInstallProof() + '\r\n', 'utf16le')
  ])
  writeFileSync(join(root, INSTALL_CODE_FILE), body)
  assert.equal(installCodeAccepted(root), true)
})

test('إثبات غلط أو مبدّل أو ناقص بيترفض', () => {
  const root = tempRoot()

  // إثبات اتحسب من مفتاح تاني (يعني حد خمّن الباسورد غلط أو لفّق الملف).
  writeFileSync(join(root, INSTALL_CODE_FILE), '[install]\r\nproof=' + proofOf(Buffer.alloc(32, 7)) + '\r\n')
  assert.equal(installCodeAccepted(root), false)

  // إثبات صح بس متغيّر فيه حرف واحد.
  const tampered = expectedInstallProof().slice(0, -1) + (expectedInstallProof().endsWith('0') ? '1' : '0')
  writeFileSync(join(root, INSTALL_CODE_FILE), '[install]\r\nproof=' + tampered + '\r\n')
  assert.equal(installCodeAccepted(root), false)

  // ملف موجود بس من غير إثبات.
  writeFileSync(join(root, INSTALL_CODE_FILE), '[install]\r\n')
  assert.equal(installCodeAccepted(root), false)

  // إثبات قصير أو مش hex خالص.
  writeFileSync(join(root, INSTALL_CODE_FILE), '[install]\r\nproof=1234\r\n')
  assert.equal(installCodeAccepted(root), false)
})

test('باسورد اللايسنس نفسه مش محفوظ في الكود: التحقق بيتم على الهاش بس', () => {
  assert.equal(verifyLicencePassword(''), false)
  assert.equal(verifyLicencePassword('not-the-licence-password'), false)
})
