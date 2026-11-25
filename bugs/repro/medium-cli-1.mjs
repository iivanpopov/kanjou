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

function checkBooleanFlag() {
  const root = fullUnionProject()
  const plain = spawn(['unused'], { cwd: root })
  const explicitFalse = spawn(['unused', '--ignore-full-catalog-union=false'], { cwd: root })
  const negated = spawn(['unused', '--no-ignore-full-catalog-union'], { cwd: root })
  assertEqual(outputKeys(plain), 'b,c,d', 'baseline output')
  assertEqual(outputKeys(negated), 'b,c,d', 'negated flag output')
  assertEqual(outputKeys(explicitFalse), 'a,b,c,d', '--ignore-full-catalog-union=false output')
}

function checkNumericTsconfig() {
  const root = project({ 'tsconfig.json': TSCONFIG, 'src/app.ts': "const a = 1\n", ...LOCALES }, BASE_CONFIG)
  const result = spawn(['unused', '--tsconfig', '2024'], { cwd: root })
  assert(!result.timedOut, 'the CLI hung')
  assertEqual(result.code, 1, 'exit code')
  assert(/paths\[0\].*must be of type string|Received type number/.test(result.stderr), `unexpected stderr: ${result.stderr}`)
}

async function checkInvalidReferences() {
  const root = project({
    'tsconfig.json': JSON.stringify({ ...JSON.parse(TSCONFIG), references: 5 }),
    'src/app.ts': "const a = 1\n",
  })
  const { findUnusedKeys } = await import('../../packages/cli/dist/index.mjs')
  const err = catchError(
    () => findUnusedKeys({ tsconfigPath: path.join(root, 'tsconfig.json'), allKeys: ['a'] }),
    'findUnusedKeys',
  )
  assert(err instanceof TypeError, `expected TypeError, got ${err.constructor.name}`)
  assert(/is not iterable/.test(err.message), `unexpected error: ${err.message}`)
}

async function checkExtendsCycleHangs() {
  const root = project({
    'tsconfig.json': JSON.stringify({
      extends: './tsconfig.json',
      compilerOptions: { strict: true },
      include: ['src'],
    }),
    'src/app.ts': "import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\nt('a')\n",
    ...LOCALES,
  }, BASE_CONFIG)
  const result = spawn(['unused'], { cwd: root, timeout: 400 })
  assert(result.timedOut, `the command finished with code ${result.code} instead of hanging`)
}

async function checkCastDeclaration() {
  const root = unusedProject(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()!
t('a')
`,
  )
  const { findUnusedKeys } = await import('../../packages/cli/dist/index.mjs')
  const unused = findUnusedKeys({ tsconfigPath: path.join(root, 'tsconfig.json'), allKeys: ['a', 'b', 'c'] })
  assertEqual(unused.join(','), 'a,b,c', 'the cast translator was not recognized')
}

function checkNodeEnvTestSilences() {
  const root = project({ 'tsconfig.json': TSCONFIG, 'src/app.ts': UNION_SOURCE, ...LOCALES }, BASE_CONFIG)
  const normal = spawn(['unused'], { cwd: root })
  const test = spawn(['unused'], { cwd: root, env: { NODE_ENV: 'test' } })
  assertEqual(outputKeys(normal), 'b,c,d', 'baseline output')
  assertEqual(test.code, 0, 'test-mode exit code')
  assertEqual(test.stdout.trim(), '', 'test mode printed output')
}

await run([
  { id: 'BUG-cli-3', title: '--ignore-full-catalog-union=false is treated as true', check: checkBooleanFlag },
  { id: 'BUG-cli-4', title: 'numeric --tsconfig values crash with an internal TypeError', check: checkNumericTsconfig },
  { id: 'BUG-cli-5', title: 'non-array tsconfig references crash with a raw TypeError', check: checkInvalidReferences },
  { id: 'BUG-cli-10', title: 'an extends cycle hangs unused forever', check: checkExtendsCycleHangs },
  { id: 'BUG-cli-11', title: 'a cast translator declaration is not recognized', check: checkCastDeclaration },
  { id: 'BUG-cli-19', title: 'NODE_ENV=test silences unused/compare', check: checkNodeEnvTestSilences },
])
