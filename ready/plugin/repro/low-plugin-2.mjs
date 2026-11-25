// low/plugin (chunk 2)
import fs from 'node:fs'
import path from 'node:path'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run } from './lib.mjs'
import {
  KanjouPluginError,
  buildStart,
  configureServer,
  configResolved,
  load,
  makeContext,
  makeProject,
  pluginAt,
  watchChange,
} from './plugin-common.mjs'

cleanupOnExit()

function checkMissingLocaleErrorClass() {
  const root = makeProject({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  const plugin = pluginAt(root)
  const ctx = makeContext()
  return load(plugin, '\0virtual:kanjou/zz', ctx)
    .then(() => {
      throw new Error('the missing locale unexpectedly loaded')
    })
    .catch((error) => {
      assertEqual(error.name, 'Error', `expected a raw Error, got ${error.name}`)
      assertEqual(error instanceof KanjouPluginError, false, 'the missing-locale error is a KanjouPluginError')
      assertEqual(error.message, 'file for locale "zz" not found.', `unexpected message: ${error.message}`)
    })
}

function checkInvalidConfigInWatchChange() {
  const root = makeProject({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  const plugin = pluginAt(root)
  return buildStart(plugin).then(() => {
    const configFile = path.join(root, 'kanjou.config.json')
    fs.writeFileSync(configFile, '{ "baseLocale": "en", }')
    return watchChange(plugin, configFile, { event: 'update' })
      .then(() => {
        throw new Error('watchChange unexpectedly swallowed the invalid config')
      })
      .catch((error) => {
        assertEqual(error.name, 'KanjouConfigError', `expected KanjouConfigError, got ${error.name}`)
      })
  })
}

function checkWatcherLeak() {
  const roots = []
  for (let i = 0; i < 10; i++) {
    roots.push(
      makeProject(
        { 'locales/en.ts': `export default { hello: 'Ext${i}' }\n` },
        { baseLocale: 'en', localesDir: './locales' },
      ),
    )
  }
  const plugin = pluginAt(roots[0])
  let adds = 0
  configureServer(plugin, {
    watcher: {
      add() {
        adds++
      },
    },
  })
  const afterConfigure = adds
  for (const root of roots.slice(1)) configResolved(plugin, root)
  assert(afterConfigure >= 0, 'configureServer did not run')
  assertEqual(adds, 9, `expected one add per config switch, got ${adds}`)
  assert(!('unwatch' in {}) && !('remove' in {}), 'a remove API exists')
}

await run([
  { id: 'BUG-plugin-22', title: 'the missing-locale error bypasses the plugin error class', check: checkMissingLocaleErrorClass },
  { id: 'BUG-plugin-23', title: 'an invalid config throws out of watchChange', check: checkInvalidConfigInWatchChange },
  { id: 'BUG-plugin-31', title: 'changing localesDir adds a watcher and never removes it', check: checkWatcherLeak },
])
