import { app } from 'electron'
import { execFile } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// جدار الحماية على الجهاز الرئيسي: بوابة التطبيق بتسمع على المنفذ 8000 (backend.ts: PORTS.gateway)،
// والأجهزة الفرعية بتوصل عليها من الشبكة المحلية. ويندوز بيمنع الاتصال ده لحد ما قاعدة دخول تتضاف،
// فالجهاز الفرعي بيقول «تعذر تحميل قاعدة المستخدمين» وهو شغال تمام.
//
// القاعدة بتتضاف مرة واحدة، على الشبكة المحلية بس: بروفايل private، والعناوين البعيدة LocalSubnet.
// مفيش أي قفل للجدار ولا فتح للمنفذ على الإنترنت، ومفيش أي طلب صلاحية لو القاعدة موجودة بالفعل.
//
// أسماء القواعد من غير مسافات، عشان تتبعت لـnetsh من غير علامات تنصيص تتلخبط بين cmd وNSIS.
const PORT_RULE = 'EGSOFT-POS-Branch-TCP-8000'
const PROGRAM_RULE = 'EGSOFT-POS-Branch-Program'
// نفس منفذ البوابة في backend.ts.
const BRANCH_PORT = 8000

export type FirewallState = 'ready' | 'missing' | 'declined' | 'failed'
export type FirewallStatus = { applies: boolean; allowed: boolean; state: FirewallState; message: string }

// سطر واحد بالمعنى لصاحب المحل: الأجهزة الفرعية مش هتوصل غير لما ده يتسمح.
const BLOCKED_MESSAGE = 'الأجهزة الفرعية مش هتوصل للجهاز ده لحد ما تسمح للبرنامج في فايروول ويندوز. دوس «اسمح» ووافق على الرسالة اللي هتظهر.'

const allowedStatus = (applies: boolean): FirewallStatus => ({ applies, allowed: true, state: 'ready', message: '' })
const blockedStatus = (state: FirewallState): FirewallStatus => ({ applies: true, allowed: false, state, message: BLOCKED_MESSAGE })

// netsh بيرجع كود غير صفر لما مفيش قاعدة بالاسم ده، والقراءة نفسها مابتحتاجش صلاحية مسؤول.
// بنقراها بشكل غير متزامن عشان ما نعلّقش العملية الرئيسية ولا الشاشة.
const ruleExists = (name: string): Promise<boolean> => new Promise((resolve) => {
  execFile('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=' + name], { windowsHide: true, timeout: 15000 }, (error) => resolve(!error))
})

const firewallRulesPresent = async (): Promise<boolean> => (await ruleExists(PORT_RULE)) && (await ruleExists(PROGRAM_RULE))

// الجدار مالوش لازمة على جهاز فرعي (مابيستقبلش اتصالات) ولا في نسخة التطوير (مفيش تنصيب ولا منفذ ثابت).
const firewallApplies = (mainDevice: boolean): boolean => mainDevice && process.platform === 'win32' && app.isPackaged

// الملف التنفيذي اللي القاعدة بتتضاف له: النسخة المحمولة بتفك نفسها في مجلد مؤقت كل تشغيل،
// فبناخد مسار النسخة نفسها لو موجود عشان القاعدة ما تشاورش على مسار مؤقت قديم.
const executablePath = (): string => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath

export const readFirewallStatus = async (mainDevice: boolean): Promise<FirewallStatus> => {
  if (!firewallApplies(mainDevice)) return allowedStatus(false)
  return (await firewallRulesPresent()) ? allowedStatus(true) : blockedStatus('missing')
}

// الملف المساعد بيتكتب في مجلد مؤقت وبيتشغّل مرة واحدة بصلاحية مسؤول، فالقاعدتين بيتضافوا بطلب
// صلاحية واحد بس. البرنامج بيستنى النتيجة عشان يعرف يقول للسكرين إن القاعدة اتضافت ولا لأ.
const helperScript = (exePath: string): string => [
  '@echo off',
  'chcp 65001 >nul',
  'netsh advfirewall firewall add rule name=' + PORT_RULE + ' dir=in action=allow protocol=TCP localport=' + BRANCH_PORT + ' profile=private remoteip=localsubnet enable=yes',
  'netsh advfirewall firewall add rule name=' + PROGRAM_RULE + ' dir=in action=allow program="' + exePath + '" profile=private remoteip=localsubnet enable=yes'
].join('\r\n') + '\r\n'

// Start-Process -Verb RunAs هي اللي بتطلب الصلاحية. لو صاحب الجهاز رفض الطلب، PowerShell بيرجع
// بكود غير صفر، والبرنامج بيكمل عادي من غير ما يمنع أي حاجة.
const runElevated = (scriptPath: string): Promise<boolean> => new Promise((resolve) => {
  const command = "$p = Start-Process -FilePath '" + scriptPath.replace(/'/g, "''") + "' -Verb RunAs -Wait -WindowStyle Hidden -PassThru; exit $p.ExitCode"
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    windowsHide: true,
    timeout: 180000
  }, (error) => resolve(!error))
})

// محاولة إضافة القاعدتين. بترجع حالة واحدة بتتعرض في شاشة الجهاز، ومابتوقفش البرنامج في أي حال.
export const ensureFirewallRules = async (mainDevice: boolean): Promise<FirewallStatus> => {
  if (!firewallApplies(mainDevice)) return allowedStatus(false)
  // القاعدة موجودة: مفيش طلب صلاحية ولا أي رسالة.
  if (await firewallRulesPresent()) return allowedStatus(true)

  const scriptPath = join(tmpdir(), 'egsoft-firewall-' + process.pid + '.cmd')
  try {
    writeFileSync(scriptPath, helperScript(executablePath()), 'utf8')
    const elevated = await runElevated(scriptPath)
    if (await firewallRulesPresent()) return allowedStatus(true)
    console.warn('[firewall] the inbound rules are still missing after the elevated helper (' + (elevated ? 'ran' : 'not allowed') + ')')
    return blockedStatus(elevated ? 'failed' : 'declined')
  } catch (error) {
    console.warn('[firewall] could not add the inbound rules', error)
    return blockedStatus('failed')
  } finally {
    try { rmSync(scriptPath, { force: true }) } catch { /* مجلد مؤقت: ويندوز بينضفه لوحده */ }
  }
}

// آخر نتيجة اتقرت في التشغيلة دي، عشان الشاشة تعرض نفس الحالة من غير ما تعيد المحاولة كل مرة تفتح.
let lastStatus: FirewallStatus | null = null

export const firewallStatusNow = async (mainDevice: boolean): Promise<FirewallStatus> =>
  lastStatus || readFirewallStatus(mainDevice)

export const applyFirewallRules = async (mainDevice: boolean): Promise<FirewallStatus> => {
  lastStatus = await ensureFirewallRules(mainDevice)
  return lastStatus
}
