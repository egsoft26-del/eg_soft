// باركود Code 128 (المجموعة B) للفاتورة.
// الفاتورة كانت بتطبع نص "Barcode: ..." مكان الباركود، فالمستخدم بيكتب القيمة ومش بتترسم.
// هنا بنرسم الباركود نفسه SVG جوه صفحة الطباعة، بنفس طريقة الـQR: مفيش صورة خارجية ولا نت.
// جدول عروض الأعمدة والفراغات من ISO/IEC 15417 جدول 1 (107 رمز، 106 هو رمز التوقف).

const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

const START_B = 104
const START_C = 105
const STOP = 106
const QUIET_ZONE = 10

export const barcodeSupported = (value: unknown) => {
  const text = String(value ?? '')
  if (!text) return false
  for (const character of text) {
    const code = character.charCodeAt(0)
    if (code < 32 || code > 126) return false
  }
  return true
}

// قيم الرموز اللي بتترسم: البداية، البيانات، رقم التحقق، التوقف.
// الأرقام الزوجية بتترمز بالمجموعة C (رقمين في الرمز) عشان الباركود يبقى أقصر ويدخل في 58 مم.
export const barcodeValues = (value: unknown): number[] => {
  if (!barcodeSupported(value)) return []
  const text = String(value)
  const numeric = /^[0-9]+$/.test(text) && text.length % 2 === 0 && text.length >= 2
  const values = [numeric ? START_C : START_B]
  if (numeric) {
    for (let index = 0; index < text.length; index += 2) values.push(Number(text.slice(index, index + 2)))
  } else {
    for (const character of text) values.push(character.charCodeAt(0) - 32)
  }
  let sum = values[0]
  for (let index = 1; index < values.length; index += 1) sum += values[index] * index
  values.push(sum % 103)
  values.push(STOP)
  return values
}

// سلسلة الوحدات: 1 للعمود الأسود و0 للفراغ، من أول الرمز لآخره.
export const barcodeModules = (value: unknown) => {
  const values = barcodeValues(value)
  if (!values.length) return ''
  let modules = '0'.repeat(QUIET_ZONE)
  for (const symbol of values) {
    const pattern = PATTERNS[symbol]
    if (!pattern) return ''
    for (let index = 0; index < pattern.length; index += 1) {
      modules += (index % 2 === 0 ? '1' : '0').repeat(Number(pattern[index]))
    }
  }
  return modules + '0'.repeat(QUIET_ZONE)
}

// بيرسم الباركود بعرض البكسلات المتاح للورقة. أقل عرض للوحدة 1 بكسل عشان يفضل مقروء على 58 مم.
export const barcodeSvg = (value: unknown, availableWidth = 460, height = 46) => {
  const modules = barcodeModules(value)
  if (!modules) return ''
  const total = modules.length
  // لو القيمة طويلة لدرجة إن الوحدة تبقى أقل من بكسل، مش بنرسم باركود مش مقروء: الشاشة بتطبع القيمة كنص.
  if (total > availableWidth) return ''
  const unit = Math.max(1, Math.floor(availableWidth / total))
  const width = unit * total
  let bars = ''
  let index = 0
  while (index < total) {
    if (modules[index] === '1') {
      let run = 0
      while (index + run < total && modules[index + run] === '1') run += 1
      bars += `<rect x="${index * unit}" y="0" width="${run * unit}" height="${height}"/>`
      index += run
    } else index += 1
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="barcode" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/><g fill="#000">${bars}</g></svg>`
}
