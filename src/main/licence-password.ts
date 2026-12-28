import { pbkdf2Sync, timingSafeEqual } from 'node:crypto'

// باسورد أداة الترخيص (اللي بتغيّر فترة الترخيص من licence.bat اللي جنب البرنامج).
// الباسورد نفسه مش محفوظ في أي مكان: اللي هنا ملح وهاش بس، والتحقق بيتم بـPBKDF2-SHA256.
// الثوابت دي جزء من كود البرنامج نفسه عشان تفضل موجودة في أي نسخة بتتثبت،
// ومفيش أي ملف نصي جانبي فيه الهاش ولا الباسورد.
const LICENCE_PASSWORD_SALT = 'e1350cc8e89c4f4c4b08a5ece62211a9'
const LICENCE_PASSWORD_HASH = '8deb9988d47cb7a876ba422557b0f311c54aca213e2aa23a78ddfde0c2b485df'
const LICENCE_PASSWORD_ITERATIONS = 210000
const LICENCE_PASSWORD_KEY_LENGTH = 32
const LICENCE_PASSWORD_DIGEST = 'sha256'

// الهاش نفسه كبايتس. ده اللي بيتقارن بيه الباسورد، وهو كمان المفتاح اللي بيتعمل بيه
// إثبات كود التثبيت (installProof.ts)، عشان الاتنين يفضلوا نفس الحاجة بالظبط.
export const licencePasswordKey = (): Buffer => Buffer.from(LICENCE_PASSWORD_HASH, 'hex')

// التحقق من باسورد المالك. بيرجع true لو الباسورد صح.
// المقارنة بتتعمل في وقت ثابت عشان مفيش فرق في السرعة يبان منه حاجة.
export const verifyLicencePassword = (password: string): boolean => {
  const expected = licencePasswordKey()
  const candidate = pbkdf2Sync(
    String(password ?? ''),
    Buffer.from(LICENCE_PASSWORD_SALT, 'hex'),
    LICENCE_PASSWORD_ITERATIONS,
    LICENCE_PASSWORD_KEY_LENGTH,
    LICENCE_PASSWORD_DIGEST
  )
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}
