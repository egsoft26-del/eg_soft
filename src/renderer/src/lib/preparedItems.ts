// حسابات التحضير قبل أي كتابة على القاعدة: كم خامة هتتخصم، والناتج كام، والناقص إيه.
// نفس تحويل الوحدات اللي في الدالة recipe_quantity_in_stock_unit على القاعدة، عشان
// الشاشة تقول للكاشير نفس الرقم اللي الدالة هتحسبه بالظبط.

export type StockItem = { id: string; name: string; base_unit: string; quantity: number }
export type RecipeLine = { inventory_item_id: string; quantity: number; unit: string }

const grams = ['جرام', 'جم', 'g', 'gram', 'grams']
const kilos = ['كيلو', 'كجم', 'kg', 'كيلوجرام']
const mills = ['مل', 'مليلتر', 'ml', 'milliliter', 'milliliters']
const liters = ['لتر', 'l', 'liter', 'liters']

const normalizeUnit = (unit: unknown) => String(unit ?? '').trim().toLowerCase()

// بترجع الكمية بوحدة المخزن، أو null لو الوحدتين مش متوافقين (زي «قطعة» مع «كيلو»).
export const stockQuantity = (quantity: number, fromUnit: string, toUnit: string): number | null => {
  const from = normalizeUnit(fromUnit)
  const to = normalizeUnit(toUnit)
  const value = Number(quantity)
  if (!Number.isFinite(value) || !from || !to) return null
  if (from === to) return value
  if (grams.includes(from) && kilos.includes(to)) return value / 1000
  if (kilos.includes(from) && grams.includes(to)) return value * 1000
  if (mills.includes(from) && liters.includes(to)) return value / 1000
  if (liters.includes(from) && mills.includes(to)) return value * 1000
  return null
}

export const roundQuantity = (value: number) => Math.round(Number(value) * 1000) / 1000

export type BatchInput = { inventory_item_id: string; name: string; unit: string; required: number; available: number; short: boolean; reason: 'short' | 'unit' | 'missing' }

export type BatchPreview = {
  outputQuantity: number
  outputUnit: string
  inputs: BatchInput[]
  problems: string[]
  canPrepare: boolean
}

// معاينة دفعة تحضير: كمية الناتج، والخامات المطلوبة مقابل الرصيد الحالي.
export const previewBatch = (recipe: { output_quantity: number }, lines: RecipeLine[], batches: number, items: StockItem[]): BatchPreview => {
  const count = Number(batches)
  const problems: string[] = []
  const inputs: BatchInput[] = []
  const outputQuantity = roundQuantity(Number(recipe?.output_quantity || 0) * count)
  if (!Number.isFinite(count) || count <= 0) problems.push('عدد الدفعات لازم يكون أكبر من صفر')
  if (!(Number(recipe?.output_quantity) > 0)) problems.push('كمية الناتج في الوصفة لازم تكون أكبر من صفر')
  if (!lines.length) problems.push('الوصفة ملهاش خامات')

  const seen = new Set<string>()
  for (const line of lines) {
    const item = items.find(candidate => candidate.id === line.inventory_item_id)
    if (!item) {
      inputs.push({ inventory_item_id: line.inventory_item_id, name: 'خامة غير موجودة', unit: line.unit, required: 0, available: 0, short: true, reason: 'missing' })
      problems.push('فيه خامة في الوصفة مش موجودة في المخزن')
      continue
    }
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const required = stockQuantity(Number(line.quantity) * (count > 0 ? count : 0), line.unit, item.base_unit)
    if (required === null) {
      inputs.push({ inventory_item_id: item.id, name: item.name, unit: item.base_unit, required: 0, available: Number(item.quantity || 0), short: true, reason: 'unit' })
      problems.push('وحدة «' + item.name + '» في الوصفة مش متوافقة مع وحدة المخزن (' + item.base_unit + ')')
      continue
    }
    const rounded = roundQuantity(required)
    const available = Number(item.quantity || 0)
    inputs.push({ inventory_item_id: item.id, name: item.name, unit: item.base_unit, required: rounded, available, short: available < rounded, reason: 'short' })
  }

  return {
    outputQuantity,
    outputUnit: '',
    inputs,
    problems,
    canPrepare: problems.length === 0 && inputs.length > 0 && inputs.every(line => !line.short)
  }
}

// ملخص الوصفة بالكلام: «3 كيلو لبن + 1 كيلو كريمة = 6 كيلو صوص».
export const describeRecipe = (lines: RecipeLine[], items: StockItem[], outputQuantity: number, outputUnit: string) => {
  const parts = lines.map(line => {
    const item = items.find(candidate => candidate.id === line.inventory_item_id)
    return formatQuantity(Number(line.quantity)) + ' ' + String(line.unit || item?.base_unit || '') + ' ' + (item?.name || 'خامة')
  })
  const out = formatQuantity(Number(outputQuantity)) + ' ' + String(outputUnit || '')
  return (parts.join(' + ') || 'مفيش خامات') + ' = ' + out.trim()
}

export const formatQuantity = (value: number) => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 3 })
