// low/generator (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages, getConfig, load, parse, readAllLocales, readLocaleFiles } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, run, tmpdir } from './lib.mjs'
import { generator, project, readGenerated } from './generator-common.mjs'

cleanupOnExit()

let surrogateCounter = 0
const WRITE_CHILD = `
import { Generator, getConfig } from ${JSON.stringify(new URL('../../../packages/generator/dist/index.mjs', import.meta.url).href)}
const root = process.argv[2]
try {
  await new Generator(getConfig({}, root)).compile()
  console.log('OK')
} catch (err) {
  console.log('THREW ' + err.code)
}
`

function checkEmptyPathOptions() {
  const root = tmpdir('empty-paths')
  fs.writeFileSync(path.join(root, 'app.ts'), "export default { hi: 'Hi' }\n")
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(path.join(root, 'src', 'util.ts'), "export default { util: 'Util' }\n")
  const config = getConfig({ baseLocale: 'app', localesDir: '', compile: { outDir: '' }, dts: { outDir: '' } }, root)
  assertEqual(config.localesDir, root, 'localesDir did not resolve to the project root')
  assertEqual(config.compile.outDir, root, 'compile.outDir did not resolve to the project root')
  return readLocaleFiles(root).then((files) => {
    assert(files.some((f) => f.name === 'app'), 'app.ts was not discovered at the root')
    return readAllLocales(root).then((all) => {
      assert(all.locales.includes('src'), `src was not scanned as a locale namespace: ${all.locales.join(',')}`)
    })
  })
}

async function checkMissingLocalesDir() {
  const root = project(
    { 'locales/en.ts': "export default { hi: 'Hi' }\n" },
    { config: { baseLocale: 'en', localesDir: './nope', dts: false, compile: { outDir: './generated' } } },
  )
  const out = await generator(root).compile()
  assertEqual(out.length, 0, 'compile produced outputs for a missing directory')
  assertEqual(fs.existsSync(path.join(root, 'generated')), false, 'the output directory was created')
}

function checkInvalidInlineConfig() {
  const root = project({ 'locales/en.ts': "export default { hi: 'Hi' }\n" })
  const err = catchError(() => getConfig({ baseLocale: 42 }, root), 'getConfig')
  assertEqual(err.name, 'KanjouConfigError', 'error name')
  assert(/^Invalid kanjou\.config\.json: baseLocale/.test(err.message), `unexpected message: ${err.message}`)
  assertEqual(err.configPath, path.join(root, 'kanjou.config.json'), 'configPath')
  assertEqual(fs.existsSync(err.configPath), false, 'configPath unexpectedly exists')
  assertEqual(path.dirname(err.configPath), root, 'configPath points outside the project')
}

async function checkNamespaceType() {
  const root = project(
    {
      'locales/en.ts': "export default { hi: 'Hi' }\n",
      'locales/en/common.ts': "export default { save: 'Save' }\n",
      'locales/en/checkout.ts': "export default { pay: 'Pay' }\n",
      'locales/uk.ts': "export default { hi: 'Привіт' }\n",
      'locales/uk/auth.ts': "export default { login: 'Вхід' }\n",
    },
    { config: { baseLocale: 'en', localesDir: './locales', dts: { outDir: './generated', module: '@kanjou/core' }, prettier: false } },
  )
  await generator(root).emitDts()
  const dts = readGenerated(root, 'locales.kanjou.d.ts')
  const namespaceLine = dts.split('\n').find((line) => line.trim().startsWith('namespace:'))
  assert(namespaceLine, 'no namespace property in the generated dts')
  assert(!namespaceLine.includes('auth'), `the namespace union includes a non-base namespace: ${namespaceLine.trim()}`)
  assert(/"uk": "auth"/.test(dts) || /"auth"/.test(dts), 'uk/auth was not recorded in localeNamespaces')
}

await run([
  { id: 'BUG-generator-22', title: 'empty path options resolve to the project root', check: checkEmptyPathOptions },
  { id: 'BUG-generator-23', title: 'a missing localesDir compiles to zero output successfully', check: checkMissingLocalesDir },
  { id: 'BUG-generator-24', title: 'invalid inline config is reported as an invalid config file', check: checkInvalidInlineConfig },
  { id: 'BUG-generator-29', title: "Register['namespace'] is derived from the base locale only", check: checkNamespaceType },
])
