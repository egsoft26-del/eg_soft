// بديل مبسّط لـ Electron في اختبارات العملية الرئيسية: الاختبارات بتشتغل بـNode عادي،
// والملفات اللي بتستخدم app.getPath بتحتاج مجلد بيانات. المجلد بييجي من متغير بيئة
// عشان كل اختبار يبقى في مجلد لوحده.
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const root = process.env.EGSOFT_MAIN_TEST_ROOT || path.join(os.tmpdir(), 'egsoft-main-test-root')
fs.mkdirSync(root, { recursive: true })

export const app = {
  isPackaged: false,
  getPath: () => root,
  getVersion: () => '0.0.0-test',
  getAppPath: () => process.cwd(),
  setPath: () => {}
}

export class BrowserWindow {
  static getAllWindows() { return [] }
}

export const ipcMain = { handle() {}, on() {}, removeHandler() {} }
export const shell = { openExternal() {} }
export const dialog = { showMessageBoxSync() { return 0 }, showOpenDialogSync() { return [] } }
export const nativeImage = { createFromPath() { return {} } }
export const Menu = { setApplicationMenu() {}, buildFromTemplate() { return {} } }
export const Tray = class {}
export const Notification = class {}
export const session = { defaultSession: {} }
export const screen = { getPrimaryDisplay() { return { workAreaSize: { width: 0, height: 0 } } } }
export const clipboard = { writeText() {} }
export const powerMonitor = { on() {} }
export const autoUpdater = { on() {} }

export default { app, BrowserWindow, ipcMain, shell, dialog, nativeImage, Menu, Tray, Notification, session, screen, clipboard, powerMonitor, autoUpdater }
