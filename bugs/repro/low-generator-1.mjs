// low/generator (chunk 1)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../packages/core/dist/index.mjs'
import { compileMessages, getConfig, load, parse, readAllLocales, readLocaleFiles } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run } from './lib.mjs'
import { generator, listGenerated, project } from './generator-common.mjs'
import { reference } from './mf2-common.mjs'

cleanupOnExit()
const bundle = (messages) => compileBundle(compileMessages, core, messages)
const t = (source, values, locale = 'en') =>
  core.createTranslate({ locale, messages: bundle({ m: source }), cache: core.createTranslateCache() }).unsafe('m', values)

function checkTimeZoneInputIgnored() {
  const d = new Date('2020-03-05T13:45:00Z')
  const source = '{$d :time timeZone=input}'
  const values = { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } }
  assertEqual(t(source, values), '1:45 PM', 'kanjou output')
  assertEqual(reference(source, values), '8:45 AM', 'reference output')
}

async function checkMissingDefaultExport() {
  const root = project({
    'locales/null.ts': 'export default null\n',
    'locales/undefined.ts': 'export default undefined\n',
  })
  const nullError = await load(parse(path.join(root, 'locales', 'null.ts'))).then(() => null).catch((err) => err)
  assert(nullError, 'loading a null default unexpectedly succeeded')
  assertEqual(nullError.name, 'KanjouLoadError', 'null default error name')
  assert(nullError.cause instanceof TypeError, 'the jiti TypeError did not leak as the cause')

  const undefinedError = await load(parse(path.join(root, 'locales', 'undefined.ts')))
    .then(() => null)
    .catch((err) => err)
  assert(undefinedError, 'loading an undefined default unexpectedly succeeded')
  assertEqual(undefinedError.name, 'KanjouLoadError', 'undefined default error name')
  assert(/must be a string, received undefined/.test(undefinedError.message), `unexpected message: ${undefinedError.message}`)
}

function checkHour12Reannotation() {
  const d = new Date('2020-03-05T13:45:00Z')
  const source = '.input {$d :time hour12=false}\n{{{$d :datetime}}}'
  assertEqual(t(source, { d }), 'Mar 5, 2020, 1:45 PM', 'kanjou output')
  assertEqual(reference(source, { d }), 'Mar 5, 2020, 13:45', 'reference output')
}

function checkSameFunctionReannotation() {
  const d = new Date('2020-03-05T13:45:00Z')
  const fields = '.input {$d :date fields=weekday}\n{{{$d :date}}}'
  assertEqual(t(fields, { d }), 'Thu', 'kanjou fields output')
  assertEqual(reference(fields, { d }), 'Mar 5, 2020', 'reference fields output')

}

function checkRoundingIncrement() {
  const err = catchError(() => t('{$x :number roundingIncrement=5}', { x: 1.23 }), 'roundingIncrement')
  assert(err instanceof core.KanjouFormatError, `expected KanjouFormatError, got ${err.constructor.name}`)
  assert(err.cause instanceof RangeError, 'the cause is not a RangeError')
  assert(/maximumFractionDigits value is out of range/.test(err.cause.message), `unexpected cause: ${err.cause.message}`)
}

await run([
  { id: 'BUG-generator-6', title: 'timeZone=input is accepted but ignored', check: checkTimeZoneInputIgnored },
  { id: 'BUG-generator-8', title: 'default interop leaks jiti errors and accepts no default export', check: checkMissingDefaultExport },
  { id: 'BUG-generator-9', title: 'hour12 is not inherited when re-annotating a date function', check: checkHour12Reannotation },
  { id: 'BUG-generator-11', title: 'same-function re-annotation over-inherits options', check: checkSameFunctionReannotation },
  { id: 'BUG-generator-12', title: 'roundingIncrement throws with default fraction digits', check: checkRoundingIncrement },
])
