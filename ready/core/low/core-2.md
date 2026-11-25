# Low — core (chunk 2)

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/low-core-2.mjs`](../repro/low-core-2.mjs).

---

### BUG-core-15: A failing cache backend aborts formatting (and is reported as a message failure) even though the formatter was constructed successfully
- **Severity:** low
- **Location:** `packages/core/src/formatters.ts:48-53` (`getIntlFormatter`: `cache.get(key)` / `cache.set(key, formatter)` with no isolation), reached from every `t.*` helper (`packages/core/src/translate.ts:80-96`) and every compiled `Intl` call (`packages/core/src/runtime.ts:125,136,233,258`)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-15`.
- **What's wrong:** The cache is treated as a hard dependency of formatting rather than as an optimisation. `getIntlFormatter` calls `cache.get(key)` before constructing the formatter and `cache.set(key, formatter)` *after* it has been constructed, and neither call is guarded. A `TranslateCache`/`Cache` implementation whose backing store fails — a rejected write (quota/backend down), a corrupt/unreadable entry, a cache that throws while evicting — therefore makes the render fail even though the formatter was built successfully and could simply be returned (or rebuilt uncached). The two entry points report it differently: `t.number()` throws the cache's raw `Error` with no `locale`/`messageId`/`KanjouError` identity, while `t('num', …)` wraps it as `KanjouFormatError: Failed to format message "num" for locale "en"`, blaming the (valid) catalog entry. A *transient* write failure fails that render and every subsequent one until the store recovers; a read failure for one key disables exactly that locale/option combination. `Cache` is an exported interface and `createTranslate({ cache })` is a public option, so custom implementations are supported API, not an undocumented internal.
- **Why it's a bug:** a cache must not be able to turn correct formatting into an error — that is the one invariant of an optional cache layer. Here a write failure after successful construction is completely avoidable (return the formatter regardless), and the message-path wrapper actively misdiagnoses the cause, so an application that implements `TranslateCache` over a flaky store loses all translations (including plain `t('num')` calls) and its error boundary reports the wrong subject. Severity is low because a throwing cache is caller-supplied code and `BUGS-react.md`'s round-4 note already observed the raw propagation through the provider; but the isolation belongs in core (the helper is the only place that knows a valid formatter exists), and it is a one-line `try`/`catch` per operation.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-15.ts
  import {
    createTranslate,
    createTranslateCache,
    KanjouError,
  } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import * as coreRuntime from '/home/user/architect/kanjou/packages/core/src/index.ts'

  function compileBundle(messages: Record<string, string>): Record<string, any> {
    const code = compileMessages(messages)
    const m = code.match(/^import \{([^}]+)\} from '@kanjou\/core';\n/)!
    const body = code.slice(m[0].length).replace(/^export default /m, 'return ')
    const specs = m[1].split(',').map((s) => {
      const [e, a] = s.trim().split(/\s+as\s+/)
      return { e, a: a ?? e }
    })
    return new Function(...specs.map((s) => s.a), body)(...specs.map((s) => (coreRuntime as any)[s.e]))
  }

  const messages = compileBundle({ num: '{$n :number}' })

  // A normal cache whose backing store briefly fails to write ("quota"/"backend down").
  let storeDown = true
  const cache = createTranslateCache()
  const flaky: any = {
    ...cache,
    number: {
      get: (key: string) => cache.number.get(key),
      set: (key: string, value: any) => {
        if (storeDown) throw new Error('cache backend down')
        cache.number.set(key, value)
      },
    },
  }
  const t = createTranslate({ locale: 'en', messages, cache: flaky })

  for (const [label, fn] of [
    ['t.number(1)', () => t.number(1)],
    ['t("num", { n: 1 })', () => t('num', { n: 1 })],
  ] as [string, () => any][]) {
    try {
      console.log(`${label} -> ${fn()}`)
    } catch (e: any) {
      console.log(
        `${label} -> THREW ${e.constructor.name}: ${JSON.stringify(e.message)} | KanjouError=${e instanceof KanjouError} | messageId=${e.messageId ?? '-'} | cause=${e.cause?.message ?? '-'}`,
      )
    }
  }

  // The formatter was built successfully before the write failed; recovering the
  // store makes the identical message render, proving the message/catalog is fine.
  storeDown = false
  console.log('after cache recovers: t("num", { n: 1 }) ->', t('num', { n: 1 }))

  // A read failure for one key only: everything else keeps working.
  const oneBadKey: any = {
    ...createTranslateCache(),
    number: {
      get: (key: string) => {
        if (key === 'en') throw new Error('corrupt cache entry')
        return undefined
      },
      set: () => {},
    },
  }
  const t2 = createTranslate({ locale: 'en', messages, cache: oneBadKey })
  for (const [label, fn] of [
    ['default options', () => t2('num', { n: 1 })],
    ['explicit option', () => t2.number(2, { maximumFractionDigits: 1 })],
  ] as [string, () => any][]) {
    try {
      console.log(`${label} -> ${fn()}`)
    } catch (e: any) {
      console.log(`${label} -> THREW ${e.constructor.name}: ${e.message}`)
    }
  }
  ```
- **Actual output:**
  ```
  t.number(1) -> THREW Error: "cache backend down" | KanjouError=false | messageId=- | cause=-
  t("num", { n: 1 }) -> THREW KanjouFormatError: "Failed to format message \"num\" for locale \"en\"" | KanjouError=true | messageId=num | cause=cache backend down
  after cache recovers: t("num", { n: 1 }) -> 1
  default options -> THREW KanjouFormatError: Failed to format message "num" for locale "en"
  explicit option -> 2
  ```
  (A failed *constructor* is handled correctly — 100 calls of `t.number(1, { maximumFractionDigits: 500 })` perform 0 `set()` calls, and `t.number(1)` afterwards returns `1`. The bug is only read/write failures of an otherwise healthy cache.)
- **Possible fix:** make cache I/O best-effort inside `getIntlFormatter`: `try { formatter = cache.get(key) } catch { formatter = undefined }`; return the constructed formatter and `try { cache.set(key, formatter) } catch { /* ignore */ }`. Optionally surface the cache failure through a separate diagnostic channel rather than by aborting the render, and do not wrap it as a message-format failure. If a throwing cache is intended to be fatal, at least wrap it in `KanjouError` with `locale` (and the cache category) so the error is attributable.

---

### BUG-core-26: The "bounded" formatter cache bounds entry *count*, not key size, and the key embeds the serialised options verbatim — 500 entries with 1 MB option values retain 501 MB in the process-wide default cache
- **Severity:** low
- **Location:** `packages/core/src/formatters.ts:4-10,48-52` (key = `locale.length:locale:JSON.stringify(options)` stored as the `Map` key) with `packages/core/src/cache.ts:20-45` (`maxSize` only counts entries); the default instance is the process-wide `getSharedTranslateCache()` (`cache.ts:83-87`)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-26`.
- **What's wrong:** `maxSize` is an entry-count limit, but each entry's key is an unbounded string built from the caller's options object. `Intl` ignores unknown option properties, so an options object can carry arbitrary data that passes through `serializeFlatOptions` into the key and is then retained for as long as the entry lives. Measured with a long-lived `createTranslateCache({ maxSize: 500 })`: 500 calls with a 100 KB value in an ignored `note` property retain **50.3 MB**; 500 calls with 1 MB values retain **501.2 MB** — while the cache still reports a size of 500. The default cache is a module-level singleton (`getSharedTranslateCache()`), so this memory is never released for the life of the process. The same key is also re-serialised and re-hashed on every call, so those calls cost 58.1 µs each vs 1.4 µs with a small options object (41x). A plausible accident is spreading a large config/preferences object into options (`t.number(x, { ...formatOptions, ...userOptions })`), which silently turns a bounded cache into a memory sink and slows every subsequent format.
- **Why it's a bug:** the cache option's documented purpose is to bound memory in long-running processes (the premise of `BUG-core-8`, and the reason `maxSize` exists), yet the bound is on the number of entries only — a single entry can be arbitrarily large, and 500 of them can hold hundreds of MB. Nothing validates or rejects unknown option properties, and nothing caps the key, so the failure is silent (no error, no warning, no size/introspection API). Severity is low because it needs a large (or attacker-influenced) value inside the options object rather than a message/value; it is not the `BUG-core-4` key-collision root (the key is unique and correct, just huge), nor `BUG-core-8` (`maxSize` is a valid number here).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-keys.ts
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { gcNow, heapMB } from './bench-util.ts'

  function fill(n: number, size: number) {
    gcNow(); gcNow()
    const b = heapMB().heap
    const cache = createTranslateCache({ maxSize: 500 })      // long-lived, like getSharedTranslateCache()
    const inner = cache.number
    let keyBytes = 0
    const wrapped: any = { get: (k: string) => inner.get(k), set: (k: string, v: any) => { keyBytes += k.length; inner.set(k, v) } }
    const t = createTranslate({ locale: 'en', messages: {}, cache: { ...cache, number: wrapped } as any })
    for (let i = 0; i < n; i++) t.number(1234.5, { maximumFractionDigits: 2, note: 'x'.repeat(size) + i })
    gcNow(); gcNow()
    console.log(`n=${String(n).padStart(4)} x ${String(size).padStart(7)} B option values: retained ${(heapMB().heap - b).toFixed(1).padStart(5)} MB  (${((keyBytes / 1e6)).toFixed(1)} MB of key text inserted)`)
  }
  fill(10, 100_000)
  fill(500, 100_000)
  fill(500, 1_000_000)

  const t = createTranslate({ locale: 'en', messages: {}, cache: createTranslateCache() })
  const big = 'x'.repeat(100_000)
  for (let i = 0; i < 100; i++) t.number(1234.5, { maximumFractionDigits: 2, note: big })
  const a = performance.now()
  for (let i = 0; i < 200; i++) t.number(1234.5, { maximumFractionDigits: 2, note: big })
  const bigMs = performance.now() - a
  for (let i = 0; i < 1000; i++) t.number(1234.5, { maximumFractionDigits: 2 })
  const a2 = performance.now()
  for (let i = 0; i < 200; i++) t.number(1234.5, { maximumFractionDigits: 2 })
  console.log(`warm per call: 100 KB option value ${((bigMs * 1000) / 200).toFixed(1)} µs vs small option ${(((performance.now() - a2) * 1000) / 200).toFixed(1)} µs`)
  ```
- **Actual output:**
  ```
  n=  10 x  100000 B option values: retained   1.1 MB  (1.0 MB of key text inserted)
  n= 500 x  100000 B option values: retained  50.3 MB  (50.0 MB of key text inserted)
  n= 500 x 1000000 B option values: retained 501.2 MB  (500.0 MB of key text inserted)
  warm per call: 100 KB option value 58.1 µs vs small option 1.4 µs
  ```
- **Possible fix:** bound the key, not just the entry count. If `serialized.length` exceeds a threshold (e.g. 512 chars), derive a fixed-size key (non-cryptographic hash of the serialised text, or `serialized.length + ':' + hash`), or bypass caching for oversized option sets. Optionally only serialise an allow-list of the formatter's known option names (`Intl.NumberFormat`/`DateTimeFormat` option sets are fixed) so ignored properties never enter the key; that also avoids retaining caller data (which may be sensitive) in a process-wide cache.
