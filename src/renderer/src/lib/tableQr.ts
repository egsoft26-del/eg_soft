import { supabase } from './supabase'
import { currentMachineId, readSyncConfig, syncRegistered } from './branchSync'
import { qrSvg } from './qr'

// جدول أكواد QR للطاولات: كل طاولة ليها كود بيودي على صفحة الطاولة على الموقع،
// والورقة A4 بتتشال عليها الأكواد وتتلزق على الطاولات.
// الرابط بييجي جاهز من اللوحة (sync_dining_tables) — إحنا ما بنكوّنش رابط من رقم،
// لأن كل طاولة ليها توكن عشوائي مش رقم.

export const QR_SHEET_PER_PAGE = 12
export const QR_SHEET_COLUMNS = 3
export const QR_MIN_MM = 22

export type TableQrRow = { label: string; url: string; active: boolean }

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// بنبعت للوحة أرقام الطاولات اللي عندنا في الفرع، وهي بترجّع كل طاولات الفرع
// بأرقامها وتوكنها ورابطها الجاهز. اللي اتقفل من اللوحة بيرجع active=false.
export const fetchTableQrRows = async (labels: string[]): Promise<{ ok: boolean; rows: TableQrRow[]; created: number; message: string }> => {
  const config = readSyncConfig()
  if (!supabase || !syncRegistered(config)) return { ok: false, rows: [], created: 0, message: 'الفرع لسه مش متسجل على الموقع.' }
  try {
    const result = await supabase.rpc('sync_dining_tables', {
      p_branch_id: config.branchId,
      p_ingest_key: config.ingestKey,
      p_machine_id: await currentMachineId(),
      p_labels: labels.map(label => String(label).trim()).filter(Boolean),
    })
    if (result.error) return { ok: false, rows: [], created: 0, message: result.error.message || 'تعذر جلب أكواد الطاولات.' }
    const body = (result.data || {}) as Record<string, unknown>
    if (body.ok === false) return { ok: false, rows: [], created: 0, message: String(body.error || 'تعذر جلب أكواد الطاولات.') }
    const list = Array.isArray(body.tables) ? body.tables as Record<string, unknown>[] : []
    // الترتيب زي ما اللوحة رجّعته (أرقام: 2 قبل 10)، مش بترتيب أبجدي.
    const rows = list.map(row => ({ label: String(row.label ?? ''), url: String(row.url ?? ''), active: row.active !== false })).filter(row => row.label && row.url)
    return { ok: true, rows, created: Number(body.created || 0) || 0, message: '' }
  } catch (error) { return { ok: false, rows: [], created: 0, message: error instanceof Error ? error.message : String(error) } }
}

// الأكواد المتقفلة من اللوحة ما بتتطبعش، عشان ما حدش يلزق كود مش شغال.
export const buildTableQrSheetHtml = (input: { shopName: string; rows: TableQrRow[] }): string => {
  const rows = input.rows.filter(row => row.active && row.url)
  const pages: TableQrRow[][] = []
  for (let index = 0; index < rows.length; index += QR_SHEET_PER_PAGE) pages.push(rows.slice(index, index + QR_SHEET_PER_PAGE))
  const cells = (items: TableQrRow[]) => items.map(row =>
    '<div class="cell"><div class="num">' + escape(row.label) + '</div>' + qrSvg(row.url, 132) + '</div>'
  ).join('')
  const body = pages.map(items => '<section class="sheet">' + cells(items) + '</section>').join('')
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>أكواد QR للطاولات</title><style>' +
    '@page{size:A4 portrait;margin:10mm}' +
    'body{font-family:Arial,Tahoma,sans-serif;margin:0;color:#111}' +
    '.sheet{display:grid;grid-template-columns:repeat(' + QR_SHEET_COLUMNS + ',1fr);gap:6mm;break-after:page}' +
    '.sheet:last-child{break-after:auto}' +
    // خطوط القص: حدود متقطعة حوالين كل كود، والمقص بيمشي عليها.
    '.cell{border:1px dashed #9ca3af;border-radius:3mm;padding:3mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;break-inside:avoid;min-height:58mm}' +
    '.cell .num{font-size:16pt;font-weight:700;line-height:1}' +
    '.cell svg{width:' + QR_MIN_MM + 'mm;height:' + QR_MIN_MM + 'mm}' +
    '</style></head><body>' + body + '</body></html>'
}
