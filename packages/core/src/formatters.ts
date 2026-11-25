import type { FormatterCacheSlot, FormatterKind, TranslateCache } from './cache'
import type { CompiledIntlOptions, Locale } from './types'

import { getCacheSlotForKind, getCacheSlotState } from './cache'

const MAX_CACHE_KEY_LENGTH = 1024

const INTL_OPTION_KEYS: Record<FormatterKind, readonly string[]> = {
  number: [
    'localeMatcher',
    'numberingSystem',
    'style',
    'currency',
    'currencyDisplay',
    'currencySign',
    'unit',
    'unitDisplay',
    'notation',
    'minimumIntegerDigits',
    'minimumFractionDigits',
    'maximumFractionDigits',
    'minimumSignificantDigits',
    'maximumSignificantDigits',
    'roundingIncrement',
    'roundingMode',
    'roundingPriority',
    'trailingZeroDisplay',
    'compactDisplay',
    'useGrouping',
    'signDisplay',
  ],
  dateTime: [
    'localeMatcher',
    'calendar',
    'numberingSystem',
    'hour12',
    'hourCycle',
    'timeZone',
    'weekday',
    'era',
    'year',
    'month',
    'day',
    'dayPeriod',
    'hour',
    'minute',
    'second',
    'fractionalSecondDigits',
    'timeZoneName',
    'formatMatcher',
    'dateStyle',
    'timeStyle',
  ],
  plural: [
    'localeMatcher',
    'type',
    'notation',
    'compactDisplay',
    'minimumIntegerDigits',
    'minimumFractionDigits',
    'maximumFractionDigits',
    'minimumSignificantDigits',
    'maximumSignificantDigits',
    'roundingIncrement',
    'roundingMode',
    'roundingPriority',
    'trailingZeroDisplay',
  ],
  list: ['localeMatcher', 'type', 'style'],
  display: ['localeMatcher', 'style', 'type', 'fallback', 'languageDisplay'],
  relative: ['localeMatcher', 'numberingSystem', 'style', 'numeric'],
  duration: [
    'localeMatcher',
    'numberingSystem',
    'style',
    'years',
    'yearsDisplay',
    'months',
    'monthsDisplay',
    'weeks',
    'weeksDisplay',
    'days',
    'daysDisplay',
    'hours',
    'hoursDisplay',
    'minutes',
    'minutesDisplay',
    'seconds',
    'secondsDisplay',
    'milliseconds',
    'millisecondsDisplay',
    'microseconds',
    'microsecondsDisplay',
    'nanoseconds',
    'nanosecondsDisplay',
    'fractionalDigits',
  ],
}

type ExtractedOptions<Options> =
  | { readonly cacheable: true; readonly intlOptions: Options; readonly serialized: string }
  | { readonly cacheable: false; readonly intlOptions: Options }

function extractCacheableOptions<Options extends object | undefined>(
  kind: FormatterKind,
  options: Options,
): ExtractedOptions<Options> {
  if (options === undefined) {
    return { cacheable: true, intlOptions: undefined as Options, serialized: '' }
  }
  if (typeof options !== 'object' || options === null) {
    return { cacheable: false, intlOptions: options }
  }

  const proto: unknown = Object.getPrototypeOf(options)
  if (proto !== Object.prototype && proto !== null) {
    return { cacheable: false, intlOptions: options }
  }

  const allowedKeys = INTL_OPTION_KEYS[kind]
  const entries: [string, string | boolean | number][] = []
  for (const prop of allowedKeys) {
    if (!(prop in options)) continue
    const desc = Object.getOwnPropertyDescriptor(options, prop)
    if (!desc || desc.get !== undefined || desc.set !== undefined) {
      return { cacheable: false, intlOptions: options }
    }
    const val: unknown = desc.value
    if (val === undefined) continue
    if (
      typeof val !== 'string' &&
      typeof val !== 'boolean' &&
      !(typeof val === 'number' && Number.isFinite(val))
    ) {
      return { cacheable: false, intlOptions: options }
    }
    entries.push([prop, val === 0 ? 0 : val])
  }

  if (entries.length === 0) {
    return { cacheable: true, intlOptions: undefined as Options, serialized: '' }
  }

  entries.sort((a, b) => {
    if (a[0] < b[0]) return -1
    if (a[0] > b[0]) return 1
    return 0
  })
  const serialized = `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',')}}`
  const snapshot = Object.fromEntries(entries) as Options
  return { cacheable: true, intlOptions: snapshot, serialized }
}

function detectIntlConstructorKind(Formatter: unknown): FormatterKind | undefined {
  if (Formatter === Intl.NumberFormat) return 'number'
  if (Formatter === Intl.DateTimeFormat) return 'dateTime'
  if (Formatter === Intl.PluralRules) return 'plural'
  if (Formatter === Intl.ListFormat) return 'list'
  if (Formatter === Intl.DisplayNames) return 'display'
  if (Formatter === Intl.RelativeTimeFormat) return 'relative'
  if (Formatter === Intl.DurationFormat) return 'duration'
  return undefined
}

export function isCompiledIntlOptions<Options>(
  options: Options | CompiledIntlOptions<Options> | undefined,
): options is CompiledIntlOptions<Options> {
  return (
    Array.isArray(options) &&
    options.length === 2 &&
    typeof options[0] === 'object' &&
    options[0] !== null &&
    typeof options[1] === 'string' &&
    options[1] !== ''
  )
}

export function getIntlFormatter<Formatter, Options extends object | undefined>(
  slot: FormatterCacheSlot,
  locale: Locale,
  options: Options | CompiledIntlOptions<Options>,
  Formatter: new (locale: Locale, options: Options) => Formatter,
): Formatter
export function getIntlFormatter<Formatter, Options extends object | undefined>(
  cache: TranslateCache,
  kind: FormatterKind,
  locale: Locale,
  options: Options | CompiledIntlOptions<Options>,
  Formatter: new (locale: Locale, options: Options) => Formatter,
): Formatter
export function getIntlFormatter<Formatter, Options extends object | undefined>(
  slotOrCache: FormatterCacheSlot | TranslateCache,
  kindOrLocale: string,
  localeOrOptions: Locale | Options | CompiledIntlOptions<Options>,
  optionsOrFormatter:
    | Options
    | CompiledIntlOptions<Options>
    | (new (locale: Locale, options: Options) => Formatter),
  maybeFormatter?: new (locale: Locale, options: Options) => Formatter,
): Formatter {
  let slot: FormatterCacheSlot
  let locale: Locale
  let options: Options | CompiledIntlOptions<Options>
  let Formatter: new (locale: Locale, options: Options) => Formatter

  if (maybeFormatter !== undefined) {
    slot = getCacheSlotForKind(slotOrCache, kindOrLocale as FormatterKind)
    locale = localeOrOptions as Locale
    options = optionsOrFormatter as Options | CompiledIntlOptions<Options>
    Formatter = maybeFormatter
  } else {
    slot = slotOrCache as FormatterCacheSlot
    locale = kindOrLocale
    options = localeOrOptions as Options | CompiledIntlOptions<Options>
    Formatter = optionsOrFormatter as new (locale: Locale, options: Options) => Formatter
  }

  const { kind, bucket } = getCacheSlotState(slot)
  const detectedKind = detectIntlConstructorKind(Formatter)
  if (detectedKind !== undefined && detectedKind !== kind) {
    throw new TypeError(
      `Formatter kind mismatch: cache slot is "${kind}" but constructor is "${detectedKind}"`,
    )
  }

  let extracted: ExtractedOptions<Options>
  if (isCompiledIntlOptions(options)) {
    extracted = { cacheable: true, intlOptions: options[0], serialized: options[1] }
  } else if (Array.isArray(options)) {
    extracted =
      typeof options[0] === 'object' && options[0] !== null
        ? extractCacheableOptions(kind, options[0] as Options)
        : { cacheable: true, intlOptions: undefined as Options, serialized: '' }
  } else {
    extracted = extractCacheableOptions(kind, options)
  }

  if (typeof locale !== 'string' || !extracted.cacheable) {
    return new Formatter(locale, extracted.intlOptions)
  }

  const key = extracted.serialized
    ? `${kind}:${locale.length}:${locale}:${extracted.serialized}`
    : `${kind}:${locale.length}:${locale}`

  if (key.length > MAX_CACHE_KEY_LENGTH || bucket.maxSize === 0) {
    return new Formatter(locale, extracted.intlOptions)
  }

  let formatter: Formatter | undefined = bucket.get(key)
  if (!formatter) {
    formatter = new Formatter(locale, extracted.intlOptions)
    bucket.set(key, formatter)
  }
  return formatter
}
