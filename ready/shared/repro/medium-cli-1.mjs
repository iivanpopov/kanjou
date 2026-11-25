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

async function checkPartialCompileOutput() {
  const root = project(
    {
      'locales/en.ts': "export default { bad: 'Hi {$x' }\n",
      'locales/fr.ts': "export default { hello: 'Bonjour' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    BASE_CONFIG,
  )
  const result = spawn(['compile'], { cwd: root })
  assertEqual(result.code, 1, 'compile exit code')
  assert(/Invalid message "bad"/.test(result.stderr), `unexpected stderr: ${result.stderr}`)
  assert(fs.existsSync(path.join(root, 'generated', 'fr.js')), 'the successful locale was not written after the failure')
}

function checkThenableLocaleSilenced() {
  const root = project(
    {
      'locales/en.ts': "export default { then: () => {}, a: 'A' }\n",
      'locales/fr.ts': "export default { a: 'B' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    BASE_CONFIG,
  )
  const result = spawn(['compile'], { cwd: root })
  assertEqual(result.code, 0, 'compile exit code')
  assertEqual(result.stdout.trim(), '', 'compile printed output')
  assertEqual(result.stderr.trim(), '', 'compile wrote to stderr')
  assertEqual(fs.existsSync(path.join(root, 'generated', 'en.js')), false, 'the thenable locale was compiled')
}

await run([
  { id: 'BUG-cli-6', title: 'compile leaves partial output when one locale fails', check: checkPartialCompileOutput },
  { id: 'BUG-cli-22', title: 'a thenable locale makes commands exit 0 with no output', check: checkThenableLocaleSilenced },
])
