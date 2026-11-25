// low/core (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../packages/core/dist/index.mjs'
import { Generator, compileMessages, getConfig } from '../../packages/generator/dist/index.mjs'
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

let fmpProject = null
function checkDynamicPartsAreUnknown() {
  if (!fmpProject) {
    fmpProject = makeProject('core-20', {
      'consumer.ts': `
import { formatMessageParts, createTranslateCache } from '@kanjou/core'
import type { MessagePart, Message, MessageContext } from '@kanjou/core'
declare module '@kanjou/core' {
  interface Register {
    locale: 'en'
    messages: { rich: { b: { __fn: 'bold' } }; plain: { name: string } }
  }
}
const ctx: MessageContext = { locale: 'en', cache: createTranslateCache() }
const messages: Record<string, Message> = {}
declare const someString: string
const dynamic = formatMessageParts('en', messages, someString, {}, ctx)
const narrowed: MessagePart<never>[] = dynamic
const first = dynamic[0]
if (first && first.type === 'text') { const text: string = first.value; void text }
void narrowed
`,
    })
  }
  const output = runTsc(fmpProject)
  assert(/MessagePart<unknown>\[\]/.test(output), `expected MessagePart<unknown>[] in output, got:\n${output}`)
}

function checkTarballReadmeLicense() {
  const dir = repo('packages', 'core')
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  assert(pkg.files.includes('README.md'), 'files no longer lists README.md')
  assert(pkg.files.includes('LICENSE'), 'files no longer lists LICENSE')
  assertEqual(fs.existsSync(path.join(dir, 'README.md')), false, 'packages/core/README.md exists')
  assertEqual(fs.existsSync(path.join(dir, 'LICENSE')), false, 'packages/core/LICENSE exists')
}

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

async function checkTwoCatalogsUnmergeable() {
  if (!dtsConflictProject) {
    const a = await emitOneDts('core-23-a', { a: 'A {$name}' })
    const b = await emitOneDts('core-23-b', { b: 'B {$count}' })
    dtsConflictProject = makeProject('core-23', {
      'a.d.ts': a,
      'b.d.ts': b,
      'consumer.ts': `
import { createTranslate } from '@kanjou/core'
const t = createTranslate({ locale: 'en', messages: {} as any })
void t('b', { count: 1 })
`,
    })
  }
  const output = runTsc(dtsConflictProject, { skipLibCheck: false })
  assert(/TS2717/.test(output), `expected TS2717 for the duplicated Register.messages property, got:\n${output}`)
}

function makeMatchMessage(variants) {
  const rows = []
  for (let i = 0; i < variants; i++) rows.push(`k${i} {{v${i}}}`)
  return `.input {$x :string}\n.match $x\n${rows.join('\n')}\n* {{miss}}`
}

let matchBundle = null
function checkLinearMatchDispatch() {
  if (!matchBundle) matchBundle = bundle({ m: makeMatchMessage(1000) })
  const t = core.createTranslate({ locale: 'en', messages: matchBundle, cache: fresh() })
  const { performance } = globalThis

  function best(key) {
    let min = Infinity
    for (let round = 0; round < 8; round++) {
      const start = performance.now()
      for (let i = 0; i < 300; i++) t.unsafe('m', { x: key })
      min = Math.min(min, performance.now() - start)
    }
    return min
  }

  const first = best('k0')
  const last = best('k999')
  assert(last / first > 3, `expected the last variant to be at least 3x slower, got ${(last / first).toFixed(1)}x (${first}ms vs ${last}ms)`)
}

function checkOptionKeyRebuiltOnEveryCall() {
  let ownKeys = 0
  const options = new Proxy(
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    {
      ownKeys(target) {
        ownKeys++
        return Reflect.ownKeys(target)
      },
    },
  )
  const t = core.createTranslate({ locale: 'en', messages: {}, cache: fresh() })
  const first = t.number(1.5, options)
  const second = t.number(1.5, options)
  assertEqual(first, '1.50', 'first formatted value')
  assertEqual(second, '1.50', 'second formatted value')
  assert(ownKeys >= 2, `expected the key to be rebuilt on each call, ownKeys ran ${ownKeys} times`)
}

await run([
  { id: 'BUG-core-20', title: 'dynamic formatMessageParts id returns MessagePart<unknown>', check: checkDynamicPartsAreUnknown },
  { id: 'BUG-core-22', title: 'tarball lists README/LICENSE that do not exist', check: checkTarballReadmeLicense },
  { id: 'BUG-core-23', title: 'two generated Register.messages catalogs are unmergeable', check: checkTwoCatalogsUnmergeable },
  { id: 'BUG-core-24', title: 'linear .match dispatch is O(variants)', check: checkLinearMatchDispatch },
  { id: 'BUG-core-25', title: 'options cache key is rebuilt on every call', check: checkOptionKeyRebuiltOnEveryCall },
])
