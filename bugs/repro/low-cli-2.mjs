// low/cli (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findUnusedKeys } from '../../packages/cli/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run } from './lib.mjs'
import { TSCONFIG, project, spawn } from './cli-common.mjs'

cleanupOnExit()

const CONFIG = { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } }

function checkDoubleDash() {
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    CONFIG,
  )
  const beforeDash = spawn(['--', 'compile'], { cwd: root })
  assertEqual(beforeDash.code, 0, 'exit code for `-- compile`')
  assert(/Usage:/i.test(beforeDash.stdout), '`-- compile` did not print help')
  assertEqual(fs.existsSync(path.join(root, 'generated')), false, '`-- compile` unexpectedly compiled')

  const afterDash = spawn(['compile', '--', 'typo-arg'], { cwd: root })
  assertEqual(afterDash.code, 0, 'exit code for `compile -- typo-arg`')
  assert(fs.existsSync(path.join(root, 'generated', 'en.js')), '`compile -- typo-arg` did not compile')
}

function checkDtsFieldError() {
  const root = project(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n" },
    { baseLocale: 'en', localesDir: './locales', dts: { outDir: 5 } },
  )
  const result = spawn(['generate'], { cwd: root })
  assertEqual(result.code, 1, 'exit code')
  assert(/dts: Invalid input/.test(result.stderr), `unexpected stderr: ${result.stderr}`)
  assert(!/outDir/.test(result.stderr), 'the invalid field was named (bug fixed?)')
}

function checkEmptyCommand() {
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    CONFIG,
  )
  const empty = spawn(['', 'compile'], { cwd: root })
  assertEqual(empty.code, 0, 'exit code')
  assertEqual(empty.stdout.trim(), '', 'stdout')
  assertEqual(empty.stderr.trim(), '', 'stderr')
  assertEqual(fs.existsSync(path.join(root, 'generated')), false, 'the rest of the command line ran')

  const control = spawn(['compile'], { cwd: root })
  assertEqual(control.code, 0, 'control exit code')
  assert(fs.existsSync(path.join(root, 'generated', 'en.js')), 'the control compile did not run')
}

function checkPackWithoutDist() {
  const pkg = JSON.parse(fs.readFileSync(repo('packages', 'cli', 'package.json'), 'utf8'))
  assertEqual(pkg.scripts.prepack, undefined, 'a prepack script now exists')
  assertEqual(typeof pkg.scripts.prepublishOnly, 'string', 'prepublishOnly disappeared')
  const tracked = execFileSync('git', ['ls-files', 'packages/cli/dist'], { cwd: repo(), encoding: 'utf8' }).trim()
  assertEqual(tracked, '', 'dist is tracked by git')
  let ignored = ''
  try {
    ignored = execFileSync('git', ['check-ignore', '-v', 'packages/cli/dist/cli.mjs'], { cwd: repo(), encoding: 'utf8' }).trim()
  } catch {}
  assert(/dist/.test(ignored), `dist is not gitignored: ${ignored}`)
  assert(pkg.files.includes('dist'), 'files no longer lists dist')
}

function checkDeepAstWalk() {
  const expression = Array.from({ length: 2500 }, () => '1').join('+')
  const root = project({
    'tsconfig.json': TSCONFIG,
    'src/app.ts': `export const v = ${expression}\n`,
  })
  const err = catchError(
    () => findUnusedKeys({ tsconfigPath: path.join(root, 'tsconfig.json'), allKeys: [] }),
    'findUnusedKeys',
  )
  assert(err instanceof RangeError, `expected RangeError, got ${err.constructor.name}`)
  assert(/Maximum call stack size exceeded/.test(err.message), `unexpected error: ${err.message}`)
}

await run([
  { id: 'BUG-cli-25', title: 'everything after `--` bypasses command validation', check: checkDoubleDash },
  { id: 'BUG-cli-26', title: 'invalid dts sub-fields collapse to "Invalid input"', check: checkDtsFieldError },
  { id: 'BUG-cli-30', title: 'an empty command exits 0 and skips the rest', check: checkEmptyCommand },
  { id: 'BUG-cli-31', title: 'npm pack of a clean checkout has no dist', check: checkPackWithoutDist },
  { id: 'BUG-cli-34', title: 'the AST walk overflows on a 2,500-deep expression', check: checkDeepAstWalk },
])
