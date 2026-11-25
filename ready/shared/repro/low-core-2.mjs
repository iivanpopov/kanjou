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

function checkRuntimeArgumentOptionalInTypes() {
  const dts = fs.readFileSync(repo('packages', 'core', 'dist', 'index.d.mts'), 'utf8')
  assert(/runtime\?: MessageContext/.test(dts), 'CompiledMessage no longer declares runtime as optional')

  const compiled = bundle({ hello: 'Hello {|5| :number}' })
  const err = catchError(() => compiled.hello(), 'compiled message without runtime')
  assert(err instanceof TypeError, `expected TypeError, got ${err.constructor.name}`)
  assert(/cache/.test(err.message), `unexpected error: ${err.message}`)
}

let fmpProject = null
function checkNode10Resolution() {
  const pkg = JSON.parse(fs.readFileSync(repo('packages', 'core', 'package.json'), 'utf8'))
  assertEqual(pkg.types, undefined, 'package.json.types')
  assertEqual(pkg.main, undefined, 'package.json.main')
  assertEqual(fs.existsSync(repo('packages', 'core', 'dist', 'index.d.ts')), false, 'dist/index.d.ts exists')
  assertEqual(fs.existsSync(repo('packages', 'core', 'dist', 'index.d.mts')), true, 'dist/index.d.mts missing')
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

function makeMatchMessage(variants) {
  const rows = []
  for (let i = 0; i < variants; i++) rows.push(`k${i} {{v${i}}}`)
  return `.input {$x :string}\n.match $x\n${rows.join('\n')}\n* {{miss}}`
}

let matchBundle = null
await run([
  { id: 'BUG-core-19', title: 'CompiledMessage declares runtime optional', check: checkRuntimeArgumentOptionalInTypes },
  { id: 'BUG-core-21', title: 'no node10 types/main entry for core', check: checkNode10Resolution },
])
