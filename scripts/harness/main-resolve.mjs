// خطّاف لاختبارات العملية الرئيسية: بيحوّل electron للبديل، وبيضيف امتداد .ts
// للاستيرادات النسبية اللي بتيجي من غير امتداد (electron-vite بيحلها وقت البناء).
import { pathToFileURL } from 'node:url'

const stub = new URL('./electron-stub.mjs', import.meta.url).href
const extensionless = /^\.{1,2}\//

export async function resolve(specifier, context, next) {
  if (specifier === 'electron' || specifier === 'electron/main') {
    return { url: stub, shortCircuit: true }
  }
  if (extensionless.test(specifier) && !/\.(ts|tsx|mjs|cjs|js|jsx|json)$/.test(specifier)) {
    try {
      return await next(specifier, context)
    } catch {
      return await next(specifier + '.ts', context)
    }
  }
  return next(specifier, context)
}
