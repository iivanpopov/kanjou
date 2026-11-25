import type {
  BidiDirection,
  CompiledIntlOptions,
  DynamicDateTimeOptionsInput,
  FormatDateTimeOptions,
  FormatNumberOptions,
  FormatPluralOptions,
  InferPartsType,
  Locale,
  Message,
  MessageContext,
  MessageFormattedPart,
  MessageFunctionContext,
  MessageFunctionResult,
  MessageId,
  MessagePart,
  MessageValue,
  MessageValues,
  PluralRule,
  SelectOptions,
} from './types'

import { assertTranslateCache } from './cache'
import { KanjouFormatError } from './errors'
import { getIntlFormatter, isCompiledIntlOptions } from './formatters'

const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const DATE_FIELDS_VALUES = new Set([
  'weekday',
  'day-weekday',
  'month-day',
  'month-day-weekday',
  'year-month-day',
  'year-month-day-weekday',
])
const DATE_LENGTH_VALUES = new Set(['long', 'medium', 'short'])
const TIME_PRECISION_VALUES = new Set(['hour', 'minute', 'second'])
const TIME_ZONE_STYLE_VALUES = new Set(['long', 'short'])
const EMPTY_OPTIONS = Object.freeze({})
const LOCALE_DIR_CACHE_MAX = 256
const localeDirCache = new Map<string, 'ltr' | 'rtl'>()
const fallbackValues = new WeakSet<object>()
const RTL_SCRIPTS = new Set([
  'Arab',
  'Hebr',
  'Syrc',
  'Thaa',
  'Nkoo',
  'Adlm',
  'Rohg',
  'Samr',
  'Mand',
])
const RTL_LANGS = new Set([
  'ar',
  'arc',
  'dv',
  'fa',
  'ha',
  'he',
  'iw',
  'ji',
  'khw',
  'ks',
  'ku',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi',
])

export function getLocaleDirection(locale: string): 'ltr' | 'rtl' {
  if (!locale) return 'ltr'
  const canCache = locale.length <= 128
  if (canCache) {
    const cached = localeDirCache.get(locale)
    if (cached !== undefined) return cached
  }

  let dir: 'ltr' | 'rtl' = 'ltr'
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & {
      getTextInfo?: () => { direction?: string }
      textInfo?: { direction?: string }
    }
    const info = typeof loc.getTextInfo === 'function' ? loc.getTextInfo() : loc.textInfo
    if (info?.direction === 'rtl') dir = 'rtl'
    else if (info?.direction === 'ltr') dir = 'ltr'
    else if (loc.script && RTL_SCRIPTS.has(loc.script)) dir = 'rtl'
    else if (RTL_LANGS.has(loc.language)) dir = 'rtl'
  } catch {
    const base = locale.split(/[-_]/)[0]?.toLowerCase()
    if (base && RTL_LANGS.has(base)) dir = 'rtl'
  }

  if (canCache) {
    if (localeDirCache.size >= LOCALE_DIR_CACHE_MAX) {
      const oldest = localeDirCache.keys().next()
      if (!oldest.done) localeDirCache.delete(oldest.value)
    }
    localeDirCache.set(locale, dir)
  }
  return dir
}

export function isolateBidi(
  text: string,
  valueDir: BidiDirection,
  messageDir: BidiDirection,
): string {
  if (valueDir === 'auto') return `\u2068${text}\u2069`
  if (valueDir === 'rtl') return `\u2067${text}\u2069`
  if (valueDir === 'ltr' && messageDir !== 'ltr') return `\u2066${text}\u2069`
  return text
}

function applyBidiIsolation(ctx: MessageContext, text: string, valueDir: BidiDirection): string {
  if (text === '' || ctx.bidiIsolation === 'none') return text
  const messageDir = ctx.dir ?? getLocaleDirection(ctx.locale)
  return isolateBidi(text, valueDir, messageDir)
}

function reportFormatError(
  ctx: MessageContext,
  code: string,
  message: string,
  cause?: unknown,
): void {
  const onError = ctx.onError
  if (!onError) return
  onError(
    new KanjouFormatError(
      message,
      { code, locale: ctx.locale, messageId: ctx.messageId ?? '' },
      cause !== undefined ? { cause } : undefined,
    ),
  )
}

function isSupportedMessage(value: unknown): value is Message {
  if (typeof value === 'string' || typeof value === 'function') return true
  if (value !== null && typeof value === 'object') {
    const candidate = value as { render?: unknown; parts?: unknown }
    return typeof candidate.render === 'function' || typeof candidate.parts === 'function'
  }
  return false
}

export function resolveMessage(
  messages: Readonly<Record<string, Message>>,
  id: string,
): Message | undefined {
  return Object.hasOwn(messages, id) ? messages[id] : undefined
}

function toTextParts(text: string): MessagePart[] {
  return text === '' ? [] : [{ type: 'text', value: text }]
}

function coerceMessageResult(result: unknown): string {
  if (result === null || result === undefined) return ''
  if (typeof result === 'string') return result
  // oxlint-disable-next-line typescript/no-base-to-string
  return String(result)
}

function partToText(part: MessagePart, ctx?: MessageContext): string {
  if (part.type === 'markup') return ''
  let text = ''
  if ('parts' in part && Array.isArray(part.parts) && part.parts.length > 0) {
    for (const sub of part.parts) {
      if (sub.value !== null && sub.value !== undefined) {
        text += String(sub.value)
      }
    }
  } else if ('value' in part && part.value !== null && part.value !== undefined) {
    text = coerceMessageResult(part.value)
  }
  if (ctx && text !== '' && part.type !== 'text' && 'dir' in part && part.dir !== undefined) {
    return applyBidiIsolation(ctx, text, part.dir)
  }
  return text
}

function partsToString(parts: readonly MessagePart[], ctx?: MessageContext): string {
  let result = ''
  for (const part of parts) result += partToText(part, ctx)
  return result
}

function unwrapValue(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && typeof value.valueOf === 'function') {
    return value.valueOf()
  }
  return value
}

function parseNumberOperand(value: unknown): number | bigint | null {
  const unwrapped = unwrapValue(value)
  if (typeof unwrapped === 'number') {
    return Number.isNaN(unwrapped) ? null : unwrapped
  }
  if (typeof unwrapped === 'bigint') return unwrapped
  if (typeof unwrapped === 'string') {
    const trimmed = unwrapped.trim()
    if (trimmed !== '' && JSON_NUMBER_RE.test(trimmed)) {
      const parsed = Number(trimmed)
      if (!Number.isNaN(parsed)) return parsed
    }
  }
  return null
}

function parseDateOperand(value: unknown): Date | number | null {
  const unwrapped = unwrapValue(value)
  if (unwrapped instanceof Date) {
    return Number.isNaN(unwrapped.getTime()) ? null : unwrapped
  }
  if (typeof unwrapped === 'number') {
    return Number.isFinite(unwrapped) ? unwrapped : null
  }
  if (typeof unwrapped === 'string' && unwrapped.trim() !== '') {
    const parsed = new Date(unwrapped)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

type RawFormatResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: 'bad-operand' | 'bad-option'; readonly cause?: unknown }

function formatNumberRaw(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatNumberOptions | CompiledIntlOptions<FormatNumberOptions>,
): RawFormatResult {
  assertTranslateCache(ctx.cache)
  const num = parseNumberOperand(value)
  if (num === null) return { ok: false, code: 'bad-operand' }
  const slot = ctx.cache.number
  try {
    return {
      ok: true,
      text: getIntlFormatter(slot, ctx.locale, opt, Intl.NumberFormat).format(num),
    }
  } catch (err) {
    return { ok: false, code: 'bad-option', cause: err }
  }
}

function formatDateRaw(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatDateTimeOptions | CompiledIntlOptions<FormatDateTimeOptions>,
): RawFormatResult {
  assertTranslateCache(ctx.cache)
  const d = parseDateOperand(value)
  if (d === null) return { ok: false, code: 'bad-operand' }
  const slot = ctx.cache.dateTime
  try {
    return {
      ok: true,
      text: getIntlFormatter(slot, ctx.locale, opt, Intl.DateTimeFormat).format(d),
    }
  } catch (err) {
    return { ok: false, code: 'bad-option', cause: err }
  }
}

export function rtNumber(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatNumberOptions | CompiledIntlOptions<FormatNumberOptions>,
  fallback?: string,
): string {
  const result = formatNumberRaw(ctx, value, opt)
  if (!result.ok) {
    reportFormatError(
      ctx,
      result.code,
      result.code === 'bad-operand'
        ? `Invalid numeric operand for :number in locale "${ctx.locale}"`
        : `Invalid options for :number in locale "${ctx.locale}"`,
      result.cause,
    )
    return applyBidiIsolation(ctx, fallback ?? '{:number}', 'auto')
  }
  return applyBidiIsolation(ctx, result.text, getLocaleDirection(ctx.locale))
}

export function rtDate(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatDateTimeOptions | CompiledIntlOptions<FormatDateTimeOptions>,
  fallback?: string,
): string {
  const result = formatDateRaw(ctx, value, opt)
  if (!result.ok) {
    reportFormatError(
      ctx,
      result.code,
      result.code === 'bad-operand'
        ? `Invalid date operand for :date in locale "${ctx.locale}"`
        : `Invalid options for :date in locale "${ctx.locale}"`,
      result.cause,
    )
    return applyBidiIsolation(ctx, fallback ?? '{:date}', 'auto')
  }
  return applyBidiIsolation(ctx, result.text, getLocaleDirection(ctx.locale))
}

export function rtNumberPart(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatNumberOptions | CompiledIntlOptions<FormatNumberOptions>,
  fallback?: string,
): MessageFormattedPart<'number' | 'fallback'> {
  const result = formatNumberRaw(ctx, value, opt)
  if (!result.ok) {
    reportFormatError(
      ctx,
      result.code,
      result.code === 'bad-operand'
        ? `Invalid numeric operand for :number in locale "${ctx.locale}"`
        : `Invalid options for :number in locale "${ctx.locale}"`,
      result.cause,
    )
    return { type: 'fallback', dir: 'auto', value: fallback ?? '{:number}' }
  }
  return {
    type: 'number',
    locale: ctx.locale,
    dir: getLocaleDirection(ctx.locale),
    value: result.text,
  }
}

export function rtDatePart(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatDateTimeOptions | CompiledIntlOptions<FormatDateTimeOptions>,
  fallback?: string,
): MessageFormattedPart<'datetime' | 'fallback'> {
  const result = formatDateRaw(ctx, value, opt)
  if (!result.ok) {
    reportFormatError(
      ctx,
      result.code,
      result.code === 'bad-operand'
        ? `Invalid date operand for :date in locale "${ctx.locale}"`
        : `Invalid options for :date in locale "${ctx.locale}"`,
      result.cause,
    )
    return { type: 'fallback', dir: 'auto', value: fallback ?? '{:date}' }
  }
  return {
    type: 'datetime',
    locale: ctx.locale,
    dir: getLocaleDirection(ctx.locale),
    value: result.text,
  }
}

export function rtInteger(value: unknown): number | bigint | null {
  const num = parseNumberOperand(value)
  if (num === null || typeof num === 'bigint') return num
  return Number.isFinite(num) ? Math.round(num) : num
}

export function rtOffset(value: unknown, delta: unknown, negate?: boolean): number | bigint | null {
  const num = parseNumberOperand(value)
  if (num === null) return null
  const parsedDelta = parseNumberOperand(delta)
  if (parsedDelta === null) return null
  if (typeof parsedDelta === 'number' && (!Number.isInteger(parsedDelta) || parsedDelta < 0)) {
    return null
  }
  if (typeof parsedDelta === 'bigint' && parsedDelta < 0n) return null
  if (typeof num === 'bigint') {
    const d = typeof parsedDelta === 'bigint' ? parsedDelta : BigInt(parsedDelta)
    return negate ? num - d : num + d
  }
  const d = Number(parsedDelta)
  if (!Number.isFinite(d)) return null
  return negate ? num - d : num + d
}

export function rtCurrencyOpts(
  base: FormatNumberOptions,
  fractionDigits: unknown,
): FormatNumberOptions {
  const out: FormatNumberOptions = { ...base }
  if (fractionDigits !== 'auto') {
    const n = parseNumberOperand(fractionDigits)
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0) {
      out.minimumFractionDigits = n
      out.maximumFractionDigits = n
    }
  }
  return out
}

export function rtDateOpts(
  base: FormatDateTimeOptions | undefined,
  input: DynamicDateTimeOptionsInput,
): FormatDateTimeOptions {
  const out: FormatDateTimeOptions = base ? { ...base } : {}
  if (input.kind !== 'date' && input.hour12 !== undefined) {
    if (input.hour12 === true || input.hour12 === 'true') out.hour12 = true
    else if (input.hour12 === false || input.hour12 === 'false') out.hour12 = false
  }
  if (!input.hasDirectStyle) {
    if (input.kind !== 'time' && !input.hasDirectDateField) {
      const df =
        typeof input.fields === 'string' && DATE_FIELDS_VALUES.has(input.fields)
          ? input.fields
          : 'year-month-day'
      const dl =
        typeof input.length === 'string' && DATE_LENGTH_VALUES.has(input.length)
          ? input.length
          : undefined
      if (df.includes('year')) out.year = 'numeric'
      if (df.includes('month')) {
        if (dl === 'long') out.month = 'long'
        else if (dl === 'short') out.month = 'numeric'
        else out.month = 'short'
      }
      if (df === 'day-weekday' || df.includes('month-day')) out.day = 'numeric'
      if (df.includes('weekday')) out.weekday = dl === 'long' ? 'long' : 'short'
    }
    if (input.kind !== 'date' && !input.hasDirectTimeField) {
      const tp =
        typeof input.precision === 'string' && TIME_PRECISION_VALUES.has(input.precision)
          ? input.precision
          : 'minute'
      out.hour = 'numeric'
      if (tp !== 'hour') out.minute = 'numeric'
      if (tp === 'second') out.second = 'numeric'
    }
    if (input.kind !== 'date' && !input.hasDirectTimeZoneName) {
      if (
        typeof input.timeZoneStyle === 'string' &&
        TIME_ZONE_STYLE_VALUES.has(input.timeZoneStyle)
      ) {
        out.timeZoneName = input.timeZoneStyle as 'short' | 'long'
      }
    }
  }
  return out
}

export function rtPlural(
  ctx: MessageContext,
  value: unknown,
  opt?: FormatPluralOptions,
): PluralRule {
  assertTranslateCache(ctx.cache)
  const num = parseNumberOperand(value)
  if (num === null) {
    reportFormatError(
      ctx,
      'bad-operand',
      `Invalid numeric operand for :plural in locale "${ctx.locale}"`,
    )
    return 'other'
  }
  const slot = ctx.cache.plural
  try {
    return getIntlFormatter(slot, ctx.locale, opt, Intl.PluralRules).select(Number(num))
  } catch (err) {
    reportFormatError(
      ctx,
      'bad-option',
      `Invalid options for :plural in locale "${ctx.locale}"`,
      err,
    )
    return 'other'
  }
}

export function rtNumberForSelection(
  value: unknown,
  options?: SelectOptions | CompiledIntlOptions<SelectOptions>,
): number | bigint | null {
  const num = parseNumberOperand(value)
  if (num === null) return null
  const opt = isCompiledIntlOptions(options) ? options[0] : options
  if (opt?.style === 'percent') {
    return typeof num === 'bigint' ? num * 100n : num * 100
  }
  return num
}

export function rtSelectPlural(
  ctx: MessageContext,
  num: number | bigint | null,
  options?: SelectOptions | CompiledIntlOptions<SelectOptions>,
): PluralRule | null {
  assertTranslateCache(ctx.cache)
  const opt = isCompiledIntlOptions(options) ? options[0] : options
  if (opt?.select === 'exact') return null
  if (num === null) {
    reportFormatError(
      ctx,
      'bad-operand',
      `Invalid numeric operand for plural selection in locale "${ctx.locale}"`,
    )
    return null
  }
  const slot = ctx.cache.plural
  try {
    return getIntlFormatter(slot, ctx.locale, options, Intl.PluralRules).select(Number(num))
  } catch (err) {
    reportFormatError(
      ctx,
      'bad-option',
      `Invalid options for plural selection in locale "${ctx.locale}"`,
      err,
    )
    return null
  }
}

export function rtSelect(
  ctx: MessageContext,
  value: unknown,
  keys: ReadonlySet<string>,
  opt?: SelectOptions,
): string | null {
  if (typeof value === 'object' && value !== null) {
    const result = value as MessageValue
    if (typeof result.selectKey === 'function') {
      try {
        const key = result.selectKey(new Set(keys))
        return key !== null && keys.has(key) ? key : null
      } catch (err) {
        reportFormatError(
          ctx,
          'function-error',
          `Custom selector threw in locale "${ctx.locale}"`,
          err,
        )
        return null
      }
    }
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    const num = rtNumberForSelection(value, opt)
    if (num === null) return null
    const exact = String(num)
    if (keys.has(exact)) return exact
    const category = rtSelectPlural(ctx, num, opt)
    return category !== null && keys.has(category) ? category : null
  }

  const key = value === null || value === undefined ? '' : coerceMessageResult(value)
  if (keys.has(key)) return key
  const normalized = key.normalize()
  return normalized !== key && keys.has(normalized) ? normalized : null
}

function getRawStr(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    const mv = value as MessageValue
    if (typeof mv.toString === 'function' && mv.toString !== Object.prototype.toString) {
      const result: unknown = mv.toString()
      return String(result)
    }
    if ('value' in mv && mv.value !== undefined) return coerceMessageResult(mv.value)
    if (typeof mv.toParts === 'function') return partsToString(mv.toParts())
  }
  return coerceMessageResult(value)
}

function getValueDirection(value: unknown): BidiDirection {
  if (
    typeof value === 'object' &&
    value !== null &&
    'dir' in value &&
    (value as MessageValue).dir !== undefined
  ) {
    return (value as MessageValue).dir!
  }
  return 'auto'
}

export function rtStr(value: unknown, ctx?: MessageContext): string {
  const text = getRawStr(value)
  if (!ctx || text === '') return text
  if (typeof value === 'object' && value !== null && fallbackValues.has(value)) {
    return text
  }
  return applyBidiIsolation(ctx, text, getValueDirection(value))
}

export function rtStrPart(ctx: MessageContext, value: unknown): MessageFormattedPart<'string'> {
  const locale =
    typeof value === 'object' &&
    value !== null &&
    'locale' in value &&
    (value as MessageValue).locale !== undefined
      ? (value as MessageValue).locale
      : ctx.locale
  return {
    type: 'string',
    locale,
    dir: getValueDirection(value),
    value: getRawStr(value),
  }
}

export function rtVal(ctx: MessageContext, value: unknown, fallback = ''): string {
  if (value === null || value === undefined) {
    reportFormatError(ctx, 'unresolved-variable', `Unresolved variable in locale "${ctx.locale}"`)
    return applyBidiIsolation(ctx, fallback, 'auto')
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return rtNumber(ctx, value, undefined, fallback)
  }
  if (typeof value === 'object' && fallbackValues.has(value)) {
    return getRawStr(value)
  }
  const text = getRawStr(value)
  return applyBidiIsolation(ctx, text, getValueDirection(value))
}

export function rtValPart(
  ctx: MessageContext,
  value: unknown,
  fallback = '',
): MessageFormattedPart<'string' | 'number' | 'fallback'> {
  if (value === null || value === undefined) {
    reportFormatError(ctx, 'unresolved-variable', `Unresolved variable in locale "${ctx.locale}"`)
    return { type: 'fallback', dir: 'auto', value: fallback }
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return rtNumberPart(ctx, value, undefined, fallback)
  }
  return rtStrPart(ctx, value)
}

function createFallbackMessageValue(ctx: MessageContext, fallback: string): MessageValue {
  const mv: MessageValue = {
    type: 'fallback',
    dir: 'auto',
    value: fallback,
    toString: () => applyBidiIsolation(ctx, fallback, 'auto'),
    toParts: () => [{ type: 'fallback', dir: 'auto', value: fallback }],
  }
  fallbackValues.add(mv)
  return mv
}

const fnContextCache = new WeakMap<
  MessageContext,
  {
    defaultContext: MessageFunctionContext
    contextsByKeys?: WeakMap<readonly string[], MessageFunctionContext>
  }
>()

export function rtFn(
  ctx: MessageContext,
  name: string,
  operand: unknown,
  exprOpt?: Record<string, unknown>,
  literalOptionKeys?: readonly string[],
  fallback?: string,
): MessageFunctionResult {
  const functions = ctx.functions
  const func = functions && Object.hasOwn(functions, name) ? functions[name] : undefined
  const fb = fallback ?? `{:${name}}`
  if (!func) {
    reportFormatError(ctx, 'unknown-function', `Unknown message function ":${name}"`)
    return createFallbackMessageValue(ctx, fb)
  }
  let entry = fnContextCache.get(ctx)
  if (!entry) {
    entry = {
      defaultContext: {
        locale: ctx.locale,
        number: (value, opt) => {
          const res = formatNumberRaw(ctx, value, opt)
          if (!res.ok) {
            reportFormatError(
              ctx,
              res.code,
              res.code === 'bad-operand'
                ? `Invalid numeric operand for :number in locale "${ctx.locale}"`
                : `Invalid options for :number in locale "${ctx.locale}"`,
              res.cause,
            )
            return '{:number}'
          }
          return res.text
        },
        date: (value, opt) => {
          const res = formatDateRaw(ctx, value, opt)
          if (!res.ok) {
            reportFormatError(
              ctx,
              res.code,
              res.code === 'bad-operand'
                ? `Invalid date operand for :date in locale "${ctx.locale}"`
                : `Invalid options for :date in locale "${ctx.locale}"`,
              res.cause,
            )
            return '{:date}'
          }
          return res.text
        },
        plural: (value, opt) => rtPlural(ctx, value, opt),
        select: (value, keys, opt) => rtSelect(ctx, value, keys, opt),
        literalOptionKeys: new Set<string>(),
      },
    }
    fnContextCache.set(ctx, entry)
  }
  let context = entry.defaultContext
  if (literalOptionKeys?.length) {
    const contexts = (entry.contextsByKeys ??= new WeakMap())
    const previous = contexts.get(literalOptionKeys)
    if (previous) {
      context = previous
    } else {
      context = { ...entry.defaultContext, literalOptionKeys: new Set(literalOptionKeys) }
      contexts.set(literalOptionKeys, context)
    }
  }
  try {
    return func(context, exprOpt ?? EMPTY_OPTIONS, operand)
  } catch (err) {
    reportFormatError(
      ctx,
      'function-error',
      `Message function ":${name}" failed in locale "${ctx.locale}"`,
      err,
    )
    return createFallbackMessageValue(ctx, fb)
  }
}

export function rtParts(value: unknown, ctx?: MessageContext): MessagePart[] {
  if (value === null || value === undefined) return []
  if (typeof value === 'object' && typeof (value as MessageValue).toParts === 'function') {
    const mv = value as MessageValue
    const rawParts = mv.toParts!()
    if (mv.dir === undefined && mv.locale === undefined) return rawParts
    const out: MessagePart[] = []
    for (const part of rawParts) {
      if (part.type === 'text' || part.type === 'markup') {
        out.push(part)
        continue
      }
      const formatted = part as MessageFormattedPart
      const needsDir = mv.dir !== undefined && formatted.dir === undefined
      const needsLocale = mv.locale !== undefined && formatted.locale === undefined
      if (!needsDir && !needsLocale) {
        out.push(part)
        continue
      }
      const cloned: MessageFormattedPart = { ...formatted }
      if (needsDir) cloned.dir = mv.dir
      if (needsLocale) cloned.locale = mv.locale
      out.push(cloned)
    }
    return out
  }
  const text = getRawStr(value)
  if (text === '') return []
  return [
    {
      type: 'string',
      dir: 'auto',
      ...(ctx ? { locale: ctx.locale } : {}),
      value: text,
    },
  ]
}

export function formatMessage<Id extends string = MessageId>(
  locale: Locale,
  messages: Readonly<Record<string, Message>>,
  id: Id,
  values: MessageValues<Id> | undefined,
  context: MessageContext,
): string {
  const message = resolveMessage(messages, id)
  if (!isSupportedMessage(message)) return id
  if (typeof message === 'string') return message

  const activeContext =
    context.onError && context.messageId === undefined ? { ...context, messageId: id } : context

  try {
    if (typeof message === 'function') {
      return coerceMessageResult(message(values, activeContext))
    }
    if ('render' in message && typeof message.render === 'function') {
      const rendered = message.render(values, activeContext, false)
      return Array.isArray(rendered)
        ? partsToString(rendered, activeContext)
        : coerceMessageResult(rendered)
    }
    if ('parts' in message && typeof message.parts === 'function') {
      const rendered = message.parts(values, activeContext)
      return Array.isArray(rendered) ? partsToString(rendered, activeContext) : ''
    }
    return id
  } catch (err) {
    reportFormatError(
      activeContext,
      'format-error',
      `Failed to format message "${id}" for locale "${locale}"`,
      err,
    )
    return id
  }
}

export function formatMessageParts<Id extends string = MessageId>(
  locale: Locale,
  messages: Readonly<Record<string, Message>>,
  id: Id,
  values: MessageValues<Id> | undefined,
  context: MessageContext,
): MessagePart<InferPartsType<Id extends MessageId ? Id : never>>[]
export function formatMessageParts<Id extends string>(
  locale: Locale,
  messages: Readonly<Record<string, Message>>,
  id: Id,
  values: MessageValues<Id> | undefined,
  context: MessageContext,
): MessagePart[] {
  const message = resolveMessage(messages, id)
  if (!isSupportedMessage(message)) return toTextParts(id)
  if (typeof message === 'string') return toTextParts(message)

  const activeContext =
    context.onError && context.messageId === undefined ? { ...context, messageId: id } : context

  try {
    if (typeof message === 'function') {
      return toTextParts(coerceMessageResult(message(values, activeContext)))
    }
    if ('render' in message && typeof message.render === 'function') {
      const rendered = message.render(values, activeContext, true)
      return Array.isArray(rendered) ? rendered : toTextParts(coerceMessageResult(rendered))
    }
    if ('parts' in message && typeof message.parts === 'function') {
      const rendered = message.parts(values, activeContext)
      return Array.isArray(rendered) ? rendered : []
    }
    return toTextParts(id)
  } catch (err) {
    reportFormatError(
      activeContext,
      'format-error',
      `Failed to format message parts "${id}" for locale "${locale}"`,
      err,
    )
    return toTextParts(id)
  }
}
