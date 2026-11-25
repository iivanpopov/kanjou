// low/generator (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as core from '../../packages/core/dist/index.mjs'
import { compileMessages, getConfig, load, parse, readAllLocales, readLocaleFiles } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, run, tmpdir } from './lib.mjs'
import { generator, project, readGenerated } from './generator-common.mjs'

cleanupOnExit()

let surrogateCounter = 0
async function checkUnpairedSurrogates() {
  const source = 'A\uD800B {$x} C\uDC00D'
  const code = compileMessages({ m: source })
  assert(code.includes('\uD800') && code.includes('\uDC00'), 'the emitter already escapes lone surrogates')
  const file = path.join(tmpdir('surrogate'), 'm.mjs')
  fs.writeFileSync(
    file,
    code.replaceAll("'@kanjou/core'", JSON.stringify(new URL('../../packages/core/dist/index.mjs', import.meta.url).href)),
  )
  const mod = await import(`${pathToFileURL(file).href}?v=${++surrogateCounter}`)
  const t = core.createTranslate({ locale: 'en', messages: mod.default, cache: core.createTranslateCache() })
  const output = t('m', { x: 'X' })
  assert(output.includes('\uFFFD'), `the output survived the write: ${JSON.stringify(output)}`)
  assertEqual(output, 'A\uFFFDB X C\uFFFDD', 'unexpected corrupted output')
}

function checkDeepMatchOverflow() {
  const selectors = []
  const keys = []
  const oneKey = []
  for (let i = 0; i < 6000; i++) {
    selectors.push(`.input {$v${i} :number}`)
    keys.push(`$v${i}`)
  }
  const allStar = keys.map(() => '*').join(' ')
  const oneStar = keys.map((_, i) => (i === 0 ? 'one' : '*')).join(' ')
  const source = `${selectors.join('\n')}\n.match ${keys.join(' ')}\n${allStar} {{any}}\n${oneStar} {{one}}`
  const err = catchError(() => compileMessages({ m: source }), 'compileMessages')
  assert(err instanceof RangeError, `expected a raw RangeError, got ${err.constructor.name}`)
  assert(/Maximum call stack size exceeded/.test(err.message), `unexpected error: ${err.message}`)
  assert(!(err instanceof core.KanjouError), 'the overflow is a KanjouError')
  assertEqual(err.filePath, undefined, 'the raw error unexpectedly has filePath')
}

const WRITE_CHILD = `
import { Generator, getConfig } from ${JSON.stringify(new URL('../../packages/generator/dist/index.mjs', import.meta.url).href)}
const root = process.argv[2]
try {
  await new Generator(getConfig({}, root)).compile()
  console.log('OK')
} catch (err) {
  console.log('THREW ' + err.code)
}
`

async function checkInterruptedWrite() {
  const big = 'x'.repeat(70 * 1024)
  const root = project(
    { 'locales/en.ts': `export default { big: '${big}', keep: 'Hi' }\n` },
    { config: { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } } },
  )
  const gen = generator(root)
  await gen.compile()
  const file = path.join(root, 'generated', 'en.js')
  const before = fs.statSync(file).size
  assert(before > 64 * 1024, `the artifact is too small to hit the limit: ${before}`)

  const child = path.join(root, 'child.mjs')
  fs.writeFileSync(child, WRITE_CHILD)
  const output = execFileSync('bash', ['-c', `ulimit -f 64; "${process.execPath}" "${child}" "${root}"`], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
  assert(/THREW EFBIG/.test(output), `the rebuild did not fail with EFBIG: ${output.trim()}`)
  const after = fs.statSync(file).size
  const tail = fs.readFileSync(file, 'utf8').trimEnd()
  assert(after < before, `the artifact was not truncated (${before} -> ${after})`)
  assertEqual(tail.endsWith('}'), false, 'the truncated artifact still ends with a closing brace')
  assertEqual(after, 64 * 1024, `unexpected truncated size: ${after}`)
}

async function checkThrowingCatalogGetter() {
  const root = project({
    'locales/en.ts': `
const messages = {}
Object.defineProperty(messages, 'boom', { enumerable: true, get() { throw new Error('catalog getter exploded') } })
export default messages
`,
  })
  const file = parse(path.join(root, 'locales', 'en.ts'))
  const err = await load(file).then(() => null).catch((e) => e)
  assert(err, 'loading a throwing catalog unexpectedly succeeded')
  assertEqual(err.message, 'catalog getter exploded', 'error message')
  assertEqual(err instanceof core.KanjouError, false, 'the raw getter error is a KanjouError')
  assertEqual(err.name, 'Error', 'error name')
}

async function checkCaseSensitiveExtension() {
  const root = project({
    'locales/en.ts': "export default { hi: 'Hi' }\n",
    'locales/fr.TS': "export default { hi: 'Salut' }\n",
  })
  const files = await readLocaleFiles(path.join(root, 'locales'))
  assertEqual(files.map((f) => f.name).join(','), 'en', 'fr.TS was discovered')
  assertEqual(files.some((f) => f.name === 'fr'), false, 'the upper-case extension was accepted')
}

async function checkPrettierParserOverride() {
  const root = project(
    { 'locales/en.ts': "export default { hi: 'Hi' }\n" },
    {
      config: {
        baseLocale: 'en',
        localesDir: './locales',
        dts: { outDir: './generated', module: '@kanjou/core' },
        prettier: { parser: 'babel' },
      },
    },
  )
  const err = await generator(root).emitDts().then(() => null).catch((e) => e)
  assert(err, 'emitDts unexpectedly succeeded with a babel parser')
  assertEqual(err.name, 'SyntaxError', `expected a raw SyntaxError, got ${err.name}`)
  assertEqual(err instanceof core.KanjouError, false, 'the formatting error is a KanjouError')
}

await run([
  { id: 'BUG-generator-15', title: 'unpaired surrogates are corrupted to U+FFFD on write', check: checkUnpairedSurrogates },
  { id: 'BUG-generator-16', title: 'deep .match selectors overflow the compiler stack', check: checkDeepMatchOverflow },
  { id: 'BUG-generator-20', title: 'an interrupted write truncates the last good module', check: checkInterruptedWrite },
  { id: 'BUG-generator-21', title: 'a throwing catalog getter escapes as a raw Error', check: checkThrowingCatalogGetter },
  { id: 'BUG-generator-27', title: 'locale extensions are matched case-sensitively', check: checkCaseSensitiveExtension },
  { id: 'BUG-generator-30', title: 'a prettier parser override breaks emitDts with a raw SyntaxError', check: checkPrettierParserOverride },
])
