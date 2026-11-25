// low/cli (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findUnusedKeys } from '../../../packages/cli/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run } from './lib.mjs'
import { TSCONFIG, project, spawn } from './cli-common.mjs'

cleanupOnExit()

const CONFIG = { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } }

function checkSingleFailureReported() {
  const root = project(
    {
      'locales/en.ts': "export default { hi: 'Hi' }\n",
      'locales/de.ts': "export default { a: { not: 'a string' } }\n",
      'locales/it.ts': "export default { b: [1, 2] }\n",
    },
    CONFIG,
  )
  const result = spawn(['compile'], { cwd: root })
  assertEqual(result.code, 1, 'exit code')
  const invalidLines = result.stderr.split('\n').filter((line) => /Invalid/.test(line))
  assertEqual(invalidLines.length, 1, `expected one reported failure, got:\n${result.stderr}`)
  assert(/de\.ts|it\.ts/.test(result.stderr), `the error does not name a locale: ${result.stderr}`)
}

function checkEnginesMismatch() {
  const cli = JSON.parse(fs.readFileSync(repo('packages', 'cli', 'package.json'), 'utf8'))
  const cac = JSON.parse(fs.readFileSync(repo('packages', 'cli', 'node_modules', 'cac', 'package.json'), 'utf8'))
  assertEqual(cli.engines.node, '>=20', 'cli engines')
  assert(/>=20\.19\.0/.test(cac.engines.node), `cac engines: ${cac.engines.node}`)
}

function checkCompareQuadratic() {
  const dist = fs.readFileSync(repo('packages', 'cli', 'dist', 'index.mjs'), 'utf8')
  const start = dist.indexOf('function reportMissingKeys')
  assert(start !== -1, 'reportMissingKeys is gone')
  const body = dist.slice(start, dist.indexOf('\n}', start))
  const localeLoop = body.indexOf('for (const locale of locales)')
  const otherLoop = body.indexOf('for (const other of locales)')
  const keyLoop = body.indexOf('for (const key of otherKeys)')
  assert(localeLoop !== -1 && otherLoop !== -1 && keyLoop !== -1, `the nested loops are gone:\n${body.slice(0, 400)}`)
  assert(localeLoop < otherLoop && otherLoop < keyLoop, 'the loops are no longer nested per locale pair')
  assert(otherLoop < body.indexOf('missingKeyOrigins.size'), 'the per-pair scan no longer precedes the report')
}

await run([
  { id: 'BUG-cli-24', title: 'only the first broken locale is reported', check: checkSingleFailureReported },
  { id: 'BUG-cli-29', title: 'engines.node contradicts the dependency graph', check: checkEnginesMismatch },
  { id: 'BUG-cli-32', title: "compare's missing-key report is O(locales² × keys)", check: checkCompareQuadratic },
])
