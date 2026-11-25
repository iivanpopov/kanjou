// medium/cli (chunk 2)
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { findUnusedKeys } from '../../packages/cli/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, run, tmpdir } from './lib.mjs'

cleanupOnExit()

function perfProject(kind) {
  const root = tmpdir(`cli-33-${kind}`)
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'esnext',
        target: 'es2022',
        moduleResolution: 'bundler',
        skipLibCheck: true,
        noEmit: true,
      },
      include: ['src'],
    }),
  )
  if (kind === 'alias') {
    fs.writeFileSync(
      path.join(root, 'src', 'i18n.ts'),
      "import { createTranslate } from '@kanjou/react'\nexport const t = createTranslate({})\n",
    )
  }
  for (let file = 0; file < 100; file++) {
    let source =
      kind === 'alias'
        ? "import { t } from './i18n'\n"
        : "import { createTranslate } from '@kanjou/react'\nconst t = createTranslate({})\n"
    for (let call = 0; call < 10; call++) source += `export const v${call} = t('a')\n`
    fs.writeFileSync(path.join(root, 'src', `f${file}.ts`), source)
  }
  return root
}

function measure(root) {
  const start = performance.now()
  findUnusedKeys({ tsconfigPath: path.join(root, 'tsconfig.json'), allKeys: ['a'] })
  return performance.now() - start
}

const aliasProject = perfProject('alias')
const localProject = perfProject('local')
// Warm both once so the comparison is not dominated by cold module loading.
measure(aliasProject)
measure(localProject)

function checkAliasResolutionCost() {
  const alias = Math.min(measure(aliasProject), measure(aliasProject))
  const local = Math.min(measure(localProject), measure(localProject))
  assert(local > 0, `local control measured ${local}ms`)
  assert(
    alias / local > 2,
    `alias resolution was only ${(alias / local).toFixed(2)}x the local control (${alias.toFixed(0)}ms vs ${local.toFixed(0)}ms)`,
  )
  assert(alias > 150, `the alias run was unexpectedly fast (${alias.toFixed(0)}ms)`)
}

await run([
  {
    id: 'BUG-cli-33',
    title: 'unused resolves every call site alias through the TS API one at a time',
    check: checkAliasResolutionCost,
  },
])
