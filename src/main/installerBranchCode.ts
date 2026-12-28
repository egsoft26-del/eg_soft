import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

// كود الفرع اللي بيتكتب في المثبّت وقت التسطيب.
//
// البرنامج كان بيولّد كود الفرع بنفسه أول تشغيل (BR- + جزء من بصمة الجهاز + جزء عشوائي).
// بقى الكود بيتكتب في المثبّت ومش بيتغيّر من جوه البرنامج، فبنحطه في ملف الهوية قبل أي حاجة
// تقراه: شاشة الجهاز، التسجيل على موقع المالك، والرفع اليومي.
//
// القاعدة: بنكمّل الناقص بس. لو الملف فيه كود فرع بالفعل، الكود القديم بيفضل زي ما هو — الترقية
// ما تغيّرش كود فرع اتسجل بيه الفرع على الموقع، والفرع ما يتلخبطش مع فرع تاني.
export type InstalledIdentity = { deviceId?: string; branchCode?: string; createdAt?: string; machineId?: string }

const readJson = (file: string): InstalledIdentity => {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as InstalledIdentity
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

// بيرجع true لو الكود اتكتب في الملف.
export const seedInstalledBranchCode = (identityFile: string, branchCode: string, machineId = ''): boolean => {
  const code = String(branchCode || '').trim().toUpperCase()
  if (!code) return false
  try {
    const existing = existsSync(identityFile) ? readJson(identityFile) : {}
    if (String(existing.branchCode || '').trim()) return false
    const next: InstalledIdentity = {
      deviceId: String(existing.deviceId || randomUUID()),
      branchCode: code,
      createdAt: String(existing.createdAt || new Date().toISOString()),
      machineId: String(existing.machineId || machineId || '')
    }
    mkdirSync(dirname(identityFile), { recursive: true })
    writeFileSync(identityFile, JSON.stringify(next, null, 2))
    return true
  } catch { return false }
}
