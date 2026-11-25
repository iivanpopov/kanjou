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

async function checkDotNamespaceIds() {
  const root = makeProject(
    {
      'locales/en.ts': "export default { hello: 'Hello' }\n",
      'locales/en/greet.ts': "export default { greet: 'Greet' }\n",
      'locales/en/..ts': "export default { dotdot: 'DotDot' }\n",
      'locales/en/...ts': "export default { dot: 'Dot' }\n",
    },
    { baseLocale: 'en', localesDir: './locales' },
  )
  const plugin = pluginAt(root)
  const code = await load(plugin, '\0virtual:kanjou/namespaces')
  assert(code.includes('["."]'), `the "." namespace is not advertised:\n${code}`)
  assert(code.includes('[".."]'), `the ".." namespace is not advertised:\n${code}`)

  for (const id of ['\0virtual:kanjou/en/.', '\0virtual:kanjou/en/..']) {
    const error = await load(plugin, id)
      .then(() => null)
      .catch((err) => err)
    assert(error, `${id} unexpectedly loaded`)
    assertEqual(error instanceof KanjouPluginError, false, `${id} produced a KanjouPluginError`)
  }
}

await run([
  { id: 'BUG-plugin-25', title: 'the namespaces map advertises "." and ".." ids', check: checkDotNamespaceIds },
])
