import { app } from 'electron'
import { execFile } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_GATEWAY_PORT } from './netAddress'

// جدار الحماية على الجهاز الرئيسي: بوابة التطبيق بتسمع على المنفذ 8000 (backend.ts: PORTS.gateway)،
// والأجهزة الفرعية بتوصل عليها من الشبكة المحلية. ويندوز بيمنع الاتصال ده لحد ما قاعدة دخول تتضاف،
// فالجهاز الفرعي بيقول «تعذر تحميل قاعدة المستخدمين» وهو شغال تمام.
//
// القاعدة بتتضاف على الشبكة المحلية بس: النطاقات الخاصة (LocalSubnet و10/8 و172.16/12 و192.168/16).
// مفيش أي قفل للجدار ولا فتح للمنفذ على الإنترنت، ومفيش أي طلب صلاحية لو القاعدة موجودة بالفعل.
//
// البروفايل: القاعدة كانت على «شبكة خاصة» بس. شبكة المحل عند ويندوز كتير بتتسجّل «عامة»
// (راوتر جديد، أو شبكة اتوصلت أول مرة)، والقاعدة ما بتطبقش عليها، فالمنفذ يبقى مقفول
// والأجهزة الفرعية ما توصلش. الاختبار الذاتي على الرئيسي ما كانش بيبان فيه ده لأنه
// بيختبر نفسه على اللوكال هوست. القاعدة بقت لكل البروفايلات، والاتصال لسه محلي بس.
//
// كمان: ويندوز بيعمل قاعدة «منع» للبرنامج لما حد يلغي سؤال الفايروول أول مرة، وقاعدة المنع
// بتغلب أي قاعدة سماح. عشان كده أي قاعدة منع على البرنامج بتتقفل مع إضافة القواعد.

const PORT_RULE = 'EGSOFT-POS-Branch-TCP-8000'
const PROGRAM_RULE = 'EGSOFT-POS-Branch-Program'
const BRANCH_PORT = DEFAULT_GATEWAY_PORT

// نطاق الاتصال المسموح: الشبكة المحلية بس، مفيش أي فتح على الإنترنت. LocalSubnet لوحدها
// ما كانتش كفاية: لو الفرع وقع على شبكة تانية في نفس المحل (راوتر تاني أو ريبيتر بيعمل
// شبكة فرعية لوحده)، الاتصال بيتقفل وهو على نفس الطاولة. النطاقات الخاصة الثلاثة بتغطي
// أي شبكة جوه المحل، والإنترنت لسه مقفول.
const LAN_REMOTE = 'localsubnet,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16'

export type FirewallState = 'ready' | 'missing' | 'profile' | 'blocked' | 'declined' | 'failed'
export type FirewallStatus = { applies: boolean; allowed: boolean; state: FirewallState; message: string }

// سطر واحد بالمعنى لصاحب المحل: الأجهزة الفرعية مش هتوصل غير لما ده يتسمح.
const BLOCKED_MESSAGE = 'الأجهزة الفرعية مش هتوصل للجهاز ده لحد ما تسمح للبرنامج في فايروول ويندوز. دوس «اسمح» ووافق على الرسالة اللي هتظهر.'
const PROFILE_MESSAGE = 'فايروول ويندوز قافل المنفذ على نوع الشبكة اللي الجهاز متوصّل بيها دلوقتي. دوس «اسمح» عشان يتفتح للأجهزة الفرعية.'
const BLOCK_RULE_MESSAGE = 'ويندوز فيه قاعدة منع للبرنامج من مرة قديمة، وهي اللي بتقفل الاتصال. دوس «اسمح» عشان تتشال.'

const allowedStatus = (applies: boolean): FirewallStatus => ({ applies, allowed: true, state: 'ready', message: '' })
const blockedStatus = (state: FirewallState, message = BLOCKED_MESSAGE): FirewallStatus => ({ applies: true, allowed: false, state, message })

// netsh بيرجع كود غير صفر لما مفيش قاعدة بالاسم ده، والقراءة نفسها مابتحتاجش صلاحية مسؤول.
const run = (command: string, args: string[]): Promise<{ code: number; output: string }> => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true, timeout: 20000 }, (error, stdout, stderr) => {
    resolve({ code: error ? 1 : 0, output: String(stdout || '') + String(stderr || '') })
  })
})

export type FirewallRuleInfo = { name: string; present: boolean; enabled: boolean; profiles: string[] }

// قراءة قاعدة واحدة: موجودة؟ مفعّلة؟ على أي بروفايل؟
const readRule = async (name: string): Promise<FirewallRuleInfo> => {
  const result = await run('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=' + name, 'verbose'])
  if (result.code !== 0) return { name, present: false, enabled: false, profiles: [] }
  const enabled = /Enabled:\s*Yes/i.test(result.output)
  const match = /Profiles:\s*(.+)/i.exec(result.output)
  const profiles = match
    ? match[1].split(',').map(part => part.trim().toLowerCase()).filter(Boolean)
    : []
  return { name, present: true, enabled, profiles }
}

// البروفايل الشغال دلوقتي: domain أو private أو public. ويندوز بيطبق قواعد البروفايل ده بس،
// وقاعدة مكتوبة على بروفايل تاني مالهاش أي أثر.
export const activeNetworkProfile = async (): Promise<'' | 'domain' | 'private' | 'public'> => {
  const result = await run('netsh', ['advfirewall', 'show', 'currentprofile'])
  const match = /(domain|private|public)\s+profile\s+settings/i.exec(result.output)
  return match ? (match[1].toLowerCase() as 'domain' | 'private' | 'public') : ''
}

const profileCovered = (profiles: string[], active: string): boolean => {
  // مفيش بروفايل معروف (فشل قراءة) أو القاعدة على «كل البروفايلات»: بنعتبرها مغطّية
  // بدل ما نعلّم على صاحب المحل إن فيه مشكلة احنا مش متأكدين منها.
  if (!active) return true
  if (!profiles.length) return true
  if (profiles.some(profile => profile === 'any' || profile === 'all')) return true
  return profiles.includes(active)
}

// قواعد المنع على البرنامج نفسه: ويندوز بيعملها لما حد يلغي سؤال الفايروول، وبتغلب السماح.
// بتتقرا بـPowerShell لأن netsh ما بيعرفش يدوّر بالبرنامج.
export const inboundBlockRulesForProgram = async (exePath = process.execPath): Promise<string[]> => {
  if (process.platform !== 'win32') return []
  const escaped = exePath.replace(/'/g, "''")
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$exe = '" + escaped + "'",
    'Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True | ForEach-Object {',
    '  $app = $_ | Get-NetFirewallApplicationFilter',
    "  if ($app -and $app.Program -and ($app.Program -ieq $exe)) { $_.Name }",
    '}'
  ].join('\n')
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script])
  if (result.code !== 0) return []
  return result.output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

// الجدار مالوش لازمة على جهاز فرعي (مابيستقبلش اتصالات) ولا في نسخة التطوير (مفيش تنصيب ولا منفذ ثابت).
const firewallApplies = (mainDevice: boolean): boolean => mainDevice && process.platform === 'win32' && app.isPackaged

// الملف التنفيذي اللي القاعدة بتتضاف له: النسخة المحمولة بتفك نفسها في مجلد مؤقت كل تشغيل،
// فبناخد مسار النسخة نفسها لو موجود عشان القاعدة ما تشاورش على مسار مؤقت قديم.
const executablePath = (): string => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath

export const readFirewallStatus = async (mainDevice: boolean): Promise<FirewallStatus> => {
  if (!firewallApplies(mainDevice)) return allowedStatus(false)
  const port = await readRule(PORT_RULE)
  const program = await readRule(PROGRAM_RULE)
  if (!port.present || !program.present) return blockedStatus('missing')
  if (!port.enabled) return blockedStatus('missing')
  const active = await activeNetworkProfile()
  if (!profileCovered(port.profiles, active)) return blockedStatus('profile', PROFILE_MESSAGE)
  return allowedStatus(true)
}

// الحالة بالتفصيل لشاشة «اختبار الاتصال»: البروفايل الشغال، نطاق كل قاعدة، وقواعد المنع.
// الشاشة بتعرض السطور دي تحت «تفاصيل»، والاختبار بيحكم منها على خطوة الشبكة.
export type FirewallDiagnostics = {
  status: FirewallStatus
  activeProfile: string
  port: FirewallRuleInfo
  program: FirewallRuleInfo
  blockRules: string[]
  // تفاصيل جاهزة للعرض.
  detail: string
}

export const readFirewallDiagnostics = async (mainDevice: boolean): Promise<FirewallDiagnostics> => {
  const applies = firewallApplies(mainDevice)
  const port = await readRule(PORT_RULE)
  const program = await readRule(PROGRAM_RULE)
  const activeProfile = applies ? await activeNetworkProfile() : ''
  const blockRules = applies ? await inboundBlockRulesForProgram() : []
  let status: FirewallStatus = allowedStatus(applies)
  if (applies) {
    if (!port.present || !program.present || !port.enabled) status = blockedStatus('missing')
    else if (!profileCovered(port.profiles, activeProfile)) status = blockedStatus('profile', PROFILE_MESSAGE)
    else if (blockRules.length) status = blockedStatus('blocked', BLOCK_RULE_MESSAGE)
  }
  const detail = [
    'firewall applies: ' + applies,
    'network profile: ' + (activeProfile || 'unknown'),
    'port rule: ' + (port.present ? 'present' : 'missing') + ' (enabled: ' + port.enabled + ', profiles: ' + (port.profiles.join(',') || 'unknown') + ')',
    'program rule: ' + (program.present ? 'present' : 'missing') + ' (enabled: ' + program.enabled + ', profiles: ' + (program.profiles.join(',') || 'unknown') + ')',
    'block rules for this program: ' + (blockRules.length ? blockRules.join(', ') : 'none')
  ].join('\n')
  return { status, activeProfile, port, program, blockRules, detail }
}

// الملف المساعد بيتكتب في مجلد مؤقت وبيتشغّل مرة واحدة بصلاحية مسؤول، فالقاعدتين بيتضافوا
// بطلب صلاحية واحد بس. البرنامج بيستنى النتيجة عشان يعرف يقول للسكرين إن القاعدة اتضافت ولا لأ.
// الترتيب: بنشيل قواعدنا القديمة الأول (قاعدة قديمة على بروفايل واحد ما تفضلش هي الشغالة)،
// وبعدين بنضيف على كل البروفايلات، وبعدين بنقفل قواعد المنع اللي على البرنامج.
const helperScript = (exePath: string): string => {
  const quoted = "'" + exePath.replace(/'/g, "''") + "'"
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    'netsh advfirewall firewall delete rule name=' + PORT_RULE + ' | Out-Null',
    'netsh advfirewall firewall delete rule name=' + PROGRAM_RULE + ' | Out-Null',
    'netsh advfirewall firewall add rule name=' + PORT_RULE + ' dir=in action=allow protocol=TCP localport=' + BRANCH_PORT + ' profile=any remoteip=' + LAN_REMOTE + ' enable=yes | Out-Null',
    'netsh advfirewall firewall add rule name=' + PROGRAM_RULE + ' dir=in action=allow program="' + exePath.replace(/"/g, '') + '" profile=any remoteip=' + LAN_REMOTE + ' enable=yes | Out-Null',
    'try {',
    '  Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True | ForEach-Object {',
    '    $app = $_ | Get-NetFirewallApplicationFilter',
    '    if ($app -and $app.Program -and ($app.Program -ieq ' + quoted + ')) { Disable-NetFirewallRule -Name $_.Name }',
    '  }',
    '} catch { }',
    'exit 0'
  ].join('\r\n') + '\r\n'
}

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
  // القاعدة موجودة ومغطّية البروفايل الشغال: مفيش طلب صلاحية ولا أي رسالة.
  const current = await readFirewallStatus(mainDevice)
  if (current.allowed) {
    // قواعد المنع بتغلب السماح، فبنشوفها قبل ما نقول إن كل حاجة تمام.
    const blocks = await inboundBlockRulesForProgram()
    if (!blocks.length) return current
  }

  const scriptPath = join(tmpdir(), 'egsoft-firewall-' + process.pid + '.ps1')
  try {
    // BOM عشان PowerShell 5 يقرا الملف UTF-8 (مسار البرنامج ممكن يكون فيه حروف عربية).
    writeFileSync(scriptPath, '\ufeff' + helperScript(executablePath()), 'utf8')
    const elevated = await runElevated(scriptPath)
    const after = await readFirewallDiagnostics(mainDevice)
    if (after.status.allowed) return after.status
    console.warn('[firewall] the inbound rules are still not right after the elevated helper (' + (elevated ? 'ran' : 'not allowed') + '): ' + after.detail.replace(/\n/g, ' | '))
    return blockedStatus(elevated ? after.status.state : 'declined', after.status.message)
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
