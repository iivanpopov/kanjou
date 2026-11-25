// medium/generator
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages, readLocaleFiles } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, compileBundle, run, tmpdir } from './lib.mjs'
import { generator, listGenerated, project, readGenerated } from './generator-common.mjs'

cleanupOnExit()

const baseConfig = {
  baseLocale: 'en',
  localesDir: './locales',
  dts: { outDir: './generated', module: '@kanjou/core' },
  compile: { outDir: './generated' },
}

async function checkCompiledJsHasNoDts() {
  const root = project(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n" },
    { config: { ...baseConfig, dts: false } },
  )
  await generator(root).compile()
  assert(fs.existsSync(path.join(root, 'generated', 'en.js')), 'generated/en.js is missing')
  assertEqual(fs.existsSync(path.join(root, 'generated', 'en.d.ts')), false, 'a declaration file was emitted')
  assertEqual(
    fs.existsSync(path.join(root, 'generated', 'en.d.mts')),
    false,
    'a declaration file was emitted',
  )
}

async function checkDtsHardReference() {
  const root = project({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { config: baseConfig })
  await generator(root).emitDts()
  const dts = readGenerated(root, 'locales.kanjou.d.ts')
  assert(
    dts.startsWith('/// <reference types="@kanjou/plugin/client'),
    `the generated dts does not hard-reference @kanjou/plugin/client:\n${dts.slice(0, 120)}`,
  )
}

let thenableFixture = null
async function setupThenable() {
  if (thenableFixture) return thenableFixture
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello', then: 'Then {$step}' }\n",
      'locales/fr.ts': "export default { hello: 'Bonjour', then: 'Ensuite' }\n",
    },
    { packageJson: { name: 'fixture', private: true, type: 'module' }, config: { ...baseConfig, dts: false } },
  )
  const gen = generator(root)
  await gen.compile()
  const vm = await gen.virtual('locales')
  const code = vm.code
    .replaceAll('"virtual:kanjou/en"', JSON.stringify(path.join(root, 'generated', 'en.js')))
    .replaceAll('"virtual:kanjou/fr"', JSON.stringify(path.join(root, 'generated', 'fr.js')))
  const file = path.join(root, 'locales-map.mjs')
  fs.writeFileSync(file, code)
  const mod = await import(pathToFileURL(file).href)
  thenableFixture = { map: mod.default, root }
  return thenableFixture
}

async function checkThenableLoaderHangs() {
  const { map } = await setupThenable()
  assertEqual(typeof map.en, 'function', 'the locale loader is not a function')
  const timeout = new Promise((resolve) => setTimeout(() => resolve('<TIMEOUT>'), 25))
  const result = await Promise.race([map.en(), timeout])
  assertEqual(result, '<TIMEOUT>', 'the thenable locale loader unexpectedly settled')
}

let freshnessFixture = null
async function setupFreshness() {
  if (freshnessFixture) return freshnessFixture
  const root = project(
    {
      'locales/fr.mjs': 'export default { hi: "Bonjour v1" }\n',
      'data/en.json': JSON.stringify({ hi: 'Hello (json v1)' }),
      'locales/en.ts': 'import data from "../data/en.json"\nexport default { hi: data.hi }\n',
    },
    { packageJson: { name: 'fixture', private: true, type: 'module' }, config: { ...baseConfig, dts: false } },
  )
  freshnessFixture = { root, gen: generator(root), version: 1 }
  await freshnessFixture.gen.compile()
  return freshnessFixture
}

const EMFILE_SCRIPT = `
import fs from 'node:fs'
import path from 'node:path'
import { Generator, getConfig } from ${JSON.stringify(new URL('../../../packages/generator/dist/index.mjs', import.meta.url).pathname)}
const root = process.argv[2]
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(root, 'locales', \`l\${i}.ts\`), \`export default { hi: 'Hi \${i}' }\\n\`)
fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'l0', localesDir: './locales', dts: false, compile: { outDir: './generated' } }))
try {
  await new Generator(getConfig({}, root)).compile()
  console.log('OK')
} catch (err) {
  console.log('THREW ' + err.code + ' ' + err.name)
}
`

await run([
  { id: 'BUG-generator-2', title: 'compiled .js modules have no type declarations', check: checkCompiledJsHasNoDts },
  { id: 'BUG-generator-3', title: 'generated dts hard-references @kanjou/plugin/client', check: checkDtsHardReference },
  { id: 'BUG-generator-18', title: 'a callable `then` message makes locale loaders hang', check: checkThenableLoaderHangs },
])
