// low/cli (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findUnusedKeys } from '../../../packages/cli/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run } from './lib.mjs'
import { TSCONFIG, project, spawn } from './cli-common.mjs'

cleanupOnExit()

const CONFIG = { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } }

function checkBaseLocaleDropsPath() {
  const root = project(
    { 'locales/fr.ts': "export default { hello: 'Bonjour' }\n" },
    { ...CONFIG, localesDir: './typo-locales-xyz' },
  )
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  const result = spawn(['unused'], { cwd: root })
  assertEqual(result.code, 1, 'exit code')
  assert(/Base locale "en" not found/.test(result.stderr), `unexpected stderr: ${result.stderr}`)
  assert(!result.stderr.includes('typo-locales-xyz'), 'the configured localesDir was shown')

  const dist = fs.readFileSync(repo('packages', 'cli', 'dist', 'index.mjs'), 'utf8')
  assert(/Base locale "\$\{config\.baseLocale\}" not found`,\s*\{\s*localesDir: config\.localesDir/.test(dist), 'the error no longer carries localesDir')
}

await run([
  { id: 'BUG-cli-23', title: 'the base-locale error drops the configured localesDir', check: checkBaseLocaleDropsPath },
])
