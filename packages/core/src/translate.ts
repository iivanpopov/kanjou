import type { TranslateCache } from './cache'
import type {
  DateLike,
  Duration,
  FormatDateTimeOptions,
  FormatDisplayNameOptions,
  FormatDurationOptions,
  FormatListOptions,
  FormatNumberOptions,
  FormatPluralOptions,
  FormatRelativeTimeOptions,
  InferPartsType,
  ListLike,
  Locale,
  Message,
  MessageContext,
  MessageFormatOptions,
  MessageId,
  MessagePart,
  MessageValues,
  NumberLike,
  PluralRule,
  Unit,
} from './types'

import { assertTranslateCache, getSharedTranslateCache } from './cache'
import { getIntlFormatter } from './formatters'
import { formatMessage, formatMessageParts } from './runtime'

export interface CreateTranslateOptions {
  locale: Locale
  messages: Readonly<Record<string, Message>>
  cache?: TranslateCache | undefined
  options?: MessageFormatOptions | undefined
}

export interface TranslateParts {
  <Id extends MessageId>(id: Id, values?: MessageValues<Id>): MessagePart<InferPartsType<Id>>[]
  unsafe: (id?: string, values?: Record<string, any>) => MessagePart<any>[]
}

export interface Translate {
  <Id extends MessageId>(id: Id, values?: MessageValues<Id>): string
  unsafe: (id?: string, values?: Record<string, any>) => string
  parts: TranslateParts
  number: (number: NumberLike, options?: FormatNumberOptions) => string
  date: (date: DateLike, options?: FormatDateTimeOptions) => string
  plural: (number: number, options?: FormatPluralOptions) => PluralRule
  list: (list: ListLike, options?: FormatListOptions) => string
  relative: (value: number, unit: Unit, options?: FormatRelativeTimeOptions) => string
  duration: (duration: Duration, options?: FormatDurationOptions) => string
  display: (code: string, options: FormatDisplayNameOptions) => string | undefined
  readonly locale: Locale
}

export function createTranslate({
  locale,
  messages,
  cache = getSharedTranslateCache(),
  options,
}: CreateTranslateOptions): Translate {
  assertTranslateCache(cache)

  const baseContext: MessageContext = {
    locale,
    cache,
    functions: options?.functions,
    onError: options?.onError,
    bidiIsolation: options?.bidiIsolation,
    dir: options?.dir,
  }
  const getContext = (id: string): MessageContext =>
    options?.onError ? { ...baseContext, messageId: id } : baseContext

  const parts: TranslateParts = Object.assign(
    <Id extends MessageId>(id: Id, values?: MessageValues<Id>) =>
      formatMessageParts(locale, messages, id, values, getContext(id)),
    {
      unsafe: (id?: string, values?: Record<string, any>) => {
        const key = id ?? ''
        return formatMessageParts(locale, messages, key, values, getContext(key))
      },
    },
  )

  const translate = Object.assign(
    <Id extends MessageId>(id: Id, values?: MessageValues<Id>) =>
      formatMessage(locale, messages, id, values, getContext(id)),
    {
      unsafe: (id?: string, values?: Record<string, any>) => {
        const key = id ?? ''
        return formatMessage(locale, messages, key, values, getContext(key))
      },
      parts,
      number: (number: NumberLike, options?: FormatNumberOptions) =>
        getIntlFormatter(cache.number, locale, options, Intl.NumberFormat).format(number),
      date: (date: DateLike, options?: FormatDateTimeOptions) =>
        getIntlFormatter(cache.dateTime, locale, options, Intl.DateTimeFormat).format(date),
      plural: (number: number, options?: FormatPluralOptions) =>
        getIntlFormatter(cache.plural, locale, options, Intl.PluralRules).select(number),
      list: (list: ListLike, options?: FormatListOptions) =>
        getIntlFormatter(cache.list, locale, options, Intl.ListFormat).format(list),
      relative: (value: number, unit: Unit, options?: FormatRelativeTimeOptions) =>
        getIntlFormatter(cache.relative, locale, options, Intl.RelativeTimeFormat).format(
          value,
          unit,
        ),
      duration: (duration: Duration, options?: FormatDurationOptions) =>
        getIntlFormatter(cache.duration, locale, options, Intl.DurationFormat).format(duration),
      display: (code: string, options: FormatDisplayNameOptions) =>
        getIntlFormatter(cache.display, locale, options, Intl.DisplayNames).of(code),
    },
  )

  Object.defineProperty(translate, 'locale', {
    value: locale,
    writable: false,
    enumerable: true,
    configurable: false,
  })

  return translate as Translate
}
