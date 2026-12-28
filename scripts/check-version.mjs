#!/usr/bin/env node
// اسم الملف اللي بيتنزّل لازم يقول نفس رقم الإصدار اللي جوه البرنامج.
// electron-builder بيفهم الإصدار لازم يكون تلات أرقام (10.1.0)، والاسم اللي
// الناس بتشوفه رقمين (10.1)، فبنقارن الاتنين هنا بدل ما نكتشفها بعد البناء.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
const version = String(pkg.version || '')
const release = version.replace(/\.0$/, '')
const build = pkg.build || {}
const artifacts = [build.artifactName, build.portable?.artifactName].filter(Boolean)

const problems = []
if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push('إصدار package.json لازم يكون تلات أرقام: ' + version)
if (!artifacts.length) problems.push('مفيش artifactName في إعدادات البناء')
for (const name of artifacts) {
  if (!name.includes('-' + release + '-') && !name.includes('-' + release + '.')) {
    problems.push('اسم الملف "' + name + '" مش فيه الإصدار ' + release)
  }
}
console.log(JSON.stringify({ version, release, artifacts, problems }, null, 2))
process.exit(problems.length ? 1 : 0)
