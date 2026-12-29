// بدء تشغيل خطّاف العملية الرئيسية قبل أي استيراد لكودها.
import { register } from 'node:module'

register('./main-resolve.mjs', import.meta.url)
