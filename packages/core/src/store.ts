import type { Locale, Message, Namespace } from './types'

const EMPTY_MESSAGES: Readonly<Record<string, Message>> = Object.freeze(
  Object.create(null) as Record<string, Message>,
)

export interface MessageStoreSetOptions {
  readonly namespace?: Namespace | undefined
}

export interface MessageStore {
  get(locale: Locale): Readonly<Record<string, Message>>
  set(
    locale: Locale,
    messages: Readonly<Record<string, Message>>,
    options?: MessageStoreSetOptions,
  ): void
  hasNamespace(locale: Locale, namespace: Namespace): boolean
  subscribe(locale: Locale, listener: () => void): () => void
  getSnapshot(locale: Locale): number
}

export function createMessageStore(): MessageStore {
  const buckets = new Map<Locale, Record<string, Message>>()
  const namespacesByLocale = new Map<Locale, Set<Namespace>>()
  const listenersByLocale = new Map<Locale, Set<() => void>>()
  const snapshots = new Map<Locale, number>()

  return {
    get(locale: Locale): Readonly<Record<string, Message>> {
      return buckets.get(locale) ?? EMPTY_MESSAGES
    },

    set(
      locale: Locale,
      messages: Readonly<Record<string, Message>>,
      options?: MessageStoreSetOptions,
    ): void {
      let bucket = buckets.get(locale)
      if (!bucket) {
        bucket = Object.create(null) as Record<string, Message>
        buckets.set(locale, bucket)
      }

      let changed = false
      for (const key of Object.keys(messages)) {
        const value = messages[key]
        if (
          value !== undefined &&
          (!Object.hasOwn(bucket, key) || !Object.is(bucket[key], value))
        ) {
          bucket[key] = value
          changed = true
        }
      }

      if (options?.namespace !== undefined) {
        let namespaces = namespacesByLocale.get(locale)
        if (!namespaces) {
          namespaces = new Set()
          namespacesByLocale.set(locale, namespaces)
        }
        namespaces.add(options.namespace)
      }

      if (!changed) return

      snapshots.set(locale, (snapshots.get(locale) ?? 0) + 1)

      const listeners = listenersByLocale.get(locale)
      if (listeners && listeners.size > 0) {
        for (const listener of Array.from(listeners)) {
          listener()
        }
      }
    },

    hasNamespace(locale: Locale, namespace: Namespace): boolean {
      return namespacesByLocale.get(locale)?.has(namespace) ?? false
    },

    subscribe(locale: Locale, listener: () => void): () => void {
      let listeners = listenersByLocale.get(locale)
      if (!listeners) {
        listeners = new Set()
        listenersByLocale.set(locale, listeners)
      }
      listeners.add(listener)

      return () => {
        const current = listenersByLocale.get(locale)
        if (!current) return
        current.delete(listener)
        if (current.size === 0) {
          listenersByLocale.delete(locale)
        }
      }
    },

    getSnapshot(locale: Locale): number {
      return snapshots.get(locale) ?? 0
    },
  }
}
