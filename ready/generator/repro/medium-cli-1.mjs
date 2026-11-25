// medium/cli (chunk 1)
import fs from 'node:fs'
import path from 'node:path'
import { assert, assertEqual, catchError, cleanupOnExit, run } from './lib.mjs'
import { TSCONFIG, capture, project, spawn, unusedProject, withCwd } from './cli-common.mjs'

cleanupOnExit()

const UNION_SOURCE = `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
declare const key: 'a' | 'x' | 'y' | 'z'
export const v = t(key)
`
const LOCALES = {
  'locales/en.ts': "export default { a: 'A', b: 'B', c: 'C', d: 'D' }\n",
}
const THREE_LOCALES = {
  'locales/en.ts': "export default { a: 'A', b: 'B', c: 'C' }\n",
}
const BASE_CONFIG = { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } }

function fullUnionProject() {
  return project({ 'tsconfig.json': TSCONFIG, 'src/app.ts': UNION_SOURCE, ...LOCALES }, BASE_CONFIG)
}

function outputKeys(result) {
  return result.stdout.trim().split('\n').filter(Boolean).sort().join(',')
}

async function checkNfcNfdLocales() {
  const nfc = 'caf\u00e9'
  const nfd = 'cafe\u0301'
  const root = project(
    {
      [`locales/${nfc}.ts`]: "export default { hello: 'NFC' }\n",
      [`locales/${nfd}.ts`]: "export default { hello: 'NFD' }\n",
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    BASE_CONFIG,
  )
  const result = spawn(['compile'], { cwd: root })
  assertEqual(result.code, 0, `compile failed: ${result.stderr}`)
  const files = fs.readdirSync(path.join(root, 'generated')).filter((f) => f.endsWith('.js'))
  assertEqual(files.length, 3, `expected three compiled locales, got ${files.join(',')}`)
  const raw = files.map((f) => [...f].map((c) => c.codePointAt(0).toString(16)).join(' '))
  assertEqual(new Set(files).size, 3, 'the two café spellings produced the same filename')
  assert(raw.some((hex) => hex.includes('63 61 66 e9')), 'the NFC filename is missing')
  assert(raw.some((hex) => hex.includes('63 61 66 65 301')), 'the NFD filename is missing')
}

await run([
  { id: 'BUG-cli-27', title: 'NFC/NFD locale spellings become two locales', check: checkNfcNfdLocales },
])
