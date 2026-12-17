import { contextBridge, ipcRenderer } from 'electron'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }
type PrinterTestResult = { ok: boolean; message: string }
type PrintResult = { ok: boolean; message: string }

contextBridge.exposeInMainWorld('egsoft', {
  platform: process.platform,
  appName: 'EGSOFT',
  testPrinter: (args: PrinterTestArgs): Promise<PrinterTestResult> => ipcRenderer.invoke('egsoft:printer-test', args),
  printDocument: (html: string): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print', html)
})

export type EgsoftBridge = {
  platform: NodeJS.Platform
  appName: string
  testPrinter: (args: PrinterTestArgs) => Promise<PrinterTestResult>
  printDocument: (html: string) => Promise<PrintResult>
}

declare global {
  interface Window {
    egsoft: EgsoftBridge
  }
}
