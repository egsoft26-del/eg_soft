import { createHmac, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { licencePasswordKey } from './licence-password.ts'

// كود التثبيت: المثبّت بيسأل عنه أول حاجة قبل ما ينسخ أي ملف، والكود هو نفسه باسورد
// اللايسنس (نفس الهاش اللي في licence-password.ts). المثبّت بيتأكد منه بنفسه، وبعدها
// بيكتب هنا «إثبات» إن التسطيب ده حصل بالكود الصح.
//
// الإثبات مش الكود ولا الهاش: HMAC-SHA256 مفتاحه = هاش الباسورد، على نص ثابت. البرنامج
// بيحسب نفس القيمة من الهاش اللي جواه ويقارنها، فاللي معاه ملفات البرنامج لوحده (فكّ
// المثبّت أو نسخ مجلد التسطيب) ما يقدرش يخترع الإثبات من غير ما يعرف الباسورد. ولو
// الإثبات مش موجود أو مش مطابق، البرنامج بيسأل عن الكود قبل ما يفتح (installGate.ts).
export const INSTALL_CODE_FILE = 'install-code.ini'
const PROOF_MESSAGE = 'egsoft-install-v1'
const PROOF_SECTION = 'install'
const PROOF_KEY = 'proof'

// الإثبات المتوقع على الجهاز ده. بيتحسب من الهاش اللي جوه البرنامج، مش من أي ملف جانبي.
export const expectedInstallProof = (): string => installProofFor(licencePasswordKey())

// نفس الحساب بالظبط اللي المثبّت بيعمله في PowerShell (build/installer.nsh).
export const installProofFor = (key: Buffer): string => createHmac('sha256', key).update(PROOF_MESSAGE).digest('hex')

// نفس ترتيب ملف اختيار المثبّت (installerDevice.ts): مجلد بيانات البرنامج الأول، وبعده
// المجلد اللي المثبّت بيكتب فيه (ProgramData\EGSOFT).
export const installCodePaths = (dataRoot: string): string[] => {
  const programData = process.env.ProgramData || process.env.PROGRAMDATA || 'C:\\ProgramData'
  const paths = [join(dataRoot, INSTALL_CODE_FILE), join(programData, 'EGSOFT', INSTALL_CODE_FILE)]
  return paths.filter((value, index) => paths.indexOf(value) === index)
}

// المثبّت بيكتب الملف UTF-16LE مع BOM (زي installer-device.ini)، والبرنامج بيكتبه UTF-8.
// بنقرا الاتنين.
const decodeIni = (raw: Buffer): string => {
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString('utf16le')
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) return raw.subarray(3).toString('utf8')
  return raw.toString('utf8')
}

const readProof = (file: string): string => {
  let text = ''
  try { text = decodeIni(readFileSync(file)).replace(/^\uFEFF/, '') } catch { return '' }
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim().toLowerCase()
      continue
    }
    if (section !== PROOF_SECTION) continue
    const at = line.indexOf('=')
    if (at <= 0) continue
    if (line.slice(0, at).trim().toLowerCase() !== PROOF_KEY) continue
    return line.slice(at + 1).trim().toLowerCase()
  }
  return ''
}

// هل التسطيب ده اتأكد بكود التثبيت الصح؟ المقارنة على البايتس وفي وقت ثابت.
export const installCodeAccepted = (dataRoot: string): boolean => {
  const expected = Buffer.from(expectedInstallProof(), 'hex')
  for (const file of installCodePaths(dataRoot)) {
    if (!existsSync(file)) continue
    const found = readProof(file)
    if (!found) continue
    const candidate = Buffer.from(found, 'hex')
    if (candidate.length !== expected.length) continue
    if (timingSafeEqual(candidate, expected)) return true
  }
  return false
}

// بيكتب الإثبات في مجلد بيانات البرنامج. بيرجع true لو الملف اتكتب.
export const writeInstallCodeProof = (dataRoot: string): boolean => {
  try {
    mkdirSync(dataRoot, { recursive: true })
    const body = '[' + PROOF_SECTION + ']\r\n' + PROOF_KEY + '=' + expectedInstallProof() + '\r\n'
    writeFileSync(join(dataRoot, INSTALL_CODE_FILE), body, 'utf8')
    return true
  } catch { return false }
}
