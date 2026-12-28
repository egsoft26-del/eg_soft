#!/usr/bin/env node
// فحص مقاطع الصوت الاحترافي: لازم كل مقطع موجود، فاضي مش مسموح، ومفيش ملف زايد
// ولا اسم غلط. الصوت الاحترافي هو الصوت الوحيد للإعلان على شاشة الريسيبشن، فمقطع
// ناقص معناه إعلان مايشتغلش أو جملة ناقصة في محل شغال.
// بيشتغل من غير بناء، زي check-schema، ويفشل البناء لو الملفات ناقصة.
import { readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', 'src', 'renderer', 'src', 'assets', 'announcer')

const units = Array.from({ length: 20 }, (_, index) => 'n' + String(index).padStart(2, '0'))
const tens = Array.from({ length: 8 }, (_, index) => 't' + String((index + 2) * 10))
const hundreds = Array.from({ length: 9 }, (_, index) => 'h' + String(index + 1))
const phrases = ['phrase-order', 'phrase-table', 'phrase-ready']
const expected = {
  ar: [...units, ...tens, ...hundreds, 'and', ...phrases],
  en: [...units, ...tens, ...hundreds, ...phrases]
}

const problems = []
const sizes = {}
for (const [language, keys] of Object.entries(expected)) {
  let files = []
  try { files = readdirSync(join(root, language)) } catch { problems.push('مجلد المقاطع مش موجود: ' + language); continue }
  const present = new Set(files.map(file => file.replace(/\.[a-z0-9]+$/i, '')))
  const missing = keys.filter(key => !present.has(key))
  const extra = [...present].filter(key => !keys.includes(key))
  if (missing.length) problems.push(language + ': مقاطع ناقصة: ' + missing.join(', '))
  if (extra.length) problems.push(language + ': ملفات زيادة أو أسماء غلط: ' + extra.join(', '))
  let bytes = 0
  for (const key of keys) {
    const file = files.find(name => name.replace(/\.[a-z0-9]+$/i, '') === key)
    if (!file) continue
    const size = statSync(join(root, language, file)).size
    if (size < 500) problems.push(language + '/' + file + ': الملف فاضي أو مقطوع')
    bytes += size
  }
  sizes[language] = { clips: keys.length, bytes }
}

const totalBytes = Object.values(sizes).reduce((sum, entry) => sum + entry.bytes, 0)
console.log(JSON.stringify({ ...sizes, total_bytes: totalBytes, total_mb: Number((totalBytes / 1024 / 1024).toFixed(2)), problems }, null, 2))
process.exit(problems.length ? 1 : 0)
