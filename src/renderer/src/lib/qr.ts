import qrcode from 'qrcode-generator'

// QR Code حقيقي للفاتورة، بيترسم SVG جوه صفحة الطباعة نفسها.
// مفيش أي اتصال بالنت ولا صورة خارجية، فالفاتورة بتطبع على أي جهاز حتى لو الشبكة واقفة.
export const qrSvg = (value: unknown, size = 96) => {
  const text = String(value ?? '').trim()
  if (!text) return ''
  try {
    // QR بيتقرا UTF-8، فبنبعت الحروف العربية كبايتات UTF-8 بدل ما تتلخبط.
    const bytes = new TextEncoder().encode(text)
    let payload = ''
    for (const byte of bytes) payload += String.fromCharCode(byte)
    const code = qrcode(0, 'M')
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
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${dimension}" height="${dimension}" viewBox="0 0 ${dimension} ${dimension}" role="img" aria-label="QR"><rect width="${dimension}" height="${dimension}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`
  } catch (error) {
    console.warn('[qr] generation failed', error)
    return ''
  }
}
