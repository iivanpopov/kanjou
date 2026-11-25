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

function checkDurationWithoutIntl() {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, 'DurationFormat')
  Object.defineProperty(Intl, 'DurationFormat', { value: undefined, configurable: true, writable: true })
  try {
    const t = core.createTranslate({ locale: 'en', messages: {} })
    const err = catchError(() => t.duration({ hours: 1, minutes: 30 }), 't.duration')
    assert(err instanceof TypeError, `expected TypeError, got ${err.constructor.name}`)
    assert(!(err instanceof core.KanjouError), 'the raw TypeError is unexpectedly a KanjouError')
    assert(/not a constructor/i.test(err.message), `unexpected message: ${err.message}`)
  } finally {
    if (descriptor) Object.defineProperty(Intl, 'DurationFormat', descriptor)
    else delete Intl.DurationFormat
  }
}

function checkCacheKeyIgnoresInheritedOptions() {
  class MoneyOptions {
    get minimumFractionDigits() {
      return 2
    }
    get maximumFractionDigits() {
      return 2
    }
  }

  const t = core.createTranslate({ locale: 'en', messages: {}, cache: core.createTranslateCache() })
  assertEqual(t.number(1.5, new MoneyOptions()), '1.50', 'prototype-options call')
  // The cache key saw no own enumerable keys, so the plain call reuses the
  // formatter built with 2 fraction digits.
  assertEqual(t.number(1.5), '1.50', 'plain call after prototype options')

  const control = core.createTranslate({ locale: 'en', messages: {}, cache: core.createTranslateCache() })
  assertEqual(control.number(1.5), '1.5', 'fresh cache plain call')
}

function checkFormatterKindNotInCacheKey() {
  const shared = new Map()
  const bucket = { get: (key) => shared.get(key), set: (key, value) => shared.set(key, value) }
  const cache = {
    dateTime: bucket,
    number: bucket,
    plural: bucket,
    list: bucket,
    display: bucket,
    relative: bucket,
    duration: bucket,
  }
  const t = core.createTranslate({ locale: 'en', messages: {}, cache })
  assertEqual(t.number(1234.5), '1,234.5', 'number prefill')
  const dateOutput = t.date(Date.UTC(2026, 2, 15))
  assert(
    /^\d{1,3}(?:,\d{3})+$/.test(dateOutput),
    `expected the cached Intl.NumberFormat to format the timestamp as a number, got ${JSON.stringify(dateOutput)}`,
  )
  const pluralError = catchError(() => t.plural(1), 't.plural')
  assert(/select is not a function/.test(pluralError.message), `unexpected plural error: ${pluralError.message}`)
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
  { id: 'BUG-core-1', title: 'duration without Intl.DurationFormat throws raw TypeError', check: checkDurationWithoutIntl },
  { id: 'BUG-core-4', title: 'cache key ignores inherited/non-enumerable Intl options', check: checkCacheKeyIgnoresInheritedOptions },
  { id: 'BUG-core-16', title: 'formatter cache key does not identify the formatter kind', check: checkFormatterKindNotInCacheKey },
])
