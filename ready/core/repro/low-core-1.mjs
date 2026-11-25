// low/core (chunk 1)
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages } from '../../../packages/generator/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, compileBundle, run } from './lib.mjs'

cleanupOnExit()
const bundle = (messages) => compileBundle(compileMessages, core, messages)
const fresh = () => core.createTranslateCache()

function checkNaNCacheSize() {
  const unbounded = core.createTranslateCache({ maxSize: Number.NaN })
  for (let i = 0; i < 600; i++) unbounded.number.set(`k${i}`, i)
  assertEqual(unbounded.number.get('k0'), 0, 'NaN maxSize did not grow without bound')

  const bounded = core.createTranslateCache({ maxSize: 500 })
  for (let i = 0; i < 600; i++) bounded.number.set(`k${i}`, i)
  assertEqual(bounded.number.get('k0'), undefined, 'the bounded cache did not evict')
}

function checkHelpersDoNotValidate() {
  const t = core.createTranslate({ locale: 'en', messages: bundle({ date: '{$d :date}' }), cache: fresh() })

  const badDate = catchError(() => t.date(new Date(Number.NaN)), 't.date(NaN)')
  assert(badDate instanceof RangeError, `t.date(NaN): expected RangeError, got ${badDate.constructor.name}`)
  assert(!(badDate instanceof core.KanjouError), 't.date(NaN) is unexpectedly a KanjouError')

  const badRelative = catchError(() => t.relative(Number.NaN, 'day'), 't.relative(NaN)')
  assert(badRelative instanceof RangeError, `t.relative(NaN): expected RangeError, got ${badRelative.constructor.name}`)

  // `undefined` means "now" to Intl and silently renders a valid-looking date.
  assert(/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(t.date(undefined)), 't.date(undefined) did not render a date')
  // The equivalent compiled message degrades to its fallback.
  assertEqual(t.unsafe('date', {}), '{$d}', 'compiled message did not use its fallback')
}

function checkLocaleAndMessagesAreWritable() {
  const messages = { hello: 'Hello' }
  const t = core.createTranslate({ locale: 'en', messages, cache: fresh() })
  assertEqual(t('hello'), 'Hello', 'initial message')
  messages.hello = 'Hello (mutated in place)'
  assertEqual(t('hello'), 'Hello (mutated in place)', 'in-place mutation is not visible')

  const messagesDescriptor = Object.getOwnPropertyDescriptor(t, 'messages')
  const localeDescriptor = Object.getOwnPropertyDescriptor(t, 'locale')
  assertEqual(messagesDescriptor.writable, true, 't.messages writable')
  assertEqual(messagesDescriptor.enumerable, true, 't.messages enumerable')
  assertEqual(localeDescriptor.writable, true, 't.locale writable')

  t.messages = { hello: 'Replaced object' }
  t.locale = 'de'
  assertEqual(t.messages.hello, 'Replaced object', 't.messages was not replaced')
  // The renderer still reads the closed-over catalog: metadata and behaviour disagree.
  assertEqual(t('hello'), 'Hello (mutated in place)', 'the renderer followed the replaced catalog')
  assertEqual(t.locale, 'de', 't.locale was not replaced')
}

function checkDefaultTimeZoneIsNotInCacheKey() {
  const messages = bundle({ time: '{$d :time}' })
  const timestamp = Date.UTC(2026, 0, 15, 17, 0, 0) // 17:00 UTC / 12:00 New York
  const options = { hour: 'numeric', minute: 'numeric' }
  const previous = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    const cache = fresh()
    const t = core.createTranslate({ locale: 'en', messages, cache })
    assertEqual(t.date(timestamp, options), '5:00 PM', 'TZ=UTC t.date()')

    process.env.TZ = 'America/New_York'
    assertEqual(new Intl.DateTimeFormat('en', options).format(timestamp), '12:00 PM', 'fresh Intl after TZ change')
    assertEqual(t.date(timestamp, options), '5:00 PM', 'the cached formatter followed the TZ change')

    const freshT = core.createTranslate({ locale: 'en', messages, cache: fresh() })
    assertEqual(freshT.date(timestamp, options), '12:00 PM', 'a fresh cache did not pick up the TZ')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

await run([
  { id: 'BUG-core-8', title: 'maxSize: NaN silently disables eviction', check: checkNaNCacheSize },
  { id: 'BUG-core-9', title: 'Intl helpers do not validate operands', check: checkHelpersDoNotValidate },
  { id: 'BUG-core-11', title: 't.locale/t.messages are writable data properties', check: checkLocaleAndMessagesAreWritable },
  { id: 'BUG-core-12', title: 'date formatter cache omits the host time zone', check: checkDefaultTimeZoneIsNotInCacheKey },
])
