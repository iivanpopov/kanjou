// low/core (chunk 1)
import * as core from '../../packages/core/dist/index.mjs'
import { compileMessages } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run } from './lib.mjs'

cleanupOnExit()
const bundle = (messages) => compileBundle(compileMessages, core, messages)
const fresh = () => core.createTranslateCache()

function checkMissingDynamicDigits() {
  const t = core.createTranslate({
    locale: 'en',
    cache: fresh(),
    messages: bundle({
      num: '{$n :number maximumFractionDigits=$digits}',
      plural: '.input {$n :number maximumFractionDigits=$digits}\n.match $n\none {{one}}\n* {{other}}',
      operandOnly: '{$n :number}',
    }),
  })
  assertEqual(t.unsafe('num', { n: 1.23456, digits: 2 }), '1.23', 'provided digits')

  for (const [label, id] of [['plain', 'num'], ['plural', 'plural']]) {
    const err = catchError(() => t.unsafe(id, { n: 1.23456 }), label)
    assert(err instanceof core.KanjouFormatError, `${label}: expected KanjouFormatError, got ${err.constructor.name}`)
    assert(err.cause instanceof RangeError, `${label}: cause is not a RangeError`)
    assert(/maximumFractionDigits/.test(err.cause.message), `${label}: unexpected cause ${err.cause.message}`)
  }
  assertEqual(t.unsafe('operandOnly', {}), '{$n}', 'missing operand fallback')
}

function checkFallbackEscaping() {
  const quotedPipe = core.createTranslate({ locale: 'en', messages: bundle({ m: '{|a\\|b| :number}' }), cache: fresh() })
  assertEqual(
    quotedPipe.unsafe('m'),
    '{|a|b|}',
    'the quoted fallback lost the MF2 escape for a literal pipe',
  )

  const quotedBackslash = core.createTranslate({ locale: 'en', messages: bundle({ m: '{|a\\\\b| :date}' }), cache: fresh() })
  const out = quotedBackslash.unsafe('m')
  assertEqual(out, '{|a\\b|}', 'the quoted fallback collapsed a literal backslash')
}

function checkSelectKeyFallback() {
  const source = '.input {$x :noSelect}\n.match $x\n42 {{selected 42}}\n* {{fallback}}'
  const noSelect = (_ctx, _options, operand) => ({
    type: 'custom',
    toString: () => String(operand),
    toParts: () => [{ type: 'custom', value: String(operand) }],
  })
  const t = core.createTranslate({
    locale: 'en',
    cache: fresh(),
    messages: bundle({ m: source }),
    options: { functions: { noSelect } },
  })
  assertEqual(t.unsafe('m', { x: 42 }), 'selected 42', 'stringified a non-selectable custom value')
}

function checkMessageLookupIsUnguarded() {
  const messages = {}
  Object.defineProperty(messages, 'boom', {
    enumerable: true,
    get() {
      throw new Error('lazy messages getter failed')
    },
  })
  const t = core.createTranslate({ locale: 'en', messages, cache: fresh() })
  const err = catchError(() => t('boom'), 't("boom")')
  assertEqual(err.message, 'lazy messages getter failed', 'message lookup error')
  assert(!(err instanceof core.KanjouError), 'the message lookup error is a KanjouError')

  const partsErr = catchError(() => t.parts('boom'), 't.parts("boom")')
  assert(!(partsErr instanceof core.KanjouError), 'the parts lookup error is a KanjouError')

  const nullT = core.createTranslate({ locale: 'en', messages: null, cache: fresh() })
  const nullErr = catchError(() => nullT('hello'), 'messages=null')
  assert(nullErr instanceof TypeError, `messages=null: expected TypeError, got ${nullErr.constructor.name}`)
  assert(!(nullErr instanceof core.KanjouError), 'messages=null produced a KanjouError')
}

function checkNonStringIdBreaksErrorHandler() {
  const id = Symbol('sym-id')
  const messages = {
    [id]() {
      throw new Error('original failure under a symbol id')
    },
  }
  const t = core.createTranslate({ locale: 'en', messages, cache: fresh() })
  const err = catchError(() => t(id), 'symbol id')
  assert(err instanceof TypeError, `symbol id: expected TypeError, got ${err.constructor.name}`)
  assert(/Symbol value/.test(err.message), `symbol id: unexpected message ${err.message}`)
  assert(!(err instanceof core.KanjouError), 'symbol id: the handler error is a KanjouError')

  const localeT = core.createTranslate({
    locale: Symbol('sym-locale'),
    messages: { boom: () => { throw new Error('original') } },
    cache: fresh(),
  })
  const localeErr = catchError(() => localeT('boom'), 'symbol locale')
  assert(localeErr instanceof TypeError, `symbol locale: expected TypeError, got ${localeErr.constructor.name}`)
  assert(!(localeErr instanceof core.KanjouError), 'symbol locale: the handler error is a KanjouError')
}

function checkErrorSerialisation() {
  const t = core.createTranslate({
    locale: 'en',
    messages: { boom: () => { throw new Error('real cause') } },
    cache: fresh(),
  })
  const err = catchError(() => t('boom'), 't("boom")')
  assert(err instanceof core.KanjouFormatError, 'expected KanjouFormatError')

  const parsed = JSON.parse(JSON.stringify(err))
  assertEqual(parsed.message, undefined, 'JSON round-trip kept message')
  assertEqual(parsed.cause, undefined, 'JSON round-trip kept cause')
  assertEqual(parsed.locale, 'en', 'JSON round-trip dropped locale')

  const cloned = structuredClone(err)
  assertEqual(cloned.locale, undefined, 'structuredClone kept locale')
  assertEqual(cloned.messageId, undefined, 'structuredClone kept messageId')
  assertEqual(cloned.name, 'Error', 'structuredClone kept the class name')
}

await run([
  { id: 'BUG-core-3', title: 'invalid/missing Intl options abort the message instead of using the fallback', check: checkMissingDynamicDigits },
  { id: 'BUG-core-5', title: 'quoted fallback placeholders are not MF2-escaped', check: checkFallbackEscaping },
  { id: 'BUG-core-7', title: 'custom MessageValue without selectKey is stringified as a selector', check: checkSelectKeyFallback },
  { id: 'BUG-core-10', title: 'message lookup happens outside the try/catch', check: checkMessageLookupIsUnguarded },
  { id: 'BUG-core-13', title: 'error message interpolation breaks on a Symbol id', check: checkNonStringIdBreaksErrorHandler },
  { id: 'BUG-core-14', title: 'KanjouFormatError has no serialisation contract', check: checkErrorSerialisation },
])
