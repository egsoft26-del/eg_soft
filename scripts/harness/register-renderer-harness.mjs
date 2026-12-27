// بدء تشغيل الخطّافات قبل أي استيراد لكود الواجهة.
import { register } from 'node:module'

register('./renderer-resolve.mjs', import.meta.url)
