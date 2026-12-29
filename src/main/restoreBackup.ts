// استرجاع نسخة احتياطية على قاعدة التشغيل.
//
// الترتيب ثابت ومقصود:
//   1) نسخة أمان من الوضع الحالي (قبل أي حاجة) — عشان الاسترجاع نفسه يكون قابل للتراجع.
//   2) وقف القاعدة (مفيش أي قراءة ولا كتابة من البرنامج وقت الاستبدال).
//   3) استبدال القاعدة من الملف المختار.
//   4) تشغيل القاعدة تاني، والتأكد إنها فتحت.
// لو الاستبدال فشل بعد ما بدأ، بنرجّع نسخة الأمان مكانه.
//
// المنطق هنا منفصل عن Electron وعن Postgres، فبيتختبر من غير قاعدة حقيقية.
export type RestoreDeps = {
  /** نسخة أمان من الوضع الحالي، بترجع مسارها */
  safetyBackup: () => Promise<{ ok: boolean; path: string; message: string }>
  /** وقف القاعدة قبل الاستبدال */
  stopBackend: () => Promise<void>
  /** استبدال القاعدة من الملف: مسح الجداول الحالية وترجيع الملف */
  replaceDatabase: (file: string) => Promise<{ ok: boolean; message: string }>
  /** ترجيع نسخة الأمان لو الاستبدال فشل بعد ما بدأ */
  recover: (safetyPath: string) => Promise<{ ok: boolean; message: string }>
  /** تشغيل القاعدة تاني بعد الاسترجاع */
  startBackend: () => Promise<void>
  /** التأكد إن القاعدة فتحت والبيانات موجودة */
  verify: () => Promise<{ ok: boolean; message: string }>
  log?: (message: string) => void
}

export type RestoreResult = {
  ok: boolean
  /** الخطوة اللي وقف عندها: safety | stop | replace | recover | start | verify | done */
  step: string
  safetyPath: string
  message: string
}

const fail = (step: string, message: string, safetyPath = ''): RestoreResult => ({ ok: false, step, safetyPath, message })

export const runRestore = async (file: string, deps: RestoreDeps): Promise<RestoreResult> => {
  if (!file) return fail('file', 'مفيش ملف نسخة احتياطية محدد.')
  const log = (message: string) => deps.log?.(message)

  // 1) نسخة أمان الأول. من غيرها مفيش استرجاع.
  const safety = await deps.safetyBackup()
  if (!safety.ok) {
    log('restore: safety backup failed: ' + safety.message)
    return fail('safety', 'الاسترجاع ما بدأش: نسخة الأمان من الوضع الحالي فشلت. ' + (safety.message || ''))
  }

  // 2) وقف القاعدة
  try {
    await deps.stopBackend()
  } catch (error) {
    log('restore: stop backend failed: ' + String(error))
    return fail('stop', 'تعذر إيقاف قاعدة البيانات قبل الاسترجاع: ' + String(error), safety.path)
  }

  // 3) الاستبدال
  const replaced = await deps.replaceDatabase(file)
  if (!replaced.ok) {
    log('restore: replace failed: ' + replaced.message)
    // القاعدة ممكن تكون نص استرجاع: بنرجّع نسخة الأمان
    const recovered = await deps.recover(safety.path)
    if (!recovered.ok) {
      log('restore: recovery failed: ' + recovered.message)
      return fail('recover', 'الاسترجاع فشل، وترجيع نسخة الأمان كمان فشل. نسخة الأمان محفوظة في: ' + safety.path + ' — ' + (recovered.message || ''), safety.path)
    }
    return fail('replace', 'الاسترجاع فشل، والبيانات رجعت زي ما كانت من نسخة الأمان. ' + (replaced.message || ''), safety.path)
  }

  // 4) تشغيل القاعدة تاني
  try {
    await deps.startBackend()
  } catch (error) {
    log('restore: start backend failed: ' + String(error))
    return fail('start', 'الاسترجاع تم، لكن قاعدة البيانات ما فتحتش تاني: ' + String(error), safety.path)
  }

  // 5) تحقق
  const verified = await deps.verify()
  if (!verified.ok) {
    log('restore: verify failed: ' + verified.message)
    return fail('verify', 'البيانات رجعت، لكن التأكد من القاعدة فشل: ' + (verified.message || ''), safety.path)
  }

  log('restore: done, safety copy at ' + safety.path)
  return { ok: true, step: 'done', safetyPath: safety.path, message: '' }
}
