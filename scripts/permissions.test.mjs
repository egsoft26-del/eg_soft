// قايمة الصلاحيات: كل صلاحية معرّفة لازم تكون مستخدمة في الكود (مفيش صلاحية ميتة)،
// وكل صلاحية مستخدمة لازم تكون معرّفة (مفيش صلاحية مستحيل تُمنح).
// node --experimental-strip-types --test scripts/permissions.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { allPermissionKeys } from '../src/renderer/src/lib/permissions.ts'

const root = 'src/renderer/src'
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path)
    else if (/\.(ts|tsx)$/.test(name)) files.push(path)
  }
}
walk(root)

const used = new Map()
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/canOpen\(\s*'([^']+)'/g)) {
    const set = used.get(match[1]) ?? new Set()
    set.add(file)
    used.set(match[1], set)
  }
}

test('every defined permission is checked somewhere in the app', () => {
  const dead = allPermissionKeys.filter(key => !used.has(key))
  assert.deepEqual(dead, [], 'صلاحيات معرّفة ومش متفحصة: ' + dead.join(', '))
})

test('every permission the code checks is defined in the list', () => {
  const undefinedKeys = [...used.keys()].filter(key => !allPermissionKeys.includes(key))
  assert.deepEqual(undefinedKeys, [], 'صلاحيات مستخدمة ومش معرّفة: ' + undefinedKeys.join(', '))
})

test('there are no duplicate keys', () => {
  const seen = new Set()
  const duplicates = []
  for (const key of allPermissionKeys) {
    if (seen.has(key)) duplicates.push(key)
    seen.add(key)
  }
  assert.deepEqual(duplicates, [])
})
