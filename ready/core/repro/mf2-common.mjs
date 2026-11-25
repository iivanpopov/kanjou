// Shared MF2 differential helpers: kanjou (AOT via generator dist) vs
// messageformat@4.0.0 (the reference implementation used throughout the report).
import { createRequire } from 'node:module'
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, compileBundle } from './lib.mjs'

const requireFromGenerator = createRequire(new URL('../../../packages/generator/package.json', import.meta.url))
const mf2 = await import(requireFromGenerator.resolve('messageformat'))
const fn = await import(requireFromGenerator.resolve('messageformat/functions'))

export const { MessageFormat } = mf2
export const { DraftFunctions } = fn

// All non-bidi checks compare with isolation disabled, matching the report.
export function reference(source, values, { locale = 'en', functions, bidiIsolation = 'none' } = {}) {
  const mf = new MessageFormat(locale, source, {
    bidiIsolation,
    functions: functions ? { ...DraftFunctions, ...functions } : DraftFunctions,
  })
  return mf.format(values, () => {})
}

export function kanjou(source, values, { locale = 'en', functions } = {}) {
  const messages = compileBundle(compileMessages, core, { m: source })
  const t = core.createTranslate({
    locale,
    messages,
    cache: core.createTranslateCache(),
    options: functions ? { functions } : undefined,
  })
  return t.unsafe('m', values)
}

/**
 * Assert one known divergence: the kanjou output/throw and the reference output
 * are the ones recorded in the report, and they differ.
 */
export function diverge(label, source, values, expected, options = {}) {
  const { kanjou: wantKanjou, ref: wantRef, ...expectedOptions } = expected
  const rest = { ...options, ...expectedOptions }
  const { locale = 'en' } = rest

  let actualKanjou
  if (wantKanjou && typeof wantKanjou === 'object' && wantKanjou.throws) {
    let threw = null
    try {
      actualKanjou = kanjou(source, values, rest)
    } catch (err) {
      threw = err
    }
    assert(threw, `${label}: kanjou did not throw`)
    assert(
      wantKanjou.throws.test(`${threw.name}: ${threw.message} ${threw.cause?.message ?? ''}`),
      `${label}: unexpected kanjou error: ${threw.name}: ${threw.message}`,
    )
    assert(
      threw.name === 'KanjouFormatError' || threw.name === 'KanjouMessageError',
      `${label}: kanjou threw an unclassified ${threw.name}`,
    )
  } else {
    actualKanjou = kanjou(source, values, rest)
    assertEqual(actualKanjou, wantKanjou, `${label}: kanjou output`)
  }

  const actualRef = reference(source, values, rest)
  assertEqual(actualRef, wantRef, `${label}: reference output`)
  assert(
    String(actualKanjou) !== String(actualRef) || typeof wantKanjou === 'object',
    `${label}: kanjou and the reference agree, so the bug is not reproduced`,
  )
  void locale
}
