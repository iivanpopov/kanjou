// low/plugin (chunk 1)
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Generator, getConfig } from '../../../packages/generator/dist/index.mjs'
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

let configRoot = null
function checkDtsInsideOutDir() {
  const root = makeProject(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n" },
    { baseLocale: 'en', localesDir: './locales', dts: { outDir: './dist', module: '@kanjou/core' } },
  )
  const plugin = pluginAt(root)
  assertEqual(typeof plugin.vite.writeBundle, 'undefined', 'the plugin now has a writeBundle hook')
  assertEqual(typeof plugin.vite.closeBundle, 'undefined', 'the plugin now has a closeBundle hook')
  return buildStart(plugin).then(() => {
    const dts = path.join(root, 'dist', 'locales.kanjou.d.ts')
    assert(fs.existsSync(dts), 'buildStart did not write the dts')
    fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
    assertEqual(fs.existsSync(dts), false, 'the bundler-output wipe did not remove the dts')
  })
}

function checkConfigFromCwd() {
  const broken = makeProject({ 'locales/en.ts': "export default { hello: 'Hi' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  fs.writeFileSync(path.join(broken, 'kanjou.config.json'), '{ "baseLocale": "en", }')
  const good = makeProject({ 'locales/en.ts': "export default { hello: 'Hi' }\n" }, { baseLocale: 'en', localesDir: './locales' })

  const previous = process.cwd()
  process.chdir(broken)
  let error = null
  try {
    pluginAt(broken)
  } catch (err) {
    error = err
  } finally {
    process.chdir(previous)
  }
  assert(error, 'the plugin unexpectedly accepted the broken cwd config')
  assertEqual(error.name, 'KanjouConfigError', `expected KanjouConfigError, got ${error.name}`)

  const plugin = pluginAt(good)
  assert(plugin, 'the plugin could not be created in a clean cwd')
}

await run([
  { id: 'BUG-plugin-15', title: 'dts inside build.outDir is wiped by the bundler', check: checkDtsInsideOutDir },
  { id: 'BUG-plugin-16', title: 'the config is read from cwd at construction time', check: checkConfigFromCwd },
])
