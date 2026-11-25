// low/core (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../../packages/core/dist/index.mjs'
import { Generator, compileMessages, getConfig } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, repo, run, tmpdir } from './lib.mjs'

cleanupOnExit()
const bundle = (messages) => compileBundle(compileMessages, core, messages)
const fresh = () => core.createTranslateCache()

const TSC = repo('node_modules', '.bin', 'tsc')

function makeProject(label, files) {
  const dir = tmpdir(label)
  fs.mkdirSync(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
  fs.symlinkSync(repo('packages', 'core'), path.join(dir, 'node_modules', '@kanjou', 'core'), 'dir')
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        target: 'es2022',
        types: [],
      },
      include: ['*.ts', '*.d.ts'],
    }),
  )
  for (const [name, contents] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), contents)
  return dir
}

function runTsc(dir, { skipLibCheck = true } = {}) {
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'))
  config.compilerOptions.skipLibCheck = skipLibCheck
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify(config))
  try {
    execFileSync(TSC, ['-p', dir], { encoding: 'utf8', stdio: 'pipe' })
    return ''
  } catch (err) {
    return `${err.stdout ?? ''}${err.stderr ?? ''}`
  }
}

function checkFailingCacheBackend() {
  const broken = {
    get() {
      throw new Error('cache backend down')
    },
    set() {
      throw new Error('cache backend down')
    },
  }
  const cache = { dateTime: broken, number: broken, plural: broken, list: broken, display: broken, relative: broken, duration: broken }
  const t = core.createTranslate({ locale: 'en', messages: bundle({ num: '{$n :number}' }), cache })

  const direct = catchError(() => t.number(1), 't.number')
  assertEqual(direct.message, 'cache backend down', 'raw helper error')
  assert(!(direct instanceof core.KanjouError), 'the helper error is a KanjouError')

  const message = catchError(() => t('num', { n: 1 }), 't("num")')
  assert(message instanceof core.KanjouFormatError, `expected KanjouFormatError, got ${message.constructor.name}`)
  assertEqual(message.cause?.message, 'cache backend down', 'wrapped cause')
}

let fmpProject = null
let dtsConflictProject = null
async function emitOneDts(label, messages) {
  const dir = tmpdir(label)
  fs.mkdirSync(path.join(dir, 'locales'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'locales', 'en.ts'), `export default ${JSON.stringify(messages)}\n`)
  const config = getConfig(
    {
      baseLocale: 'en',
      localesDir: 'locales',
      compile: { outDir: 'compiled' },
      dts: { outDir: 'generated', module: '@kanjou/core' },
      prettier: false,
    },
    dir,
  )
  await new Generator(config).emitDts()
  return fs.readFileSync(path.join(dir, 'generated', 'locales.kanjou.d.ts'), 'utf8')
}

function makeMatchMessage(variants) {
  const rows = []
  for (let i = 0; i < variants; i++) rows.push(`k${i} {{v${i}}}`)
  return `.input {$x :string}\n.match $x\n${rows.join('\n')}\n* {{miss}}`
}

let matchBundle = null
function checkCacheBoundsEntriesNotBytes() {
  const cache = core.createTranslateCache({ maxSize: 500 })
  // 500 entries is within the documented cap, but each key is ~4 KB, so the
  // cache retains ~2 MB of key text: the cap counts entries, never bytes.
  const keyBytes = 500 * 4304
  for (let i = 0; i < 500; i++) cache.number.set(`${String(i).padStart(4, '0')}${'k'.repeat(4300)}`, i)
  assertEqual(cache.number.get(`${String(0).padStart(4, '0')}${'k'.repeat(4300)}`), 0, 'first large key was evicted')
  assertEqual(cache.number.get(`${String(499).padStart(4, '0')}${'k'.repeat(4300)}`), 499, 'last large key was evicted')
  assert(keyBytes > 2 * 1024 * 1024, 'test fixture is unexpectedly small')
}

await run([
  { id: 'BUG-core-15', title: 'a failing cache backend aborts formatting', check: checkFailingCacheBackend },
  { id: 'BUG-core-26', title: 'cache bounds entry count, not key bytes', check: checkCacheBoundsEntriesNotBytes },
])
