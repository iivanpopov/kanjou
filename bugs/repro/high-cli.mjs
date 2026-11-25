// high/cli — BUG-cli-1. Run: node bugs/repro/high-cli.mjs
import fs from 'node:fs'
import path from 'node:path'
import { assert, cleanupOnExit, run } from './lib.mjs'
import { project, spawn } from './cli-common.mjs'

cleanupOnExit()

function checkUnknownGlobalOption() {
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'package.json': JSON.stringify({ name: 'fixture', private: true, type: 'module' }),
    },
    { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } },
  )
  const result = spawn(['--bogus', 'compile'], { cwd: root })
  assert(!result.timedOut, 'the CLI hung on an unknown global option')
  assert(!result.code, `the CLI exited with ${result.code}: ${result.stderr}`)
  assert(/Usage:/i.test(result.stdout), 'the CLI did not print help')
  assert(/compile/.test(result.stdout), 'the help does not list the swallowed subcommand')
  assert(!fs.existsSync(path.join(root, 'generated')), 'the compile subcommand ran despite the unknown option')
}

await run([
  {
    id: 'BUG-cli-1',
    title: 'unknown global options are accepted and can swallow the subcommand',
    check: checkUnknownGlobalOption,
  },
])
