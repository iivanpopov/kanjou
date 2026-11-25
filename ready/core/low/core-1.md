# Low — core (chunk 1)

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/low-core-1.mjs`](../repro/low-core-1.mjs).

---

### BUG-core-8: `createTranslateCache({ maxSize: NaN })` silently disables eviction and grows without bound
- **Severity:** low
- **Location:** `packages/core/src/cache.ts:22-45` (`createBoundedCache`; the guards are `maxSize <= 0` and `map.size >= maxSize`)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-8`.
- **What's wrong:** Neither guard handles `NaN`. `NaN <= 0` is false, and `map.size >= NaN` is always false, so `set()` never evicts and the "bounded" cache becomes an unbounded `Map`. This is reachable from the typed public API (`CreateTranslateCacheOptions.maxSize?: number`) with a value commonly produced by numeric parsing of configuration/env (`parseInt('unset')` → `NaN`). Verified: with `maxSize: NaN`, entry `k0` is still present after inserting 600 entries, whereas `maxSize: 500` evicts it.
- **Why it's a bug:** The option's entire purpose is to cap memory in long-running processes; a `NaN` (still a number, no type error) silently turns the cap off instead of falling back to the default or disabling caching. With the process-wide `getSharedTranslateCache()`/a shared cache this is an unbounded memory leak that is very hard to attribute. It also violates the package's "validate configuration, surface `KanjouError`" posture elsewhere.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-8.ts
  import { createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const unbounded = createTranslateCache({ maxSize: Number.NaN })
  for (let i = 0; i < 600; i++) unbounded.number.set('k' + i, i)
  console.log('NaN maxSize keeps first entry:', unbounded.number.get('k0'))

  const bounded = createTranslateCache({ maxSize: 500 })
  for (let i = 0; i < 600; i++) bounded.number.set('k' + i, i)
  console.log('500 maxSize keeps first entry:', bounded.number.get('k0'))
  ```
- **Actual output:**
  ```
  NaN maxSize keeps first entry: 0
  500 maxSize keeps first entry: undefined
  ```
- **Possible fix:** normalise the cap once: `const cap = Number.isFinite(maxSize) && maxSize > 0 ? Math.floor(maxSize) : maxSize === 0 ? 0 : DEFAULT_CACHE_MAX_SIZE` (or throw `KanjouError` for non-finite values), and use `cap` in both guards.

---

### BUG-core-9: The `Intl` helpers do not validate operands, so the same runtime value crashes `t.date()`/`t.relative()`/`t.duration()` with a raw `RangeError` or silently renders "today"/`NaN`, while a compiled message degrades to its fallback
- **Severity:** low
- **Location:** `packages/core/src/translate.ts:80-96` (all seven helpers call `getIntlFormatter(...).format/select/of` directly with the caller's value), contrast `packages/core/src/runtime.ts:86-137` (`parseNumberOperand`/`parseDateOperand` + `rtNumber`/`rtDate` fallbacks)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-9`.
- **What's wrong:** The message runtime deliberately normalises operands and substitutes a placeholder when the data is unusable (`parseDateOperand` rejects invalid dates, non-finite numbers and unparseable strings → `rtDate` returns `fallback ?? '{:date}'`). The public helpers do no such thing: they pass the value straight to `Intl`. As a result the same value has three different outcomes depending on the entry point:
  - `t.date(undefined)` → **today's date** (Intl's `format(undefined)` means "now"), and `t.number(undefined)`/`t.number('abc')` → `"NaN"`, i.e. a plausible-looking but wrong value with no error;
  - `t.date(new Date(NaN))` (a `Date`, i.e. a type-valid `DateLike`), `t.date(NaN)`, `t.relative(NaN | Infinity, 'day')` and `t.duration({ hours: NaN | 1.5 })` (type-valid `number` fields) throw a raw `RangeError` with no `KanjouError`/`locale`/`messageId` metadata;
  - the equivalent compiled messages (`{$d :date}`, `{$n :number}`) render `{$d}`/`{$n}`.
  The two APIs even disagree on whether ISO strings are valid dates: `t.date('2026-03-15')` throws `RangeError: Invalid time value` (it is not a `Date`, and `Intl.DateTimeFormat.format` does not parse strings), while `{$d :date}` with `d: '2026-03-15'` renders `Mar 15, 2026`.
- **Why it's a bug:** this is the "error surface parity" the runtime otherwise takes pains to provide (see `BUG-core-2`, whose premise is that unusable operands must not abort a render). A `Date` argument is type-valid, and React users routinely call `t.date(record.updatedAt)` from optional data; one bad value now aborts the whole render with an untyped `RangeError`, and `undefined` silently produces *today* (non-deterministic across server/client). Severity is low only because `undefined`/strings are outside the declared `DateLike`/`NumberLike`, and one can argue the helpers are intentionally thin `Intl` wrappers (Round-1 `Unconfirmed` made that argument for invalid locale/options). Even under that reading, the silent-`now` result should at least be documented.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-11.ts
  import fs from 'node:fs'
  import { createJiti } from 'jiti'
  import { createTranslate, createTranslateCache, KanjouError } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  fs.mkdirSync('/tmp/opencode/core/out', { recursive: true })
  const code = compileMessages({ date: '{$d :date}', num: '{$n :number}' }, 'repro-11.ts').replaceAll(
    "'@kanjou/core'", JSON.stringify('/home/user/architect/kanjou/packages/core/src/index.ts'))
  fs.writeFileSync('/tmp/opencode/core/out/repro-11.mjs', code)
  const compiled = (await import('/tmp/opencode/core/out/repro-11.mjs')).default
  const t = createTranslate({ locale: 'en', messages: compiled, cache: createTranslateCache() })

  console.log('today:', new Date().toISOString().slice(0, 10))
  console.log('t.date(undefined) =', t.date(undefined as any))
  console.log('message {$d :date} with d omitted =', JSON.stringify(t('date', {})))
  for (const [label, value] of [
    ['new Date(NaN)', new Date(NaN)],
    ["'2026-03-15' (ISO string)", '2026-03-15'],
    ['NaN', NaN],
  ] as [string, any][]) {
    let helper = ''
    try { helper = 'OK ' + JSON.stringify(t.date(value)) } catch (e: any) { helper = `THREW ${e.constructor.name}: ${e.message} (KanjouError=${e instanceof KanjouError})` }
    let message = ''
    try { message = 'OK ' + JSON.stringify(t('date', { d: value })) } catch (e: any) { message = `THREW ${e.constructor.name}: ${e.message}` }
    console.log(`date ${label}: helper=${helper} | message=${message}`)
  }
  for (const [label, fn] of [
    ['t.relative(NaN,"day")', () => t.relative(NaN, 'day')],
    ['t.duration({hours:NaN})', () => t.duration({ hours: NaN })],
    ['t.duration({hours:1.5})', () => t.duration({ hours: 1.5 } as any)],
  ] as [string, () => unknown][]) {
    try { console.log(label, '=', fn()) } catch (e: any) { console.log(label, 'THREW', e.constructor.name + ':', e.message) }
  }
  console.log('t.number(undefined) =', t.number(undefined as any))
  console.log('message {$n :number} with n omitted =', JSON.stringify(t('num', {})))
  ```
- **Actual output:**
  ```
  today: 2026-11-25
  t.date(undefined) = 11/25/2026
  message {$d :date} with d omitted = "{$d}"
  date new Date(NaN): helper=THREW RangeError: Invalid time value (KanjouError=false) | message=OK "{$d}"
  date '2026-03-15' (ISO string): helper=THREW RangeError: Invalid time value (KanjouError=false) | message=OK "Mar 15, 2026"
  date NaN: helper=THREW RangeError: Invalid time value (KanjouError=false) | message=OK "{$d}"
  t.relative(NaN,"day") THREW RangeError: Value need to be finite number for Intl.RelativeTimeFormat.prototype.format()
  t.duration({hours:NaN}) THREW RangeError: Temporal error: Expected finite integer.
  t.duration({hours:1.5}) THREW RangeError: Temporal error: Expected finite integer.
  t.number(undefined) = NaN
  message {$n :number} with n omitted = "{$n}"
  ```
- **Possible fix:** reuse the runtime's operand parsing in the helpers (`parseNumberOperand`/`parseDateOperand`). At minimum: reject `Invalid Date` and non-finite timestamps for `t.date` with a `KanjouError` (or return the fallback), map `undefined`/invalid values to a `KanjouError` instead of "now"/"NaN", and wrap `Intl` construction/format errors in `KanjouError`/`KanjouFormatError` with the locale. For `relative`/`duration`, either validate finiteness/integer fields or document that raw `RangeError`s are part of the contract.

---

### BUG-core-11: `t.locale` / `t.messages` are writable, enumerable data properties, so reassigning them (or `Object.assign`-ing a translate) silently desynchronises the documented metadata from what `t()`/`t.parts()` actually format
- **Severity:** low
- **Location:** `packages/core/src/translate.ts:73-100` (the `Object.assign(..., { locale, messages })` literal at `:97-98`; `context` is captured at `:62` and formatting uses the closed-over `locale`/`messages`)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-11`.
- **What's wrong:** The `Translate` interface declares `readonly locale: Locale` and `readonly messages: Readonly<Record<string, Message>>`, and `runtime-api.md` advertises both as metadata. At runtime they are plain writable/enumerable/configurable own data properties (`writable: true, configurable: true`). In-place mutation of the original `messages` object is (correctly) picked up by formatting, but *reassigning* `t.messages` or `t.locale` only changes the reported metadata: `t('hello')` keeps formatting the old map/locale. After `t.messages = { hello: 'Replaced object' }` the instance reports `Replaced object` while `t('hello')` still returns the old text; after `t.locale = 'de'` it reports `de` while `t.number(1234.5)` still renders `1,234.5` (en). This also splits `@kanjou/react`'s `enrich().rich` path, which reads `t.messages` for its empty-parts fallback (`packages/react/src/enrich.ts:25`) but formats through `t.parts`.
- **Why it's a bug:** the type contract says these are read-only, and the documented API presents them as the instance's locale/messages; a writable snapshot that no longer drives behaviour turns a typed-safe field into a lying one. It is reachable from plain JavaScript and from TypeScript through `Object.assign(t, overrides)` / `as any` decoration patterns (the same pattern `@kanjou/react` itself uses to copy a translate: `Object.assign(wrapped, t, { rich })`). Severity is low because assigning a `readonly` property is not a documented operation.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-9.ts
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const messages: Record<string, any> = { hello: 'Hello' }
  const t = createTranslate({ locale: 'en', messages, cache: createTranslateCache() })

  console.log('before:', t('hello'))
  messages.hello = 'Hello (mutated in place)'
  console.log('after in-place mutation:', t('hello'))

  ;(t as any).messages = { hello: 'Replaced object' }
  ;(t as any).locale = 'de'
  console.log('t.messages.hello  :', (t as any).messages.hello)
  console.log('t("hello") formats:', t('hello'))
  console.log('t.locale          :', t.locale, '| t.number(1234.5):', t.number(1234.5))
  console.log('descriptor(messages):', JSON.stringify(Object.getOwnPropertyDescriptor(t, 'messages')))
  console.log('descriptor(locale)  :', JSON.stringify(Object.getOwnPropertyDescriptor(t, 'locale')))
  ```
- **Actual output:**
  ```
  before: Hello
  after in-place mutation: Hello (mutated in place)
  t.messages.hello  : Replaced object
  t("hello") formats: Hello (mutated in place)
  t.locale          : de | t.number(1234.5): 1,234.5
  descriptor(messages): {"value":{"hello":"Replaced object"},"writable":true,"enumerable":true,"configurable":true}
  descriptor(locale)  : {"value":"de","writable":true,"enumerable":true,"configurable":true}
  ```
- **Possible fix:** expose both as getters that return the captured `locale`/`messages` (then TS `readonly` matches runtime semantics and non-strict assignment is a no-op), or `Object.defineProperty(translate, 'messages', { writable: false })` / `Object.freeze(translate)`; alternatively document them explicitly as immutable snapshots.

---

### BUG-core-12: `Intl.DateTimeFormat` formatters are cached without the host default time zone, so date/time output goes stale and becomes call-order dependent after `process.env.TZ` changes
- **Severity:** low
- **Location:** `packages/core/src/formatters.ts:48-53` (key is `locale` + serialised *explicit* options, then `cache.get/set`), with the formatter created at `packages/core/src/formatters.ts:51`; shared-singleton state at `packages/core/src/cache.ts:83-87`; reached from `packages/core/src/translate.ts:82-83` (`t.date`) and `packages/core/src/runtime.ts:136` (`rtDate`, i.e. every compiled `{$d :date}`/`{$d :time}`/`{$d :datetime}` without an explicit `timeZone`)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-12`.
- **What's wrong:** `new Intl.DateTimeFormat(locale, options)` resolves and captures the *default* time zone when `options.timeZone` is absent, and that resolved zone is part of the formatter's behaviour. `getIntlFormatter`'s cache key contains only `locale` and the caller-supplied options, so the default zone is not represented. The first formatter created for a given `(locale, options)` pair therefore keeps the zone that was active at construction for as long as that entry survives in the cache (with the default cap of 500 hot entries, effectively the process lifetime for the common bare-locale key). If the host time zone changes afterwards (`process.env.TZ`, a documented and common runtime knob in test runners/CLIs), any datetime formatting that relies on the default zone keeps printing the old wall-clock time — the `t.date(d)` / `t.date(d, { hour: 'numeric' })` helpers and compiled `{$d :date}`/`{$d :time}`/`{$d :datetime}` messages without an explicit `timeZone` — while a fresh `Intl.DateTimeFormat` in the same process prints the new one. Because there is no way to invalidate the cache (see Unconfirmed), the only escape is to pass an explicit `timeZone` on every call, which the API does not require.
- **Why it's a bug:** same invariant as BUG-core-4 — a cache key must uniquely identify the formatter's behaviour — but here the missing input is *ambient state* rather than an unenumerated option property. The observable effect is a silently wrong, history-dependent value: two identical `t('time', { d })` calls return `12:00 PM` or `7:00 AM` depending only on whether a formatter happened to be created before the time-zone switch, and the message/helper paths disagree with a direct `Intl` call in the same process. The package documents the cache as a transparent performance optimisation (`runtime-api.md`: "defaults to `getSharedTranslateCache()`") and does not document that the host time zone is pinned at first use. Severity is low because changing the process time zone after the first format is unusual (setting it at startup, which is the normal case, is unaffected) and callers can pass `timeZone` explicitly.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-tz2.ts
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'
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

  const messages = compileBundle({ time: '{$d :time}' })
  const ts = Date.UTC(2026, 0, 15, 12, 0, 0)
  const opts = { hour: 'numeric', minute: 'numeric' }
  const oldTZ = process.env.TZ

  try {
    process.env.TZ = 'UTC'
    const userCache = createTranslateCache()
    const shared = createTranslate({ locale: 'en', messages }) // default -> getSharedTranslateCache()
    const withUserCache = createTranslate({ locale: 'en', messages, cache: userCache })
    console.log('TZ=UTC  message   :', shared('time', { d: ts }))
    console.log('TZ=UTC  t.date()  :', withUserCache.date(ts, opts))

    process.env.TZ = 'America/New_York'
    console.log('TZ=NY   fresh Intl:', new Intl.DateTimeFormat('en', opts).format(ts))
    console.log('TZ=NY   message   :', shared('time', { d: ts }))
    console.log('TZ=NY   t.date()  :', withUserCache.date(ts, opts))
    console.log('TZ=NY   new cache :', createTranslate({ locale: 'en', messages, cache: createTranslateCache() })('time', { d: ts }))
  } finally {
    if (oldTZ === undefined) delete process.env.TZ
    else process.env.TZ = oldTZ
  }
  ```
- **Actual output:**
  ```
  TZ=UTC  message   : 12:00 PM
  TZ=UTC  t.date()  : 12:00 PM
  TZ=NY   fresh Intl: 7:00 AM
  TZ=NY   message   : 12:00 PM
  TZ=NY   t.date()  : 12:00 PM
  TZ=NY   new cache : 7:00 AM
  ```
  (Both the process-wide default cache and an explicitly created `TranslateCache` keep the stale zone; only a cache populated after the switch prints `7:00 AM`.)
- **Possible fix:** make the key capture what the formatter actually resolved. Cheapest targeted fix: when the formatter is `Intl.DateTimeFormat` and no `timeZone` option is present, append the current default zone (`new Intl.DateTimeFormat().resolvedOptions().timeZone`) to the key. More generally, derive the key from `formatter.resolvedOptions()` (which also fixes the ambient-state class) or expose an explicit `clearTranslateCache()`/resettable `getSharedTranslateCache()` so an application that changes `TZ` can invalidate. At minimum, document that default-zone formatters are pinned at first use and recommend `timeZone`.
