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

function checkRealpathPerRequest() {
  const files = { 'locales/en.ts': "export default { hello: 'Hello' }\n" }
  for (let i = 0; i < 200; i++) files[`locales/l${i}.ts`] = `export default { hello: 'Hello ${i}' }\n`
  const root = makeProject(files, { baseLocale: 'en', localesDir: './locales' })
  const distDir = repo('packages', 'plugin', 'dist')
  const dist = fs.readdirSync(distDir)
    .filter((name) => name.startsWith('src-') && name.endsWith('.mjs'))
    .map((name) => fs.readFileSync(path.join(distDir, name), 'utf8'))
    .join('\n')
  assert(/for \(const file of mod\.watchFiles\)[\s\S]{0,300}toRealPath\(file\)/.test(dist), 'load no longer realpaths every watch file')
  const plugin = pluginAt(root)
  return load(plugin, '\0virtual:kanjou/locales').then(() => {
    const start = performance.now()
    return Array.from({ length: 50 })
      .reduce((p) => p.then(() => load(plugin, '\0virtual:kanjou/locales')), Promise.resolve())
      .then(() => {
        const elapsed = performance.now() - start
        assert(elapsed > 20, `50 uncached map loads took only ${elapsed.toFixed(1)}ms`)
      })
  })
}

await run([
  { id: 'BUG-plugin-30', title: 'load realpaths every watch file on every request', check: checkRealpathPerRequest },
])
