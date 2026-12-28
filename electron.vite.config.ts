import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } } }
  },
  renderer: {
    // The renderer root is src/renderer, but the project's .env file lives at the repository root.
    envDir: resolve(__dirname),
    resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [react()],
    root: resolve(__dirname, 'src/renderer'),
    // الملفات بتتحمل من file:// في النسخة المثبتة، فأي مسار بيبدأ بـ/ بيروح لجذر القرص (C:/) ومالوش وجود.
    base: './',
    // مقاطع الصوت الاحترافي بتتحط كملفات مستقلة مش base64 جوه الجافاسكريبت:
    // الحزمة تفضل صغيرة، والمقاطع تتقرا مرة وتتخزن في الكاش بدل ما تتحمّل مع كل تحميل للصفحة.
    build: {
      assetsInlineLimit: 0,
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') }
    }
  }
})
