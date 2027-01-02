import { app } from 'electron'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// قاعدة البيانات بتقوم مع الويندوز نفسه، مش مع البرنامج.
// مهمة في Task Scheduler بتشغّل بوستجريس وقت دخول المستخدم، فالمفروض أول ما البرنامج يتفتح
// القاعدة تكون شغالة أصلاً. لو إنشاء المهمة فشل لأي سبب، البرنامج بيكمّل عادي وبيعيد المحاولة بنفسه.

const TASK_NAME = 'EGSOFT Database'
const MARKER = 'db-autostart.json'

const backendRoot = () => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(__dirname, '../../resources/backend'))
const dataRoot = () => join(app.getPath('userData'), 'backend')
const winExe = (name: string) => join(backendRoot(), 'pgsql', 'bin', name + '.exe')

const log = (line: string) => {
  try {
    mkdirSync(dataRoot(), { recursive: true })
    appendFileSync(join(dataRoot(), 'backend.log'), new Date().toISOString() + ' [autostart] ' + line + '\n')
  } catch (error) { console.warn('[autostart] log', error) }
}

const run = (command: string, args: string[]) => new Promise<{ code: number; output: string }>((resolve) => {
  const child = spawn(command, args, { windowsHide: true })
  const chunks: Buffer[] = []
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
  child.on('error', error => resolve({ code: -1, output: String(error) }))
  child.on('close', code => resolve({ code: code ?? -1, output: Buffer.concat(chunks).toString('utf8') }))
})

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// بيانات المهمة: مين المستخدم اللي هتقوم معاه، ومسار قاعدة البيانات.
const userAccount = () => {
  const domain = process.env.USERDOMAIN || process.env.COMPUTERNAME || ''
  const user = process.env.USERNAME || ''
  return domain && user ? domain + '\\' + user : user
}

// بوستجريس نفسه هو اللي بيشتغل في المهمة، مش pg_ctl: العملية بتفضل قايمة طول ما الجهاز شغال،
// والمهمة بتعيد تشغيلها لو وقعت. الإعدادات (المنفذ واللوج) بتتقرا من postgresql.conf.
const taskXml = (postgres: string, dataDir: string, conhost: string) => {
  const account = escapeXml(userAccount())
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    '    <Author>EG SOFT POS</Author>',
    '    <Description>Starts the POS database when the user signs in.</Description>',
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    '      <UserId>' + account + '</UserId>',
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    '      <UserId>' + account + '</UserId>',
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <RestartOnFailure>',
    '      <Interval>PT1M</Interval>',
    '      <Count>3</Count>',
    '    </RestartOnFailure>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    // conhost --headless: بوستجريس بيتشغّل من غير أي نافذة كونسول. من غيرها ويندوز بيفتح
    // نافذة سودة ساعة الدخول وفيها سطور تشغيل القاعدة، وده اللي كان بيبان للمستخدم.
    '      <Command>' + escapeXml(conhost) + '</Command>',
    '      <Arguments>--headless &quot;' + escapeXml(postgres) + '&quot; -D &quot;' + escapeXml(dataDir) + '&quot;</Arguments>',
    '    </Exec>',
    '  </Actions>',
    '</Task>'
  ].join('\r\n')
}

const taskExists = async () => (await run('schtasks', ['/Query', '/TN', TASK_NAME])).code === 0

const readMarker = () => {
  try { return readFileSync(join(dataRoot(), MARKER), 'utf8') } catch { return '' }
}

// بيسجّل المهمة لو مش موجودة أو لو مسار التثبيت اتغيّر (ترقية أو إعادة تثبيت في مجلد تاني).
// الفشل هنا مش بيوقف البرنامج: بياخد سطر في اللوج وخلاص.
export const registerDatabaseAutostart = async (): Promise<{ ok: boolean; created: boolean; message?: string }> => {
  if (process.platform !== 'win32') return { ok: false, created: false, message: 'not windows' }
  const postgres = winExe('postgres')
  const dataDir = join(dataRoot(), 'pgdata')
  if (!existsSync(postgres)) return { ok: false, created: false, message: 'postgres is missing' }
  if (!existsSync(join(dataDir, 'PG_VERSION'))) return { ok: false, created: false, message: 'the data folder is not ready' }

  const fingerprint = postgres + '|' + dataDir + '|hidden-v1'
  if (readMarker().trim() === fingerprint && await taskExists()) return { ok: true, created: false }

  const conhost = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'conhost.exe')
  const xmlFile = join(dataRoot(), 'db-autostart.xml')
  try {
    mkdirSync(dataRoot(), { recursive: true })
    writeFileSync(xmlFile, '\ufeff' + taskXml(postgres, dataDir, conhost), 'utf16le')
  } catch (error) {
    log('could not write the task file: ' + String(error))
    return { ok: false, created: false, message: String(error) }
  }

  const fromXml = await run('schtasks', ['/Create', '/TN', TASK_NAME, '/XML', xmlFile, '/F'])
  if (fromXml.code !== 0) {
    log('task scheduler refused the task file: ' + fromXml.output.trim() + ' - falling back to a plain logon task')
    // بديل بسيط: مهمة عادية وقت الدخول. بتشتغل برضه، بس ممكن نظام الويندوز يقفلها لو قعدت
    // شغالة أكتر من المدة الافتراضية، والبرنامج بيرجع يشغّل القاعدة لو لقاها واقفة.
    const plain = await run('schtasks', ['/Create', '/TN', TASK_NAME, '/SC', 'ONLOGON', '/TR', '"' + conhost + '" --headless "' + postgres + '" -D "' + dataDir + '"', '/RL', 'LIMITED', '/F'])
    if (plain.code !== 0) {
      log('could not create the logon task: ' + plain.output.trim())
      return { ok: false, created: false, message: plain.output.trim() }
    }
  }

  try { writeFileSync(join(dataRoot(), MARKER), fingerprint) } catch (error) { log('could not save the task marker: ' + String(error)) }
  log('registered the database to start with Windows')
  return { ok: true, created: true }
}
