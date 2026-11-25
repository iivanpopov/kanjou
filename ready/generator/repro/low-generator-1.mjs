// low/generator (chunk 1)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages, getConfig, load, parse, readAllLocales, readLocaleFiles } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run } from './lib.mjs'
import { generator, listGenerated, project } from './generator-common.mjs'
import { reference } from './mf2-common.mjs'

cleanupOnExit()
const bundle = (messages) => compileBundle(compileMessages, core, messages)
const t = (source, values, locale = 'en') =>
  core.createTranslate({ locale, messages: bundle({ m: source }), cache: core.createTranslateCache() }).unsafe('m', values)

function checkInlineConfigMerge() {
  const root = project(
    { 'locales/en.ts': "export default { hi: 'Hi' }\n" },
    {
      config: {
        baseLocale: 'en',
        localesDir: './locales',
        dts: { outDir: './types', module: '@kanjou/react' },
        compile: { outDir: './out' },
      },
    },
  )
  // getConfig is re-imported lazily to keep the fixture above self-contained.
  const config = getConfig({ dts: { module: '@kanjou/core' }, compile: {} }, root)
  assert(config.dts.outDir.endsWith('/generated'), `dts.outDir: ${config.dts.outDir}`)
  assert(!config.dts.outDir.endsWith('/types'), 'the config-file dts.outDir was preserved')
  assertEqual(config.dts.module, '@kanjou/core', 'the inline module did not win')
  assert(config.compile.outDir.endsWith('/generated'), `compile.outDir: ${config.compile.outDir}`)
  assert(!config.compile.outDir.endsWith('/out'), 'the config-file compile.outDir was preserved')
}

async function checkOutDirInsideLocales() {
  const root = project(
    { 'locales/en.ts': "export default { hi: 'Hi' }\n" },
    { config: { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './locales' } } },
  )
  await generator(root).compile()
  assert(fs.existsSync(path.join(root, 'locales', 'en.js')), 'the compiled module was not written into localesDir')
  const error = await generator(root)
    .compile()
    .then(() => null)
    .catch((err) => err)
  assert(error, 'the second compile unexpectedly succeeded')
  assertEqual(error.name, 'KanjouLoadError', 'second compile error name')
  assert(/Duplicate locale\/namespace name "en"/.test(error.message), `unexpected error: ${error.message}`)
}

async function checkReservedLocaleName() {
  const root = project(
    {
      'locales/en.ts': "export default { hi: 'Hi' }\n",
      'locales/functions.ts': "export default { hi: 'locale named functions' }\n",
      'locales/en/fn/number.ts': "export default { hi: 'Number' }\n",
    },
    { config: { baseLocale: 'en', localesDir: './locales', dts: false } },
  )
  const all = await readAllLocales(path.join(root, 'locales'))
  assert(all.locales.includes('functions'), 'the reserved-looking locale "functions" was rejected')
  const virtual = await generator(root).virtual('functions')
  assert(virtual, 'virtual("functions") stayed null instead of serving the locale')
  assert(virtual.code.includes('locale named functions'), `unexpected virtual code: ${virtual.code}`)
}

async function checkScanErrorTaxonomy() {
  const root = project({ 'locales.ts': "export default { hi: 'Hi' }\n" })
  const error = await readLocaleFiles(path.join(root, 'locales.ts'))
    .then(() => null)
    .catch((err) => err)
  assert(error, 'reading a file as a directory unexpectedly succeeded')
  assertEqual(error.code, 'ENOTDIR', 'scan error code')
  assertEqual(error instanceof core.KanjouError, false, 'the raw scan error is a KanjouError')
  assertEqual(error.name, 'Error', 'scan error name')
}

async function checkStaleCompiledModule() {
  const root = project(
    { 'locales/en.ts': "export default { hi: 'Hi' }\n", 'locales/fr.ts': "export default { hi: 'Salut' }\n" },
    { config: { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } } },
  )
  const gen = generator(root)
  await gen.compile()
  assert(fs.existsSync(path.join(root, 'generated', 'fr.js')), 'fr.js was not compiled')
  fs.rmSync(path.join(root, 'locales', 'fr.ts'))
  await gen.compile()
  const files = listGenerated(root, 'generated')
  assert(files.includes('fr.js'), `the deleted locale's module was removed: ${files.join(',')}`)
}

await run([
  { id: 'BUG-generator-4', title: 'inline config replaces nested config-file objects', check: checkInlineConfigMerge },
  { id: 'BUG-generator-5', title: 'compile.outDir inside localesDir is re-scanned as locale sources', check: checkOutDirInsideLocales },
  { id: 'BUG-generator-7', title: 'locales named functions shadow removed virtual modules', check: checkReservedLocaleName },
  { id: 'BUG-generator-10', title: 'non-ENOENT scan errors escape as raw Node errors', check: checkScanErrorTaxonomy },
  { id: 'BUG-generator-14', title: 'compile() never removes modules for deleted locales', check: checkStaleCompiledModule },
])
