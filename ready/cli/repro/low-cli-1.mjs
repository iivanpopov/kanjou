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

async function checkDynamicStringKey() {
  const dynamic = await unusedKeys(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
declare const key: string
export const v = t(key)
`,
    ['a', 'b', 'c'],
  )
  assertEqual(dynamic.join(','), 'a,b,c', 'a string-typed dynamic key did not discard the catalog')

  const union = await unusedKeys(
    `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
declare const key: 'a' | 'b' | 'c'
export const v = t(key)
`,
    ['a', 'b', 'c'],
  )
  assertEqual(union.join(','), '', 'a full union unexpectedly reports unused keys')
}

async function checkUnionCardinality() {
  const source = `import { useTranslate } from '@kanjou/react'
const t = useTranslate()
declare const key: 'a' | 'x' | 'y' | 'z'
export const v = t(key)
`
  const plain = await unusedKeys(source, ['a', 'b', 'c', 'd'])
  const flagged = await (async () => {
    const root = (await import('./cli-common.mjs')).unusedProject(source)
    const { findUnusedKeys } = await import('../../../packages/cli/dist/index.mjs')
    try {
      return findUnusedKeys({
        tsconfigPath: path.join(root, 'tsconfig.json'),
        allKeys: ['a', 'b', 'c', 'd'],
        ignoreFullCatalogUnion: true,
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })()
  assertEqual(plain.join(','), 'b,c,d', 'baseline output')
  assertEqual(flagged.join(','), 'a,b,c,d', 'the unrelated union did not discard every key')
}

await run([
  { id: 'BUG-cli-8', title: 'a dynamic string key reports every key unused', check: checkDynamicStringKey },
  { id: 'BUG-cli-15', title: 'the union flag uses cardinality instead of coverage', check: checkUnionCardinality },
])
