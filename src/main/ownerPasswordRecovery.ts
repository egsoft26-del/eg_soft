// باسورد المالك: فحص حالة القاعدة وقت التشغيل، وإعادة الضبط من أداة egsoft-tools.bat.
//
// كل اللي هنا دواير صغيرة بتتقاس لوحدها: نص الاستعلام، وقراءة الرد، وقرار «نعرض إيه على الشاشة».
// اللي بيشغّل psql هو backend.ts (أو الاختبار)، فالموديول ده مابيعرفش حاجة عن Electron ولا عن المسارات.
//
// الباسورد بيتبعت للقاعدة بـbase64 وبيتفك جوه الاستعلام، فأي حرف في الباسورد (علامة تنصيص،
// شرطة، مسافة، حرف عربي) ما بيغيّرش شكل الاستعلام ولا بيكسره.

export type SqlRunner = (script: string) => Promise<{ code: number; output: string }>

// حالات المطابقة بين باسورد ملف الأسرار واللي في قاعدة البيانات.
// التفاصيل في 09-owner-recovery.sql: كل حالة ليها قرار واحد بس في الشاشة.
export type OwnerPasswordState = 'no-owner' | 'no-password' | 'pending' | 'pending-adopted' | 'pending-chosen' | 'match' | 'changed' | 'unavailable'

export type OwnerPasswordCheck = {
  state: OwnerPasswordState
  // اعرض باسورد ملف الأسرار على شاشة التشغيل (هو اللي بيدخل بيه دلوقتي).
  showPassword: boolean
  // صاحب المحل اختار باسورد بنفسه والقاعدة فيها باسوره هو.
  ownerHasOwnPassword: boolean
}

export type ResetOutcome = {
  ok: boolean
  username?: string
  error?: string
}

// نتيجة إعادة الضبط من ملف الدفعة: أصفار وأرقام واضحة عشان نافذة الأوامر تفرّق بين الحالات.
export const OWNER_RESET_OK = 0
export const OWNER_RESET_FAILED = 1
export const OWNER_RESET_WRONG_LICENCE = 2

const asSqlText = (value: string) =>
  "convert_from(decode('" + Buffer.from(String(value ?? ''), 'utf8').toString('base64') + "', 'base64'), 'UTF8')"

export const ownerCheckScript = (password: string) =>
  'select private.owner_password_reconcile(' + asSqlText(password) + ')::text;\n'

// setByOwner: صاحب المحل هو اللي كتب الباسورد بنفسه (مش مولّد)، فالبرنامج ما بيستبدلوش بعدها.
export const ownerResetScript = (password: string, setByOwner: boolean) =>
  'select private.reset_owner_password(' + asSqlText(password) + ', ' + (setByOwner ? 'true' : 'false') + ')::text;\n'

export const ownerVerifyScript = (password: string) =>
  'select private.verify_owner_password(' + asSqlText(password) + ')::text;\n'

// psql -t -A بيرجع سطر واحد بس، وممكن psql يحط تحذير قبله على نفس المخرج.
// بناخد آخر سطر بيبدأ بـ{، ولو مفيش نرجع null بدل ما نفترض نجاح.
const readJsonLine = (output: string): Record<string, unknown> | null => {
  const lines = String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].startsWith('{')) continue
    try {
      const parsed = JSON.parse(lines[index]) as unknown
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch { /* سطر مش JSON: بنكمل للأعلى */ }
  }
  return null
}

const readTruth = (output: string) => {
  const lines = String(output || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const last = lines[lines.length - 1] || ''
  return last === 't' || last === 'true'
}

// باسورد أول مرة: 4 مجموعات سهلة القراءة من غير حروف بتتلخبط (0/O و 1/I/l).
// نفس الشكل اللي البرنامج بيولّده أول تنصيب، عشان اللي بيشوفه في النافذة يكتبه صح.
export const newOwnerPassword = (bytes: Uint8Array): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const pick = (index: number) => alphabet[bytes[index] % alphabet.length]
  return [0, 1, 2, 3].map(group => [0, 1, 2, 3].map(offset => pick(group * 4 + offset)).join('')).join('-')
}

// القاعدة: 8 حروف على الأقل. نفس الحد اللي change_own_password بيفرضه، عشان اللي بيتولد
// هنا ما يتقبلش في القاعدة وبعدين يترفض في شاشة التغيير.
export const isUsableOwnerPassword = (password: string) => String(password ?? '').length >= 8

// الحالة اللي البرنامج بيعرضها. فشل الاستعلام مش كارثة: البرنامج بيكمّل ويسجّل في اللوج،
// وما بيعرضش ولا بيمسح أي باسورد على الشك.
export const checkOwnerPassword = async (password: string, run: SqlRunner): Promise<OwnerPasswordCheck> => {
  const unknown: OwnerPasswordCheck = { state: 'unavailable', showPassword: false, ownerHasOwnPassword: false }
  if (!password) return unknown
  let result: { code: number; output: string }
  try { result = await run(ownerCheckScript(password)) } catch { return unknown }
  if (result.code !== 0) return unknown
  const body = readJsonLine(result.output)
  if (!body) return unknown
  const state = String(body.state || '') as OwnerPasswordState
  const known: OwnerPasswordState[] = ['no-owner', 'no-password', 'pending', 'pending-adopted', 'pending-chosen', 'match', 'changed']
  if (!known.includes(state)) return unknown
  return { state, showPassword: body.show_password === true, ownerHasOwnPassword: body.owner_has_own_password === true }
}

export const resetOwnerPassword = async (password: string, setByOwner: boolean, run: SqlRunner): Promise<ResetOutcome> => {
  if (!isUsableOwnerPassword(password)) return { ok: false, error: 'the new password is shorter than 8 characters' }
  let result: { code: number; output: string }
  try { result = await run(ownerResetScript(password, setByOwner)) } catch (error) { return { ok: false, error: String(error) } }
  const body = readJsonLine(result.output)
  if (result.code !== 0 || !body || body.ok !== true) {
    return { ok: false, error: String(body?.error || 'the database did not accept the new password') }
  }
  return { ok: true, username: String(body.username || '') }
}

// إثبات إن الباسورد الجديد بيدخل فعلاً. مفيش أي إعلان نجاح من غير السؤال ده.
export const verifyOwnerPassword = async (password: string, run: SqlRunner): Promise<boolean> => {
  let result: { code: number; output: string }
  try { result = await run(ownerVerifyScript(password)) } catch { return false }
  return result.code === 0 && readTruth(result.output)
}

// ما ينفعش نكتب باسورد في ملف الأسرار والبرنامج مش قادر يقراه.
export type ResetFileDeps = {
  // التحقق من باسورد الترخيص (نفس اللي licence.bat بيسأل عليه) — بيتحصل قبل أي حاجة.
  verifyLicence: (password: string) => boolean
  run: SqlRunner
  // الباسورد الحالي في ملف الأسرار (فاضي لو الملف لسه ما اتعملش).
  readOwnerPassword: () => string
  // كتابة باسورد جديد في الملف. لو رميت استثناء، إعادة الضبط بتفشل وملف الأسرار بيرجع زي ما كان.
  writeOwnerPassword: (password: string) => void
  // علامة «صاحب المحل غيّر باسورده بنفسه» بتتشال، لأنه بقى من غير باسورد بتاعه.
  clearChangedMarker: () => void
  log?: (line: string) => void
}

// المسار الكامل لأداة egsoft-tools.bat: باسورد الترخيص، وبعده الباسورد الجديد.
// setByOwner معناها إن صاحب المحل هو اللي كتب الباسورد بنفسه: ساعتها ما بيتكتبش في ملف الأسرار
// خالص (مفيش باسورد بتاعه نص صريح على الجهاز)، وما بيتستبدلش بعدها بمطابقة تلقائية.
// بيرجع كود واحد بس، وكل فشل بيتم قبل أي كتابة أو بعد رجوع ملف الأسرار لحاله.
export const resetOwnerPasswordFile = async (
  licencePassword: string,
  newPassword: string,
  setByOwner: boolean,
  deps: ResetFileDeps
): Promise<number> => {
  const log = deps.log || (() => {})
  // البوابة الأولى: من غير باسورد الترخيص مفيش أي مسار إعادة ضبط، ولا حتى قراءة حالة القاعدة.
  if (!deps.verifyLicence(licencePassword)) {
    log('owner password reset refused: wrong licence password')
    return OWNER_RESET_WRONG_LICENCE
  }
  if (!isUsableOwnerPassword(newPassword)) {
    log('owner password reset refused: the new password is too short')
    return OWNER_RESET_FAILED
  }

  // الباسورد اللي كتبه صاحب المحل ما بيتكتبش في أي ملف: بيتحط في القاعدة مشفّر وبس.
  const previous = setByOwner ? '' : deps.readOwnerPassword()
  if (!setByOwner) {
    try {
      deps.writeOwnerPassword(newPassword)
    } catch (error) {
      log('owner password reset failed: could not write the secrets file: ' + String(error))
      return OWNER_RESET_FAILED
    }
  }

  // ملف الأسرار الأول وبعدين القاعدة: لو القاعدة رفضت، بنرجّع الملف زي ما كان،
  // فالحالة اللي على الجهاز تفضل متسقة في كل الحالات.
  const restore = () => {
    if (setByOwner) return
    try { deps.writeOwnerPassword(previous) } catch (error) { log('could not put the secrets file back: ' + String(error)) }
  }

  const reset = await resetOwnerPassword(newPassword, setByOwner, deps.run)
  if (!reset.ok) {
    log('owner password reset failed in the database: ' + (reset.error || 'unknown reason'))
    restore()
    return OWNER_RESET_FAILED
  }
  if (!await verifyOwnerPassword(newPassword, deps.run)) {
    log('owner password reset failed: the new password did not verify afterwards')
    restore()
    return OWNER_RESET_FAILED
  }

  try { deps.clearChangedMarker() } catch (error) { log('could not clear the password-changed marker: ' + String(error)) }
  log('owner password reset from the reset file for ' + (reset.username || 'the owner') + (setByOwner ? ' (password typed by the owner)' : ' (generated password)'))
  return OWNER_RESET_OK
}
