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

function checkFunctionsTypes() {
  const root = makeProject(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'locales/functions.ts': "export default { sneaky: 'locale named functions' }\n",
    },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const plugin = pluginAt(root)
  return load(plugin, '\0virtual:kanjou/functions').then((code) => {
    assert(/locale named functions/.test(code), `the functions locale was not served: ${code}`)
    const types = fs.readFileSync(repo('packages', 'plugin', 'client.d.ts'), 'utf8')
    assert(/declare module 'virtual:kanjou\/functions'[\s\S]*removed/.test(types), 'the functions module is no longer typed as removed')

    return load(plugin, '\0virtual:kanjou/fn/number')
      .then(() => {
        throw new Error('fn/number unexpectedly loaded')
      })
      .catch((error) => {
        assert(error instanceof KanjouPluginError, `expected KanjouPluginError, got ${error.constructor.name}`)
        assert(/removed in favour of AOT/.test(error.message), `unexpected error: ${error.message}`)
        assert(/declare module 'virtual:kanjou\/\*'/.test(types), 'the wildcard declaration is gone')
      })
  })
}

async function checkUnencodedSpecifiers() {
  const root = makeProject(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n", 'locales/en#frag.ts': "export default { frag: 'Frag' }\n" },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const gen = new Generator(getConfig({}, root))
  const mod = await gen.virtual('locales')
  assert(mod, 'virtual(locales) returned null')
  assert(mod.code.includes('virtual:kanjou/en#frag'), `the specifier is encoded or missing:\n${mod.code}`)
  assert(!mod.code.includes('en%23frag'), 'the specifier is URL-encoded')
}

let configRoot = null
async function checkNamespaceInvalidation() {
  const root = makeProject(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'locales/en/a.ts': "export default { a: 'A' }\n",
      'locales/en/b.ts': "export default { b: 'B' }\n",
      'locales/en/c.ts': "export default { c: 'C' }\n",
    },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const plugin = pluginAt(root)
  for (const id of ['en', 'en/a', 'en/b', 'en/c', 'locales']) await load(plugin, `\0virtual:kanjou/${id}`)
  const ids = ['\0virtual:kanjou/en', '\0virtual:kanjou/en/a', '\0virtual:kanjou/en/b', '\0virtual:kanjou/en/c']
  const { environment } = modulesFor(ids)
  const result = await hotUpdate(plugin, path.join(root, 'locales', 'en', 'a.ts'), [], environment)
  const got = (result ?? []).map((m) => m.id).sort()
  assert(got.includes('\0virtual:kanjou/en/b'), `en/b was not invalidated: ${got.join(',')}`)
  assert(got.includes('\0virtual:kanjou/en/c'), `en/c was not invalidated: ${got.join(',')}`)
  assert(got.includes('\0virtual:kanjou/en'), `the flat locale module was not invalidated: ${got.join(',')}`)
}

await run([
  { id: 'BUG-plugin-3', title: 'functions locale/fn types disagree with runtime', check: checkFunctionsTypes },
  { id: 'BUG-plugin-11', title: 'generated import specifiers are not URL-encoded', check: checkUnencodedSpecifiers },
  { id: 'BUG-plugin-13', title: 'one namespace edit invalidates every namespace module', check: checkNamespaceInvalidation },
])
