// medium/plugin
import fs from 'node:fs'
import path from 'node:path'
import { Generator, getConfig } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, run } from './lib.mjs'
import {
  buildStart,
  configResolved,
  hotUpdate,
  load,
  makeContext,
  makeProject,
  modulesFor,
  pluginAt,
  watchChange,
} from './plugin-common.mjs'

cleanupOnExit()

function checkTwoRoots() {
  const a = makeProject({ 'locales/en.ts': "export default { hello: 'FromA' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  const b = makeProject(
    { 'locales/en.ts': "export default { hello: 'FromB' }\n", 'locales/uk.ts': "export default { hello: 'UkB' }\n" },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const plugin = pluginAt(a)
  return load(plugin, '\0virtual:kanjou/en').then((first) => {
    assert(/FromA/.test(first), `first root output: ${first}`)
    configResolved(plugin, b)
    return load(plugin, '\0virtual:kanjou/en').then((second) => {
      assert(/FromB/.test(second), `after the second root the first root still wins: ${second}`)
      return load(plugin, '\0virtual:kanjou/uk').then((uk) => {
        assert(/UkB/.test(uk), `the never-before-loaded locale did not come from the second root: ${uk}`)
      })
    })
  })
}

let sharedRoot = null
let devRoot = null
let brokenRoot = null
function localeFixture(count) {
  const files = {}
  for (let i = 0; i < count; i++) {
    files[`locales/l${i}.ts`] = `export default { hello: 'Hello ${i}' }\n`
  }
  return makeProject(files, { baseLocale: 'l0', localesDir: './locales' })
}

const smallRoot = localeFixture(200)
const largeRoot = localeFixture(2000)

async function measureLoads(root, count) {
  const gen = new Generator(getConfig({}, root))
  await gen.virtual('l0')
  const start = performance.now()
  for (let i = 0; i < count; i++) await gen.virtual('l0')
  return performance.now() - start
}

async function checkVirtualQuadratic() {
  const small = await measureLoads(smallRoot, 50)
  const large = await measureLoads(largeRoot, 50)
  const smallPer = small / 50
  const largePer = large / 50
  assert(
    largePer > smallPer * 3,
    `per-module cost did not grow with locale count: ${smallPer.toFixed(3)}ms -> ${largePer.toFixed(3)}ms`,
  )
  assert(large > 30, `the 2000-locale virtual() loop was unexpectedly fast: ${large.toFixed(0)}ms`)
}

function checkBulkRescan() {
  const plugin = pluginAt(largeRoot)
  return buildStart(plugin).then(() => {
    const start = performance.now()
    const files = fs.readdirSync(path.join(largeRoot, 'locales')).map((f) => path.join(largeRoot, 'locales', f))
    return files
      .slice(0, 100)
      .reduce((p, file) => p.then(() => watchChange(plugin, file, { event: 'create' })), Promise.resolve())
      .then(() => {
        const elapsed = performance.now() - start
        assert(elapsed > 5, `100 structural events took only ${elapsed.toFixed(1)}ms`)
      })
  })
}

await run([
  { id: 'BUG-plugin-4', title: 'one plugin instance cannot serve two roots', check: checkTwoRoots },
  { id: 'BUG-plugin-27', title: 'every locale load re-lists localesDir (O(N²))', check: checkVirtualQuadratic },
  { id: 'BUG-plugin-29', title: 'every structural event rescans the whole localesDir', check: checkBulkRescan },
])
