import type {
  BidiDirection,
  BidiIsolation,
  MessageId,
  MessageValues,
  Translate,
} from '@kanjou/core'
import type { ReactNode } from 'react'

import type { Components, FormatRichContextOptions } from './rich'

import { formatRich } from './rich'

export interface ReactTranslate extends Translate {
  rich: FormatRich
}

export interface FormatRichOptions {
  components?: Components | undefined
}

export interface EnrichOptions {
  readonly bidiIsolation?: BidiIsolation | undefined
  readonly dir?: BidiDirection | undefined
}

export interface FormatRich {
  <Id extends MessageId>(id: Id, values?: MessageValues<Id>, options?: FormatRichOptions): ReactNode
  unsafe: (id?: string, values?: Record<string, any>, options?: FormatRichOptions) => ReactNode
}

export function enrich(
  t: Translate,
  components?: Components,
  enrichOptions?: EnrichOptions,
): ReactTranslate {
  const richContext: FormatRichContextOptions = {
    locale: t.locale,
    dir: enrichOptions?.dir,
    bidiIsolation: enrichOptions?.bidiIsolation,
  }

  const rich: FormatRich = Object.assign(
    <Id extends MessageId>(
      id: Id,
      values?: MessageValues<Id>,
      options?: FormatRichOptions,
    ): ReactNode => {
      const parts = t.parts(id, values)
      if (parts.length === 0) return null
      return formatRich(parts, [options?.components, components], richContext)
    },
    {
      unsafe: (
        id?: string,
        values?: Record<string, any>,
        options?: FormatRichOptions,
      ): ReactNode => {
        const parts = t.parts.unsafe(id, values)
        if (parts.length === 0) return null
        return formatRich(parts, [options?.components, components], richContext)
      },
    },
  )

  const wrapped = <Id extends MessageId>(id: Id, values?: MessageValues<Id>): string =>
    t(id, values)
  const enriched = Object.assign(wrapped, t, { rich })
  Object.defineProperty(enriched, 'locale', {
    value: t.locale,
    writable: false,
    enumerable: true,
    configurable: false,
  })
  return enriched
}
