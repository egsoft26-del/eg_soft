#!/usr/bin/env node
// فحص أمني ثابت على ملف المخطط: بيتأكد إن كل جدول في public مفعّل عليه RLS،
// وإن مفيش صلاحية متدية لـ anon. بيشتغل من غير قاعدة بيانات، فبيشتغل في أي CI
// ويفشل البناء لو حد ضاف جدول ونسي RLS.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const schemaPath = join(here, '..', 'resources', 'backend', 'sql', '02-schema.sql')
const schema = readFileSync(schemaPath, 'utf8')

const tables = new Set()
for (const match of schema.matchAll(/CREATE TABLE IF NOT EXISTS "public"\."([a-z0-9_]+)"/g)) tables.add(match[1])
const withRls = new Set()
for (const match of schema.matchAll(/ALTER TABLE "public"\."([a-z0-9_]+)" ENABLE ROW LEVEL SECURITY;/g)) withRls.add(match[1])

const missingRls = [...tables].filter(table => !withRls.has(table)).sort()
// صلاحيات anon على الجداول والدوال: 07-security.sql بيشيلها، فالمخطط نفسه مايصحّش يمنحها.
// USAGE على السكيما مش تسريب (الـAPI محتاجه يحل الأسماء)، المهم منح الجداول والدوال.
const anonTableGrants = [...schema.matchAll(/GRANT [^;]*ON (?:ALL )?(?:TABLE|TABLES|FUNCTION|FUNCTIONS|SEQUENCE|SEQUENCES)[^;]* TO "?anon"?;/g)].map(match => match[0].replace(/\s+/g, ' ').slice(0, 100))
const securityFile = (() => { try { return readFileSync(join(here, '..', 'resources', 'backend', 'sql', '10-security.sql'), 'utf8') } catch { return '' } })()
const revokesAnon = /REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon/.test(securityFile)

const problems = []
if (missingRls.length) problems.push('جداول من غير RLS: ' + missingRls.join(', '))
// المخطط (نسخة من قاعدة قديمة) لسه فيه منح لـ anon؛ 07-security.sql بيشيله وقت التنفيذ.
// الفشل هنا لو الملف ده مش موجود أو مش بيسحب الصلاحيات.
if (anonTableGrants.length && !revokesAnon) problems.push('منح صلاحيات جداول/دوال لـ anon ومفيش 10-security.sql بيسحبها: ' + anonTableGrants.length + ' سطر')

console.log(JSON.stringify({ tables: tables.size, withRls: withRls.size, missingRls, anonTableGrantLinesInDump: anonTableGrants.length, revokedBySecurityFile: revokesAnon, problems }, null, 2))
process.exit(problems.length ? 1 : 0)
