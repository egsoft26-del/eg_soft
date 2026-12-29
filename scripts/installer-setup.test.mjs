// بيانات المطعم والفرع اللي بتتكتب في المثبّت: البرنامج بيقراها أول تشغيل ومش بيغيّرها من جوه.
// الاختبار ده بيثبت إن اللي المثبّت بيكتبه (UTF-16LE مع BOM) بيتقرا صح، وإن كود الفرع بيتحفظ في
// ملف الهوية مرة واحدة بس (الترقية ما تغيّرش كود فرع اتسجل بيه على الموقع).
// التشغيل: npm run test:installer-setup

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readInstallerDevice, installerDevicePaths } from '../src/main/installerDevice.ts'
import { seedInstalledBranchCode } from '../src/main/installerBranchCode.ts'

// نفس اللي المثبّت بيكتبه: UTF-16LE مع BOM.
const writeIni = (root, lines) => {
  const body = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(lines.join('\r\n') + '\r\n', 'utf16le')
  ])
  writeFileSync(installerDevicePaths(root)[0], body)
}

const tempRoot = () => mkdtempSync(join(tmpdir(), 'egsoft-installer-setup-'))

test('مطعم جديد: اسم المطعم والفرع والكود والعملة بيتقروا من ملف المثبّت', () => {
  const root = tempRoot()
  writeIni(root, ['[device]', 'role=main', 'link=', 'branchName=الفرع الرئيسي', 'currency=egp', 'restaurantName=مطعم النخيل', 'branchCode=br-1234abcd', 'setupMode=new'])
  const device = readInstallerDevice(root)
  assert.equal(device.role, 'main')
  assert.equal(device.branchName, 'الفرع الرئيسي')
  assert.equal(device.restaurantName, 'مطعم النخيل')
  assert.equal(device.currency, 'EGP')
  // الكود بيتحفظ بحروف كبيرة زي ما الشاشات بتتعامل معاه.
  assert.equal(device.branchCode, 'BR-1234ABCD')
  assert.equal(device.setupMode, 'new')
  // مطعم جديد: كود المطعم بيتعمل على الموقع وقت التسجيل، فمفيش كود في المثبّت.
  assert.equal(device.restaurantCode, '')
  assert.equal(device.problem, '')
})

test('فرع تابع لمطعم موجود: اسم الفرع اللي اتكتب في المثبّت بيغلب اسم الفرع اللي جوه كود الاتصال', () => {
  const root = tempRoot()
  writeIni(root, [
    '[device]',
    'role=sub',
    'link=egsoft://connect?url=http://DESKTOP-7Q2:8000&key=gateway-key&branch=الفرع%20الرئيسي&currency=SAR',
    'branchName=فرع المهندسين',
    'currency=',
    'restaurantName=',
    'branchCode=BR-9999ZZZZ',
    'restaurantCode=5133ce67dd',
    'setupMode=branch'
  ])
  const device = readInstallerDevice(root)
  assert.equal(device.role, 'sub')
  assert.equal(device.branchName, 'فرع المهندسين')
  assert.equal(device.branchCode, 'BR-9999ZZZZ')
  // كود المطعم اللي الفرع تابع له، بحروف كبيرة زي ما الموقع بيتعامل معاه.
  assert.equal(device.restaurantCode, '5133CE67DD')
  assert.equal(device.setupMode, 'branch')
  // العملة لسه بتيجي من كود الاتصال (الفرع مالوش خانة عملة في المثبّت).
  assert.equal(device.currency, 'SAR')
  assert.equal(device.url, 'http://DESKTOP-7Q2:8000')
  assert.equal(device.key, 'gateway-key')
})

test('تسطيب فرعي جديد: مفيش اسم مطعم ولا فرع ولا عملة في الملف، فالفرع بياخدهم من كود الاتصال', () => {
  const root = tempRoot()
  // اللي المثبّت بيكتبه لجهاز فرعي جديد: الدور وكود الاتصال بس.
  writeIni(root, [
    '[device]',
    'role=sub',
    'link=egsoft://connect?url=http://DESKTOP-7Q2:8000&key=gateway-key&branch=%D9%81%D8%B1%D8%B9%20%D8%A7%D9%84%D9%85%D9%87%D9%86%D8%AF%D8%B3%D9%8A%D9%86&currency=SAR',
    'branchName=',
    'currency=',
    'restaurantName='
  ])
  const device = readInstallerDevice(root)
  assert.equal(device.role, 'sub')
  assert.equal(device.restaurantName, '')
  // اسم الفرع والعملة جايين من الجهاز الرئيسي نفسه، من غير ما حد يكتبهم على الفرعي.
  assert.equal(device.branchName, 'فرع المهندسين')
  assert.equal(device.currency, 'SAR')
  assert.equal(device.setupMode, 'branch')
  assert.equal(device.problem, '')
})

test('نسخة قديمة من غير البيانات الجديدة: بتتقرا عادي ومن غير كود فرع', () => {
  const root = tempRoot()
  writeIni(root, ['[device]', 'role=main', 'link=', 'branchName=الفرع الرئيسي', 'currency=EGP'])
  const device = readInstallerDevice(root)
  assert.equal(device.restaurantName, '')
  assert.equal(device.branchCode, '')
  assert.equal(device.restaurantCode, '')
  assert.equal(device.setupMode, 'new')
})

test('كود الفرع بيتحفظ في ملف الهوية أول تشغيل', () => {
  const root = tempRoot()
  const identityFile = join(root, 'device-identity.json')
  assert.equal(seedInstalledBranchCode(identityFile, 'br-1234abcd', 'machine-1'), true)
  const saved = JSON.parse(readFileSync(identityFile, 'utf8'))
  assert.equal(saved.branchCode, 'BR-1234ABCD')
  assert.equal(saved.machineId, 'machine-1')
  assert.match(saved.deviceId, /^[0-9a-f-]{36}$/)
})

test('كود فرع موجود ما بيتغيّرش: الترقية بتسيب كود الفرع المسجل زي ما هو', () => {
  const root = tempRoot()
  const identityFile = join(root, 'device-identity.json')
  writeFileSync(identityFile, JSON.stringify({ deviceId: 'device-old', branchCode: 'BR-OLDCODE', createdAt: '2026-01-01T00:00:00.000Z', machineId: 'machine-1' }))
  assert.equal(seedInstalledBranchCode(identityFile, 'BR-NEWCODE', 'machine-1'), false)
  const saved = JSON.parse(readFileSync(identityFile, 'utf8'))
  assert.equal(saved.branchCode, 'BR-OLDCODE')
  assert.equal(saved.deviceId, 'device-old')
  assert.equal(saved.createdAt, '2026-01-01T00:00:00.000Z')
})

test('من غير كود فرع في المثبّت: مفيش ملف هوية بيتكتب (البرنامج هيولّد كود زي الأول)', () => {
  const root = tempRoot()
  const identityFile = join(root, 'device-identity.json')
  assert.equal(seedInstalledBranchCode(identityFile, '   ', 'machine-1'), false)
  assert.equal(readInstallerDevice(root), null)
})
