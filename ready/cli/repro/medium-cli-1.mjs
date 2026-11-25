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

function checkMissingExtendsDiagnostics() {
  const root = project({
    'tsconfig.json': JSON.stringify({
      extends: './tsconfig.base.json',
      compilerOptions: { strict: true, module: 'esnext', target: 'es2022', moduleResolution: 'bundler', skipLibCheck: true },
      include: ['src'],
    }),
    'src/i18n.ts': "import { createTranslate } from '@kanjou/react'\nexport const t = createTranslate({})\n",
    'src/app.ts': "import { t } from '@/i18n'\nexport const v = t('a')\n",
    ...THREE_LOCALES,
  }, BASE_CONFIG)
  const result = spawn(['unused'], { cwd: root })
  assertEqual(result.code, 0, 'exit code')
  assertEqual(outputKeys(result), 'a,b,c', 'every key should be reported unused')
  assertEqual(result.stderr.trim(), '', 'a diagnostic leaked to stderr')
}

await run([
  { id: 'BUG-cli-16', title: 'project diagnostics are never surfaced', check: checkMissingExtendsDiagnostics },
])
