// low/plugin (chunk 1)
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Generator, getConfig } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run } from './lib.mjs'
import {
  KanjouPluginError,
  buildStart,
  hotUpdate,
  load,
  makeContext,
  makeProject,
  modulesFor,
  pluginAt,
  watchChange,
} from './plugin-common.mjs'

cleanupOnExit()

function checkQueryStripping() {
  const root = makeProject({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  const plugin = pluginAt(root)
  return load(plugin, '\0virtual:kanjou/en').then((plain) =>
    load(plugin, '\0virtual:kanjou/en?raw').then((raw) => {
      assertEqual(raw, plain, '?raw was not ignored')
      return load(plugin, '\0virtual:kanjou/en?url').then((url) => {
        assertEqual(url, plain, '?url was not ignored')
      })
    }),
  )
}

function checkTestSuite() {
  const pkg = JSON.parse(fs.readFileSync(repo('packages', 'plugin', 'package.json'), 'utf8'))
  assertEqual(pkg.scripts.test, undefined, 'a test script now exists')
  const test = fs.readFileSync(repo('packages', 'plugin', 'src', 'plugin.test.ts'), 'utf8')
  assert(/from '@kanjou\/plugin'/.test(test), 'the test no longer imports the package entry (dist)')
}

function checkExtensionIds() {
  const root = makeProject(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n", 'locales/en.json.ts': "export default { json: 'JSON' }\n" },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const plugin = pluginAt(root)
  return load(plugin, '\0virtual:kanjou/en.json').then((code) => {
    assert(/export default/.test(code), `the .json virtual id did not serve JS: ${code}`)
    assert(/JSON/.test(code), `wrong locale served for the .json id: ${code}`)
  })
}

let configRoot = null
function checkConfigReadOnce() {
  if (!configRoot) configRoot = makeProject(
    {
      'locales/en.ts': "export default { hello: 'FromA' }\n",
      'other/en.ts': "export default { hello: 'FromB' }\n",
    },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const root = configRoot
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'en', localesDir: './locales', dts: false }))
  const plugin = pluginAt(root)
  return load(plugin, '\0virtual:kanjou/en').then((first) => {
    assert(/FromA/.test(first), `initial output: ${first}`)
    fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'en', localesDir: './other', dts: false }))
    return buildStart(plugin).then(() => load(plugin, '\0virtual:kanjou/en')).then((second) => {
      assert(/FromA/.test(second), `the second build picked up the new config: ${second}`)
      assert(!/FromB/.test(second), 'the second build served the other localesDir')
    })
  })
}

function checkStaleDtsOnDelete() {
  const root = makeProject(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n" },
    { baseLocale: 'en', localesDir: './locales', dts: { outDir: './generated', module: '@kanjou/core' } },
  )
  const plugin = pluginAt(root)
  return buildStart(plugin).then(() => {
    const dts = path.join(root, 'generated', 'locales.kanjou.d.ts')
    assert(fs.existsSync(dts), 'the dts was not generated')
    const file = path.join(root, 'locales', 'en.ts')
    fs.rmSync(file)
    return watchChange(plugin, file, { event: 'delete' }).then(() => {
      assert(fs.existsSync(dts), 'the dts was removed after deleting the base locale')
      assert(/locale: "en"/.test(fs.readFileSync(dts, 'utf8')), 'the stale dts no longer declares en')
    })
  })
}

await run([
  { id: 'BUG-plugin-6', title: 'load strips any query suffix', check: checkQueryStripping },
  { id: 'BUG-plugin-7', title: 'the plugin test suite is never run', check: checkTestSuite },
  { id: 'BUG-plugin-10', title: 'virtual ids keep the source extension', check: checkExtensionIds },
  { id: 'BUG-plugin-12', title: 'the config is read once per plugin instance', check: checkConfigReadOnce },
  { id: 'BUG-plugin-14', title: 'deleting the base locale leaves a stale dts', check: checkStaleDtsOnDelete },
])
