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

async function checkSymlinkedLocaleIgnored() {
  const root = project(
    { 'real/en.ts': "export default { hello: 'Hello' }\n", 'locales/fr.ts': "export default { hello: 'Bonjour' }\n" },
    { config: { ...baseConfig, dts: false } },
  )
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.symlinkSync(path.join(root, 'real', 'en.ts'), path.join(root, 'locales', 'en.ts'))
  const files = await readLocaleFiles(path.join(root, 'locales'))
  assertEqual(files.map((f) => f.name).join(','), 'fr', 'symlinked locale was not silently ignored')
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

async function checkMjsFreshness() {
  const fixture = await setupFreshness()
  fixture.version++
  fs.writeFileSync(path.join(fixture.root, 'locales', 'fr.mjs'), `export default { hi: "Bonjour v${fixture.version}" }\n`)
  fs.writeFileSync(path.join(fixture.root, 'data', 'en.json'), JSON.stringify({ hi: `Hello (json v${fixture.version})` }))
  await fixture.gen.compile()
  const fr = readGenerated(fixture.root, 'fr.js')
  const en = readGenerated(fixture.root, 'en.js')
  assert(fr.includes('Bonjour v1'), `fr.mjs was re-read (${fr.trim()})`)
  assert(en.includes('json v1'), `the JSON dependency was re-read (${en.trim()})`)
  assert(!fr.includes(`v${fixture.version}`), 'fr.mjs unexpectedly reflects the latest edit')
}

async function checkRawLocaleNames() {
  const root = project(
    { 'locales/en.ts': "export default { hello: 'one apple', vars: 'N {|5| :number}' }\n", 'locales/pt_BR.ts': "export default { hello: 'uma maçã', vars: 'N {|5| :number}' }\n" },
    { config: baseConfig },
  )
  await generator(root).emitDts()
  const dts = readGenerated(root, 'locales.kanjou.d.ts')
  assert(/locale: "en" \| "pt_BR"/.test(dts), 'the dts did not bless the invalid locale name')

  const messages = compileBundle(compileMessages, core, { vars: 'N {|5| :number}' })
  const t = core.createTranslate({ locale: 'pt_BR', messages, cache: core.createTranslateCache() })
  let error = null
  try {
    t('vars')
  } catch (err) {
    error = err
  }
  assert(error, 'formatting with pt_BR unexpectedly succeeded')
  assert(error instanceof core.KanjouFormatError, `expected KanjouFormatError, got ${error.constructor.name}`)
  assert(error.cause instanceof RangeError, 'the cause is not a RangeError')
  assert(/Invalid language tag: pt_BR/.test(error.cause.message), `unexpected cause: ${error.cause.message}`)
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

function checkDtsPrettier() {
  const root = project({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { config: baseConfig })
  const dist = fs.readFileSync(new URL('../../../packages/generator/dist/index.mjs', import.meta.url), 'utf8')
  // The whole generated source is handed to prettier in one call (no batching,
  // no memoisation), and the change check only guards the final write.
  assert(dist.includes('prettier.format(code, prettierOptions)'), 'the dist no longer calls prettier.format()')
  assert(dist.includes('await fs.readFile(outPath, "utf-8")'), 'the change check is gone')
  assert(!dist.includes('prettier.format(chunk'), 'the dts is now formatted in chunks')

  return generator(root, { prettier: true }).emitDts().then(() => {
    const formatted = readGenerated(root, 'locales.kanjou.d.ts')
    const unformattedRoot = project({ 'locales/en.ts': "export default { hello: 'Hello' }\n" }, { config: { ...baseConfig, prettier: false } })
    return generator(unformattedRoot, { prettier: false })
      .emitDts()
      .then(() => {
        const unformatted = readGenerated(unformattedRoot, 'locales.kanjou.d.ts')
        assert(formatted.length < unformatted.length, 'prettier did not reflow the generated dts')
        assert(formatted.startsWith('/// <reference'), 'the formatted dts still has the raw template indentation')
        assert(unformatted.startsWith('\n      /// <reference'), 'the unformatted dts no longer shows the raw template indentation')
      })
  })
}

await run([
  { id: 'BUG-generator-1', title: 'symlinked locale files are silently ignored', check: checkSymlinkedLocaleIgnored },
  { id: 'BUG-generator-19', title: '.mjs files and JSON deps are cached forever', check: checkMjsFreshness },
  { id: 'BUG-generator-26', title: 'locale names are never validated or normalized', check: checkRawLocaleNames },
  { id: 'BUG-generator-36', title: 'the whole dts is prettier-formatted before the change check', check: checkDtsPrettier },
])
