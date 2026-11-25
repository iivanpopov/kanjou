import type { Locale, MessageFormatOptions, MessageStore, TranslateCache } from '@kanjou/core'

import {
  createMessageStore,
  createTranslateCache,
  KanjouError,
  KanjouFormatError,
} from '@kanjou/core'

import type { ReactTranslate } from './enrich'
import type { Components } from './rich'

import { enrich } from './enrich'
import { createLiveTranslate } from './live-translate'

export * from './errors'
export type { FormatRich, FormatRichOptions, ReactTranslate } from './enrich'
export type { Components } from './rich'
export { createMessageStore, KanjouError, KanjouFormatError }
export type {
  BidiDirection,
  BidiIsolation,
  KanjouFormatErrorDetails,
  Locale,
  Message,
  MessageFormatOptions,
  MessageStore,
  MessageStoreSetOptions,
  TranslateCache,
} from '@kanjou/core'

export interface ReactDefineTranslateConfig {
  components?: Components | undefined
  store: MessageStore
  cache?: TranslateCache | undefined
  options?: MessageFormatOptions | undefined
}

export function defineTranslate(
  config: ReactDefineTranslateConfig,
): (locale: Locale) => ReactTranslate {
  const cache = config.cache ?? createTranslateCache()
  const translates = new Map<Locale, ReactTranslate>()

  return (locale: Locale): ReactTranslate => {
    let translate = translates.get(locale)
    if (!translate) {
      translate = enrich(
        createLiveTranslate({
          locale,
          getMessages: () => config.store.get(locale),
          cache,
          options: config.options,
        }),
        config.components,
        {
          bidiIsolation: config.options?.bidiIsolation,
          dir: config.options?.dir,
        },
      )
      translates.set(locale, translate)
    }
    return translate
  }
}
