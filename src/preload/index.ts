import { contextBridge, ipcRenderer, webFrame } from 'electron'

webFrame.setZoomFactor(1)

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }
type PrinterTestResult = { ok: boolean; message: string }
type PrintResult = { ok: boolean; message: string }
type PdfResult = { ok: boolean; canceled?: boolean; message: string; filePath?: string }
type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number }

contextBridge.exposeInMainWorld('egsoft', {
  platform: process.platform,
  openWindow: (page: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:open-window', page),
  closeOtherWindows: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:close-other-windows'),
  setFullscreen: (enabled: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:set-fullscreen', enabled),
  setWindowSize: (width: number, height: number): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:set-window-size', width, height),
  setWindowTitle: (screenName: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('egsoft:set-window-title', screenName),
  appName: 'EGSOFT',
  testPrinter: (args: PrinterTestArgs): Promise<PrinterTestResult> => ipcRenderer.invoke('egsoft:printer-test', args),
  printReceipt: (args: ReceiptPrintArgs): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print-receipt', args),
  enqueueReceiptPrint: (job: { id: string; args: ReceiptPrintArgs }): Promise<{ ok: boolean; queued?: boolean; message: string }> => ipcRenderer.invoke('egsoft:enqueue-receipt-print', job),
  printDocument: (html: string): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print', html),
  exportPdf: (html: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-pdf', html, fileName),
  exportExcel: (workbook: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-excel', workbook, fileName)
})

export type EgsoftBridge = {
  platform: NodeJS.Platform;
  openWindow: (page: string) => Promise<{ ok: boolean; message?: string }>;
  closeOtherWindows: () => Promise<{ ok: boolean }>;
  setFullscreen: (enabled: boolean) => Promise<{ ok: boolean }>;
  setWindowSize: (width: number, height: number) => Promise<{ ok: boolean; message?: string }>;
  setWindowTitle: (screenName: string) => Promise<{ ok: boolean }>;
  appName: string
  testPrinter: (args: PrinterTestArgs) => Promise<PrinterTestResult>
  printReceipt: (args: ReceiptPrintArgs) => Promise<PrintResult>
  enqueueReceiptPrint: (job: { id: string; args: ReceiptPrintArgs }) => Promise<{ ok: boolean; queued?: boolean; message: string }>
  printDocument: (html: string) => Promise<PrintResult>
  exportPdf: (html: string, fileName: string) => Promise<PdfResult>,
  exportExcel: (workbook: string, fileName: string) => Promise<PdfResult>
}

declare global {
  interface Window {
    egsoft: EgsoftBridge
  }
}
