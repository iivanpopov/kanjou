/* oxlint-disable max-classes-per-file */
export type FormatterKind =
  | 'dateTime'
  | 'number'
  | 'plural'
  | 'list'
  | 'display'
  | 'relative'
  | 'duration'

export interface CreateTranslateCacheOptions {
  maxSize?: number | undefined
}

export interface BoundedCache {
  readonly maxSize: number
  get(key: string): any
  set(key: string, value: any): void
}

interface CacheSlotState {
  readonly kind: FormatterKind
  readonly bucket: BoundedCache
}

interface TranslateCacheState {
  readonly maxSize: number
  readonly slots: Record<FormatterKind, FormatterCacheSlot>
}

const DEFAULT_CACHE_MAX_SIZE = 500
const slotStates = new WeakMap<FormatterCacheSlot, CacheSlotState>()
const cacheStates = new WeakMap<TranslateCache, TranslateCacheState>()

function createBoundedCache(maxSize: number): BoundedCache {
  const map = new Map<string, any>()
  return {
    maxSize,
    get(key: string) {
      if (maxSize <= 0) return undefined
      const value = map.get(key)
      if (value !== undefined) {
        map.delete(key)
        map.set(key, value)
      }
      return value
    },
    set(key: string, value: any) {
      if (maxSize <= 0) return
      if (map.has(key)) {
        map.delete(key)
      } else if (map.size >= maxSize) {
        const oldest = map.keys().next()
        if (!oldest.done) {
          map.delete(oldest.value)
        }
      }
      map.set(key, value)
    },
  }
}

let createSlot!: (kind: FormatterKind, maxSize: number) => FormatterCacheSlot
let isSlotBrand!: (value: object) => boolean
let createCacheInstance!: (maxSize: number) => TranslateCache
let isCacheBrand!: (value: object) => boolean

export class FormatterCacheSlot {
  readonly #brand = true

  private constructor() {
    void this.#brand
    Object.freeze(this)
  }

  static {
    createSlot = (kind: FormatterKind, maxSize: number): FormatterCacheSlot => {
      const slot = new FormatterCacheSlot()
      slotStates.set(slot, { kind, bucket: createBoundedCache(maxSize) })
      return slot
    }
    isSlotBrand = (value: object): boolean => #brand in value
  }
}

export class TranslateCache {
  readonly #brand = true
  readonly dateTime: FormatterCacheSlot
  readonly number: FormatterCacheSlot
  readonly plural: FormatterCacheSlot
  readonly list: FormatterCacheSlot
  readonly display: FormatterCacheSlot
  readonly relative: FormatterCacheSlot
  readonly duration: FormatterCacheSlot

  private constructor(maxSize: number) {
    void this.#brand
    this.dateTime = createSlot('dateTime', maxSize)
    this.number = createSlot('number', maxSize)
    this.plural = createSlot('plural', maxSize)
    this.list = createSlot('list', maxSize)
    this.display = createSlot('display', maxSize)
    this.relative = createSlot('relative', maxSize)
    this.duration = createSlot('duration', maxSize)
    Object.freeze(this)
  }

  static {
    createCacheInstance = (maxSize: number): TranslateCache => {
      const cache = new TranslateCache(maxSize)
      cacheStates.set(cache, {
        maxSize,
        slots: {
          dateTime: cache.dateTime,
          number: cache.number,
          plural: cache.plural,
          list: cache.list,
          display: cache.display,
          relative: cache.relative,
          duration: cache.duration,
        },
      })
      return cache
    }
    isCacheBrand = (value: object): boolean => #brand in value
  }
}

export function assertTranslateCache(cache: unknown): asserts cache is TranslateCache {
  if (!(cache instanceof TranslateCache) || !isCacheBrand(cache) || !cacheStates.has(cache)) {
    throw new TypeError(
      'Invalid TranslateCache: expected an instance created by createTranslateCache()',
    )
  }
}

export function getCacheSlotState(slot: unknown): CacheSlotState {
  if (!(slot instanceof FormatterCacheSlot) || !isSlotBrand(slot)) {
    throw new TypeError(
      'Invalid FormatterCacheSlot: expected a slot from a TranslateCache instance',
    )
  }
  const state = slotStates.get(slot)
  if (!state) {
    throw new TypeError(
      'Invalid FormatterCacheSlot: expected a slot from a TranslateCache instance',
    )
  }
  return state
}

export function getCacheSlotForKind(cache: unknown, kind: FormatterKind): FormatterCacheSlot {
  assertTranslateCache(cache)
  const state = cacheStates.get(cache)!
  if (!Object.hasOwn(state.slots, kind)) {
    throw new TypeError(`Invalid FormatterKind: ${kind}`)
  }
  return state.slots[kind]
}

export function createTranslateCache(options?: CreateTranslateCacheOptions): TranslateCache {
  let rawMaxSize: unknown = DEFAULT_CACHE_MAX_SIZE
  if (options?.maxSize !== undefined) {
    rawMaxSize = options.maxSize
  }
  if (typeof rawMaxSize !== 'number' || !Number.isInteger(rawMaxSize) || rawMaxSize < 0) {
    throw new RangeError(
      `Invalid cache maxSize: expected a non-negative integer, got ${String(rawMaxSize)}`,
    )
  }
  const maxSize = rawMaxSize === 0 ? 0 : rawMaxSize
  return createCacheInstance(maxSize)
}

let sharedTranslateCache: TranslateCache | undefined

export function getSharedTranslateCache(): TranslateCache {
  return (sharedTranslateCache ??= createTranslateCache())
}
