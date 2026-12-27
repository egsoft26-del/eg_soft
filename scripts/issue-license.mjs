// إصدار كود اشتراك لفرع (بيتشغل عند البائع، مش عند المطعم).
//
//   node scripts/issue-license.mjs --branch BR-LIC1 --until 2027-01-31
//
// السر بيتاخد من --secret أو من EGSOFT_LICENSE_SECRET أو من ملف في --secret-file.
// نفس السر اللي جوه البرنامج (VITE_EGSOFT_LICENSE_SECRET وقت البناء أو الثابت في lib/license.ts).
//
// الشكل: EGS1-<كود الفرع>-<YYYYMMDD>-<أول 16 حرف من HMAC-SHA256 على "EGS1|كود الفرع|YYYYMMDD">
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf('--' + name)
  return index >= 0 ? String(args[index + 1] || '') : ''
}

const branch = option('branch').trim()
const until = option('until').trim()
const secretFile = option('secret-file')
const secret = option('secret') || process.env.EGSOFT_LICENSE_SECRET || (secretFile ? readFileSync(secretFile, 'utf8').trim() : '')

if (!branch || !until || !secret) {
  console.error('الاستخدام: node scripts/issue-license.mjs --branch <كود الفرع> --until <YYYY-MM-DD> [--secret <السر> | --secret-file <ملف>]')
  process.exit(1)
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) {
  console.error('التاريخ لازم يكون بالشكل YYYY-MM-DD')
  process.exit(1)
}
const day = until.replace(/-/g, '')
const branchCode = branch.toUpperCase()
const signature = createHmac('sha256', secret).update('EGS1|' + branchCode + '|' + day).digest('hex').toUpperCase().slice(0, 16)
console.log('EGS1-' + branchCode + '-' + day + '-' + signature)
