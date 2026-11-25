// medium/core — 6 cases. Run: node bugs/repro/medium-core.mjs
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../../packages/core/dist/index.mjs'
import {
  Generator,
  KanjouError as GeneratorKanjouError,
  compileMessages,
  getConfig,
} from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run, tmpdir } from './lib.mjs'

cleanupOnExit()

const coreBundle = (messages) => compileBundle(compileMessages, core, messages)

function checkTwoErrorHierarchies() {
  assert(GeneratorKanjouError !== core.KanjouError, 'the two packages share a KanjouError class')
  const err = catchError(() => compileMessages({ bad: 'Hi {$x' }), 'compileMessages')
  assertEqual(err.name, 'KanjouMessageError', 'error name')
  assert(!(err instanceof core.KanjouError), 'a generator error is instanceof core.KanjouError')
  assert(err instanceof GeneratorKanjouError, 'a generator error is not instanceof the generator KanjouError')
}

async function emitDtsFor(messages) {
  const dir = tmpdir('core-18')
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

async function checkDottedVariableTypes() {
  const dts = await emitDtsFor({ greet: 'Hello {$user.name}', lit: '{|x| :bold}' })
  assert(
    dts.includes("'user.name'") || dts.includes('"user.name"'),
    'the emitted Register type does not use the flat dotted key',
  )
  assert(
    !/user:\s*\{/.test(dts),
    'the emitted type unexpectedly accepts the documented nested shape',
  )
  // The literal-operand custom function records no variable, so the parts type
  // for that id is `never` instead of the runtime `b` part.
  assert(/lit:\s*\{\s*\}/.test(dts.replace(/"/g, "'")) || !dts.includes('bold'), 'unexpected literal-operand typing')
}

await run([
  { id: 'BUG-core-17', title: 'two unrelated KanjouError hierarchies', check: checkTwoErrorHierarchies },
  { id: 'BUG-core-18', title: 'dotted variables are typed as a flat property', check: checkDottedVariableTypes },
])
