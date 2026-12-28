import { BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { installCodeAccepted, writeInstallCodeProof } from './installProof.ts'
import { verifyLicencePassword } from './licence-password.ts'

// بوابة كود التثبيت في البرنامج نفسه.
//
// المثبّت بيسأل عن الكود قبل ما ينسخ أي ملف (build/installer.nsh) وبيكتب إثبات إن التسطيب
// حصل بالكود الصح. البوابة دي بتقفل الطريق التاني: حد فكّ المثبّت أو نسخ مجلد التسطيب
// وشغّل البرنامج على طول من غير مثبّت. في الحالة دي مفيش إثبات، فالنافذة دي بتفتح قبل أي
// حاجة تانية (قبل قاعدة البيانات وقبل الشاشة الرئيسية)، والكود هو نفسه باسورد اللايسنس.
// الكود الصح بيتحول لإثبات بيتكتب على الجهاز، فبعد كده البرنامج بيفتح على طول.
const SUBMIT_CHANNEL = 'egsoft:install-code-submit'
const WRONG_CODE = 'كود التثبيت غلط. اتأكد من الكود وجرب تاني.'

export type InstallGate = {
  // false يعني المستخدم قفل النافذة من غير ما يكتب الكود الصح: البرنامج ما يفتحش.
  unlocked: boolean
  // بتقفل نافذة البوابة بعد ما الشاشة الرئيسية تفتح.
  close: () => void
}

export const startInstallGate = async (dataRoot: string): Promise<InstallGate> => {
  if (installCodeAccepted(dataRoot)) return { unlocked: true, close: () => {} }

  return await new Promise<InstallGate>((resolve) => {
    let settled = false
    let win: BrowserWindow | null = null

    const settle = (unlocked: boolean) => {
      if (settled) return
      settled = true
      ipcMain.removeHandler(SUBMIT_CHANNEL)
      // في حالة الرفض بنقفل النافذة على طول، والتطبيق بيقفل بعدها من index.ts.
      if (!unlocked && win && !win.isDestroyed()) win.destroy()
      resolve({
        unlocked,
        close: () => { if (win && !win.isDestroyed()) win.destroy() }
      })
    }

    ipcMain.handle(SUBMIT_CHANNEL, (_event, code: unknown) => {
      const typed = typeof code === 'string' ? code : ''
      if (!verifyLicencePassword(typed)) return { ok: false, message: WRONG_CODE }
      // الكود صح: بنكتب الإثبات وبعدها بنكمّل. لو الكتابة فشلت (صلاحيات)، البرنامج بيفتح
      // المرة دي ويسأل تاني في التشغيل الجاي.
      writeInstallCodeProof(dataRoot)
      // الرد بيوصل للصفحة الأول، والنافذة بتتقفل بعده بشوية عشان الرسالة ما تتقطعش.
      setTimeout(() => settle(true), 250)
      return { ok: true, message: '' }
    })

    win = new BrowserWindow({
      width: 560,
      height: 430,
      show: false,
      center: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: '#f5f7fb',
      title: 'EG SOFT POS | كود التثبيت',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    // قفل النافذة من غير الكود = مفيش فتح للبرنامج.
    win.on('closed', () => { win = null; settle(false) })
    win.once('ready-to-show', () => { if (win && !win.isDestroyed()) win.show() })
    void win.loadFile(join(__dirname, '../../resources/install-gate.html'))
  })
}
