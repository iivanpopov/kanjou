// medium/plugin
import fs from 'node:fs'
import path from 'node:path'
import { Generator, getConfig } from '../../../packages/generator/dist/index.mjs'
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

let sharedRoot = null
function checkImportedModuleNotWatched() {
  if (!sharedRoot) {
    sharedRoot = makeProject(
      {
        'locales/shared.ts': "export default { hello: 'SharedV1' }\n",
        'locales/en.ts': "import shared from './shared'\nexport default { hello: shared.hello }\n",
      },
      { baseLocale: 'en', localesDir: './locales' },
    )
  }
  const root = sharedRoot
  const sharedPath = path.join(root, 'locales', 'shared.ts')
  fs.writeFileSync(sharedPath, "export default { hello: 'SharedV1' }\n")
  const plugin = pluginAt(root)
  const ctx = makeContext()
  return load(plugin, '\0virtual:kanjou/en', ctx).then((first) => {
    assert(/SharedV1/.test(first), `initial output: ${first}`)
    const shared = path.join(root, 'locales', 'shared.ts')
    assert(!ctx.watched.includes(shared), `shared.ts is already a watch dependency: ${ctx.watched.join(',')}`)
    fs.writeFileSync(shared, "export default { hello: 'SharedV2' }\n")
    // The edit is visible on the next direct load, but no watcher depends on
    // shared.ts, so neither dev HMR nor build --watch will ever trigger it.
    return load(plugin, '\0virtual:kanjou/en', makeContext()).then((second) => {
      assert(!ctx.watched.includes(shared), 'shared.ts unexpectedly became a watch dependency')
      assert(/SharedV2/.test(second), `direct reload did not see the edit: ${second}`)
    })
  })
}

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

await run([
  { id: 'BUG-plugin-8', title: 'modules imported by a locale are not watch dependencies', check: checkImportedModuleNotWatched },
])
