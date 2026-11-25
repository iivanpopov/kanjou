# Medium — core

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/medium-core.mjs`](../repro/medium-core.mjs).

---

### BUG-core-1: `t.duration()` throws a raw `TypeError` when the runtime has no `Intl.DurationFormat`
- **Severity:** medium
- **Location:** `packages/core/src/translate.ts:93-94`
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-1`.
- **What's wrong:** `duration` now calls `getIntlFormatter(cache.duration, locale, options, Intl.DurationFormat)` directly. When `Intl.DurationFormat` does not exist the `Formatter` parameter is `undefined`, so `getIntlFormatter` does `new undefined(...)` and the caller sees `TypeError: Formatter is not a constructor`. The previous revision had an explicit guard that threw a friendly `KanjouError` ("Intl.DurationFormat is not supported in this runtime…") and a unit test for it; both the guard and the test were removed in commit `55adf66` while `engines.node` (`>=20`) was also removed. The declared `Duration`/`FormatDurationOptions` types are derived from `typeof Intl extends { DurationFormat: … }`, i.e. they assume the API exists.
- **Why it's a bug:** (a) `Intl.DurationFormat` is not available on Node 20/22, which the package previously declared support for via `engines.node: ">=20"`; (b) the documented error contract (`skills/kanjou/references/runtime-api.md` → "Kanjou surfaces structured `KanjouError` subclasses … when … runtime translation fails") is violated: the throw is a plain `TypeError`, not a `KanjouError`/`KanjouFormatError`, and its message ("Formatter is not a constructor") leaks the internal implementation. Callers cannot detect/feature-detect this case via `instanceof KanjouError` anymore.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-1.ts
  import { createTranslate, KanjouError } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const descriptor = Object.getOwnPropertyDescriptor(Intl, 'DurationFormat')!
  Object.defineProperty(Intl, 'DurationFormat', { value: undefined, configurable: true, writable: true })
  try {
    const t = createTranslate({ locale: 'en', messages: {} })
    try {
      console.log(t.duration({ hours: 1, minutes: 30 }))
    } catch (err) {
      console.log('threw:', err.constructor.name, '|', err.message)
      console.log('is KanjouError:', err instanceof KanjouError)
    }
  } finally {
    Object.defineProperty(Intl, 'DurationFormat', descriptor)
  }
  ```
- **Actual output:**
  ```
  threw: TypeError | Formatter is not a constructor
  is KanjouError: false
  ```
- **Possible fix:** restore the explicit `typeof Intl.DurationFormat !== 'function'` check in `translate.ts` (or inside a `formatDuration` helper) and throw `KanjouError` with the previous explanatory message; optionally keep `engines.node` or document the requirement.

---

### BUG-core-4: Intl cache key only serialises own enumerable option properties, so inherited/non-enumerable options silently poison (or are ignored by) the shared formatter cache
- **Severity:** medium
- **Location:** `packages/core/src/formatters.ts:4-10` (`serializeFlatOptions`) with `packages/core/src/formatters.ts:48-53` (`getIntlFormatter` key lookup)
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-4`.
- **What's wrong:** `serializeFlatOptions` builds the cache key from `Object.keys(options)` and `JSON.stringify(options, keys)`, i.e. **own enumerable** properties only. `Intl.NumberFormat`/`Intl.DateTimeFormat`/etc. read their options with `Get`, which also sees **inherited** properties (class getters, `Object.create(defaults)`) and **non-enumerable own** properties. Such an options object therefore serialises to `''`, so `getIntlFormatter` keys it as the bare locale (identical to "no options"). The first formatter created under that key wins for the whole cache: either the option-ful formatter gets installed under the bare locale key and every later no-option call (including compiled `{$n :number}` messages using the shared cache) silently formats with the wrong options, or a pre-existing plain formatter is silently reused and the caller's options are dropped. The reverse direction is also wrong: a class instance is accepted by the typed `Translate.number(number, options?)` API (`Intl.NumberFormatOptions`), so this is reachable through documented public API. A second, related lossy-serialisation case exists for special numeric values: `JSON.stringify` maps `NaN`/`Infinity` to `null` and `-0` to `0`, so `{ minimumFractionDigits: null }` and `{ minimumFractionDigits: NaN }` produce the same key — the `NaN` call silently succeeds (or not) depending on which one was cached first:
  ```ts
  t.number(1.5, { minimumFractionDigits: null })  // 1.5, caches key {"minimumFractionDigits":null}
  t.number(1.5, { minimumFractionDigits: NaN })   // 1.5 (no RangeError, cached formatter reused)
  // on a fresh cache the same NaN call throws RangeError: minimumFractionDigits value is out of range.
  ```
- **Why it's a bug:** the cache key must uniquely identify the behaviour of the constructed formatter. It does not for options objects that Intl honours but `Object.keys` does not, producing silent wrong formatting (not just a cache miss); with the default `getSharedTranslateCache()` the poisoning is process-wide and affects unrelated messages/locales. This is the "cache key collisions between options" class of bug.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-4.ts
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  // Options object that Intl honours (it reads properties through [[Get]],
  // so inherited/enumerable-ness does not matter) but Object.keys() ignores.
  class MoneyOptions {
    get minimumFractionDigits() { return 2 }
    get maximumFractionDigits() { return 2 }
  }

  {
    const t = createTranslate({ locale: 'en', messages: {}, cache: createTranslateCache() })
    console.log('A) prototype options first:', t.number(1.5, new MoneyOptions() as any))
    console.log('A) then plain call      :', t.number(1.5))
  }

  {
    const t = createTranslate({ locale: 'en', messages: {}, cache: createTranslateCache() })
    console.log('B) plain call first     :', t.number(1.5))
    console.log('B) then prototype options:', t.number(1.5, new MoneyOptions() as any))
  }

  {
    const t = createTranslate({ locale: 'en', messages: {}, cache: createTranslateCache() })
    const opts = {}
    Object.defineProperty(opts, 'minimumFractionDigits', { value: 2, enumerable: false })
    Object.defineProperty(opts, 'maximumFractionDigits', { value: 2, enumerable: false })
    console.log('C) non-enumerable first :', t.number(1.5, opts as any))
    console.log('C) then plain call      :', t.number(1.5))
  }

  console.log('reference Intl with the same objects:')
  console.log('  prototype  :', new Intl.NumberFormat('en', new MoneyOptions() as any).format(1.5))
  console.log('  plain      :', new Intl.NumberFormat('en').format(1.5))
  ```
- **Actual output:**
  ```
  A) prototype options first: 1.50
  A) then plain call      : 1.50
  B) plain call first     : 1.5
  B) then prototype options: 1.5
  C) non-enumerable first : 1.50
  C) then plain call      : 1.50
  reference Intl with the same objects:
    prototype  : 1.50
    plain      : 1.5
  ```
  (`A`/`C` poison the bare-locale key — the later no-options call wrongly prints `1.50`; `B` silently ignores the supplied options — prints `1.5`. Affects `t.number`, `t.date`, `t.plural`, `t.list`, `t.relative`, `t.duration`, `t.display`, and with the default process-wide `getSharedTranslateCache()` it contaminates every `createTranslate()` instance.)
- **Possible fix:** derive the key from the values Intl would actually read. For example walk `options` and its prototype chain collecting `Object.getOwnPropertyNames` (and read each via `options[key]`), including non-enumerable properties; or, most robustly, cache on `new Formatter(locale, options).resolvedOptions()`. Note that `{ ...options }`/`Object.assign({}, options)` are not enough — they only copy own enumerable keys, which is exactly the current blind spot.

---

### BUG-core-16: Formatter cache keys do not identify the formatter kind, so a `TranslateCache` that shares one `Cache` across categories silently formats values with the wrong `Intl` type
- **Severity:** medium
- **Location:** `packages/core/src/formatters.ts:48-53` (`getIntlFormatter` key = locale + options only, then `cache.get`/`cache.set`) together with the exported contract `packages/core/src/cache.ts:6-14` (`TranslateCache` declares seven independent `Cache` slots but never requires them to be distinct instances)
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-16`.
- **What's wrong:** `getIntlFormatter` derives its key purely from `locale` and the serialised options; the `Formatter` constructor passed by the caller is not part of the key, and the cached value is not type-checked. Core always passes matching sub-caches (`cache.number` → `Intl.NumberFormat`, `cache.dateTime` → `Intl.DateTimeFormat`, …), but `TranslateCache` is a public option (`createTranslate({ cache })`, `runtime-api.md`: "`cache` — optional; defaults to `getSharedTranslateCache()`") with no uniqueness requirement on its slots. Implementing the seven slots with one shared `Cache` — e.g. a single LRU to enforce one memory cap instead of seven — is type-valid and is exactly what a memory-conscious integrator writes. The first formatter stored for a `(locale, options)` pair then wins for every category: `t.number()` caches a `NumberFormat` under the bare `"en"` key and later `t.date(ts)` calls `NumberFormat#format(ts)` (prints the timestamp `1,773,576,000,000`), `t.plural(1)` throws `TypeError: getIntlFormatter(...).select is not a function`, `t.list(['a','b'])` prints `NaN`, and `t.relative(1,'day')` prints `"1"`. The same happens in the other direction (a cached `DateTimeFormat` formats a number as `1/1/1970`) and across entry points (`t('num', …)` then `t.date(…)`). No error marks the wrong path except the `plural` case, which is itself an untyped `TypeError` (compare `BUG-core-9`/`BUG-core-15`).
- **Why it's a bug:** a cache key must uniquely identify the behaviour of the cached value (the same invariant as `BUG-core-4` and `BUG-core-12`, but for the *formatter type* rather than option contents). Here a documented, typed configuration silently produces wrong user-visible output — a number rendered as a date, `NaN` for a list, `"1"` for "in 1 day" — with no `KanjouError` and no way to detect it. The Round-1 `Unconfirmed` note dismissed this because it supposedly "requires calling the undocumented helper directly"; that reasoning is wrong: `getIntlFormatter` is exported, but more importantly the typed `cache` option is enough to reach it through every public helper, as shown below.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-16.ts
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import * as coreRuntime from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  function compileBundle(messages: Record<string, string>): Record<string, any> {
    const code = compileMessages(messages)
    const m = code.match(/^import \{([^}]+)\} from '@kanjou\/core';\n/)
    const body = (m ? code.slice(m[0].length) : code).replace(/^export default /m, 'return ')
    const specs = m ? m[1].split(',').map((s) => {
      const [e, a] = s.trim().split(/\s+as\s+/)
      return { e, a: a ?? e }
    }) : []
    return new Function(...specs.map((s) => s.a), body)(...specs.map((s) => (coreRuntime as any)[s.e]))
  }

  const map = new Map<string, any>()
  const oneCache = { get: (key: string) => map.get(key), set: (key: string, value: any) => void map.set(key, value) }
  const sharedCache: any = {
    dateTime: oneCache, number: oneCache, plural: oneCache, list: oneCache,
    display: oneCache, relative: oneCache, duration: oneCache,
  }

  const ts = Date.UTC(2026, 2, 15, 12, 0, 0)
  const msg = compileBundle({ num: '{$n :number}' })
  const t = createTranslate({ locale: 'en', messages: msg, cache: sharedCache })

  console.log('t.number(1234.5)  =', t.number(1234.5))
  console.log('t.date(ts)        =', t.date(ts), '  (fresh Intl:', new Intl.DateTimeFormat('en').format(ts) + ')')
  try { console.log('t.plural(1)       =', t.plural(1)) } catch (e: any) { console.log('t.plural(1)        THREW', e.constructor.name + ': ' + e.message) }
  try { console.log('t.list(["a","b"]) =', t.list(['a', 'b'])) } catch (e: any) { console.log('t.list            THREW', e.constructor.name + ': ' + e.message) }
  try { console.log('t.relative(1,"day")=', t.relative(1, 'day')) } catch (e: any) { console.log('t.relative        THREW', e.constructor.name + ': ' + e.message) }
  console.log('cache keys        =', JSON.stringify([...map.keys()]))

  const map2 = new Map<string, any>()
  const oneCache2 = { get: (k: string) => map2.get(k), set: (k: string, v: any) => void map2.set(k, v) }
  const t2 = createTranslate({
    locale: 'en', messages: msg,
    cache: { dateTime: oneCache2, number: oneCache2, plural: oneCache2, list: oneCache2, display: oneCache2, relative: oneCache2, duration: oneCache2 } as any,
  })
  console.log('t("num", { n: 1234.5 }) =', t2('num', { n: 1234.5 }))
  console.log('t.date(ts)               =', t2.date(ts), '  (expected', new Intl.DateTimeFormat('en').format(ts) + ')')
  ```
- **Actual output:**
  ```
  --- all-helper sequence, no options (documented usage) ---
  t.number(1234.5)  = 1,234.5
  t.date(ts)        = 1,773,576,000,000   (fresh Intl: 3/15/2026)
  t.plural(1)        THREW TypeError: getIntlFormatter(...).select is not a function
  t.list(["a","b"]) = NaN
  t.relative(1,"day")= 1
  cache keys        = ["en"]

  --- compiled {$n :number} then direct t.date() on the same cache ---
  t("num", { n: 1234.5 }) = 1,234.5
  t.date(ts)               = 1,773,576,000,000   (expected 3/15/2026)
  ```
  (For comparison, with `createTranslateCache()` — the default shape with one `Cache` per slot — `t.date(ts)` prints `3/15/2026` and `t.plural(1)` prints `other`.)
- **Possible fix:** include the formatter kind in the key (e.g. `new Formatter(...).constructor.name`, an explicit category argument from each call site, or one key namespace per `TranslateCache` slot), and/or validate the cached value before use (`formatter instanceof Formatter` → otherwise rebuild). Document that `TranslateCache` slots must be distinct if a shared key space is intentional. A `WeakMap<Cache, Map<Formatter, …>>` is not needed; passing a category tag to `getIntlFormatter` is a one-line change at each call site.
