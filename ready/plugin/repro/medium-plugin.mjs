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
let devRoot = null
function checkNewLocaleNotNotified() {
  if (!devRoot) {
    devRoot = makeProject({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  }
  const root = devRoot
  const plugin = pluginAt(root)
  return buildStart(plugin).then(() => load(plugin, '\0virtual:kanjou/locales')).then(() =>
    load(plugin, '\0virtual:kanjou/en')).then(() => {
      const file = path.join(root, 'locales', 'de.ts')
      fs.writeFileSync(file, "export default { hello: 'Hallo' }\n")
      const env = modulesFor([]).environment
      return hotUpdate(plugin, file, [], env).then((result) => {
        const notified = Array.isArray(result) ? result.length : 0
        assertEqual(notified, 0, `a new locale unexpectedly produced ${notified} module updates`)
        return load(plugin, '\0virtual:kanjou/de').then((code) => {
          assert(/Hallo/.test(code), 'the new locale cannot be loaded directly either')
        })
      })
    })
}

let brokenRoot = null
function checkFailedLocaleNotADependency() {
  if (!brokenRoot) {
    brokenRoot = makeProject(
      { 'locales/en.ts': "export default { hi: 'Hi {$x' }\n" },
      { baseLocale: 'en', localesDir: './locales' },
    )
  }
  const root = brokenRoot
  fs.writeFileSync(path.join(root, 'locales', 'en.ts'), "export default { hi: 'Hi {$x' }\n")
  const plugin = pluginAt(root)
  const ctx = makeContext()
  return load(plugin, '\0virtual:kanjou/en', ctx)
    .then(() => {
      throw new Error('the broken locale unexpectedly loaded')
    })
    .catch((error) => {
      assert(error instanceof Error, 'unexpected non-Error')
      const file = path.join(root, 'locales', 'en.ts')
      assert(!ctx.watched.includes(file), `the failed locale was registered as a dependency: ${ctx.watched.join(',')}`)
      fs.writeFileSync(file, "export default { hi: 'Fixed' }\n")
      return hotUpdate(plugin, file, []).then((result) => {
        const notified = Array.isArray(result) ? result.length : 0
        assertEqual(notified, 0, `fixing the file produced ${notified} updates`)
      })
    })
}

function checkDtsEnabledAbortsDev() {
  const root = makeProject(
    { 'locales/en.ts': "export default { hi: 'Hi {$x' }\n" },
    { baseLocale: 'en', localesDir: './locales', dts: { outDir: './generated', module: '@kanjou/core' } },
  )
  const plugin = pluginAt(root)
  return buildStart(plugin)
    .then(() => {
      throw new Error('buildStart unexpectedly succeeded with dts enabled')
    })
    .catch((error) => {
      assertEqual(error.name, 'KanjouMessageError', `expected KanjouMessageError, got ${error.name}`)

      const noDts = makeProject(
        { 'locales/en.ts': "export default { hi: 'Hi {$x' }\n" },
        { baseLocale: 'en', localesDir: './locales', dts: false },
      )
      return buildStart(pluginAt(noDts)).then(() => {})
    })
}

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
  {
    id: 'BUG-plugin-2',
    title: 'vite build --watch never notices newly added locale files',
    skip: 'requires a real Vite build watcher (create events are not deliverable through the plugin hooks)',
    check() {},
  },
  { id: 'BUG-plugin-18', title: 'a new locale file never notifies the browser', check: checkNewLocaleNotNotified },
  { id: 'BUG-plugin-20', title: 'a locale that fails to compile is not a watch dependency', check: checkFailedLocaleNotADependency },
  { id: 'BUG-plugin-21', title: 'dts enabled makes a message error abort dev lifecycle hooks', check: checkDtsEnabledAbortsDev },
])
