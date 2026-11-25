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
  ListLike,
  Locale,
  Message,
  MessageContext,
  MessageFormatOptions,
  MessageId,
  MessageValues,
  NumberLike,
  Translate,
  TranslateCache,
  TranslateParts,
  Unit,
} from '@kanjou/core'

import {
  formatMessage,
  formatMessageParts,
  getIntlFormatter,
  getSharedTranslateCache,
} from '@kanjou/core'

export interface CreateLiveTranslateOptions {
  locale: Locale
  getMessages: () => Readonly<Record<string, Message>>
  cache?: TranslateCache | undefined
  options?: MessageFormatOptions | undefined
}

export function createLiveTranslate({
  locale,
  getMessages,
  cache = getSharedTranslateCache(),
  options,
}: CreateLiveTranslateOptions): Translate {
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
      formatMessageParts(locale, getMessages(), id, values, getContext(id)),
    {
      unsafe: (id?: string, values?: Record<string, any>) => {
        const key = id ?? ''
        return formatMessageParts(locale, getMessages(), key, values, getContext(key))
      },
    },
  )

  const translate = Object.assign(
    <Id extends MessageId>(id: Id, values?: MessageValues<Id>) =>
      formatMessage(locale, getMessages(), id, values, getContext(id)),
    {
      unsafe: (id?: string, values?: Record<string, any>) => {
        const key = id ?? ''
        return formatMessage(locale, getMessages(), key, values, getContext(key))
      },
      parts,
      number: (number: NumberLike, opts?: FormatNumberOptions) =>
        getIntlFormatter(cache.number, locale, opts, Intl.NumberFormat).format(number),
      date: (date: DateLike, opts?: FormatDateTimeOptions) =>
        getIntlFormatter(cache.dateTime, locale, opts, Intl.DateTimeFormat).format(date),
      plural: (number: number, opts?: FormatPluralOptions) =>
        getIntlFormatter(cache.plural, locale, opts, Intl.PluralRules).select(number),
      list: (list: ListLike, opts?: FormatListOptions) =>
        getIntlFormatter(cache.list, locale, opts, Intl.ListFormat).format(list),
      relative: (value: number, unit: Unit, opts?: FormatRelativeTimeOptions) =>
        getIntlFormatter(cache.relative, locale, opts, Intl.RelativeTimeFormat).format(value, unit),
      duration: (duration: Duration, opts?: FormatDurationOptions) =>
        getIntlFormatter(cache.duration, locale, opts, Intl.DurationFormat).format(duration),
      display: (code: string, opts: FormatDisplayNameOptions) =>
        getIntlFormatter(cache.display, locale, opts, Intl.DisplayNames).of(code),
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
