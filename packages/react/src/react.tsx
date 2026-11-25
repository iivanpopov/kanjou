'use client'

import type {
  BidiDirection,
  BidiIsolation,
  KanjouFormatError,
  Locale,
  MessageFunctions,
  MessageStore,
  TranslateCache,
} from '@kanjou/core'
import type { Context, ReactNode } from 'react'

import { createTranslateCache } from '@kanjou/core'
import { createContext, use, useCallback, useMemo, useRef, useSyncExternalStore } from 'react'

import type { ReactTranslate } from './enrich'
import type { Components } from './rich'

import { enrich } from './enrich'
import { KanjouReactError } from './errors'
import { createLiveTranslate } from './live-translate'

export * from './enrich'

interface TranslateProviderState {
  locale: Locale
  store: MessageStore
  functions?: MessageFunctions | undefined
  components?: Components | undefined
  cache: TranslateCache
  onError?: ((error: KanjouFormatError) => void) | undefined
  bidiIsolation?: BidiIsolation | undefined
  dir?: BidiDirection | undefined
  translate: ReactTranslate
}

const TranslateProviderContext: Context<TranslateProviderState | null> =
  createContext<TranslateProviderState | null>(null)

export interface TranslateProviderProps {
  locale?: Locale | undefined
  store?: MessageStore | undefined
  functions?: MessageFunctions | undefined
  components?: Components | undefined
  cache?: TranslateCache | undefined
  onError?: ((error: KanjouFormatError) => void) | undefined
  bidiIsolation?: BidiIsolation | undefined
  dir?: BidiDirection | undefined
  children: ReactNode
}

function mergeRecord<T extends object>(parent?: T, child?: T): T | undefined {
  if (!parent) return child
  if (!child) return parent
  return { ...parent, ...child }
}

function mergeComponents(parent?: Components, child?: Components): Components | undefined {
  if (!parent) return child
  if (!child) return parent

  const merged = Object.create(null) as Components
  for (const key of Object.keys(parent)) {
    Object.defineProperty(merged, key.normalize('NFC'), {
      value: parent[key],
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  for (const key of Object.keys(child)) {
    Object.defineProperty(merged, key.normalize('NFC'), {
      value: child[key],
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  return merged
}

export function TranslateProvider({
  children,
  functions,
  locale,
  store,
  components,
  cache,
  onError,
  bidiIsolation,
  dir,
}: TranslateProviderProps): ReactNode {
  const parent = use(TranslateProviderContext)
  const resolvedLocale = locale ?? parent?.locale

  if (!resolvedLocale) {
    throw new KanjouReactError(
      'TranslateProvider requires a `locale` prop when not nested inside another TranslateProvider.',
    )
  }

  const resolvedStore = store ?? parent?.store
  if (!resolvedStore) {
    throw new KanjouReactError(
      'TranslateProvider requires a `store` prop when not nested inside another TranslateProvider.',
    )
  }

  const defaultCacheRef = useRef<TranslateCache | null>(null)
  const resolvedCache =
    cache ?? parent?.cache ?? (defaultCacheRef.current ??= createTranslateCache())

  const parentFunctions = parent?.functions
  const parentComponents = parent?.components

  const mergedFunctions = useMemo(
    () => mergeRecord(parentFunctions, functions),
    [parentFunctions, functions],
  )
  const mergedComponents = useMemo(
    () => mergeComponents(parentComponents, components),
    [parentComponents, components],
  )

  const resolvedOnError = onError ?? parent?.onError
  const resolvedBidiIsolation = bidiIsolation ?? parent?.bidiIsolation
  const resolvedDir = dir ?? parent?.dir

  const subscribe = useCallback(
    (listener: () => void) => resolvedStore.subscribe(resolvedLocale, listener),
    [resolvedStore, resolvedLocale],
  )
  const getSnapshot = useCallback(
    () => resolvedStore.getSnapshot(resolvedLocale),
    [resolvedStore, resolvedLocale],
  )
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const translate = useMemo(() => {
    void snapshot
    return enrich(
      createLiveTranslate({
        locale: resolvedLocale,
        getMessages: () => resolvedStore.get(resolvedLocale),
        cache: resolvedCache,
        options: {
          functions: mergedFunctions,
          onError: resolvedOnError,
          bidiIsolation: resolvedBidiIsolation,
          dir: resolvedDir,
        },
      }),
      mergedComponents,
      {
        bidiIsolation: resolvedBidiIsolation,
        dir: resolvedDir,
      },
    )
  }, [
    snapshot,
    resolvedLocale,
    resolvedStore,
    resolvedCache,
    mergedFunctions,
    resolvedOnError,
    resolvedBidiIsolation,
    resolvedDir,
    mergedComponents,
  ])

  const providerState = useMemo<TranslateProviderState>(
    () => ({
      locale: resolvedLocale,
      store: resolvedStore,
      functions: mergedFunctions,
      components: mergedComponents,
      cache: resolvedCache,
      onError: resolvedOnError,
      bidiIsolation: resolvedBidiIsolation,
      dir: resolvedDir,
      translate,
    }),
    [
      resolvedLocale,
      resolvedStore,
      mergedFunctions,
      mergedComponents,
      resolvedCache,
      resolvedOnError,
      resolvedBidiIsolation,
      resolvedDir,
      translate,
    ],
  )

  return <TranslateProviderContext value={providerState}>{children}</TranslateProviderContext>
}

export function useTranslate(): ReactTranslate {
  const state = use(TranslateProviderContext)
  if (!state) {
    throw new KanjouReactError('useTranslate() must be used inside a <TranslateProvider>.')
  }
  return state.translate
}
