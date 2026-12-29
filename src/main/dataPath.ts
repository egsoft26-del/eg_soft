import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// مجلد بيانات البرنامج.
// بوستجريس المدمج بيرفض أي مسار فيه حروف مش إنجليزي (بيطلع "could not create directory ... Invalid argument")،
// وElectron بيسمّي مجلد بيانات المستخدم باسم المنتج، واسم المنتج عربي، فالتشغيل كان بيفشل من أول خطوة
// على أي جهاز ويندوز. هنا بنحدد مسار إنجليزي بنفسنا قبل أي حاجة تقرا userData، وبنحفظ اختيارنا،
// وبننقل بيانات نسخة قديمة لو موجودة بدل ما نسيبها.
export type DataRootSource = 'recorded' | 'portable' | 'programdata' | 'fallback'
export type DataRootChoice = { root: string; source: DataRootSource; ascii: boolean; migratedFrom?: string; moved?: string[] }

const MARKER = 'data-root.json'

export const isAsciiPath = (value: string) => value.length > 0 && /^[\x20-\x7E]+$/.test(value)

export const dataRootCandidates = (options: { portableDir?: string; programData?: string }): { root: string; source: DataRootSource }[] => {
  const candidates: { root: string; source: DataRootSource }[] = []
  if (options.portableDir) candidates.push({ root: join(options.portableDir, 'egsoft-data'), source: 'portable' })
  candidates.push({ root: join(options.programData || 'C:\\ProgramData', 'EGSOFT'), source: 'programdata' })
  candidates.push({ root: 'C:\\EGSOFT-data', source: 'fallback' })
  return candidates
}

const readMarker = (root: string) => {
  try {
    const parsed = JSON.parse(readFileSync(join(root, MARKER), 'utf8')) as { root?: string }
    if (parsed && typeof parsed.root === 'string' && isAsciiPath(parsed.root)) return parsed.root
  } catch { /* مفيش ملف أو مش مقروء */ }
  return ''
}

// الاختيار المحفوظ من تشغيل سابق.
// النسخة المحمولة بتقرا ملفها من مجلدها هي بس، عشان نسخة على فلاشة ما تاخدش بيانات نسخة مثبتة على نفس الجهاز.
export const readRecordedRoot = (options: { portableDir?: string; programData?: string }): string => {
  const candidates = dataRootCandidates(options).filter(candidate => isAsciiPath(candidate.root))
  if (options.portableDir && candidates.length) return readMarker(candidates[0].root)
  for (const candidate of candidates) {
    const recorded = readMarker(candidate.root)
    if (recorded) return recorded
  }
  return ''
}

export const chooseDataRoot = (options: { portableDir?: string; programData?: string; recordedRoot?: string }): DataRootChoice => {
  if (options.recordedRoot && isAsciiPath(options.recordedRoot)) return { root: options.recordedRoot, source: 'recorded', ascii: true }
  const candidates = dataRootCandidates(options)
  for (const candidate of candidates) {
    if (isAsciiPath(candidate.root)) return { root: candidate.root, source: candidate.source, ascii: true }
  }
  // آخر حل: مسار ثابت إنجليزي مهما كان اسم المستخدم أو اسم المنتج.
  const last = candidates[candidates.length - 1]
  return { root: last.root, source: 'fallback', ascii: isAsciiPath(last.root) }
}

const hasEntries = (dir: string) => {
  try { return readdirSync(dir).length > 0 } catch { return false }
}

const movePath = (from: string, to: string) => {
  try { renameSync(from, to); return }
  catch {
    // نقل بين أقراص مختلفة بيفشل، فبننسخ وبعدها نمسح الأصل.
    cpSync(from, to, { recursive: true, force: true })
    rmSync(from, { recursive: true, force: true })
  }
}

// بينقل مجلد بيانات نسخة قديمة (زي مجلد المستخدم اللي اسمه عربي) للمسار الجديد.
// بننقل كل عنصر لوحده وبنحتفظ باللي موجود بالفعل في المسار الجديد، فالترقية مش بتضيع قاعدة بيانات محل.
export const migrateLegacyRoot = (from: string, to: string): string[] => {
  const moved: string[] = []
  if (!from || from === to || !existsSync(from) || !hasEntries(from)) return moved
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from)) {
    const source = join(from, entry)
    const target = join(to, entry)
    if (existsSync(target)) continue
    try { movePath(source, target); moved.push(entry) } catch { /* الملف مقفول: نحاول تاني في التشغيل الجاي */ }
  }
  return moved
}

export const prepareDataRoot = (options: { portableDir?: string; programData?: string; legacyUserData: string }): DataRootChoice => {
  const recordedRoot = readRecordedRoot(options)
  const choice = chooseDataRoot({ ...options, recordedRoot })
  mkdirSync(choice.root, { recursive: true })
  const legacy = options.legacyUserData || ''
  const backendInTarget = join(choice.root, 'backend')
  if (legacy && legacy !== choice.root && !existsSync(backendInTarget)) {
    const moved = migrateLegacyRoot(legacy, choice.root)
    if (moved.length) { choice.migratedFrom = legacy; choice.moved = moved }
  }
  try {
    writeFileSync(join(choice.root, MARKER), JSON.stringify({ root: choice.root, source: choice.source, updatedAt: new Date().toISOString() }, null, 2))
  } catch { /* لو مش قادر أكتب الملف، الاختيار هيتكرر بنفس النتيجة */ }
  return choice
}
