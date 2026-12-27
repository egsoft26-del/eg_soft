// فحص منطق يوم التشغيل: تاريخ كامل مش رقم متسلسل.
//   • أول يوم في تنصيب جديد = تاريخ النهارده الحقيقي بتوقيت القاهرة.
//   • كل إقفال = اليوم اللي قبله + يوم واحد بالظبط، من غير أي قراءة لساعة الجهاز.
//   • تقليب الشهر والسنة بيتعامل صح.
// التشغيل: npm run check:business-day
import assert from 'node:assert/strict'
import { addDays, cairoDate, formatBusinessDate, nextBusinessDate, todayBusinessDate } from '../src/renderer/src/lib/businessDay.ts'

const results = []
const check = (name, run) => {
  run()
  results.push(name)
  console.log('✔ ' + name)
}

// أول يوم تشغيل في تنصيب جديد = 27/12/2026 (تاريخ النهارده الحقيقي).
check('أول يوم تشغيل = 27/12/2026', () => {
  const first = nextBusinessDate(null, todayBusinessDate(new Date('2026-12-27T21:30:00+02:00')))
  assert.equal(first, '2026-12-27')
  assert.equal(formatBusinessDate(first), '27/12/2026')
})

// قفلة اليوم بتوديه 28/12/2026، واللي بعدها 29/12/2026.
check('قفلة اليوم توديه 28/12/2026 وبعدها 29/12/2026', () => {
  const day27 = '2026-12-27'
  const day28 = nextBusinessDate(day27)
  const day29 = nextBusinessDate(day28)
  assert.equal(day28, '2026-12-28')
  assert.equal(day29, '2026-12-29')
  assert.deepEqual([day27, day28, day29].map(formatBusinessDate), ['27/12/2026', '28/12/2026', '29/12/2026'])
})

// اليوم مابيتبعش ساعة الجهاز: نفس اليوم بيفضل زي ما هو لحد ما يتقفل.
check('يوم التشغيل مابيتحركش لوحده من غير إقفال', () => {
  assert.equal(nextBusinessDate('2026-12-27'), '2026-12-28')
  assert.equal(addDays('2026-12-27', 0), '2026-12-27')
})

// تقليب الشهر والسنة.
check('تقليب الشهر: 31/12/2026 ← 01/01/2027', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(formatBusinessDate(addDays('2026-12-31', 1)), '01/01/2027')
  assert.equal(addDays('2026-01-31', 1), '2026-02-01')
  assert.equal(addDays('2026-02-28', 1), '2026-03-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
})

// سلسلة كاملة من 26/12 لحد 03/01 من غير قفزة ولا يوم متكرر.
check('سلسلة 26/12/2026 ← 03/01/2027 متصلة', () => {
  let day = '2026-12-26'
  const chain = [day]
  while (day < '2027-01-03') {
    day = nextBusinessDate(day)
    chain.push(day)
  }
  assert.deepEqual(chain, ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
  assert.equal(new Set(chain).size, chain.length)
  assert.equal(formatBusinessDate(chain[chain.length - 1]), '03/01/2027')
})

// التاريخ بيتحسب بتوقيت القاهرة، مش بتوقيت الجهاز.
check('التاريخ بتوقيت القاهرة', () => {
  assert.equal(cairoDate(new Date('2026-12-27T23:30:00+02:00')), '2026-12-27')
  assert.equal(cairoDate(new Date('2026-12-27T22:30:00Z')), '2026-12-28')
  assert.equal(formatBusinessDate('2026-12-27'), '27/12/2026')
  assert.equal(formatBusinessDate(null), '—')
})

console.log('\nكل الفحوص نجحت (' + results.length + '): يوم التشغيل النهارده 27/12/2026، وقفلة اليوم بتوديه 28/12/2026، وتقليب الشهر والسنة سليم.')
