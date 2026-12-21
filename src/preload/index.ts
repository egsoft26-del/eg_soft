import { contextBridge, ipcRenderer } from 'electron'

type PrinterTestArgs = { ipAddress: string; port: number; paperWidth: number }
type PrinterTestResult = { ok: boolean; message: string }
type PrintResult = { ok: boolean; message: string }
type PdfResult = { ok: boolean; canceled?: boolean; message: string; filePath?: string }
type ReceiptPrintArgs = { html: string; ipAddress: string; port: number; paperWidth: number; copies: number }

contextBridge.exposeInMainWorld('egsoft', {
  platform: process.platform,\n  openWindow: (page: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('egsoft:open-window', page),
  appName: 'EGSOFT',
  testPrinter: (args: PrinterTestArgs): Promise<PrinterTestResult> => ipcRenderer.invoke('egsoft:printer-test', args),
  printReceipt: (args: ReceiptPrintArgs): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print-receipt', args),
  printDocument: (html: string): Promise<PrintResult> => ipcRenderer.invoke('egsoft:print', html),
  exportPdf: (html: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-pdf', html, fileName),
  exportExcel: (workbook: string, fileName: string): Promise<PdfResult> => ipcRenderer.invoke('egsoft:export-excel', workbook, fileName)
})

export type EgsoftBridge = {
  platform: NodeJS.Platform\n  openWindow: (page: string) => Promise<{ ok: boolean; message?: string }>
  appName: string
  testPrinter: (args: PrinterTestArgs) => Promise<PrinterTestResult>
  printReceipt: (args: ReceiptPrintArgs) => Promise<PrintResult>
  printDocument: (html: string) => Promise<PrintResult>
  exportPdf: (html: string, fileName: string) => Promise<PdfResult>,
  exportExcel: (workbook: string, fileName: string) => Promise<PdfResult>
}

declare global {
  interface Window {
    egsoft: EgsoftBridge
  }
}
