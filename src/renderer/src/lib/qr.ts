import qrcode from 'qrcode-generator'

// QR Code حقيقي للفاتورة، بيترسم SVG جوه صفحة الطباعة نفسها.
// مفيش أي اتصال بالنت ولا صورة خارجية، فالفاتورة بتطبع على أي جهاز حتى لو الشبكة واقفة.
//
// الدرجة اللي بتقرا: الكود بيتولد بمستوى تصحيح M، ولو النص طويل عليه بيتولد بـ L
// (نفس النسخة، بيانات أقل للتصحيح). الرابط العادي للمنيو بيدخل في M من غير أي مشكلة،
// والرجوع لـ L بيمنع إن رابط طويل يطلع ورقة فاضية.
// الفشل مش بيتخبى: qrSvgResult بيرجع السبب مع النص، واللي بيطبع هو اللي يقرر يقوله.

export type QrResult = { svg: string; error: string; modules: number; dimension: number }

const LEVELS = ['M', 'L'] as const

const buildSvg = (value: string, level: (typeof LEVELS)[number], size: number) => {
  const bytes = new TextEncoder().encode(value)
  // QR بيتقرا UTF-8، فبنبعت الحروف العربية كبايتات UTF-8 بدل ما تتلخبط.
  let payload = ''
  for (const byte of bytes) payload += String.fromCharCode(byte)
  const code = qrcode(0, level)
  code.addData(payload, 'Byte')
  code.make()
  const modules = code.getModuleCount()
  const cell = Math.max(2, Math.floor(size / modules))
  const dimension = cell * modules
  let path = ''
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (code.isDark(row, column)) path += `M${column * cell} ${row * cell}h${cell}v${cell}h-${cell}z`
    }
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${dimension}" height="${dimension}" viewBox="0 0 ${dimension} ${dimension}" role="img" aria-label="QR"><rect width="${dimension}" height="${dimension}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`,
    modules,
    dimension,
  }
}

export const qrSvgResult = (value: unknown, size = 96): QrResult => {
  const text = String(value ?? '').trim()
  if (!text) return { svg: '', error: 'مفيش نص يتكتب في الكود.', modules: 0, dimension: 0 }
  let lastError = ''
  for (const level of LEVELS) {
    try {
      const built = buildSvg(text, level, size)
      return { svg: built.svg, error: '', modules: built.modules, dimension: built.dimension }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  // بندخل هنا لو الرابط أطول من أقصى مقاس للكود حتى بمستوى L.
  console.warn('[qr] generation failed', lastError)
  return {
    svg: '',
    error: 'الكود مش قادر يستوعب النص ده (' + new TextEncoder().encode(text).length + ' حرف): ' + lastError,
    modules: 0,
    dimension: 0,
  }
}

export const qrSvg = (value: unknown, size = 96) => qrSvgResult(value, size).svg
