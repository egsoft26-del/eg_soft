// خطّافات تحميل لاختبارات كود الواجهة من غير بناء:
// 1) موديول قاعدة البيانات بيتبدّل ببديل فاضي (الاختبار بيمسك fetch بنفسه).
// 2) الملفات اللي بتستورد بعضها من غير امتداد (زي ./deviceRole) بتتحل لملف .ts،
//    لأن node ما بيدوّرش على الامتدادات لوحده.
const stubUrl = new URL('./supabase-stub.mjs', import.meta.url).href
const RENDERER_LIB = '/src/renderer/src/lib/'

export const resolve = async (specifier, context, next) => {
  if (specifier === './supabase' && String(context.parentURL || '').includes(RENDERER_LIB)) {
    return { url: stubUrl, shortCircuit: true }
  }
  if (/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
    return next(specifier + '.ts', context)
  }
  return next(specifier, context)
}
