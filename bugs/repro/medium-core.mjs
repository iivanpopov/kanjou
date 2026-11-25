// medium/core — 6 cases. Run: node bugs/repro/medium-core.mjs
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../packages/core/dist/index.mjs'
import {
  Generator,
  KanjouError as GeneratorKanjouError,
  compileMessages,
  getConfig,
} from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run, tmpdir } from './lib.mjs'

cleanupOnExit()

const coreBundle = (messages) => compileBundle(compileMessages, core, messages)

function checkOutOfRangeDateNumber() {
  const ctx = { locale: 'en', cache: core.createTranslateCache() }
  core.rtDate(ctx, 8.64e15) // boundary is accepted
  const direct = catchError(() => core.rtDate(ctx, 8.64e15 + 1, undefined, '{$d}'), 'rtDate(+1)')
  assert(direct instanceof RangeError, `expected RangeError, got ${direct.constructor.name}`)

  const t = core.createTranslate({ locale: 'en', messages: coreBundle({ when: '{$d :date}' }) })
  const message = catchError(() => t('when', { d: 8.64e15 + 1 }), 'message :date')
  assert(message instanceof core.KanjouFormatError, `expected KanjouFormatError, got ${message.constructor.name}`)
  assert(message.cause instanceof RangeError, 'cause is not a RangeError')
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

await run([
  { id: 'BUG-core-2', title: 'out-of-range numeric date throws instead of using the fallback', check: checkOutOfRangeDateNumber },
])
