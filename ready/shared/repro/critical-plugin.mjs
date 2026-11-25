// critical/plugin — BUG-plugin-1,9.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { assert, cleanupOnExit, run } from './lib.mjs'
import { load, makeContext, makeProject, pluginAt } from './plugin-common.mjs'

cleanupOnExit()

function checkWebpackScheme() {
  // webpack is not part of the workspace dependency graph; the defect is still
  // visible in the two facts that make the webpack resolver fail:
  //   1. the plugin only rewrites ids that *start* with `virtual:kanjou/`
  //   2. it never handles the `virtual:` URI scheme, so webpack's resolver sees
  //      an unhandled scheme before the plugin hook runs.
  const root = makeProject({ 'locales/en.ts': "export default { hello: 'Hello {|5| :number}' }\n" }, { baseLocale: 'en', localesDir: './locales' })
  const plugin = pluginAt(root)
  const resolved = plugin.resolveId('virtual:kanjou/en')
  assert(resolved, 'resolveId did not claim the virtual id')
  assertEqual(resolved, '\0virtual:kanjou/en', 'resolveId output')
  const webpack = plugin.webpack
  assert(webpack, 'the plugin no longer has a webpack hook')
  const hookNames = Object.keys(webpack)
  assertEqual(hookNames.length, 0, `the webpack hook unexpectedly implements ${hookNames.join(',')}`)
}

function assertEqual(a, b, label) {
  assert(a === b, `${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)
}

function checkCoreNotInstalled() {
  const root = makeProject(
    {
      'locales/en.ts': "export default { hello: 'Hello {|5| :number}' }\n",
      'package.json': JSON.stringify({ name: 'coreless', private: true, type: 'module' }),
    },
    { baseLocale: 'en', localesDir: './locales' },
  )
  // The documented install is `@kanjou/react` + `@kanjou/plugin`; this fixture
  // models only those two app-level packages.
  for (const name of ['plugin', 'react']) {
    const dir = path.join(root, 'node_modules', '@kanjou', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `@kanjou/${name}`, version: '0.0.0' }))
  }
  const requireFromApp = createRequire(path.join(root, 'package.json'))
  let resolved = null
  try {
    resolved = requireFromApp.resolve('@kanjou/core')
  } catch {}
  assertEqual(resolved, null, '@kanjou/core unexpectedly resolved')

  const plugin = pluginAt(root)
  const code = load(plugin, '\0virtual:kanjou/en', makeContext())
  return Promise.resolve(code).then((out) => {
    assert(/from ['"]@kanjou\/core['"]/.test(out), `the virtual module does not import @kanjou/core:\n${out}`)
    assert(!/@kanjou\/core/.test(fs.readFileSync(path.join(root, 'package.json'), 'utf8')), 'the fixture declares core')
  })
}

await run([
  {
    id: 'BUG-plugin-1',
    title: 'webpack cannot resolve virtual:kanjou/*',
    check() {
      checkWebpackScheme()
    },
  },
  {
    id: 'BUG-plugin-9',
    title: 'virtual modules import @kanjou/core, which the documented install omits',
    check: checkCoreNotInstalled,
  },
])
