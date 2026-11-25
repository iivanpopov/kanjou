// low/cli (chunk 1)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { assert, assertEqual, cleanupOnExit, run } from './lib.mjs'
import { CLI, TSCONFIG, project, spawn, unusedKeys } from './cli-common.mjs'

cleanupOnExit()

const CATALOG = {
  'locales/en.ts': "export default { a: 'A', b: 'B', c: 'C' }\n",
}
const CONFIG = { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } }

function checkNoVersionFlag() {
  for (const flag of ['--version', '-v']) {
    const result = spawn([flag])
    assertEqual(result.code, 0, `${flag} exit code`)
    assert(/Usage:/i.test(result.stdout), `${flag} did not print help`)
    assert(!/\b\d+\.\d+\.\d+\b/.test(result.stdout), `${flag} unexpectedly printed a version number`)
  }
}

function checkEpipe() {
  const keys = Array.from({ length: 20000 }, (_, i) => `key_${i}`)
  const root = project(
    {
      'tsconfig.json': TSCONFIG,
      'src/app.ts': "import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\n",
      'locales/en.ts': `export default { ${keys.map((k) => `${k}: 'v'`).join(', ')} }\n`,
    },
    CONFIG,
  )
  let result
  try {
    result = execFileSync(
      'bash',
      ['-c', `"${process.execPath}" "${CLI}" unused 2>epipe.err | head -1; cat epipe.err`],
      { cwd: root, encoding: 'utf8', stdio: 'pipe' },
    )
  } catch (err) {
    result = `${err.stdout ?? ''}${err.stderr ?? ''}`
  }
  const text = String(result)
  assert(/EPIPE/.test(text), `the pipeline did not report EPIPE: ${text.slice(0, 300)}`)
  assert(/Unhandled 'error' event|node:events/.test(text), `unexpected EPIPE output: ${text.slice(0, 300)}`)
}

async function checkTemplateSubstitutions() {
  const unused = await unusedKeys(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
declare const a: 'a'
declare const b: 'b'
export const v = t(\`\${a}\${b}\`)
`,
    ['a', 'ab', 'b'],
  )
  assertEqual(unused.join(','), 'a,ab,b', 'the template literal was resolved')
}

async function checkCommaExpression() {
  const unused = await unusedKeys(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
export const v = (0, t)('a')
`,
    ['a', 'b', 'c'],
  )
  assertEqual(unused.join(','), 'a,b,c', 'the comma-expression call was recognized')
}

async function checkAliasedBinding() {
  const unused = await unusedKeys(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
const tr = t
export const v = tr('a')
`,
    ['a', 'b', 'c'],
  )
  assertEqual(unused.join(','), 'a,b,c', 'the aliased translator was followed')
}

function checkRawOutputInterpolation() {
  const keys = ['esc\u001b[31mred', 'line\nbreak', 'quote"key']
  const root = project(
    {
      'tsconfig.json': TSCONFIG,
      'src/app.ts': "import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\n",
      'locales/en.ts': `export default { ${keys.map((k) => `${JSON.stringify(k)}: 'v'`).join(', ')} }\n`,
    },
    CONFIG,
  )
  const result = spawn(['unused'], { cwd: root })
  assertEqual(result.code, 0, 'exit code')
  assert(result.stdout.includes('\u001b[31m'), 'the ANSI escape was stripped from the output')
  assert(result.stdout.split('\n').length > keys.length, 'the newline inside a key did not split the output')
}

function checkForceColor() {
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    CONFIG,
  )
  const forced = spawn(['compile'], { cwd: root, env: { FORCE_COLOR: '0' } })
  assertEqual(forced.code, 0, 'exit code')
  assert(forced.stdout.includes('\u001b['), `FORCE_COLOR=0 still produced no ANSI, unexpected: ${JSON.stringify(forced.stdout)}`)
  const noColor = spawn(['compile'], { cwd: root, env: { NO_COLOR: '1' } })
  assert(!noColor.stdout.includes('\u001b['), 'NO_COLOR=1 still emitted ANSI')
}

function checkJitiCacheTmpdir() {
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    CONFIG,
  )
  const tmp = path.join(root, 'tmp')
  fs.mkdirSync(tmp, { recursive: true })
  const result = spawn(['compile'], { cwd: root, env: { TMPDIR: tmp } })
  assertEqual(result.code, 0, 'exit code')
  const found = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else found.push(file)
    }
  }
  walk(tmp)
  assert(found.length > 0, 'the compile left no jiti cache files in TMPDIR')
  assert(found.some((f) => f.endsWith('.mjs')), `no transpiled .mjs cache file: ${found.join(',')}`)
}

await run([
  { id: 'BUG-cli-2', title: 'no --version support', check: checkNoVersionFlag },
  { id: 'BUG-cli-9', title: 'a closing pipe crashes with an unhandled EPIPE', check: checkEpipe },
  { id: 'BUG-cli-12', title: 'template literals of substitutions are not resolved', check: checkTemplateSubstitutions },
  { id: 'BUG-cli-13', title: 'a comma-expression call is not recognized', check: checkCommaExpression },
  { id: 'BUG-cli-14', title: 'an aliased translator binding is not followed', check: checkAliasedBinding },
  { id: 'BUG-cli-17', title: 'keys are interpolated raw into the output', check: checkRawOutputInterpolation },
  { id: 'BUG-cli-18', title: 'FORCE_COLOR=0 still emits ANSI', check: checkForceColor },
  { id: 'BUG-cli-21', title: 'transpiled locale copies persist in a shared jiti cache', check: checkJitiCacheTmpdir },
])
