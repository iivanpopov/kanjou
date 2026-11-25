# Unverified / unconfirmed

Everything below is **not a confirmed bug**: hypotheses, negative results, measurements that did not meet the bar, and items explicitly deferred. It is copied from the `Unconfirmed` sections of the six original reports, grouped by package and reported round. Nothing here is counted in `README.md`. Some items repeat across rounds because they were re-examined; they are kept verbatim.

## core (8 sections)

### BUGS-core.md — Round 1 — whole package (translate/runtime/cache/formatters/errors/types) — 2026-11-25

- `packages/core/src/translate.ts:56-62` — commit `55adf66` removed `assertValidMessageFunctions`, so passing a built-in name in `options.functions` (only possible from JS or via `as any`, since `MessageFunctions` types the built-in keys as `never`) is now **silently ignored** instead of throwing the old `KanjouError("Built-in function \":number\" is AOT-compiled and cannot be overridden…")`. Verified: `createTranslate({ …, options: { functions: { number: () => 'HACKED' } } })` renders `5` for `{$n :number}` with no warning. The old unit test for this was deleted in the same commit. Not listed as a bug because `skills/kanjou/references/runtime-api.md` documents "they cannot be overridden via `options.functions`", so this is a documented limitation and the removal may be intentional — but it is now a silent failure mode for JS users.
- `packages/core/src/index.ts:1-6` — the "perf" release (`55adf66`, changeset text is just "perf") removed the previously exported helpers `formatNumber`, `formatDateTime`, `formatPlural`, `formatList`, `formatRelativeTime`, `formatDuration`, `formatDisplayName`, `createMessageRuntime`, `assertValidMessageFunctions` and the `MessageRuntime` type (replaced by the much narrower `MessageContext`). Verified by diffing `git show 55adf66^:packages/core/src/index.ts` / `formatters.ts` against the current tree and the built `dist/index.d.mts`. Could be an intentional pre-1.0 API redesign (the changeset bumps `minor`), so not filed as a bug, but the changeset does not mention a breaking change.
- `packages/core/src/runtime.ts:49-54` (`coerceMessageResult`) — `String(value)` throws `TypeError: Cannot convert object to primitive value` for `Object.create(null)` values used in `{$x}`, `:string`, `rtVal`, `rtParts` and `.match` selectors (verified by fuzzing the exported `rt*` helpers). The MF2 reference implementation would emit a fallback instead. Filed as unconfirmed only because null-prototype objects are unusual runtime data and the input arguably violates the `Record<string, any>` value contract.
- `packages/core/src/formatters.ts:25-55` — `getIntlFormatter` is publicly exported and its key contains only locale + options, not the `Formatter` constructor. Reusing one sub-cache for two Intl types returns a wrongly-typed instance (verified: fetching `Intl.PluralRules` from `cache.number` after a no-option `Intl.NumberFormat` was cached under key `"en"` returns the `NumberFormat`, so `.select` is `undefined`). Core itself always uses matching sub-caches, so this requires calling the undocumented helper directly — hence not filed as a bug.
- `packages/core/src/translate.ts:80-96` — the direct Intl helpers pass options/locale straight to the constructors, so an invalid locale (`''`, `'not a locale'`) or an out-of-range option throws a raw `RangeError` (e.g. `t.number(1)` with `locale: ''` → `RangeError: Invalid language tag: `), while the same failure inside a message is wrapped in `KanjouFormatError`. This is inconsistent with the documented "Kanjou surfaces structured `KanjouError` subclasses" error contract, but the helpers are thin wrappers and a bad locale is configuration error; not filed (the `Intl.DurationFormat` case *is* filed as BUG-core-1 because it has no valid `Intl` fallback at all).
- `packages/core/src/runtime.ts:110-113` — date-only strings are parsed by `new Date(str)`, i.e. as UTC midnight: `rtDate(ctx, '2026-03-15', { timeZone: 'America/New_York' })` → `3/14/2026` (verified). This matches the MF2 reference implementation and standard JS semantics, so it is reported only as a gotcha, not a bug.
- `packages/core/src/runtime.ts:418-428` — `formatMessageParts` returns whatever a hand-written `CompiledPartsMessage`/`MessageValue.toParts()` yields without validation; a `parts` callback returning `undefined` makes `formatMessage` throw (`...undefined` / `'parts' in part` on a non-object) and `toTextParts` produces `{ type: 'text', value: undefined }` for a message function returning `undefined`. Only reachable by violating the declared `Message`/`MessagePart` types. Verified in `/tmp/opencode/core/probe1.ts`; not filed as a bug.
- `packages/core/src/runtime.ts:291-304` (`rtStr`) — a boxed `Number`/`String` object is rendered via `.toString()` (`rtVal(new Number(1234))` → `"1234"`) whereas the primitive is formatted with `Intl` (`rtVal(1234)` → `"1,234"`); a `Date` value renders via `Date.prototype.toString()` (host-locale, non-deterministic) in an unannotated `{$d}`, while the MF2 reference emits the fallback. Verified; behaviour looks deliberate (no `unknown`/fallback channel in the runtime) so not filed.

### BUGS-core.md — Round 2 — parser / compiler / codegen — 2026-11-25

- `packages/generator/src/compiler.ts:604-612` (`buildOffsetRawExpr`) — static `:offset add=<literal>` / `subtract=<literal>` accepts values MF2 rejects: `add=1e2` → kanjou `110`, reference `{$n}`; `add=1.0` → `11` vs `{$n}`; `add=| 2 |` → `12` vs `{$n}`. Confirmed by executing `{$n :offset add=…}` through both implementations this round. **Not re-filed** because it is the same lenient-integer-option root cause as `BUG-mf2-7` (which lists the digit-option/dynamic-option paths) and the rule is not to duplicate a known root cause; if `BUG-mf2-7` is considered option-specific, this location should be added to it.
- `packages/generator/src/compiler.ts:316-332` (`compileCustomOptions`) — option names starting with `u:` are dropped before `literalKeys` is built, so `context.literalOptionKeys` omits them. Verified: `{$x :inspect u:id=a b=1}` → kanjou `lit=b|opts={"b":"1"}`, reference `lit=u:id,b|opts={"b":"1"}`. Not filed because `u:` options are framework-reserved (direction/id) and `runtime-api.md` does not promise they appear in `literalOptionKeys`; the divergence only matters to custom functions that inspect `u:` metadata.
- `packages/core/src/formatters.ts:4-10` (`serializeFlatOptions`) — another way to collapse the options cache key: `JSON.stringify` honours a `toJSON()` method, so an options object with `toJSON() { return {} }` serialises to `''` and shares the bare-locale entry even though `Object.keys()` sees its properties. Verified: caching with such an object makes `t.number(1.5)` print `1.50` afterwards (`1.5` expected). Same root cause/location as `BUG-core-4` (cache key does not identify the formatter behaviour), so not re-filed.
- `packages/core/src/runtime.ts:102-115` and `packages/generator/src/compiler.ts:488-504` — no *new* parser/codegen date bugs were found: static-vs-dynamic option matrices (`fields`/`length`/`precision`/`timeZoneStyle`/`hour12` × `date`/`time`/`datetime`) and literal-vs-variable option matrices for `:number` (11 option keys) produced identical output. The already-known divergences (`BUG-mf2-2`, `BUG-generator-6/9/11/12`, `BUG-core-2/3`) reproduce and are not re-listed.
- `packages/generator/src/compiler.ts:1135-1216` (`compileMessage`) — parts-tree invariants were checked (empty message/pattern, adjacent expressions, adjacent markup, nested markup, text/markup/text, text at both ends, `:match` variants with markup, custom-function parts, NUL/CRLF/CR/U+2028/U+2029/lone surrogates, astral characters): `t.parts()` boundaries and `t()` string concatenation agreed in every case, and text-mode/parts-mode intentionally differ only for custom functions that provide both `toString` and `toParts` (asserted by the package's own tests, so not a bug). No offset/index fields exist in the parts model.
- **Not exercised:** browser `Intl` variants (all runs used Node 26 ICU); Node 18/20 behaviour (only Node 26 available here, and `engines.node` was dropped in `55adf66`); `messageformat`'s internal parser/validator (shared upstream code — kanjou wraps its errors but does not implement it), and locale files loaded via jiti's non-ECMAScript module forms (out of scope for core).

### BUGS-core.md — Round 3 — runtime semantics — 2026-11-25

- `packages/core/src/translate.ts:80-96` — helper *configuration* errors are raw: `t.number(1, { maximumFractionDigits: -1 })`, `{ minimumIntegerDigits: 0 }`, `{ maximumFractionDigits: 101 }` and `{ style: 'bogus' }` throw `RangeError`/`TypeError` straight from `Intl`, and `createTranslate({ locale: '' })`/`'not a locale'` makes every helper throw `RangeError: Invalid language tag: …`; the same failures inside a message are wrapped in `KanjouFormatError` with `locale`/`messageId`/`cause`. This is the same root/location as the Round-1 `Unconfirmed` item ("direct Intl helpers pass options/locale straight to the constructors"), so it is not re-filed; verified again this round. Related: `t.number(1, null)` and `t.date(d, null)` throw `TypeError: Intl.NumberFormat/DateTimeFormat called on null or undefined` on a **cold** cache but return a normal result on a **warm** one, because `formatters.ts:46-48` maps `null`/other falsy options to the bare-locale key — another way to collapse the options cache key, i.e. the `BUG-core-4` root cause (precedent: the `toJSON` item in Round-2 Unconfirmed), so not re-filed.
- `packages/core/src/cache.ts:22-45` — `createTranslateCache({ maxSize: -1 })` silently disables caching (`maxSize <= 0` → `set` is a no-op) instead of rejecting the value, and `{ maxSize: 2.5 }` behaves as a cap of 3. Same validation hole as `BUG-core-8` (`NaN`), which already covers the unbounded-growth case, so not re-filed.
- `packages/core/src/runtime.ts:263-289` — `rtSelect` still stringifies objects that lack `selectKey`, but the compiler-generated `.match` path for `:number` does **not** go through `rtSelect` (it emits `rtNumberForSelection`/`rtSelectPlural`, and `parseNumberOperand` unwraps `valueOf`). Verified: `n = new Number(1)` selects `one` and `n = new Number(1234)` renders `1,234`, identical to the primitives. The `rtSelect` string-coercion therefore only affects `:string`/custom selectors, which is the already-filed `BUG-mf2-11` root; nothing new to report.
- `packages/generator/src/compiler.ts:7-8,215-229` — dotted variable access ignores inherited/getter-backed values (`{ a: Object.create({ b: 'AB' }) }` → `{$a.b}` vs reference `AB`) while simple names still read through the prototype (`{$b}` works), so a class-instance/getter DTO renders `{$user.name}`. The longest-prefix part is already `BUG-mf2-12` and the prototype asymmetry is explicitly listed in `BUGS-mf2-conformance.md` Round-2 Unconfirmed, so not re-filed.
- `packages/core/src/translate.ts:77-78` — the typed callable returns non-strings for non-string ids: `t(undefined)` → `undefined`, `t(null)` → `null`, `t(0)` → `0`, `t(false)` → `false`, whereas `t.unsafe(undefined)` returns `''` (the id is defaulted with `?? ''`). Only reachable by violating `Id extends MessageId` / the required argument, so a runtime type-contract note rather than a bug.
- `packages/core/src/translate.ts:80-96` — helper number coercion intentionally follows `Intl` rather than the message runtime's strict parser: `t.number('0x10')` → `16`, `t.number(' 42 ')` → `42`, `t.number('Infinity')` → `∞`, while `{$n :number}` renders `{$n}` for the same strings (`parseNumberOperand` uses `JSON_NUMBER_RE`). Looks like deliberate thin-wrapper behaviour and the input strings are outside `NumberLike`, so not filed.
- `packages/core/src/formatters.ts:48-53` — a user-supplied `Cache` that restores non-formatter values (e.g. a JSON round-trip of the cache, or any persistence layer) is trusted blindly: `cache.number.get()` returning `{}` makes `t.number(1)` throw `TypeError: getIntlFormatter(...).format is not a function`, with no `Formatter` identity check. `Cache` is typed `value: any` and the default cache is not serialisable, so persistence is the caller's responsibility; same neighbourhood as `BUG-core-4`/the Round-1 `Unconfirmed` item about `getIntlFormatter` trusting the sub-cache, so not filed.
- `packages/core/src/runtime.ts:314-360` — `rtFn` reuses one mutable `MessageFunctionContext` (and one `literalOptionKeys` `Set`) per call site: a custom function that writes `ctx.locale`/`ctx.literalOptionKeys` corrupts every later render on that instance. `runtime-api.md` says to treat the context as read-only and that it "may be reused", so this is documented and not filed; verified that reads are stable across renders and that adding/removing a function on the same `options.functions` object after creation is picked up (lookup is per call).
- **Checked and behaving correctly (no bug found):** `plural()` vs `Intl.PluralRules` for 9 locales × 4 option sets × 17 boundary values (`0, 1, 1.0, 1.5, ±, huge, -0, MAX_SAFE_INTEGER`) — 612/612 identical; `parts` vs text parity for empty/text-only/markup-only/open-close/adjacent expressions/`.match`/`.local`/custom functions/bigint/number/date fallbacks (only the intentionally documented custom `toString`-vs-`toParts` split differs, which the package tests assert); `messages` in-place mutation, frozen/sealed `messages` and `Object.freeze(createTranslateCache())`, `__proto__`/`constructor`/`toString`/`''`/space/newline/`ü` ids through the AOT bundle (`formatObjectKey` emits `["__proto__"]` and `Object.hasOwn` resolves it correctly), two instances sharing `getSharedTranslateCache()` (per-locale keys keep `en`/`de` apart), reentrant `t()` from a message getter, `maxSize: 1` en/uk alternation, and `null`/`undefined`/inherited options (apart from the cache-key collapse noted above); boxed numbers work in both the display and number-selector paths; errors thrown by custom functions and by `values` getters are wrapped in `KanjouFormatError` with `cause` preserved, and `t.parts` uses the same class/fields with a "message parts" message; `t.display('zz', { type: 'region', fallback: 'none' })` returns `undefined` (declared) and `t.list('abc')` → `"a, b, and c"` is plain `Intl` semantics.

### BUGS-core.md — Round 4 — cache and state — 2026-11-25

- `packages/core/src/cache.ts:83-87` (and `packages/core/src/cache.ts:22-46`, `packages/core/src/cache.ts:1-14`) — the cache has no invalidation surface: `getSharedTranslateCache()` is a module-level `let` with no setter/reset export, `TranslateCache` exposes only `get`/`set` per category (no `clear`, `delete`, `has`, or `size`). Verified: the module's only cache exports are `createTranslateCache` and `getSharedTranslateCache`; repeated calls return the same object; `JSON.stringify(createTranslateCache())` yields `{"dateTime":{},"number":{},"plural":{},"list":{},"display":{},"relative":{},"duration":{}}` (all methods dropped, every entry lost), and using the parsed object throws `TypeError: restored.number.get is not a function`; `structuredClone(createTranslateCache())` throws `DOMException: … could not be cloned`. So a "restored"/persisted cache silently degrades to nothing, and a bad entry (e.g. the BUG-core-4 poisoning, or a hand-written `CompiledIntlOptions` tuple with a stale key) can only be pushed out by inserting 500+ other keys in that category — there is no way to remove it directly. Not filed as a bug because serialization, persistence and reset are not part of the documented API (`runtime-api.md` only says the cache "defaults to `getSharedTranslateCache()`"); it is a state-lifetime/API gap that makes the filed poisoning bugs unrecoverable.
- `packages/core/src/formatters.ts:4-10` (`serializeFlatOptions`) and `:44-47` — further ways the key collapses to the bare-locale key, beyond BUG-core-4's `Object.keys`/`NaN`/`toJSON` cases (round-2 precedent was to reference the root instead of re-filing). Verified: (a) a function-valued options object with real props — `t.number(1.5, Object.assign(() => {}, { minimumFractionDigits: 2 }))` — makes `JSON.stringify(fn, keys)` return `undefined`, so `serialized` is falsy and the `1.50` formatter is stored under the bare `en` key; every later default-locale number then prints `1.50` (`t.number(1.5)` verified; compiled `{$n}`/`{$n :number}` read the same bare-locale key). (b) Options whose values are non-JSON objects all serialise to the same text: `{ maximumFractionDigits: { valueOf: () => 1 } }` and `{ maximumFractionDigits: { valueOf: () => 2 } }` both key as `{"maximumFractionDigits":{}}` while `Intl` coerces them to 1 and 2 digits. (c) A cyclic options object (`o.self = o`) throws a raw `TypeError: Converting circular structure to JSON` from the key serialiser although `Intl.NumberFormat` accepts the same object. Reachable from typed code via `as any`/JS (the function-with-prop case is accepted by TS' weak-type check); same root cause and location as BUG-core-4, so not filed separately.
- `packages/core/src/translate.ts:59-62` — `options` is not copied: only `options.functions` is read, once, and stored by reference. Verified: mutating `options.functions` in place is picked up by later renders (round 3); **replacing** `options.functions` with a new object after `createTranslate` has no effect — the instance keeps using the originally captured functions object (with whatever in-place mutations it has) and never consults the replacement (`initial: OLD`, after in-place mutation: `NEW`, after `options.functions = { fmt: old }`: still `NEW`). `messages` in-place mutation is honoured, so the two config objects have inconsistent liveness. The API never promises that `options` is live, so this is a documentation/ergonomics note rather than a confirmed bug.
- `packages/core/src/translate.ts:56-59` — explicitly passing `cache: null` from JavaScript (a type violation) makes plain-text messages work (`t('x')` → `"x"`) while the first helper call throws a raw `TypeError: Cannot read properties of null (reading 'number')`; `cache: undefined` correctly falls back to `getSharedTranslateCache()`. Same "thin helper surface" class as BUG-core-9/BUG-core-10 (no `KanjouError`), only reachable by violating the declared type, so not filed.
- `packages/core/src/cache.ts:20,48-49` — `maxSize` bounds each of the seven sub-caches independently, so `createTranslateCache({ maxSize: 500 })` can hold up to 7×500 formatters (observed: all seven getters allocate their own `Map`), and `maxSize: 0`/negative silently turns caching off entirely rather than `KanjouError`-ing. Verified: `maxSize: 0` keeps nothing; `2.5` behaves as a cap of 3; `Infinity`/`Number.MAX_SAFE_INTEGER` are unbounded. Same validation hole already covered by BUG-core-8 and the round-3 Unconfirmed item (`-1`/`2.5`), so not re-filed; the per-category total is an undocumented semantic.
- `packages/core/src/cache.ts:25-31` — the `Cache` contract is `get`/`set` only, so `has`/`size`/`delete`/`clear` cannot be provided or asserted, and `get` treats a stored `undefined` as a miss (`set('k', undefined); get('k')` → `undefined`). Verified; interface design rather than incorrect behaviour.
- **Checked and behaving correctly (no bug found):** LRU order (`maxSize: 3`, set a/b/c/d evicts `a`; touching `a` before inserting `d` evicts `b`; re-setting an existing key does not evict); default cap (first entry evicted after 600 inserts) and `maxSize: 1/2`; eviction does not affect a formatter already returned to a caller; no cache growth on error paths (1000 failing `t.number(1, { maximumFractionDigits: 500 })` calls → 0 `set` calls, because the constructor throws before `cache.set`); reentrancy (a values getter/nested `t.number` during a render, and option getters that call back into `t()`, produce correct output); a 58-message compiled-option matrix (`:number`/`:integer`/`:percent`/`:currency`/`:unit` × 18/3/2/6/3 static option sets, `:date`/`:time`/`:datetime` × 12/9/6, and six `.match`/select variants) recorded key → `resolvedOptions()` for every `cache.*` insert/hit — 0 keys mapped to two different formatter behaviours; a 400-case randomised differential over dynamic number/date/currency/integer/`.match` options (`null`, `undefined`, `NaN`, `Infinity`, numeric strings, `'auto'`, bogus `timeZone`/`fields`/`precision`/`timeZoneStyle` values) compared shared-cache output against a fresh cache per call — 0 differences, in both forward and shuffled order; compiled-static vs interpreted keys agree (`minimumFractionDigits`/`maximumFractionDigits`/`useGrouping`/`style`/`currency`/`unit`/`timeZone`/`dateStyle`/`timeStyle`/`hour12`/`type`), including the reverse option-order case pinned by `translate.test.ts:686` (one shared entry); `undefined` vs absent option values collapse to the same key with the same behaviour, while `null` correctly gets a distinct key/behaviour; locale separation with a shared cache (`en`/`uk`) and with `maxSize: 1`; `worker_threads` isolation (a sentinel set in the main thread's `getSharedTranslateCache()` is not visible in a worker, and the main-thread entry survives `worker.terminate()`); the cache tests at `translate.test.ts:675-719` and `:768-787` all reproduce as written (no contradicting expectation found).
- **Not exercised:** browsers without full ICU (only Node 26 ICU here), non-V8 `Intl` implementations, actual cache persistence layers (none exist), and `Intl` formatter behaviour under `TZ` changes in other runtimes (verified on Node 26.5.0 only).

### BUGS-core.md — Round 5 — error handling and edge cases — 2026-11-25

- `packages/core/src/runtime.ts:38-43,378,414` — a catalog with a prototype chain (or a non-`Record` container) silently misses every entry instead of erroring: `Object.create({ a: 'INHERITED-A' })` → `t.unsafe('a')` → `"a"`; `new Map([['a','MAP-A']])` → `"a"`; `messages: 'abc'` → `t.unsafe('0')` → `"a"`; a `Set`/number/`Map` all render the id. `Object.hasOwn` is presumably deliberate (it keeps `constructor`/`__proto__`/`toString` ids from resolving through `Object.prototype`, and round 3 verified `__proto__` ids work through the AOT bundle), and all of these are type violations, so not filed.
- `packages/core/src/formatters.ts:48-53` — a `TranslateCache` that reuses **one** `Cache` instance for several categories is valid per the exported interface but returns a formatter of the wrong type: `t.number(1.5)` → `1.5`, then `t.date(d)` → `1,773,576,000,000` (the `NumberFormat` formatting the timestamp), `t.plural(1)` → `TypeError: getIntlFormatter(...).select is not a function`, `t.list(['a','b'])` → `NaN`; a fresh `Intl.DateTimeFormat('en')` gives `3/15/2026`. This is the same mechanism/location as the round-1 Unconfirmed item ("key contains only locale + options, not the `Formatter` constructor"), whose stated reason for not filing ("core always uses matching sub-caches … requires calling the undocumented helper directly") is disproven by the typed `cache` option, so it is worth promoting — but re-filing the known root would duplicate it. Fix direction: namespace the key by formatter kind (or include the constructor) and/or validate the cached value's type.
- `packages/core/src/runtime.ts:378-390,414-416` — malformed/hand-written message objects are indistinguishable from missing keys, and non-string returns escape: `{ render: 'nope' }`/`{ parts: 'nope' }`/`{}` → `t()` returns the id and `t.parts()` returns `[]`; `{ render: () => 42 }` → `42`; `{ parts: () => 'not-an-array' }` → `t.parts()` returns the string; `{ parts: () => [null] }`/holes → `t()` throws a wrapped `TypeError` while `t.parts()` hands the invalid array to the caller; a function message returning a number/object/Promise makes `t()` return that value although it is typed `string`, and an `async` message that rejects produces an unhandled rejection rather than a `KanjouFormatError`. All of these violate the declared `Message`/`MessagePart` types, and round-1 Unconfirmed already covers unvalidated `parts` results, so not re-filed.
- `packages/core/src/translate.ts:77-78` + `packages/core/src/runtime.ts:378-390` — non-string ids pass through the typed callable: `t(Symbol('s'))` → the Symbol, `t({})` → the object, `t(NaN)` → `NaN`, `t(['a'])` → formats the `'a'` message; `formatMessage` likewise returns the raw id for those types, and a failing render stores the raw value in `messageId` (see BUG-core-13). Extends the round-3 Unconfirmed note about `undefined`/`null`/`0`/`false`; runtime type-contract note, not filed.
- `packages/core/src/translate.ts:77-78` — `t.unsafe(undefined)`/`t.unsafe(null)` default the id to `''` and look it up: the generator accepts an empty message key (`compileMessages({ '': 'EMPTY' })` → `export default {"":"EMPTY"}`), so a catalog containing an `''` entry makes `t.unsafe(undefined)` render `"EMPTY"` (and `t.parts.unsafe(undefined)` return its parts) instead of `""`. Verified; arguably "undefined means the empty id" is intentional (round-3 note) and contrived, so not filed.
- `packages/core/src/runtime.ts:49-54,291-304` — one uncoercible value aborts the whole message instead of degrading per expression: `{$x}` with `x = new Proxy({}, { get() { throw new Error('proxy get trap') } })` or `x = { toString() { throw new Error('…') } }` gives `KanjouFormatError` (cause preserved), whereas the reference reports the expression and keeps rendering. Extends the round-1 Unconfirmed `Object.create(null)` item (same root: `coerceMessageResult`/`String` has no fallback channel), so not re-filed.
- `packages/core/src/runtime.ts:102-115` — a `Proxy` wrapping a `Date` fails every message that formats it (`unwrapValue` calls `valueOf()` through the proxy → `TypeError: this is not a Date object.`), while a cross-realm `Date` works; this is stock JS semantics (internal slots are not forwarded by a transparent proxy), not a kanjou bug.
- `packages/core/src/errors.ts:2-23` — `locale`/`messageId` are enumerable, writable own data properties (readonly only at the type level): `err.messageId = 'rewritten'` succeeds and `Object.assign(err, …)` can rewrite the metadata of an already-thrown error. Same class as BUG-core-11 but on errors and with no behavioural desync; folded into BUG-core-14's notes.
- Cross-package error identity — `packages/generator/src/errors/kanjou-error.ts:1` defines an independent `KanjouError`; `@kanjou/cli`/`@kanjou/plugin` extend it while `@kanjou/react` extends core's. Verified: a `KanjouMessageError` from `compileMessages({ bad: 'Hi {$x' })` is `instanceof` the generator's `KanjouError` (true) but not core's (false), so `import { KanjouError } from '@kanjou/core'` does not catch compile/load errors as `runtime-api.md:64-66` implies. Not filed against core because the fix is cross-package layering (the generator deliberately has no `@kanjou/core` dependency); related, importing `packages/core/dist/index.mjs` alongside `src` gives two distinct class identities (`instanceof` false), the generic dual-package hazard already noted in `BUGS-react.md`.
- `packages/core/src/translate.ts:80-96` — the helpers remain thin `Intl` wrappers for operand/option shapes beyond BUG-core-9's examples: `t.duration({})` (a type-valid `Duration`, every field optional) → `TypeError: Temporal error: Did not provide any valid Duration fields.`; `t.duration({ hours: 1e21 })` → `RangeError: Temporal error: Duration field out of range.`; `t.display('', { type: 'region' })` → `RangeError: invalid_argument`; `t.relative(1, 'bogus' as any)` → `RangeError`. Same location/root as BUG-core-9, referenced rather than re-filed.
- **Checked and behaving correctly (no bug found):** error class/fields/cause for nested and reentrant renders (a custom function that calls another `t()` yields `KanjouFormatError(cause: KanjouFormatError(cause: original))`, each level keeping its own `locale`/`messageId`); thrown primitives preserved verbatim as `cause` (`'a string'`, `42`, `null`, `undefined`, a plain object — `'cause' in err` is true in every case); retry consistency (three identical failing calls return the same class/`messageId`/`locale`/cause with no corrupted state, a good message on the same instance still renders, and `t.parts` uses the same class with the "message parts" text); per-expression built-in fallback among 100 expressions (one missing/`NaN` operand → `{$oops}` while the other 99 format; one bad *dynamic option* still aborts the message, as BUG-core-3 describes); empty, whitespace-only, NUL-containing and 1 MiB messages round-trip through `t()`/`t.parts()`; 10 000-character and NUL/dotted/colon/brace ids resolve and format; frozen `messages`, frozen nested values and frozen list arrays; boxed/subclass operands through the helpers (`new Number`/`new String`/`new Date` subclasses format like the primitives; boxed strings in `t.date` fail exactly as BUG-core-9 describes); 100 000-deep nested `parts` objects do not recurse in core (`partToText` reads one level and returns `"v"`); a self-recursive message overflows at ~2354 nested `KanjouFormatError` wrappers in 12 ms without crashing; default-cache eviction has no failure path (`maxSize` `1`, `0.5`, `Number.MIN_VALUE`, `{ valueOf: () => 2 }`, `'2'`, `2n` all evict without throwing; `NaN`/non-positive cases are BUG-core-8 / round-3 Unconfirmed); a failed formatter *constructor* never reaches `cache.set` (100 failing `t.number(1, { maximumFractionDigits: 500 })` calls → 0 `set()` calls, then `t.number(1)` → `1`).
- **Not exercised:** real browser/non-V8 `Intl` implementations; Node versions below 26 (`Error`/structured-clone details); worker `postMessage` of `KanjouFormatError` (only local `structuredClone`); real persistence/network cache backends beyond the synthetic throwing one; `Error.captureStackTrace`/`prepareStackTrace` customisation (core does not use either, and frames already include the caller's `t()` site).

### BUGS-core.md — Round 6 — locales / i18n / unicode — 2026-11-25

- `packages/core/src/translate.ts:56-61` + `packages/core/src/formatters.ts:25-55` — `createTranslate` does no locale validation or normalisation, so a POSIX-style or otherwise invalid tag (`en_US`, `en_US.UTF-8`, `en-US.UTF-8`, `''`, `' '`, `'  en  '`, `'en '`, `'en-'`, `'-en'`, `'e'`, `'root'`) creates a working instance whose plain-text messages render but whose first `Intl` call throws a raw `RangeError: Invalid language tag: …` (helpers: unwrapped; messages: `KanjouFormatError` with `cause: RangeError`). Verified for all tags above, all seven helpers, and compiled `{$n :number}`/`{$d :date}`. This is the same root already recorded in the Round-1 and Round-3 `Unconfirmed` lists ("direct Intl helpers pass options/locale straight to the constructors"; "`createTranslate({ locale: '' })` … makes every helper throw"), so it is not re-filed; the only new information is that `deu`/`ger`/`eng` are accepted and canonicalised by `Intl` while `i-klingon`/`x-private` are rejected by V8 itself (`Intl.getCanonicalLocales` throws), i.e. kanjou cannot be blamed for the grandfathered/private-use cases.
- `packages/core/src/translate.ts:56-61` — a **well-formed but unsupported** locale is accepted and silently formats with the runtime's default locale: `createTranslate({ locale: 'tlh' })` / `'zz'` / `'en-ZZ'` return `t.number(1234.5)` → `"1,234.5"`, `t.plural(3)` → `"few"`, `t.date(d)` → `"3/15/2026"` while `t.locale` still reports `"tlh"`/`"zz"`. Verified. This is standard ECMA-402 `ResolveLocale` fallback and a library could check `Intl.NumberFormat.supportedLocalesOf` or `Intl.getCanonicalLocales`, but doing nothing is defensible, so it is only noted: an app that registers an ICU-missing locale gets English formatting for every number/date/plural with no warning and no error.
- `packages/core/src/runtime.ts:38-43` — catalog (`messages`) keys are matched exactly, with no Unicode normalisation: a catalog key `cafe\u0301` (NFD, e.g. produced by a macOS filesystem or a normalisation bug in a translation pipeline) is not found by `t.unsafe('caf\u00e9')` (NFC) and vice versa; the call returns the id instead of the message. Verified both directions plus the both-keys case (each key resolves to its own message). Not filed because exact string keys are the normal catalog contract (ids are generated from the same JSON keys, so a typed build stays consistent) and the reference's NFC fallback (`BUG-mf2-15`) applies to the runtime `values` object, not to a static catalog.
- `packages/core/src/translate.ts:80-96` — locale-related out-of-range helper input still surfaces as raw `Intl` errors: `t.relative(1, 'bogus')` → `RangeError: Invalid unit argument…`, `t.relative(NaN, 'day')` → `RangeError: Value need to be finite…`, `t.duration({})` → `TypeError: … Did not provide any valid Duration fields`, `t.duration({ hours: 1e21 })` → `RangeError: Duration field out of range`, `t.duration({ hours: 1.5 })` → `RangeError: Expected finite integer`, `t.duration({ hours: 1 }, { fractionalDigits: 10 })` → `RangeError: fractionalDigits value is out of range`, `t.display('', { type: 'region' })` → `RangeError: invalid_argument`, `t.display('en', { type: 'bogus' })` → `RangeError: Value bogus out of range…`, `t.display('en')` → `TypeError: invalid_argument`. All verified; same location/root as `BUG-core-9` (and the Round-5 `Unconfirmed` duration/display note), so not re-filed.
- `packages/core/src/runtime.ts:102-115` — locale-sensitive numeric input is intentionally not localised: `{$n :number}` with `n = '١٢٣'`, `'۱۲۳'` or `'١٢٣٫٥'` renders the `{$n}` fallback in every locale (the ASCII-only `JSON_NUMBER_RE`), while `n = 123` renders `١٢٣` in `ar-EG`. Verified. This matches the reference (`JSON.parse` rejects non-ASCII digits) and `BUG-mf2-7` already covers the leniency/trim differences, so it is a note rather than a bug: kanjou never parses localised digit strings, only formats them.
- **Bidi isolation is absent by design (known).** RTL text and bidi control characters are passed through byte-for-byte: `{$name}` with `name: 'مرحبا'` and `locale: 'en'` → `"مرحبا"` (reference with default `bidiIsolation` → `"\u2068مرحبا\u2069"`), and explicit U+202A–U+202E/U+2066–U+2069 in text/values/ids survive unchanged (verified through `t()`, `t.parts()`, and `t.unsafe()`). Already recorded in `BUGS-mf2-conformance.md` Round 1 as intentional per the review brief; not re-filed.
- **Checked and behaving correctly (no bug found):**
  - **Locale/tag matrix (40 tags; the valid ones):** `en`, `en-US`, `EN-us`, `en-us`, `en-u-nu-arab`, `en-US-u-nu-arab`, `deu`, `ger`, `eng`, `zh-Hant`/`zh-hant`, `sr-Latn-RS`, `ar-EG`, `fa`, `bn`, `mr`, `ne`, `th-TH`, `ja-JP`, `cy`, `ru`, `pl`, `und`, `zz`, `en-ZZ`, `en-u-ca-buddhist`, `ar-u-nu-latn` — number/ordinal/date output identical to a direct `Intl` call for the same tag; `Intl` canonicalisation is not reflected in `t.locale` (echoes the input verbatim), which is just metadata.
  - **Differential vs `messageformat@4.0.0`:** 70 locales × 14 message shapes (number, integer, percent, currency, unit, date, date+`fields`/`length`, `fields=weekday`, time, datetime+`timeZoneStyle`, cardinal `.match`, ordinal `.match`) → **0 divergences**. Date options `calendar`/`hour12`/`timeZone`/`fields`/`length`/`precision`/`timeZoneStyle` and `dateStyle`/`timeStyle`/`era`/`weekday`/`hourCycle`/direct field options over 14 locales produced only the already-documented kanjou *extensions* (raw `Intl.DateTimeFormat` options the reference ignores: `dateStyle*`, `timeStyle*`, `era`, `weekday`, `hourCycle`, direct `month`/`day`/`year`, e.g. `{$d :date dateStyle=full}` → `"Sunday, March 15, 2026"` vs `"Mar 15, 2026"`); no locale-specific divergence.
  - **Plural/ordinal:** 28 hard locales (`ar ru pl cs sk uk cy fr pt ja zh ko he hi sl lt lv ga mt ro en gd br kw be sr hr bs`) × 17 boundary values (`0, 1, 2, 5, 11, 21, 101, 1.0, 1.5, -1, 1e21, 0.5, 100, 1e6, 2.5, -0.5, 1e-7`) × cardinal/ordinal through the compiled `.match` path = 952 cases, and the same matrix through `t.plural()` = 952 cases: **0 mismatches** vs `Intl.PluralRules`. `cy` ordinals produce all six categories (`0:zero 1:one 2:two 5:many 11:other …`), `cy` cardinals `0:zero 1:one 2:two 3:few 6:many`, `ar` six forms, `ru/pl` few/many, `fr/pt` 0→`one`, `ja/zh/ko/he/hi` correct. `:percent` selection multiplies by 100 exactly like the reference (`.01`→1→`one`, `.5`→50→`other`, `1`→100→`other`, `0`→`0` exact key).
  - **Numbering systems:** `ar-EG` Arabic-Indic, `fa` Extended Arabic-Indic, `bn`/`mr`/`ne` Devanagari, `en-u-nu-arab`/`-deva`/`-latn`, `th-u-nu-thai`, `ar-u-nu-latn` — helpers and compiled `{$n :number}` identical to `Intl.NumberFormat`; the `numberingSystem` option works in the helpers (`arab`/`deva`/`latn`/`thai` match `Intl`, unknown values fall back to the locale default); compiled messages ignore a non-locale `numberingSystem` option exactly like the reference (already noted in `BUGS-mf2-conformance.md` Round 3).
  - **Unicode ids/values:** astral (`👨‍👩‍👧‍👦`), regional-indicator flags, VS16 (`❤️`), NFD/NFC accents, U+2028/U+2029, BOM, NUL, lone high/low surrogates as *ids* all compile, resolve and return their message (both `t()` and `t.parts()`); the same sequences as *values* pass through `{$x}`/`{$x :string}` byte-for-byte, and `.match` on emoji/NFD values works (NFC/NFD equivalence, astral keys, ZWJ).
  - **Calendars:** `th-TH` → `15/3/2569`, `en` + `calendar=buddhist` → `3/15/2569 BE`, `ja-JP` + `calendar=japanese` → `令和8/3/15`, `ja-JP-u-ca-japanese` extension → same; alternating `calendar=buddhist`/no-options calls on one cache keep the option-ful formatter separate and stable (matches fresh `Intl`). `Intl.DisplayNames` lookups (`de`→`German`/`Deutsch`, `US`, `EUR`, unknown `zz`, `fallback:'none'`→`undefined`) behave as declared; `mt` disjunction rendering `"a, b, or c"` is the runtime's CLDR data (root fallback), not kanjou.
  - **Listing/relative/duration:** `t.list` conjunction (2/3 items), `type:'disjunction'`, `style:'narrow'`, empty array (`""`), a string (`"a, b, and c"`), a `Set`, across 24 locales — all identical to `Intl.ListFormat`; `t.relative` (`-1 day`, `numeric:'auto'`, `1e21 days`, `'quarter'`) and `t.duration` (`{hours:1,minutes:30}`, `style:'digital'`) are locale-correct and match `Intl` (Node 26 `Intl.DurationFormat` present).
  - **Cache ordering:** per-category caches keep formatter types separate in every order tested (the shared-`Cache` case is `BUG-core-16`); `t.plural` after `t.number`/`t.date`, `t.date` with/without `calendar`, and locale alternation with `maxSize: 1` all return the correct values.
- **Not exercised:** browsers/non-V8 `Intl` and ICU variants (only Node 26.5.0 with full ICU), Node 20/22 (`Intl.DurationFormat`, `Intl.Locale#getWeekInfo`, older CLDR data), the `@kanjou/react` locale provider/hydration path (separate package), and "first day of week"-sensitive output — core exposes no calendar/date-picker API, so the only observable is `Intl.Locale#getWeekInfo`, which kanjou never calls.

### BUGS-core.md — Round 7 — types and public API contracts — 2026-11-25

- `packages/core/src/translate.ts:52-53` — the `Translate` interface declares `locale: Locale` and `messages: Readonly<Record<string, Message>>` **without the `readonly` modifier**, so `t.locale = 'de'` and `t.messages = {}` are accepted by the type checker directly (verified), not only via `Object.assign`/`as any` as `BUG-core-11` states. Same root cause as `BUG-core-11` (writable metadata that no longer drives formatting), so not re-filed, but the type-level reachability and the "declares `readonly`" premise of that bug should be corrected.
- `packages/core/src/types.ts:244-256` — `MessageValues` rejects `null`/`undefined` for a bare `{$var}` value (verified: `t('user.dot', { 'user.name': undefined })` → `TS2322: Type 'undefined' is not assignable to type 'DefaultMessageValue'`; `null` likewise, and `t('m', {})` is rejected when a key is declared), although `rtVal` (`runtime.ts:306`) and `compilation-and-setup.md:9` document the `{$var}` fallback for `null`/`undefined`. Not filed: the runtime fallback is an internal tolerance, types being stricter than runtime is defensible, and `t(id)` with the whole values object omitted is allowed.
- `packages/core/src/types.ts:262-264` — `NumberLike` is `Parameters<Intl.NumberFormat['format']>[0]` = `number | bigint | StringNumericLiteral`, which accepts `'0x10'`, `'Infinity'`, `'+1'`, `'.5'`, `'1.'`, `'01'` (verified type-level) although `parseNumberOperand`'s `JSON_NUMBER_RE` rejects them, so a registered `:number` value renders the `{$n}` fallback at runtime (verified for `'0x10'`, `'Infinity'`, `'+1'`). Not filed: the fallback is the documented behaviour for invalid operands and `NumberLike` is Intl's own input type; it is the same coercion gap noted in Round 3 for the helpers.
- `packages/core/src/index.ts:1-6` — about a third of the named exports (`resolveMessage`, `isCompiledIntlOptions`, `getIntlFormatter`, `rtNumber`, `rtDate`, `rtInteger`, `rtOffset`, `rtCurrencyOpts`, `rtDateOpts`, `rtPlural`, `rtNumberForSelection`, `rtSelect`, `rtSelectPlural`, `rtStr`, `rtVal`, `rtFn`, `rtParts`, `DynamicDateTimeOptionsInput`, `CompiledIntlOptions`, `MapPartsType`, `IntlDurationLike`, `IntlDurationFormatOptionsLike`) are undocumented implementation details that AOT output must import from the package root. They are effectively stable public API but have no `@public`/`@internal` markers or docs; an API-docs gap rather than a defect (removing them would break generated bundles).
- `packages/core/dist/index.d.mts:23,31,230-233` — the published declaration file uses `ErrorOptions` (ES2022) and `Intl.ListFormatOptions`/`Intl.DisplayNamesOptions`/`Intl.RelativeTimeFormatUnit` (ES2021), so a consumer with `lib` below ES2022 and `skipLibCheck: false` gets errors inside the package's `.d.ts` (verified with `lib: ["es2019","dom"]` and `["es2020","dom"]`). The docs already instruct users to enable `skipLibCheck` (`compilation-and-setup.md:34-36`), so this is a documented workaround, not filed; a `"lib"` floor is not stated anywhere.
- `packages/core/package.json:15-20` — `require('@kanjou/core')` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED` (no `require`/`default` condition) even on Node ≥20.19 where `require(esm)` works; TypeScript correctly reports `TS1479` for a `.cts` import of the `.mjs` target (verified TS 7 + TS 5.9), so types and runtime agree and ESM-only is the repo-wide convention (all five packages share the shape). Not filed as a separate bug.
- `packages/generator/src/generator.ts:362-366` — literal-operand custom functions (`{|x| :bold}`) record no variable and hence no parts type, so `InferPartsType` is `never` while `t.parts` returns `{type:'b'}` parts (verified tsc + runtime). Folded into `BUG-core-18` as a second symptom rather than filed separately.
- **Checked and behaving correctly (no bug found):** `Register` augmentation through `@kanjou/core` and through `@kanjou/react`'s `export type *` re-export (messages, locale, functions and parts types all propagate to both packages' `MessageId`/`MessageValues`/`TranslateParts`); literal vs widened ids (widened `string` ids are rejected on `t`/`t.parts` and accepted by `t.unsafe`/`t.parts.unsafe`, as documented); generic wrappers (`function f<Id extends MessageId>(id: Id, v: MessageValues<Id>) { return t(id, v) }`, arrow factories, and a generic `<T extends Translate>` helper) all infer and reject correctly; template-literal/index-signature message maps (`[K in \`errors.${string}\`]`), excess-property checks on registered values and on `options.functions`, required/optional value properties, union ids, and `MessageValues` distribution over `'a' | 'b'`; `MessageFunctions` rejects built-in overrides both as object literals and through variables (`{ number: fn }`, `{ date: fn }`), while accepting registered and unregistered custom functions with precise contextual parameter types (`opts.level: number | undefined`, `input: string | undefined`, unknown options rejected); `t.unsafe()`/`t.parts.unsafe()` escape hatches; `MessagePart<never>` = text|markup and `MessagePart<any>` usable; `InferPartsType` for registered (`'b'`, unions across multiple variables), built-in (`never`) and unregistered (`never` via `t.parts`) messages; `KanjouFormatError`'s `locale`/`messageId`/`cause` declaration vs runtime construction (non-string id is `BUG-core-13`); `t.display`'s required options and `string | undefined` return; `Duration`/`FormatDurationOptions` resolving to TS 7's `Intl.DurationFormat` types rather than the `IntlDurationLike` fallback (Node 26 accepted the corresponding unit/display/fractionalDigits values in a 10-unit × 5-value runtime matrix, and the declaration rejects unknown options); `dist/index.d.mts` with `skipLibCheck: false` under TS 7 (`bundler`/`node16`/`nodenext`) and TS 5.9 (`bundler`/`node16`); `exactOptionalPropertyTypes`/`noUncheckedIndexedAccess` consumers of the published `.d.mts`; `sideEffects: false`; and type-level scaling (1000-id/2000-variable Register, no hang).
- **Not exercised:** TypeScript 4.x (only 5.9.3/7.0.2 available), `--jsx react-jsx` declarations through `@kanjou/react`'s own `Translate`/`TranslateProvider` (react package scope), `checkJs` over real compiler output (the `render` mismatch in `BUG-core-19` was verified against the emitted shape, not by compiling a generated `.js` file), declaration emit through `tsdown` with `dts.oxc` for a non-`index` entry (core has a single entry), and `typesVersions`-based resolution (absent).

### BUGS-core.md — Round 8 — performance and memory — 2026-11-25

- `packages/core/src/cache.ts:20-45,59-79` — the default cap (500) is per category and small enough to be exceeded by a normal date workload, and `get` promotes on every hit, so a working set just over the cap thrashes to a 0 % hit rate: 720 distinct `Intl.DateTimeFormat` option sets (month × day × weekday × era × hour × `timeZone`, all realistic) cost **51.8 µs/call with the default `maxSize: 500` vs 2.3 µs/call with `maxSize: 50000` (22x)**, and the 500-entry state is stable (it never recovers). With 1944 option sets (different field combinations) it was 63.5 µs vs 4.0 µs (16x). Not filed as a bug: raising `maxSize` is the documented knob, the cap is a legitimate memory/speed trade-off, and the "correct" default depends on the app; but there is no hit-rate/size introspection, no invalidation, and the per-category multiplier (7×500) is undocumented. Eviction itself is fine (see below).
- `packages/core/src/cache.ts:25-32` — `get` implements LRU by `map.delete(key); map.set(key, value)` on every hit, turning every read into a write: `cache.get` was **14.2 % of core-attributed CPU** in the mixed profile above (127.7 ms of 897 ms) and a hit costs ~50–80 ns vs ~10–30 ns for a plain `Map.get` plus a separate promotion. An "access counter / promote on second hit" scheme or a read-only get with insertion-order eviction would cut it. Not filed: constant factor, no wrong behaviour, and the promotion is what makes the LRU meaningful.
- `packages/core/src/runtime.ts:45-77` (`toTextParts`/`partsToString`) and `packages/core/src/translate.ts:64-71` — `t.parts()` allocates a fresh array (and, for markup messages, a fresh object per part) on every call; nothing is shared between calls and no sub-array aliasing was found (mutating a returned array/part does not affect the next call: verified for plain, markup, 100-part and `.match` messages). Retained memory when a caller keeps results: **105 B/op** for a one-part string message, 313 B/op for a 5-part markup message, 20.9 KB/op for a 400-part markup message, and 6.3 KB/op for a 100-expression message that returns a *single* text part of 390 chars (16 B/char) — the generated template literal produces a V8 cons-string rope, so keeping the result retains the whole rope (`t()` behaves identically). Not filed: the rope is V8's normal concat representation (concat is O(1); flattening on first use is linear), the amplification is not core-owned storage, and the absolute numbers are small per result.
- **String building is linear — no O(n²) found.** `partsToString` (via a hand-written `{parts}` message): 6.7 / 8.2 / 16.8 ns per part at 1k / 10k / 100k parts (1.68 ms for a 1.09 MB result; the 100k step is the one-off rope flatten, exponent 0.31, not quadratic). Long single-text messages are O(1) because the compiler emits the whole message as a string constant and `formatMessage` returns it directly: 0.012 / 0.052 / 0.010 µs for 1 KB / 100 KB / 1 MB. Many-expression messages: 19.5 / 38.1 / 44.0 ns per expression at 100 / 1k / 10k (one template literal; the per-expression growth is the dictionary-mode `values` object with 10k own properties, not core code). This angle produced no bug.
- `packages/core/src/translate.ts:80-96` — helper overhead vs raw `Intl` (warm, same options, cached formatter): `t.number` 469 ns vs 309 ns (1.5x), `t.date` 745 ns vs 601 ns (1.24x), `t.plural` 207 ns vs 127 ns (1.6x). With options the ratio grows (see `BUG-core-25`). Cold-start cost is dominated by ICU warm-up (first `t.plural` 15.2 ms, first `t.date` 2.65 ms, first `t.number` 0.06 ms), which a bare `Intl` constructor pays identically; not a core defect.
- `packages/core/src/runtime.ts:38-43` — catalog lookup is flat and cheap: 16–18 ns per `t()` call (including the constant return) for 1k / 10k / 100k-key catalogs, first key and last key alike; `Object.hasOwn` + `messages[id]` shows no dictionary-size penalty at 100k. Catalog memory is 64–89 B per string-valued entry (10k → 0.6 MB, 100k → 8.8 MB, 500k → 44.5 MB). A null-prototype catalog (`Object.create(null)`) is ~3–5x slower per lookup (40–62 ns vs 12–18 ns) — that is V8's missing fast path for dictionary-shaped objects, not kanjou code. No bug.
- `packages/core/src/cache.ts:22-46` — no leak found: with `maxSize: 500`, 100k inserts of 16 968 distinct option combinations retain ~0.02 MB after `gc()` (evicted formatters and keys are collected); all seven categories saturated at the default cap retain 0.26 MB; 10k combinations with `maxSize: 50000` retain 3.41 MB (~341 B per resident entry, including key strings and two `Map` copies if instrumented). The 1M-call mixed run (text + plural + dynamic options, `--expose-gc`) showed a flat heap: +0.04 MB at 100k calls and −0.6 MB (noise) from 200k to 1M, ~790 ns per iteration. Instance churn (20k `createTranslate` + render + drop, with a custom function and parts) left +0.76 MB after GC. `fnContextCache` (WeakMap keyed by `ctx`, with `contextsByKeys` keyed by the compiler-hoisted `literalOptionKeys` arrays) does not retain translate instances: all 20k were collected.
- `packages/core/src/runtime.ts:56-71` (`partToText`) — deep `parts` trees do not recurse and do not stack-overflow (a 100k-deep `parts` chain formats to `"v"`), and 1 MB text/values pass through without copies (`{$x}` with a 1 MB string returns the same string). Confirms the Round-5 note; no new issue.
- **Not exercised:** browser/non-V8 `Intl` performance (all numbers are Node 26.5.0 with full ICU; formatter construction costs and ICU RSS behaviour differ elsewhere — e.g. 1080 distinct date skeletons across 16 locales added ~146 MB RSS that is one-time locale data, not per-entry), non-Linux allocators, `--jitless`/interpreted-only runs (which would change the 1000-variant dispatch cliff), and real application working sets (the option-combination counts used above are synthetic upper bounds).

## generator (8 sections)

### BUGS-generator.md — Round 1 — whole package (config, loader, compiler, generator, errors, public API) — 2026-11-25

- `packages/generator/src/generator.ts:314-323` (compiled output module format) — the emitted `.js` files are ESM (`export default`). On Node 26 the module-syntax detection makes them importable even from `"type": "commonjs"` packages, but I could not verify Node 20 (the declared minimum engine, where `detect-module` does not exist by default); on Node 20 a CLI user whose package is CJS may get `SyntaxError: Unexpected token 'export'` when importing `generated/en.js` directly. Could not verify on Node 20 in this environment.
- `packages/generator/src/loader.ts:25-36` (`parse`) — a locale file whose *name* contains a literal backslash (`locales/back\slash.ts`, legal on POSIX) is discovered as locale `back\slash`, but `load()`/jiti normalizes the path and tries `locales/back/slash.ts`, failing with `KanjouLoadError: … ENOENT`. I reproduced it, but it is unclear whether the fix belongs in the generator (pass a file URL / realpath) or in jiti's POSIX path handling, and the filename is pathological, so it is not listed as a bug.
- `packages/generator/src/config.ts:45-57` — unknown keys in `kanjou.config.json` are silently stripped by Zod (`z.object` is not `.strict()`), so a typo such as `"localeDir"` silently falls back to the default `./src/assets/locales` and then surfaces as `Base locale "en" not found`. Verified behavior, but strict-vs-lenient schema validation is a defensible design choice, so it is left here rather than claimed as a bug.
- `packages/generator/src/generator.ts:450-455` — if `config.prettier` contains invalid Prettier option values, `prettier.format` throws a raw `Error`/`SyntaxError` from `emitDts()` (e.g. `Invalid tabWidth value. Expected an integer…`) instead of a `KanjouConfigError` naming the config key. Verified, but it is user misconfiguration with an otherwise clear message.
- `packages/generator/src/generator.ts:170-176` + `packages/plugin/src/index.ts:169-176` — when `baseLocale` is not among the discovered locales, `emitDts()` returns `[]` without an error; the plugin ignores the result, so a project with a mistyped `baseLocale` silently gets no `locales.kanjou.d.ts` (the CLI does report `Base locale "…" not found`). Verified, but may be intentional (dts simply unavailable).
- Windows-specific behavior (path separators, case-insensitive file systems, output paths with `\`) could not be exercised in this Linux environment; the loader/compiler use `node:path` (platform-specific) and the plugin tests only mock Windows paths.

### BUGS-generator.md — Round 2 — parser / compiler / codegen — 2026-11-25

- `packages/generator/src/compiler.ts:842-858` (`compileMarkupPart`) — two verified structural differences from the reference in `t.parts()` output: (a) the reserved markup option `u:id` is filtered out with the other `u:` options instead of being surfaced (the reference emits `part.id`), and (b) a markup option whose value is an object with `valueOf` is passed through as the raw object, whereas the reference unwraps it (`{#a x=$v}` with `v = { valueOf: () => 'OBJ' }` yields the parts `options` `{"x":{}}` in kanjou and `{"x":"OBJ"}` in the reference). These were not listed as bugs: `MessageMarkupPart` in `packages/core/src/types.ts:8-13` has no `id` field, and passing live objects to React components as rich-text props may be deliberate, so both are design limitations rather than clear defects. Text and markup structure otherwise matched exactly (nesting, `open`/`standalone`/`close`, literal/variable options, repeated tags).
- `packages/generator/src/generator.ts:314-323` — `emitCompiled()` rewrites every module unconditionally on every run (no read-and-compare like `emitDts()` at lines 172-175), so unchanged locales get new mtimes and retrigger downstream watchers/bundlers even when nothing changed. Verified; not a correctness bug on its own, and it is subsumed by the atomicity/cleanup issues in BUG-generator-13/14.
- `packages/generator/src/compiler.ts:7-8` (`DOTTED_GET_HELPER`) — the helper also does not Unicode-normalize input keys when falling back to a flat lookup, so `{$caf\u00e9}` with input key `cafe\u0301` resolves in the reference but falls back to `{$café}` in kanjou. Verified, but it is the same helper/location already reported as `BUG-mf2-5` in `BUGS-mf2-conformance.md` (longest-prefix resolution), so it is not re-filed here.
- Locale/namespace *file name* collisions after normalization could not be exercised meaningfully on Linux: `é.ts` (NFC) and `e\u0301.ts` (NFD) are distinct files here and both become separate locales, but on a normalizing file system (macOS HFS+/APFS) they would map to one path and the `readLocaleFiles` duplicate check (exact-name Map) would not catch it. Case-folding collisions (`En.ts`/`en.ts`) are likewise impossible to create here. Untested on those platforms.
- `packages/generator/src/compiler.ts:297-305` (`fallbackSourceForExpr`) — the fallback placeholder for a literal operand is built as `` `{|${arg.value}|}` `` without escaping `|`/`\` (the reference's `getValueSource` escapes both). Verified with `{|a\|b| :number}`, which renders the ambiguous fallback `{|a|b|}`; it is cosmetic fallback text for an already-invalid operand and not counted as a bug.

### BUGS-generator.md — Round 3 — runtime semantics — 2026-11-25

- `packages/core/src/runtime.ts:110-113` (`parseDateOperand`, reached from every generated `:date`/`:time`/`:datetime` call) — cross-realm dates were verified **not** to be a problem: a `Date` created with `node:vm` `runInNewContext` is not `instanceof Date` but `unwrapValue()` calls its `valueOf()` and returns the timestamp, so the generated message renders `"March 5, 2020"` exactly like a local `Date`. Cross-realm plain objects also work (`{$s :string}` / `{$n :number}`). No bug to file.
- `packages/core/src/formatters.ts:33-56` + `cache.ts:15-52` (shared formatter cache) — after the first render, deleting or monkey-patching `Intl.PluralRules` / `Intl.NumberFormat` has no effect on that option combination, because the already-constructed formatter is returned from the cache (`delete Intl.PluralRules` did not affect the already-rendered plural message). On a fresh process, removing `Intl.PluralRules`/`Intl.NumberFormat`/`Intl.DateTimeFormat` makes the relevant generated messages throw `KanjouFormatError: Failed to format message "…" | cause: TypeError: Formatter is not a constructor` while plain-text and unrelated messages keep working. Verified, but the root cause is core's formatter cache / constructor plumbing (same failure mode already filed as BUG-core-1 for `Intl.DurationFormat`), so it is not re-filed against the generator; the generator emits no top-level `Intl` access at all (formatting is fully lazy).
- `packages/generator/src/generator.ts:458-475` (duplicate `@kanjou/core` copies) — with two independently evaluated copies of `packages/core/src` (app copy A and the copy resolved by the generated module, B), `instanceof` between the two `KanjouFormatError` classes is false, but the app never observes B's error class: A's `formatMessage` catches whatever the generated message/runtime throws and wraps it in A's `KanjouFormatError`, so `e instanceof KanjouFormatError` (A) stays true and `e.cause` is preserved. Only direct use of an error class from the other copy would break, which is not the generated artefact's contract. No bug to file.
- `packages/generator/src/compiler.ts:842-858` (`compileMarkupPart`) — message ids that collide with `Object.prototype` members are handled correctly end-to-end: `constructor`, `toString`, `hasOwnProperty`, `a.b` and `"1"` all resolve through `t()` (the emitted object literal has own properties and `resolveMessage` uses `Object.hasOwn`). `__proto__` is only lost when the *locale source* authors it as a plain object key (`{ __proto__: '…' }` sets the prototype, so `Object.entries` never sees it) — that is standard JavaScript object-literal semantics rather than generator behaviour, and an own computed key would round-trip. Not filed.
- `packages/generator/src/generator.ts:309-323` — `require()` of a generated module in a **`"type": "module"`** package on Node ≥20.20 returns `{ __esModule: true, default: {…} }` (no named exports). Passing that namespace directly as `messages` silently renders raw ids (`t('greet')` → `"greet"`); `require(...).default` and tsc/Babel-style `__importDefault` both work. This is standard Node ESM→CJS interop and is subsumed by BUG-generator-17 for the CJS-package case, so it is not filed separately.
- `packages/generator/src/generator.ts:458-475` (`virtual:kanjou/locales` map) — tree-shaking/chunking was measured with real esbuild: an entry that imports the emitted loaders map produces `entry.js` (251 B) plus separate `en-*.js` (195 B, only `Hello`) and `fr-*.js` (200 B, only `Bonjour`) chunks and a shared core chunk, so unused locale messages are not inlined; generated modules contain no `window`/`document`/`globalThis` references and evaluate on Node with those globals undefined. Same output under Bun 1.4.4 for `plain`/`greet`/plural/currency/date/number messages. No SSR/tree-shaking bug found.
- `packages/generator/src/generator.ts:66-74` — parts-vs-text parity was fuzzed over markup, interpolation, number, date, plural and a custom `MessageFunction` returning `toParts`, for values `'X'`, `5`, `null`, `undefined`: `t()` and the flattened `t.parts()` agreed in every case (the only divergence observed was for a deliberately stateful getter used twice in one message, where `MessageFormat` also re-reads the variable, so no clean spec-based expectation exists). Repeated `.match` renders with multi-selector backtracking were stable across runs (no leaked module-level `Set`/constant state). Not filed.
- `packages/generator/src/generator.ts:314-323` — the published `packages/generator/dist/index.mjs` was compared against `src` for 19 message shapes (plain, interpolation, plural/select, number/currency/date, markup, custom fn, `.local`, dynamic options, surrogate text, `${`, backslashes): emitted code was byte-identical, so no src/dist packaging divergence in this area.
- `packages/generator/src/compiler.ts` (date/time emission) — default-time-zone and locale-environment dependence was measured by running the same generated module under `TZ=UTC`, `TZ=Asia/Kolkata`, `TZ=America/New_York` with `LANG=de_DE.UTF-8`: `{$d :datetime timeZone=UTC}` was stable (`Mar 5, 2020, 1:45 PM`) while `{$d :datetime}` followed the process zone (`1:45 PM` / `7:15 PM` / `8:45 AM`); `LANG` had no effect. This is inherent `Intl`/MF2 behaviour (the reference implementation does the same) and is only a server-vs-browser SSR-hydration caveat for messages without an explicit `timeZone`, not a generator defect, so it is not filed.

### BUGS-generator.md — Round 4 — cache and state — 2026-11-25

- `packages/generator/src/loader.ts:38` (`fsCache` left at jiti's default `true`) — the loader's jiti writes a transformed copy of every `.ts`/`.mts` locale into a shared cache directory (`$TMPDIR/jiti`, or the nearest `node_modules/.cache/jiti` when one exists next to the jiti entry point; `/tmp/jiti` had 122 MB from earlier runs in this environment). Measured with `TMPDIR` pointed at a fresh directory: after three `compile()` calls with edits in between only **one** file remains (`locales-en.<hash>.mjs`, 188 B, mode 0644, directory 0755) because the cache file is validated by a content hash suffix, so there is no staleness and per-edit accumulation; it does survive deletion of the source file. Not filed: the cache is correct, and it is jiti's documented default rather than generator logic — though the generator could pass `fsCache: false` to stop writing transformed catalog text (world-readable) to a shared temp directory.
- Concurrent use — `Promise.allSettled([gen.compile(), gen.compile(), gen.compile(), gen.emitDts(), gen.virtual('locales')])` on one instance over 40 flat locales + one namespace compiled successfully every time and produced no truncated or cross-written file (repeated 3×). Two different `Generator` instances with different `localesDir`s but the same `compile.outDir` both write the same `<locale>.js` path and the last writer wins with no error — that is a misconfiguration (one output directory per source tree), not a defect, and nothing is corrupted. No shared instance/module maps exist in `Generator`/`compiler.ts` (all pools — constant pool, runtime imports, scope, temp counter — are created per `compileMessages()` call), so no interleaving was observed.
- Config mutation — `getConfig()` does not mutate the caller's `inlineConfig` (deep-checked: nested `dts`/`compile`/`prettier` objects are not aliased into the returned `Config`), and `compile()`, `emitDts()` and `virtual()` never write to `this.config`. On the other hand the config is re-read on every call, so mutating the object passed to the constructor (`config.baseLocale = 'fr'`, `config.dts.module = '@kanjou/core'`) is honoured by the next `emitDts()`; that is live-config semantics, not a stale snapshot, and no caller-facing API promises otherwise.
- Determinism of `virtual()` — `virtual('en')`, `virtual('locales')`, `virtual('namespaces')` and the `.d.ts` content were byte-identical across two calls on one instance and across two separate processes (sha256 prefixes `7bb44415…`, `d51f2dbe…`, `25e21fe7…`, `bf9af8d4…` in both processes). Ids are plain `virtual:kanjou/<locale>` strings built from sorted directory listings; there are no counters, timestamps or random ids, so bundler caches over these ids are safe.
- Error recovery — after a parse error (`KanjouMessageError`), an import-time throw and a syntax error in a `.mjs` locale, the same instance compiles correctly once the file is fixed, and the previous good output file is left untouched by the failed compile (only the write-atomicity issue above can damage it). No corrupted instance/loader state observed.
- Memory — 100 `compile()` calls over a 1000-message locale (85 KB module) with `--expose-gc`: heap after forced GC went 19.0 MB → 19.2 MB (measured every 25 rounds), i.e. flat. No instance/module cache grows with the number of generations.

### BUGS-generator.md — Round 5 — error handling and edge cases — 2026-11-25

- `packages/generator/src/errors/*.ts` — error serialization is asymmetric and lossy: `name` is assigned as an enumerable own property but `message`/`cause` are non-enumerable, so `JSON.stringify(new KanjouLoadError('ld', '/x/en.ts', { cause: new TypeError('inner') }))` is `{"name":"KanjouLoadError","filePath":"/x/en.ts"}` — the human-readable `message` and the whole `cause` chain disappear from structured logs. Verified for all four classes. Not filed because this is standard `Error` semantics and the package never promises `toJSON`; a `toJSON()` / `cause` enumeration would be an enhancement, not a defect.
- Aggregated validation — `compile()` does **not** aggregate: with 6 locales each containing one broken message it reports exactly one `KanjouMessageError` ("Invalid message \"a1\" in \"…/aa.ts\"" in 12/12 identical runs) and fails; `compileMessages()` with 100 broken messages reports only `m0` (the first in insertion order). The reported error is readable, includes the file path and message id, and the same bad message yields the same class/message/`filePath`/`messageKey` via `compileMessages()`, `Generator.compile()`, `Generator.virtual()` and `emitDts()`. Fail-fast on the first error is a defensible design, so this is recorded as observed behaviour only.
- `packages/generator/src/generator.ts:158-159` — `baseLocale` not present in `locales`: `compile()` still compiles all discovered locales (1 output in the check) while `emitDts()` returns `[]` silently (CLI `generate` reports `Base locale "…" not found`). Already noted in Round 1; re-verified, no new aspect.
- `packages/generator/src/config.ts:45-57` — the task's `locales: []` case is not a config key at all; unknown keys are stripped by the non-strict Zod object (verified: `{"locales":["en","fr"]}` yields the default `localesDir` and no error). Same root as the Round 1 unknown-key note; not re-filed.
- Thrown non-`Error` values from a locale module — all are wrapped in `KanjouLoadError` with `filePath` and an own `cause` property, but the message is only `…: null`, `…: undefined`, `…: 42` or `…: [object Object]`; a module that throws `null`/`undefined`/a plain object therefore produces an almost information-free diagnostic (the original value is still in `cause`). Verified for `null`, `undefined`, string, number, object and a thrown `KanjouLoadError` (the inner class is preserved only in `cause`). Not filed: the module author is at fault and there is no good source location to report.
- `packages/generator/src/loader.ts:77-96` — `export default Promise.resolve({ hi: 'Hi' })` is silently accepted (jiti's `default` interop awaits the thenable and the loader validates the resolved object), even though the same loader rejects `false`/`0`/`null` with "default export must be a plain object". Permissive rather than wrong, and an async catalog factory is arguably useful; not filed. (Rejected promises still surface as wrapped `KanjouLoadError`s.)
- `packages/generator/src/generator.ts:186-206` — reserved-name validation is per-entry-point: with a flat `locales/locales.ts`, `virtual('locales')`/`virtual('en')`/`compile()` throw `KanjouLoadError` but `virtual('namespaces')` returns a module; with a namespace directory `locales/locales/`, `virtual('namespaces')`/`compile()` throw but `virtual('locales')`/`virtual('en')` succeed. Verified. Not filed: the tree is already rejected by `compile()`/`emitDts()` and each virtual module only validates what it serves; the inconsistency is real but narrow.
- Invalid MF2 option values — the compiler silently drops invalid numeric values (`{$x :number minimumFractionDigits=abc}` → `1,234.568`, same default output as the reference) and parses/validates them without error; invalid enum values are emitted verbatim (`{$x :number signDisplay=sideways}` compiles, then `t()` throws `KanjouFormatError … cause: RangeError: Value sideways out of range for Intl.NumberFormat options property signDisplay`, where the reference logs `bad-option` and falls back to `{$x}`). Verified side by side with `messageformat` + `DraftFunctions`. Not filed: kanjou's documented contract is to throw structured errors on runtime formatting failures (the reference's silent fallback is a different design), and the silently-dropped numeric case matches the reference's output; BUG-generator-12 already covers the one valid-value combination that must not fail.
- `extends`/circular `extends` — the generator config has no `extends` (or any config-inheritance) feature at all, so a circular-`extends` repro is not applicable; a hypothetical `extends` key is simply stripped by Zod like any unknown key.
- Windows path behaviour (backslash separators, drive letters, case-insensitive/NFC-normalising file systems) could not be exercised on this Linux host; `localesDir: 'locales\\'` on POSIX is a literal, missing directory and is reported under BUG-generator-23. The Round 1/2 normalization notes (macOS APFS, `En.ts` vs `en.ts`) remain untested here.
- Deeply nested valid messages (markup depth up to 10 000) compile fine; a message with a throwing getter is the only raw-error path found in 8 000 option combinations and 11 special shapes outside the already-filed stack overflow (BUG-generator-16).

### BUGS-generator.md — Round 6 — locales / i18n / unicode — 2026-11-25

- `packages/generator/src/loader.ts:122-133` — NFC/NFD locale filenames: `é.ts` (U+00E9) and `e\u0301.ts` (U+0065 U+0301) are two distinct files on Linux, both discovered as locales `["é","é"]` (different code-unit sequences), both compiled (`é.js`, `e\u0301.js`) and both inserted into `Register['locale']`, where they render as two visually identical members; the same happens for a flat `é.ts` plus a namespace directory `e\u0301/` (two locale entries). There is no normalization-aware duplicate check (the check is an exact-name `Map`). Not filed as a defect because on a case-sensitive, non-normalizing file system the two files *are* different sources; on macOS APFS/HFS+ they would map to one path and one of the two locales would be silently shadowed. Could not test a normalizing file system here, and the case is currently moot because neither spelling is a valid `Intl` tag (BUG-generator-26).
- `packages/generator/src/loader.ts:135-145` — case-insensitive collisions on a case-sensitive FS: `en.ts` + `EN.ts` yield locales `["EN","en"]` with outputs `EN.js`/`en.js`, and `EN-us.ts` + `en-US.ts` + `en-us.ts` yield three `Locale` members that all canonicalize to ICU's `en-US`. Verified, but nothing is overwritten, both modules are distinct and valid, and on a case-insensitive FS the situation cannot occur, so there is no wrong artifact to point at; the only real consequence is that `Register['locale']` can hold several spellings of one language, which is arguably the project's choice of identifier.
- `packages/generator/src/loader.ts:127` — dotfiles are locale sources: `.en.ts` and `.hidden.ts` are discovered as locales `.en`/`.hidden`, compiled to *hidden* files `generated/.en.js`, included in `Register['locale']` and in `virtual:kanjou/locales`. Not filed: a file literally named `.<locale>.ts` is unusual (editor temp files such as `.en.ts.swp` or `.DS_Store` have unsupported/empty extensions and are ignored), and the result is importable; the fix for BUG-generator-26 (name validation) should probably reject a leading dot as well.
- `packages/generator/src/generator.ts:458-475` (`virtualLocalesToString`/`virtualNamespacesToString`) — locale/namespace names containing the URL delimiters `?` and `#` (`en?x.ts`, `en#1.ts`) are accepted and emitted verbatim as import specifiers (`import("virtual:kanjou/en?x")`, `import("virtual:kanjou/en#1")`). `Generator.virtual('en?x')` works (exact filename match), and the plugin's `stripVirtualQuery` fallback (`packages/plugin/src/index.ts:181-186`) would silently resolve `virtual:kanjou/en?x` to locale `en` if `en?x` did not exist, i.e. the id space is ambiguous. Whether Vite/Webpack actually split the specifier at `?`/`#` before calling the plugin could not be verified without a real bundler run on this fixture, so it is not filed. `%` and spaces caused no problem through compile/emit/import.
- `packages/generator/src/generator.ts:52-56` and `packages/generator/src/loader.ts:193-206` — locale names `__proto__`, `constructor` and `toString` were exercised end-to-end (flat file + same-named namespace directory, `readAllLocales`, `loadMessages`, `compile`, `emitDts`, `virtual('locales')`, `virtual('<name>')`): every step behaved correctly (`locale: "__proto__"`, `localeNamespaces: { "__proto__": "common" }`, computed object keys in the map, null-prototype containers in the loader). No bug. A message *key* `__proto__` written as a plain object key in the source catalog is still dropped, but that is the JavaScript object-literal prototype rule already recorded in Round 3's Unconfirmed section, not generator behaviour.
- `packages/generator/src/compiler.ts:211-213` / `packages/generator/src/generator.ts:309-323` — unicode escaping outside the lone-surrogate case (BUG-generator-15) is lossless: keys and text containing U+2028/U+2029 (left unescaped by `JSON.stringify`), U+FEFF, U+0000, RTL, emoji, combining marks, CJK and Cyrillic import and render byte-for-byte, and a *locale name* containing U+2028 produced `locale: "en<U+2028>x"` in the dts which `tsc` accepted (`tsc: ok`). No bug.
- `packages/generator/src/generator.ts:286-301` — namespace-only locales are consistent: a locale that exists only as a directory (`de/common.ts`) appears in `locale` but not `flatLocales`, and `virtual:kanjou/locales` is keyed by `FlatLocale` (`packages/plugin/client.d.ts:11-18`), so the map and the unions agree. Verified; no mismatch.
- `packages/generator/src/compiler.ts:1060-1118` — i18n semantics of the emitted selectors: plural categories reachable from one compiled module match the reference for `ar` (zero/one/two/few/many/other), `ru`, `pl`, `cy`, `fr` and `ja` (`intl.PluralRules` is consulted at call time from `ctx.locale`), and a string selector with an NFD operand matched the NFC variant in both kanjou and `messageformat`. Generated catalogs carry no locale fallback chain at all (the compiled module never sees the locale), and a missing id renders the raw id (`t('missing') -> "missing"`, core behaviour). No defect beyond the locale-tag problem in BUG-generator-26.
- `packages/generator/src/generator.ts:320` — pathological names that *do* change the output path but stay inside `compile.outDir`: `en..ts` → locale `en.` → `generated/en..js`, and a namespace file named `..` (created as `locales/en/...ts`) → `path.join('en','..') === '.'` → `generated/..js` plus a `namespace: ".."` member that `virtual('en/..')` refuses (`isValidSegment`). Verified; no traversal outside the output directory and the filenames required are absurd, so not filed.

### BUGS-generator.md — Round 7 — types and public API contracts — 2026-11-25

- `packages/generator/package.json:8-12` — `files` lists `README.md`, but neither `packages/generator/README.md` nor `LICENSE` exists in the package directory; `pnpm pack` injects the repository-root `LICENSE` and the tarball contains only `package.json`, `dist/index.mjs`, `dist/index.d.mts` and `LICENSE` (no README). Verified with `pnpm pack` + `tar -tzf`; cosmetic (the npm page has no readme, and `files` is misleading), and the same pattern exists in every workspace package, so not filed. (`npm pack` additionally leaves the unrewritten `catalog:` dependency specifiers in the tarball, but that is an npm-vs-pnpm tooling difference, not a package defect.)
- `packages/generator/src/config.ts:45-57` — unknown keys in `kanjou.config.json` (e.g. `{"locales": ["en"]}`) are silently stripped by the non-strict Zod object and fall back to defaults; already recorded in Round 1's Unconfirmed, re-verified with the packed tarball, not re-filed.
- `packages/generator/src/config.ts:53-56` — values that are type-valid `PrettierOptions` but semantically invalid for generated TS (e.g. `prettier: { parser: 'json' }` is BUG-30; `prettier: { printWidth: 0 }`, `prettier: { endOfLine: 'banana' }`) are accepted by `ConfigSchema`/`getConfig` and then throw raw Prettier errors from `emitDts()`. The raw-error half is Round 1's Unconfirmed; only the `parser` override is filed because it is a *valid* Prettier option that the generator itself should own.
- `packages/generator/src/generator.ts:344-352` — the same flat-key typing applies to dotted *message keys* (those are exact string keys and work), and to variables whose only reference is a markup option (`{#b title=$title}` records `title: DefaultMessageValue` correctly) or a dynamic option (`{$n :number minimumFractionDigits=$digits}` records `digits`); verified, no additional defect beyond BUG-28.
- `packages/generator/src/generator.ts:256-265` — namespace-only and empty base catalogs were re-checked under `node16` and bundler as the brief asked: `locales/en/common.ts` only (no `en.ts`) emits `flatLocales: never` with `Locale`/`MessageId` intact and `tsc` exits 0; an empty `en.ts` emits `messages: {}` → `MessageId = never`, which is semantically correct (an empty catalog has no valid ids) but means a bootstrapping project must use `t.unsafe` until the first key is added. Not filed because it is the honest type for the emitted catalog, not a wrong value.
- `packages/generator/src/generator.ts:427-445` (`dtsToString`, emitted into `locales.kanjou.d.ts`) — the generated file still hard-references `@kanjou/plugin/client[/core]` and imports `DefaultMessageValue` from `@kanjou/react`/`@kanjou/core`; the plugin-reference half is BUG-generator-3, and the `DefaultMessageValue` import follows the same missing-dependency pattern (generator has no dependency on react/core), so it is not filed separately. A project that installs only `@kanjou/generator`/`@kanjou/cli` cannot typecheck the generated dts at all; a core-only project with `dts.module: "@kanjou/core"` and `@kanjou/plugin` installed does (tested, exit 0).
- `packages/generator/package.json:14-19` — `exports["."]` exposes only `types` + `import`; `require('@kanjou/generator')` and a `moduleResolution: node16` CommonJS consumer get `TS1479`/`ERR_PACKAGE_PATH_NOT_EXPORTED`. This is the documented ESM-only policy (`skills/kanjou/SKILL.md:12`) and not filed; the node10 *type* resolution failure is BUG-31 because adding `types` would not change the runtime policy.
- `packages/generator/src/generator.ts:179-184` — `virtual(target)` is declared `'locales' | 'namespaces' | (string & {})` and always returns `VirtualModule | null`, so `virtual('locales')`/`virtual('namespaces')` cannot be narrowed to non-null although the implementation never returns null for those ids. A tighter overload would help, but the current type is safe (callers must check) and the runtime contract allows the value shape, so not filed.
- Type-level DoS — 1000 locales + 1000 base keys: `emitDts()` 33 ms, `tsc --noEmit` 0.07 s, 52 MB RSS; no recursion in `Register`/`LocaleNamespaces` (both flat records), so no DoS found. Deeply nested namespace *files* are limited to one directory level by the loader (`locale/namespace`), so there is no nested namespace type to blow up.

### BUGS-generator.md — Round 8 — performance and memory — 2026-11-25

These are measurements that ruled out a defect (or found only a cheap constant factor). No bug is claimed.

- Message compilation is linear, no O(n²): `compileMessages()` on 1k/2k/4k/8k messages, best of 3 after a warmup, µs per message:
  ```
  shape   n=1000  n=2000  n=4000  n=8000   µs/msg (n=8000)
  plain     1.2     3.7     6.6     8.0       1.00
  expr      4.8     5.3    10.0    21.3       2.66
  plural    6.4    12.8    25.7    49.6       6.20
  date      8.4    16.5    32.7    68.2       8.53
  ```
  (`messageformat`'s `parseMessage` constructs a parser per message — the generator does not reuse an instance — but the cost is a small constant per message and the curve is linear, so not filed.)
- `Generator.compile()` end-to-end is linear in total messages and locale count; peak RSS is the only thing that grows faster than the output (see BUG-34's fan-out). Grid (fresh process per row, `VmHWM` delta, warm jiti transform cache):
  ```
  locales  msgs/locale  total    compile   out MB   out B/msg  peak ΔMB  peak MB/1k msgs
  1        100          100        12 ms    0.0      132         3        28.3
  1        1000        1,000       39 ms    0.1      132        14        14.2
  1        10000      10,000      256 ms    1.3      134        73         7.5
  5        100          500        35 ms    0.1      132         3         5.6
  5        1000        5,000      152 ms    0.6      132        50        10.3
  5        10000      50,000     1131 ms    6.4      134       162         3.3
  50       100         5,000      255 ms    0.6      132        55        11.3
  50       1000       50,000     1163 ms    6.3      132       167         3.4
  50       10000     500,000    11216 ms   63.8      134       628         1.3
  1000     10         10,000     1555 ms    1.4      149       151        15.4
  1000     100       100,000     3502 ms   12.6      132       395         4.1
  1000     1000    1,000,000    21340 ms  125.9      132      1090         1.1
  ```
  Time per message settles at ~2.1–2.4 µs/msg plus ~4–5 ms of fixed cost per locale; output is ~132–134 B per 4-expression message (1.5× source). No superlinear term found.
- 100k-key single-locale catalog (7.5 MB source, 12.9 MB compiled): `compile()` 2.8 s, +424 MB peak RSS, heap retained after GC +23.8 MB after the first call; then over 10 further compiles heap stayed 48–54 MB (start 44.7 MB, end +3.6 MB) — no leak, only jiti/V8 arena churn. `emitDts()` on the same catalog is covered by BUG-36.
- Repeated `compile()` leak check: 100 compiles of 20 locales × 200 messages + 20 namespaces in one process (`--expose-gc`, two forced GCs per sample): heap 22.5 MB → 22.8 MB (delta 0.3 MB), RSS 226 → 227 MB, flat. No module-level map, jiti cache or AST retention grows with the number of generations (consistent with Round 4).
- Pathological inputs below the known stack limits are linear and cheap:
  ```
  .local chain (untyped alias, depth): 1k=3.6ms/132B, 8k=8.1ms/133B, 32k=38.7ms/134B  (aliases are folded: no decls emitted)
  .local chain (:number, depth):       250=3.4ms/4.5KB, 4k=18.1ms/78KB, 16k=52.1ms/330KB
  .match selectors:                    100=1.2ms/2.0KB ... 1400=2.2ms/28.8KB (overflow at ~1500 is BUG-16)
  1 selector, variants:                1k=3.8ms/37KB, 16k=20.8ms/634KB
  flat markup tags:                    1k=2.6ms/99KB, 50k=63.6ms/4.95MB
  single text message:                 1MB=6.4ms, 4MB=24.5ms, 16MB=116.0ms
  ```
  Single-message memory through the full `compile()` path: 8 MB → +68 MB peak, 16 MB → +105 MB, 32 MB → +206 MB, 50 MB → +326 MB, 2.2 s at 50 MB (6.5× source, linear).
- `virtual()`/plugin-facing map building itself is linear and small: `virtual('locales')` for 10,000 locales takes 27 ms, returns 860 KB of code + 10,000 watch paths, 1.52 MB when JSON-serialized, +4.2 MB retained heap; the O(N²) is in the per-module `virtual('<locale>')` path (BUG-35), not in the map build.
- Catalog merging / namespace flattening is linear: a base locale defined by 50 namespace files × 2000 keys (100,000 keys, no flat file) compiles in 2.3 s and emits its dts in 0.57 s (`prettier: false`, 6.5 MB dts); merging into `messages`/`keyToFile` is a single `Object.entries` pass per file and shows no quadratic term. `virtual('namespaces')` for 10,000 flat locales returns in 6 ms.
- Write path / fs operations (counted by wrapping `node:fs/promises`; 10 locales + 10 namespace files): `compile()` performs 12 `readdir` (localesDir twice + one per namespace dir) and exactly one `mkdir` + one `writeFile` per module (20/20 for 20 modules) — no batched or streamed writes. `emitDts()` performs 13 `readdir` (the tree is scanned twice: `readAllLocales` + `readLocaleWatchFiles`), 1 `readFile` (the existing dts, for the content compare), 1 `mkdir`, 1 `writeFile`. `virtual('l3')` performs 2 `readdir` (the listing plus `readLocaleWatchFiles`). The `mkdir` is unconditional even when the directory already exists (one extra syscall per module) and `emitDts` reads the whole existing dts before writing, but with 100k keys that read is ~10 ms against 14 s of formatting; neither is worth a separate finding. The sequential control peaked at 28 open descriptors for 600 files, so there is no fd leak — only the unbounded burst in BUG-34.
- Extremely long dts lines do not trigger a Prettier pathology: a single variable name of 1k/4k/16k/64k characters (one property line of the same length, dts 1.4 KB → 63 KB) emits in 65/10/6/9 ms with `prettier: true` (the 65 ms is first-call plugin loading) and 7/9/4/4 ms without formatting. The whole-file cost in BUG-36 comes from file size, not line length.
- Output size: 132–134 B per message vs ~90 B of source for the 4-expression shape (balanced by 19 B/msg for plain text, 79 B/msg for a 2-expression message); markup messages emit a parts array (185 B per 29 B source, structural), and a custom-function message emits both the text and the parts body inline (`p?...:...`) at 144 B per 27 B source — duplication is inherent to serving `t()` and `t.parts()` from one module and is linear, not filed. There is no minification/`oxc` step: modules are emitted as readable source (61% larger for `date`, 6.4× for markup), which is a size choice, not a defect.
- Startup: `generator.ts:7` imports `prettier` eagerly, so even a pure `compile()` run (or `prettier: false`) pays 26 ms / +2.2 MB heap to load it in a fresh process (vs 19 ms for `zod`, 29 ms for `messageformat`). Real but small and one-off; not filed.
- Not testable here: behaviour on spinning disks/NFS (the `readdir`-per-module cost in BUG-35 would be worse), on Windows (path handling), and with a cold jiti `fsCache` (all measurements above warm the transform cache first so the scan cost is isolated; cold-cache runs add the TS transform per file, which is jiti's cost, already covered by Round 4).

## react (8 sections)

### BUGS-react.md — Round 1 — whole package: hooks/context/provider, server entry, rich/enrich, errors, public API/types — 2026-11-25

- `packages/react/src/enrich.ts:35-48` + `packages/react/src/rich.ts:6-24` — ReactNode interpolation is not supported: `t.rich('m', { x: <b/> })` renders the literal string `[object Object]` because values go through `rtVal`/`toParts` → `String(value)`. Verified at runtime, but the declared `MessageValues` type only allows `string | number` and nothing documents ReactNode interpolation, so this is treated as a limitation rather than a confirmed bug.
- `packages/react/src/rich.ts:92-97` — the public export `formatRich(parts, components)` takes a **layered array** of component maps (`readonly (Components | undefined)[]`), so the natural `formatRich(parts, { b: 'b' })` throws `TypeError: components is not iterable` as soon as a markup part is present (text-only parts never touch the argument). The type does describe the array, and the function is undocumented, so I did not count it as a bug; exporting a friendlier overload (or not exporting it) would help.
- `packages/react/package.json:15-28` — `require('@kanjou/react')` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED` (exports only declare `types`/`import`, even on Node 26 where `require(esm)` is supported). Likely intentional ESM-only policy (other workspace packages do the same), so not reported as a bug.
- `packages/react/package.json:8-12` — `files` lists `README.md` and `LICENSE`, but neither file exists in `packages/react`, so the published tarball has no README/LICENSE. Verified only by file listing; not counted because npm silently ignores missing `files` entries and the same gap exists in every workspace package.
- `packages/react/src/react.tsx:52-59` — `TranslateProvider` calls `use()` and then may `throw` before its `useMemo` hooks. I could not construct a React 19 scenario where the same fiber later completes with a different hook count (error boundaries unmount the subtree, Suspense does not suspend on context), so no rules-of-hooks violation was observed.

### BUGS-react.md — Round 2 — parser / compiler / codegen — 2026-11-25

- `packages/react/src/rich.ts:85` — adjacent text parts are emitted as separate React children instead of one merged string, so `renderToString()` inserts `<!-- -->` separators between them. Verified with a real compiled message (`'Welcome {$name}! {#b}Read more{/b}'` → `"Welcome "`, `"Ada"`, `"! "`, markup, …): `renderToString` gives `<p>Welcome <!-- -->Ada<!-- -->! <b>Read more</b></p>`, `renderToStaticMarkup` and the hydrated/client DOM give `<p>Welcome Ada! <b>Read more</b></p>`; a 300-case fuzz produced no text-content or structural difference and no hydration warning. Because this is React's normal treatment of adjacent text children (the separators are what makes hydration work) I judged it a limitation rather than a bug — but it does mean `t.rich()` never produces SSR/client byte-identical markup for messages with interpolations, and it differs from `t()`, which yields a single text node.
- `packages/react/src/rich.ts:38,63` — markup names are looked up verbatim (case-sensitive, namespace prefix included): `{#B}` does not match a registered `b`, `{#u:Link}` only matches a component keyed `"u:Link"`, and `{#span}`/`{#div}`/`{#script}` render as a `Fragment` (text only) unless registered. Verified. The docs only promise a "`Fragment` fallback for unregistered tags", so this is treated as the documented contract rather than a bug.
- `packages/react/src/rich.ts:67,78` — the key handed to each element is the absolute part index, so the key of an unchanged tag changes when the parts array changes shape (e.g. a custom function's `toParts()` returning `[]` for one render and one part for the next). Verified: a stateful node inside `{#box}` was remounted (a typed-into `<input>` became a new DOM node and reset) when the parts array went from 4 to 5 entries. Same `key: index` root cause and location as BUG-react-1, so it is not re-reported.
- `packages/react/src/enrich.ts:36-37` — `t.rich()` returns `null` (not `''` and not the message id) when the message exists but yields zero parts (e.g. a selected `.match` variant with an empty pattern); `t()` returns `''`. No visual difference in React, so not counted.

### BUGS-react.md — Round 3 — runtime semantics — 2026-11-25

- `packages/react/src/enrich.ts:24-27` — `t.rich()` resolves the catalog entry **twice** for a message that yields zero parts: once inside core's `formatMessageParts` and again in `fallbackForEmpty` via `resolveMessage(t.messages, id)`. Measured with a counting Proxy: `t('empty')` → 1 read, `t.rich('empty')` → 2 reads, `t.rich('normal')` → 0. Only an efficiency/behaviour difference for lazy getters (assumes the catalog read is idempotent and side-effect free), so not counted as a bug.
- `packages/react/src/enrich.ts:37` + `packages/react/src/react.tsx:73-76,100` — passing `components` as an inline object literal (the exact shape shown in `skills/kanjou/references/runtime-api.md:28`, `components={{ b: (props) => <strong {...props} /> }}`) creates a new element *type* every provider render, so every `{#b}` subtree is unmounted and remounted on any parent re-render (verified: the DOM node is replaced, input state is lost). This is React's identity semantics plus user code, not a defect in this package, so it is not filed — but the documented example shape invites it.
- `packages/react/src/react.tsx:44-118` — hook/lifecycle surface is effectively empty (one `use()` per provider/consumer plus `useMemo`s, no `useEffect`, subscriptions or cleanup), so "effects fire twice", "state updates during render", "cleanup safety" and "subscription leaks" are not applicable. StrictMode double rendering only means impure user message functions run twice; not a package bug.
- Runtime/concurrency checks that produced **no** package-level bug: `startTransition` and `useDeferredValue` never exposed a torn locale/messages snapshot (10 rapid flips, consistent commits); `Suspense`, `use()`-thrown promises and `Activity` hidden trees always rendered the latest provider value on reveal; hydration matched byte-for-byte for the same locale (including `t.rich` text) and produced React's normal mismatch recovery when the client locale differed; `renderToString`/`renderToPipeableStream`/`prerenderToNodeStream` and a no-DOM Node process rendered providers and `defineTranslate()` output correctly; a provider tree with 1000 consumers re-rendered each consumer exactly once per locale change and zero times for identical props; 10 000 renders with fresh inline catalogs grew the heap by ~1.8 MB with no unbounded growth. React's server renderer does not catch render errors with error boundaries and logs raw stack traces into `data-stck` in dev — React behaviour, not this package's.

### BUGS-react.md — Round 4 — cache and state — 2026-11-25

- `packages/react/src/server.ts:23,35-44` — `defineTranslate()` validates `config.resources[locale]` on every call (line 27) but caches the translator built from the *first* `resources[locale]` object (lines 37-44), so a catalog replaced later is silently not picked up while a newly added locale works. Measured: `resources.en = { hello: 'Hello v2' }` after creation → `getTranslate('en')('hello') === 'Hello v1'` and the same translator instance is returned, whereas `resources.de = {...}` added later → `getTranslate('de')('hello') === 'Hallo v2'`. In-place mutation of the catalog's own object *is* reflected (the translator holds that object). The config is typed `Readonly`, and the docs show static imports, so this sits at the documented-use boundary rather than being filed; it still means the validation path and the formatting path disagree about whether resources are live.
- `packages/react/src/react.tsx:97` + `packages/core/src/formatters.ts:25-54` — a custom `TranslateCache` whose `get()` (or `set()`) throws propagates the raw error out of `t.number`/`t.date` (and out of a provider render), e.g. `Error: cache backend down` with `instanceof KanjouError === false`, `messageId = undefined`, `locale = undefined`, while the same message failure inside a compiled message is wrapped in `KanjouFormatError`. The cache is user-supplied code and the docs' error contract is about translation failures, so this is noted rather than filed.
- `packages/react/src/react.tsx:78,91-103` — omitting `cache` and passing `cache={null}` both fall through to the shared/global cache (`null ?? parent?.cache`), silently. The prop's type is `TranslateCache | undefined`, so `null` is a type violation, but a JS caller or `as any` gets no diagnostic that the requested isolation did not happen.
- `packages/react/src/react.tsx:78` — passing `cache={createTranslateCache()}` inline in JSX (the shape the prop invites, and the shape `createTranslate`'s docs show for core) recreates the cache on every provider render, so `translate` is rebuilt and every memoized consumer (`React.memo`) re-renders on unrelated parent renders and all formatters are reconstructed. Measured: 1 consumer render after mount vs 6 after 5 unrelated parent state updates, whereas a stable cache stays at 1. React/prop-identity semantics plus user code; not filed, but a documented `cache` example for components would help.
- Packaging — with two copies of `@kanjou/core` in one app (verified by importing `packages/core/dist/index.mjs` under a second URL), a cache created by one copy works through the other copy's provider (`<span>Hi 1,234.5 3/15/2026</span>` — the cache is duck-typed, no `instanceof` or identity check), so cache identity does **not** break. What does break is error identity: `KanjouReactError` extends the `KanjouError` of the copy that `@kanjou/react` resolved, so `error instanceof KanjouError` using the app's other copy is `false` (measured). This is the generic dual-package hazard, not a defect specific to this package, so not filed.
- Runtime semantics that produced **no** package-level bug this round: `useTranslate()` returns an identical object across re-renders with unchanged props (and exactly one new translator per real `locale`/`messages`/`functions`/`components`/`cache` change); `React.memo` consumers update once per locale switch; a `cache` switch at runtime (and through a nested provider that inherits it) is applied to existing memoized consumers (`FROM-A` → `FROM-B`); an `Activity` tree hidden while the cache changes uses the new cache on reveal; two providers sharing one cache keep locales apart; `cache={null}`, `maxSize: 0/1`, 200 mounts and 1000 alternating SSR renders produce correct output (1000 renders grew the heap by ~0.6 MB with only two distinct outputs); both `renderToPipeableStream` requests in flight with different locales produced correct, non-interleaved markup; hydration with the server-created and client-created caches matched with no warnings; `StrictMode` double rendering calls `cache.get` twice and `cache.set` once (one formatter), with no duplicate warnings or state resets; a translator captured in a closure/event handler keeps formatting with the messages/locale it was created with after a switch (plain closure semantics, not documented as otherwise); module-level state in `enrich.ts`/`rich.ts`/`server.ts` is limited to the per-`defineTranslate` `translates` map, and core's function-context cache is a `WeakMap` keyed by the per-translator context (no per-render/per-request retention observed).

### BUGS-react.md — Round 5 — error handling and edge cases — 2026-11-25

- `packages/react/src/react.tsx:65-68` — a nested `<TranslateProvider>` shallow-merges by spreading the catalog (`{ ...parentMessages, ...messages }`), which enumerates it. A catalog that works at the root position only when a single id is looked up (getter-backed lazy bundles, or a `Proxy` that exposes per-key `getOwnPropertyDescriptor`/`get` but refuses `ownKeys`) makes the *parent provider render* throw a raw `Error` for an id the subtree never uses, and every getter in the catalog is invoked on each merge. Measured: with `messages = { good: 'Good', get bad() { throw new Error('message bundle for "bad" failed') } }`, the root provider renders `<b>Good</b>` with zero getter calls; the same catalog on a nested provider throws `Error: message bundle for "bad" failed` (getter calls `["bad"]`) before rendering anything. And with `ownKeys` throwing, root renders `<b>Good</b>`, nested throws `Error: catalog does not support enumeration`. Whether getter/Proxy-backed catalogs are supported at all is undocumented, so not filed — but the same catalog behaving differently at root vs nested (whole-render crash vs per-id render) is worth a documented constraint.
- `packages/core/src/runtime.ts:38-43` (`resolveMessage` → `Object.hasOwn`) — a `Proxy` catalog that implements the common lazy pattern (`has` + `get` only, no `getOwnPropertyDescriptor`) is silently invisible: `'greet' in proxy` is `true` and `proxy.greet` returns the message, but `Object.hasOwn(proxy, 'greet')` is `false`, so every id renders as its raw id through both `t()` and `t.rich()` with no error. Measured: `t('greet') === 'greet'`, `t.rich('greet') === 'greet'`. This is the same lookup as `BUG-core-10` and may be deliberate (own-property lookup avoids prototype leakage), and a lazy `Proxy` that also implements `getOwnPropertyDescriptor` works, so I did not file it against the react package.
- `.digest` / Next.js RSC redaction — `KanjouReactError` has no `digest`, and a missing-locale error serialized across the RSC boundary would normally lose its message in production. I checked Next 16.3.5 (the example's pin) instead of building an app: `examples/next/node_modules/next/dist/server/app-render/create-error-handler.js:102` and `:160` assign `err.digest = createDigestWithErrorCode(err, hash(err.message + …))` to any render-phase error that lacks one, and log the original error; so Next does not leave `KanjouReactError` digest-less. Not a bug, and no Next build was run (it would write into the repo).
- `packages/react/src/errors.ts:8-17` — `KanjouReactError` has no `toJSON`, so `JSON.stringify(error)` yields `{"name":"KanjouReactError","locale":"fr","availableLocales":["en"]}` and drops `message` and `cause` (both non-enumerable). Native `Error` behaves the same way and apps serialise errors with `message`/`stack` explicitly, so this is noted rather than filed. Everything else in the contract held: `name === 'KanjouReactError'`, `instanceof KanjouReactError`/`Error`/`KanjouError` true inside one dependency graph, `cause` preserved when passed, a usable `stack` starting at `KanjouReactError: …`, and the same class identity through `@kanjou/react` and `@kanjou/react/server` (both share the `errors-*.mjs` chunk). No `messageId` field exists on `KanjouReactError` (only on core's `KanjouFormatError`); formatting failures reached through `t.rich()` are `KanjouFormatError`s with `messageId`/`locale`/`cause`, so I did not treat the missing field as a bug.
- `packages/react/src/rich.ts:34-40` — a `components` map backed by a throwing `Proxy`/getter is not guarded: a `getOwnPropertyDescriptor` trap that throws escapes `findComponent` as a raw `Error` with no `messageId`/`locale` (measured through an error boundary, which caught `Error: components gopd`), and a `Proxy`/`Map`/class instance whose entries live on the prototype or behind `get` is silently ignored (renders the text without the tag). `Components` is typed as a plain record of own properties, so this is the same class of gap as BUG-react-9/13 but on a different input; not filed to avoid duplicating the "user-supplied lookup fails raw" theme.
- `packages/react/src/react.tsx:66` — a `messages` object that is a `Map`, an array, or a class instance (all type violations for `Readonly<Record<string, Message>>`) is silently accepted, and every id renders as the raw id (`Map`/class instance) or is resolvable only by numeric index (array). Verified; not filed because the declared type excludes these shapes and the fallback is the documented missing-id behaviour.
- SSR/hydration and boundary checks that produced no package-level bug: `renderToPipeableStream` on a subtree that throws `KanjouReactError` calls `onError` and `onShellError` with the original error and does not crash the process (shell output empty); the same throw inside a `Suspense` boundary after the shell emits React's recovery template containing `data-msg="Switched to client rendering because the server rendering errored: …"` and the full stack in `data-stck` (dev), with no `data-dgst` (Next adds it); `renderToString` throws the original `KanjouReactError` synchronously. With a server/client message that differs (`name: 'Ada'` → `'Bob'`), React logs exactly `Error: Hydration failed because the server rendered text didn't match the client. As a result this tree will be regenerated on the client. …` and the post-hydration DOM contains the client text (`Hello Bob! World`), i.e. normal recoverable hydration. Error-boundary matrix: `useTranslate()` outside a provider → `KanjouReactError: useTranslate() must be used inside a <TranslateProvider>.`; missing id → the id from both paths (no throw); unknown rich tag → `Fragment` fallback (text only); a `components` entry throwing synchronously, an async component and a rejected `React.lazy` loader → the boundary catches the original raw `Error` (`component exploded`, React's "An unknown Component is an async Client Component…", `lazy loader exploded`) with no Kanjou metadata; a custom function that throws → `KanjouFormatError` with `messageId`/`locale` and `cause` (`fn exploded`) in both paths; a `messages` Proxy whose `has`/`ownKeys` throw is unaffected (`Object.hasOwn` uses `getOwnPropertyDescriptor`); `t.rich()` returning `null`/`''` in child position renders nothing (or the text) without throwing.
- Id/boundary inputs that produced **no** bug: ids `''`, `'__proto__'`, `'constructor'`, `'toString'`, `'héllo.世界.🎉'`, a lone surrogate and 10,000 `x`s all fall back to the id consistently in `t()` and `t.rich()`; a JSON-parsed catalog with own `__proto__`/`constructor`/`''` keys resolves all three through both paths; `values` with a null prototype (`Object.create(null)`) formats correctly, a getter-backed `values` works, and a throwing `values` Proxy is wrapped identically in both paths (`KanjouFormatError`, `messageId: 'greet'`, `locale: 'en'`, `cause: values trap`); `cache={null}` behaviour is the round-4 note. A 300-case fuzz of compiled markup messages (`{#b}`/`{#i}`/`{#span}`/unregistered `{#zzz}`, nested to depth 5, plus standalone tags) over 300 generated sources produced 0 text mismatches between `t()` and `t.rich()` text content and 0 crashes, so the rich/text divergence above is specific to invalid catalog entries rather than to the parts walker.
- `@kanjou/react/server` in a client bundle — `server.ts` has no `'use client'`/`server-only` marker, so importing `defineTranslate` from a client module or a plain browser bundle neither throws at import time nor on use; it simply bundles every catalogue passed to it into the client. Verified by importing `dist/server.mjs` and calling `defineTranslate` in a DOM-less and a jsdom environment. This is a missing guardrail rather than incorrect behaviour, and the docs only show `/server` in Server Components, so not filed.

### BUGS-react.md — Round 6 — locales / i18n / unicode — 2026-11-25

- `packages/core/src/runtime.ts:38-43` (`resolveMessage` → `Object.hasOwn`) — message ids are also matched byte-exactly, so an NFD id never resolves against an NFC catalog entry and silently renders the id. Verified through the React wrapper: `t('cafe\u0301')` with `messages: { 'caf\u00e9': 'Coffee' }` returns the NFD string `'cafe\u0301'` (which looks like the id) and `t.rich()` renders it as text; NFC lookup returns `'Coffee'`. This is the same Unicode-canonical-equivalence theme as BUG-react-16 but the location is core, both `t()` and `t.rich()` are affected, and message ids are not MF2 names (the parser normalisation does not apply to the catalog keys), so it is noted rather than filed against `@kanjou/react`. `rtSelect` already normalises string selector operands (`packages/core/src/runtime.ts:285-288`), which makes the id path the inconsistent one.
- Direction/language at the document level — neither `TranslateProvider` nor `useTranslate()` exposes a `dir`, and the package never sets `<html lang>`/`dir`; the repo's Next example hardcodes `<html lang="en">` (`examples/next/app/layout.tsx:9`) even when the cookie selects `uk`, and no example/doc mentions RTL. This is a documentation/integration gap rather than a runtime defect in the package (there is no DOM root to own), so it is not filed; BUG-react-17 covers the in-message direction metadata that is concretely dropped.
- Lone-surrogate text in a catalogue entry — `t()` returns the exact string (`"msg:lone\ud800"`), while `renderToStaticMarkup` serialises it as `msg:lone�` (U+FFFD); this is invalid Unicode input and React/HTML serialiser behaviour, not a Kanjou transformation, so not filed. Astral/ZWJ/emoji/RTL/`__proto__` ids and `a\u0000b` ids resolve correctly through both `t()` and `t.rich()`.
- Checked and behaving correctly (no bug found): locale switching in jsdom (root and nested providers, `en` → `de` → `ar-EG` → `en` → `he` → `de`) kept `t.locale`, translated text, `t.number` and `t.date` consistent at every step; nested providers with an overridden locale produced the already-filed BUG-react-7 mixing, nothing new; bidi controls (U+200E/U+200F/U+061C/U+2066–U+2069/U+202A–U+202E/U+200B/U+FEFF/U+2060) survived `t()`, `t.rich()`, `renderToString` and `renderToStaticMarkup` code-point-for-code-point; registered markup `dir=rtl` reaches the DOM (the MF2 `u:dir` option is dropped by the compiler, already noted in `BUGS-mf2-conformance.md`); `ar-EG`/`ja-JP`/`th-TH`/`hi-IN` numbers and dates matched core, provider and `defineTranslate` exactly; plural/select for `ar`/`ru`/`pl`/`cy` at 0/1/2/5/21 matched across all three paths; hydration with server `ar-EG` vs client `he`/`en` produced React's normal text-mismatch error and client recovery, while same-locale RTL/bidi rendering hydrated with no warning; six parallel `renderToPipeableStream` renders (`en`, `ar-EG`, `he`, `ru`, `ja-JP`, `th-TH`) produced non-interleaved output with no locale bleed, and NFD string-selector values matched their NFC keys.

### BUGS-react.md — Round 7 — types and public API contracts — 2026-11-25

- `packages/react/package.json:15-28` — with `moduleResolution: "node10"` (TS 5.9.3, still the mode used by older `module: "commonjs"` projects) neither entry resolves: `TS2307: Cannot find module '@kanjou/react' or its corresponding type declarations. There are types at '…/dist/index.d.mts', but this result could not be resolved under your current 'moduleResolution' setting.` The cause is the same as the existing note about `require()` failing: the package has `exports` only, with no `main`/`types`/`module` fallback fields. Likely intentional ESM-only policy (both workspace packages and the docs assume modern resolution), so not filed; TS 7 removed `node10` entirely (TS5108), so this only affects consumers on TS ≤ 5.x. `bundler`, `node16` and `nodenext` all resolve both subpaths.
- `packages/react/dist/enrich-D9Fl7EmT.d.mts:11` (via `packages/react/src/errors.ts:12`) — the public declaration uses `ErrorOptions`, so with `skipLibCheck: false` and `lib: ["ES2021", "DOM"]` a consumer gets `error TS2304: Cannot find name 'ErrorOptions'` from `@kanjou/react`'s own `.d.mts` (plus `Intl.ListFormatOptions` from core's `.d.mts`); `lib: ES2022` is clean. The package documents `skipLibCheck: true` for `@kanjou/plugin` users but never states the ES2022 lib requirement, and `ErrorOptions` could be spelled `{ cause?: unknown }` to avoid it. Not filed because ES2022 is the norm for React 19/Node 20 targets and the documented `skipLibCheck: true` masks it.
- `packages/react/src/server.ts:20-22` — `defineTranslate` derives no type information from `config.resources`: with `Register['locale'] = 'en' | 'uk'` and `resources: { en }`, `tr('uk')` typechecks and throws `KanjouReactError: No resources defined for locale "uk". Available locales: en.` at runtime (measured). Typing `resources` as a complete `Record<Locale, …>` would break partial/lazy resource sets, so this is arguably deliberate; the runtime diagnosis is structured and correct.
- `packages/react/src/react.tsx:29-36,65-68` — provider catalogs do not narrow ids for consumers: `messages` is a plain `Readonly<Record<string, Message>>`, so a nested provider can add a catalog and `t('childOnly')` still typechecks in any component; Register is global by design (`docs`/`skills` generate one message union for the app), and using an id outside the subtree that defines it renders the raw id at runtime (documented missing-id fallback). Not filed; making the provider generic would be an additional layer on top of the global Register contract.
- `packages/react/src/server.ts:11-14` — `@kanjou/react/server` does not re-export core's types (or `Register`), so a program that imports only `/server` cannot augment types through `@kanjou/react`: `declare module '@kanjou/react'` fails with `TS2664: Invalid module name in augmentation, module '@kanjou/react' cannot be found.` unless `@kanjou/react` is otherwise imported in the program. The generated `locales.kanjou.d.ts` imports `DefaultMessageValue` from `@kanjou/react`, which hides this in normal setups, so not filed; re-exporting the core types from `/server` (mirroring `src/index.ts:6`) would remove the trap for server-only projects.
- Checked and behaving correctly (no bug found): every name exported by `src/index.ts` (`KanjouReactError`, `TranslateContext`, `TranslateProvider`, `useTranslate`, `enrich`, `formatRich`, `Components`, `FormatRich`, `FormatRichOptions`, `ReactTranslate`, `TranslateProviderProps`, `KanjouReactErrorDetails`) and by `src/server.ts` (`defineTranslate`, `ReactDefineTranslateConfig`, `KanjouReactError`, `KanjouReactErrorDetails`) resolves from the built package, and the core types reachable through `export type *` (`Locale`, `Message`, `MessageId`, `Messages`, `Functions`, `Register`, `MessagePart`, `MessageValues`, `InferPartsType`, `MessageFunction`, `Translate`, `TranslateParts`, `KanjouError`) all import as types. `defineTranslate` is not exported from the client entry (`TS2305`) and `TranslateProvider` is not exported from `/server` (`TS2305`), so the boundary is clean; `dist/index.mjs` starts with `"use client"` and `dist/server.mjs` contains no client directive; `sideEffects: false`, `files`, peer `react@^19.3.0` and the installed `react`/`react-dom`/`@types/react@19.3.0` are consistent. `Register` augmentation through `@kanjou/react` narrows `MessageId`, `Locale`, `MessageValues` (wrong value types and missing keys rejected), custom function inputs (`MessageFunction` Input generic) and `InferPartsType`/`t.parts` parts types (including a distinct `PartsType`), identically in TS 7.0.2 and TS 5.9.3; invalid ids are rejected by `t`, `t.rich`, `t.parts` and `defineTranslate`; provider props reject unknown properties and `cache={null}`; `MessageValues`-typed calls reject wrong value types and excess properties for messages that do declare values; `t.number` correctly accepts TS 7's `StringNumericLiteral` strings (`intl.NumberFormat.format` widened in ES2025) and rejects other strings. Declarations are in sync with `src` (same `FormatRich`, `TranslateProviderProps`, `Components`, `formatRich`, `enrich`, `KanjouReactError`, `defineTranslate` signatures) with no `any` outside the documented `unsafe`/`parts.unsafe` escape hatches and no private type leaking into a public signature. The README quick-start `main.tsx`/`app.tsx` and the `runtime-api.md` client snippet compile verbatim (with a stubbed `virtual:kanjou/en`), the server snippet compiles with its `{ ... }` placeholders filled in, and both checkout examples typecheck. Not testable here: an actual `pnpm pack`/publish (rules forbid running the build, so the catalog-rewritten manifest and tarball contents were only inspected statically) and `moduleResolution: node10` under TS 7, which no longer supports the mode.

### BUGS-react.md — Round 8 — performance and memory — 2026-11-25

- `packages/react/src/rich.ts:85` — each text part becomes its own React child instead of being merged into one string, so a 5-child rich message costs about twice the fibers/heap of `t()`. Measured on a 10 000-consumer tree (jsdom, `--expose-gc`, post-GC retained): `t()` 38.7 MB vs `t.rich()` 84.5 MB (+4.6 KB per consumer), and SSR of a 50 000-tag rich message is 169.9 ms / 42.0 MB transient vs 84.5 ms / 14.7 MB for the equivalent hand-built element tree (identical HTML). This is the same root cause and location as the Round 2 `Unconfirmed` note about `<!-- -->` separators (adjacent text emitted as separate children); the memory/hydration cost is new information, but it is not re-filed as a bug because the emitted HTML is correct and the split is what makes React's text hydration work.
- `packages/react/src/rich.ts:42-90` — the rich walker itself is linear and cheap relative to React: `t.rich()` takes 0.078 / 2.10 / 15.7 / 146.5 ms per call for 40 / 4 000 / 40 000 / 400 000 parts (0.37–0.40 µs/part), nesting depth 100→3 000 scales linearly (0.51→3.44 ms, 0.57–0.75 µs/part), flat 50 000 tags = 73.2 ms, and mismatched-close nesting is linear too (2 000 levels/6 000 parts = 2.3 ms). It is 14–82× slower per part than `t()` (which only concatenates strings) but only 1.2× a hand-built `createElement` tree of the same shape (7.60 vs 6.25 ms for 5 000 tags), so there is no pathological constant factor in `formatRich`/`consume` beyond React element creation. A frozen shared `parts` array survives 50 000 `t.rich()` calls unmutated with no heap growth (−0.71 MB), i.e. parts/strings are not copied or cached per render.
- `packages/react/src/react.tsx:91-103` — the default formatter cache is the process-wide `getSharedTranslateCache()` (already BUG-react-10), but its memory is not a growth problem: 418 distinct `Intl.DateTimeFormat` instances (all IANA time zones) retain 0.18 MB, and filling all seven sub-caches to their 500-entry cap retains 4.32 MB total; repeating the same locale × options set adds ~0. Not filed; a shared cache is bounded and cheap, the correctness issue is the time zone (BUG-react-10).
- `packages/react/src/react.tsx:65-68` — the merge also re-copies when the nested `messages` prop is a *new but equal* object every render (the documented `messages` prop is required, so an inline `{}` on a feature-scoped provider is the natural shape). Measured with 10 nested providers over a 100k catalog: an unrelated parent re-render that recreates the `{}` prop takes 541 ms / +203 MB heap vs 1.9 ms when the catalog object is stable. Same root cause as BUG-react-21 (and the inline-`cache` note in Round 4), so not filed separately.
- No leak or unbounded growth found: 10 000 mount/unmount cycles of a plain provider tree plateau at 41.2–41.3 MB (final delta 1.84 MB warm-up, 0/10 catalogs still reachable through `WeakRef` after unmount), 10 000 cycles of a 3-level provider stack with `t.rich()` plateau at 41.2→41.4 MB, 10 000 locale switches (100 consumers each) grow 0 MB in 7.4 s, 10 000 `defineTranslate({resources})` calls add 0.04 MB, and 1 000 `renderToString` requests keep the heap at 7.14→7.22 MB with the shared cache flat. Render behaviour is also clean: 1 000/10 000 consumers each re-render exactly once per locale or catalog change and zero times for identical props; a `React.memo` non-consumer sibling renders 0 times on a locale switch; `startTransition` and `useDeferredValue` produce one render per consumer; StrictMode double-renders at mount (React's contract). Hydration of 5 000 consumers is cheaper than a client mount (78.3 ms / 8.71 MB vs 102.5 ms / 29.08 MB in jsdom), and a 10k-key / 100k-key catalog at the root mounts in 0.8 ms / 1–9 ms because the root does not copy (only nested providers do — BUG-react-21).
- Not testable here: a real browser engine (everything ran on Node 26.5.0 + jsdom 30.0.1), React's production profiler/`react-dom` scheduling under a real event loop (jsdom `act()` was used for mount timing), and truly concurrent SSR (requests were serial; `renderToPipeableStream` concurrency was covered only for correctness in earlier rounds). The `NODE_ENV=production` spot check for BUG-react-21 matched the development numbers.

## plugin (5 sections)

### BUGS-plugin.md — Round 4 — cache and state — 2026-11-25

- `packages/generator/src/generator.ts:255-303` + `packages/generator/src/generator.ts:325-385` — the generated `Register['messages']` for the base locale merges the flat file **and** every namespace of the base locale (`loadBaseLocaleData`), but the runtime `virtual:kanjou/<baseLocale>` module compiled by `virtualLocale` contains only the flat file's messages (`virtual:kanjou/<locale>/<ns>` is a separate module), and there is no documented runtime API to merge them. A project with `locales/en.ts` + `locales/en/common.ts` therefore type-checks `t('save')` (key from the namespace) while `createTranslate({ locale: 'en', messages: await import('virtual:kanjou/en') })` has no such message; `virtual:kanjou/locales`' `en()` has the same gap. I verified the type/runtime disagreement by reading the emitted dts and module source (both printed above), but whether the intended contract is "users spread namespaces manually" or "the flat virtual module should include them" is not documented anywhere I could find, so I did not count it as a confirmed bug.
- `packages/plugin/src/index.ts:184-193` — `load` strips everything after the first `?` when the exact name is not found, which means a project with locales `en` and `en?v=1` (file `en?v=1.ts`) resolves `virtual:kanjou/en?v=1` to the exact locale, while a project with only `en` resolves it to `en`; the emitted map's dynamic import then depends on which file names happen to exist. Verified only with exotic file names; overlaps BUG-plugin-6/BUG-plugin-11 and is arguably intended query normalization.
- **Webpack watch/incremental invalidation and loader error paths** — `packages/plugin/src/index.ts:220-258`, `306-311`. Could not be exercised through real webpack because every `virtual:kanjou/*` request fails before load (BUG-plugin-1): webpack treats the id as a URI scheme and never reaches unplugin's resolver/loader. Reading unplugin 1.16.1's webpack adapter suggests two further problems once resolution is fixed: (a) `watchChange` calls `invalidateViteModules`, which is a no-op without a Vite server, so a structural change (new locale file) would not invalidate the `locales`/`namespaces` virtual modules in webpack watch mode; (b) in the webpack load loader `this.error()` from unplugin's context only calls `loader.emitError` and returns `undefined`, and the loader treats an `undefined` plugin result as "pass through the empty virtual-module file", while a thrown `KanjouPluginError` (the `fn/*` path) rejects the loader's async promise without ever calling the `this.async()` callback. Both need a real webpack run once BUG-plugin-1 is fixed.
- **Windows-only path/id behavior** — `packages/plugin/src/index.ts:36-50,65-72`. `isInsideDir`/`extractLocaleFromRelative` handle `\\`, but this was only exercised through the unit test's monkeypatched `path.win32` functions; I could not run a Windows Vite/Rolldown process to check drive-letter casing (`realpathSync` casing vs config path), UNC paths, or ids containing backslashes.
- **`skipLibCheck: false` consumers** — `packages/plugin/dist/index.d.mts` re-exports unplugin types; with `skipLibCheck: false` tsc reports `Cannot find module '@farmfe/core' / 'webpack' / 'rollup' / '@rspack/core' / 'rolldown/dist/types/plugin'` from `unplugin/dist/index.d.mts`. This comes from unplugin's own d.ts (its optional peer types), not from this package's declarations, and the docs already tell users to enable `skipLibCheck`; listing it for completeness rather than as a confirmed plugin bug.
- **Wildcard client type accepts namespace-only locales** — `packages/plugin/client.d.ts:1-4`. `declare module 'virtual:kanjou/*'` types `import uk from 'virtual:kanjou/uk'` as `Record<string, Message>` even when `uk` exists only as a namespace directory (so the runtime `load` fails with `file for locale "uk" not found.`). This is the same class of mismatch as BUG-plugin-3 but arguably inherent to a single wildcard declaration (the generator would have to emit per-locale declarations to fix it), so I did not count it as a separate confirmed bug.
- **Concurrent `emitDts()` writes can lose an update** — `packages/plugin/src/index.ts:254-257` + `packages/generator/src/generator.ts:155-178`. Two watched files that both belong to the base locale (e.g. `locales/en.ts` + `locales/en/a.ts`) changing within the same watcher window run two `watchChange` handlers concurrently, each of which awaits `emitDts()`. `emitDts` reads the locale tree, formats it (measured `emitDts took 83ms/103ms` for a 1500-message catalog), then unconditionally `fs.writeFile`s the result; an older snapshot that finishes formatting later overwrites the newer one. I measured the ~100 ms window and instrumented overlapping calls, but 15 forced two-file write attempts (`/tmp/opencode/plugin/s20-dts-race.ts`, `s20b-dts-race.ts`) never produced a stale final dts (the watcher coalesced the events), so there is no repro and it is not filed as confirmed. The race is real by inspection: nothing serialises `emitDts` calls and the write is not conditional on the snapshot being current.
- **`virtualDeps` / module-graph retention for deleted locale ids** — `packages/plugin/src/index.ts:92,205-215`. 100 create → `load` → delete cycles of distinct locale names left 101 `\0virtual:kanjou/tmpN` nodes in the client module graph and the same number of `virtualDeps` entries (`/tmp/opencode/plugin/s17-cycles.ts`: `create/delete 100 locales: graph 2 -> 103`), and `collectAffectedVirtualIds` scans the whole map on every change. Not filed because Vite never removes file-less virtual modules from the graph on delete (it only does `onFileDelete` for file-backed ones) and the id space is bounded by locale names, so only pathological rename/churn loops would notice.
- **`viteServer` is never cleared after `server.close()`** — `packages/plugin/src/index.ts:94,267-276`. `configureServer` stores the dev server in the factory closure, and no hook (`closeBundle` is not implemented at all) clears it, so a plugin instance that outlives its server (a hoisted `plugins` array, a programmatic `createServer`/`close` loop) keeps the closed server, its environments' module graphs (holding every transformed module's code) and its watcher reachable. Retention reproduced with `WeakRef` + `--expose-gc` (`/tmp/opencode/plugin/r-retain2.ts`): after `close()`, `server`, `environments.client.moduleGraph` and `server.watcher` were still alive while the plugin object was referenced. Not filed because the identical control with **no kanjou plugin** (plain Vite 8.2.2) is also retained in this environment, so the plugin's own contribution could not be isolated and no user-visible leak could be demonstrated. No functional staleness follows from it: `configureServer` overwrites `viteServer` on the next server, and `invalidateViteModules` against a closed graph is a no-op.

### BUGS-plugin.md — Round 5 — error handling and edge cases — 2026-11-25

- `packages/generator/src/loader.ts:122-152` + `packages/plugin/src/index.ts:169-176` — a `localesDir` that does not exist (or a typo'd config key that silently falls back to the default `./src/assets/locales`) is treated as an empty catalog: `vite build` succeeds, no `locales.kanjou.d.ts` is emitted and no warning is printed; any import then fails with `file for locale "en" not found.` (BUG-plugin-22). Verified (`/tmp/opencode/plugin/r5l-cfg2.ts`, `typo-key`: `build OK | dts exists = false`; `config { "localDir": "./locales" }`); arguably intentional (ENOENT → empty scan) and partly covered by the "`baseLocale` not found" Unconfirmed entry in `BUGS-generator.md`, so it is not filed separately here.
- `packages/generator/src/loader.ts:122-152` + `packages/generator/src/generator.ts:286-302` — dotfiles with a supported extension are scanned as locales and leak into the type surface: `locales/.hidden.ts` produces a locale named `.hidden` in `Register['locale']` (`locale: ".hidden" | "en";` in the generated dts) and can be imported as `virtual:kanjou/.hidden`. Verified in `/tmp/opencode/plugin/r5f-edges.ts`; not obviously wrong (the file is a `.ts` file) and no user-facing breakage was demonstrated, so it is only noted.
- `packages/plugin/src/index.ts:169-176` — `vite build --watch` started on a project whose base locale is broken also never recovers after the fix (initial `ERROR`, then no events at all). Verified (`/tmp/opencode/plugin/r5p-bwatch.ts`, `broken-dts-on`/`broken-dts-off`: `events after fix: []`, bundle `<none>`); the mechanism is the ineffective directory watch already reported as BUG-plugin-2 together with BUG-plugin-20's missing per-file registration, so it is recorded as a symptom here rather than a separate bug.
- `packages/plugin/src/index.ts:184-193` — a locale/namespace file with an unsupported but natural extension (`locales/en.json`, `locales/en.yaml`) makes `virtual:kanjou/en` fail with `file for locale "en" not found.` even though the file is right there, and nothing lists the supported extensions or points at `localesDir`. Read from `LOCALE_EXTENSIONS`/the message construction; I did not run a separate fixture because the underlying error path/identity is BUG-plugin-22 and the extension set is documented in the setup reference.
- `packages/generator/src/generator.ts:337-375` — MF2 parse errors report a position inside the *message string* (`parse-error at 4`) but never the line/column inside the locale file (contrast: a TS syntax error arrives as `…/en.ts:3:8`). Verified in the overlay/build outputs above; mapping the offset back to the file would be an enhancement, not a correctness defect, so it is not filed.

**Extreme inputs checked, no bug found (coverage note):** a 100k-key catalog (`dts` on) builds in ~3.4 s and writes a 1.8 MB dts; a 1000-locale directory builds fine (no dts because the base locale `en` is absent — the documented base-locale rule); locales named `__proto__`/`constructor` are served correctly as `virtual:kanjou/__proto__`/`virtual:kanjou/constructor`; 10-level nested namespace directories are silently ignored (only one namespace level is documented); `localesDir` entries `.DS_Store`, `README.md` and `*.d.ts` are ignored; a namespace file exporting an array/number is only rejected when the namespace module is actually imported (lazy, as designed); duplicate base names (`en.ts` + `en.js`) fail with a clear `KanjouLoadError` naming both files; symlinked `kanjou.config.json` reloads correctly when its target is edited; EACCES on a config file gives a clean `KanjouConfigError`, EACCES on a locale file gives a `KanjouLoadError` whose cause carries the Node error (the directory-level ENOTDIR/EACCES case is BUG-generator-10).

### BUGS-plugin.md — Round 6 — locales / i18n / unicode — 2026-11-25

- `packages/generator/src/loader.ts:135-145` — two locale files whose names are canonically equivalent (`locales/café.ts` NFC **and** `locales/cafe\u0301.ts` NFD) are both accepted as distinct locales on a non-normalising filesystem, and the duplicate check (exact `Map<string, ParsedFile>`) cannot see the pair. Verified dts output: `locale: "café" | "café";` (two different code-point sequences) and `localeNamespaces: { café: "…"; café: "…" }`; the `locales` map likewise has two keys that print identically. On macOS/Windows the filesystem already merges them, so the same check would not fire there and there is no platform-independent repro; already noted as untested in `BUGS-generator.md`. Not filed because on Linux the two files really are distinct catalogs.
- Case-only differences are the same byte-exact class but platform-dependent: with only `locales/EN.ts` and the default `baseLocale: "en"`, Linux gives `dts generated = false`, `virtual:kanjou/en -> THREW file for locale "en" not found.` while `virtual:kanjou/locales` advertises `"EN"` (`/tmp/opencode/plugin/u15.ts`); on a case-insensitive filesystem `en` and `EN` are the same file, so exact matching is defensible. Not filed separately from BUG-plugin-24.
- `packages/generator/src/generator.ts:255-275` — a namespace file in the **base** locale whose name contains `\` (`locales/en/a\b.ts`, legal on POSIX) aborts `buildStart`: `emitDts()`→`loadBaseLocaleData()` loads it, jiti turns the path into `locales/en/a/b.ts`, and the raw `ENOENT` escapes `listen()` (`vite dev` never starts; stack through `Generator.loadBaseLocaleData … PluginContext.buildStart`). The jiti path bug itself is already recorded in `BUGS-generator.md`'s Unconfirmed/`BUGS-plugin-21`-style hook-abort; recorded here only because a *lazily loaded namespace* of the base locale can now prevent the dev server from starting.
- `packages/generator/src/generator.ts:458-475` — the `locales` loader map is a plain object literal, so a lookup of a locale that does not exist falls through to `Object.prototype`: `locales['toString']`, `locales['constructor']`, `locales['__proto__']` are not `undefined` but inherited members (a user-supplied locale tag like `navigator.language === 'constructor'` yields a non-loader). The declared type is `Record<Locale, …>` so typed callers must narrow first, which makes this arguable; not filed.
- `packages/generator/src/generator.ts:186-194` — re-verified with unicode names: `virtual:kanjou/locales` only lists flat files, while `Register['locale']` also includes namespace-only locales (`locales/日本語/挨拶.ts` alone → `locale: "日本語"` in the dts, no `日本語` entry in the map, and `virtual:kanjou/日本語` throws). This is the already-recorded Round 1 gap, not a new unicode issue.

**Round 6 coverage note (verified clean):** through real Vite 8.2.2 — `transformRequest`, real browser-style `/@id/__x00__virtual:kanjou/…` fetches, `ssrLoadModule`, `vite build` (lib builds executed end-to-end with `minify: false|'esbuild'|'terser'`; an app build with code splitting verified chunk emission/naming) — the following all served/compiled the correct messages: NFC and NFD spellings kept distinct; CJK (`中文`, `日本語`), Arabic RTL (`العربية`), emoji (`ja-🎌`, ZWJ family), spaces (`pt BR`), `@`, `+`, dotted names (`en.US`, `en.`, `en..`, `.en`), uppercase/mixed-case (`EN`, `mixed-Case`), `__proto__`, `constructor`, `toString`, `hasOwnProperty`; unicode/space namespace directories and namespace names (map, dev HTTP, `ssrLoadModule`, dts consistent); HMR edits of NFC/NFD/CJK/namespace files invalidate exactly the right virtual ids (no NFC↔NFD cross-invalidation, deletes included); `localesDir` containing spaces/unicode/RTL/emoji, and a symlinked `localesDir`, both serve and hot-reload; generated dts for locale names and message keys containing RTL marks, RLO, U+2028/U+2029, NEL, BOM, ZWJ/emoji, leading combining marks, NFD vs NFC keys passes `tsc` (exit 0) and `Register['locale']` values match the runtime ids that load; compiled modules with RTL/emoji/combining/NFC+NFD message keys and values execute with exact values (7/7 keys). There is no `locales` array in `kanjou.config.json` (only `baseLocale`/`localesDir`), so that part of the brief is not applicable; an empty locale name cannot be produced from a file name (`path.parse('.ts').ext === ''`, so `.ts` is ignored — `localesDir: ""` is BUG-generator-22). Not testable here: case-insensitive/normalising filesystems (macOS APFS/HFS+, Windows), which is exactly where the NFC/NFD pairs would collide, and webpack (all virtual ids are blocked by BUG-plugin-1).

### BUGS-plugin.md — Round 7 — types and public API contracts — 2026-11-25

- `packages/plugin/src/errors.ts:3` — `KanjouPluginErrorOptions extends ErrorOptions` makes the plugin's *own* `dist/index.d.mts:4` demand the ES2022 lib. Verified with the real 0.8.0 install: `lib: ["es2019","dom"]`, `moduleResolution: bundler`, `skipLibCheck: false` gives `node_modules/@kanjou/plugin/dist/index.d.mts(4,44): error TS2304: Cannot find name 'ErrorOptions'` (plus four identical errors in `@kanjou/generator/dist/index.d.mts`); `lib: ["es2022"]` is clean. Not filed: the generator's copy is already `BUG-generator-32`, and `BUGS-core.md`/`BUGS-react.md` deliberately left their identical `ErrorOptions` notes unconfirmed (ES2022 is the norm for Node 20/React 19, and the documented `skipLibCheck: true` masks it). A plugin-only fix (`{ cause?: unknown }` or `/// <reference lib="es2022.error" />`) would not fix the generator lines in the same program, so it is listed here rather than as a separate bug.
- `packages/plugin/src/index.ts:86` — the exported `kanjouPluginFactory` is typed `UnpluginFactory<ConfigInput | undefined, false>`, so TypeScript requires *two* arguments (`kanjouPluginFactory()` → `TS2554: Expected 2 arguments, but got 0`), although the factory reads only `options` (defaulted by `getConfig(inlineConfig = {})`) and ignores `meta` entirely; at runtime `kanjouPluginFactory()` returns the plugin-options object normally (`{name, enforce, buildStart, resolveId, load, watchChange, vite, webpack}`). Verified with tsc and Node against the real 0.8.0 install. Not filed: `kanjouPluginFactory` is an undocumented low-level export (docs only use the `kanjou`/`/vite`/`/webpack` forms), and `meta` is part of unplugin's factory contract, so the required-argument signature is defensible.
- `skills/kanjou/references/compilation-and-setup.md:52-53` — the reference table documents `virtual:kanjou/locales` as `Record<Locale, () => Promise<Messages>>` and `virtual:kanjou/namespaces` as `Record<Locale, Record<Namespace, () => Promise<Messages>>>`, but the shipped types key them by `FlatLocale` and `LocaleNamespaces` respectively. Verified with a real generated dts for `locales/en.ts`, `locales/ru.ts`, `locales/uk/common.ts` (`locale: "en" | "ru" | "uk"; flatLocales: "en" | "ru"; localeNamespaces: { uk: "common" }`): the documented shapes are type errors — `locales[l]` with `l: Locale` → `TS7053` (Property 'uk' does not exist…), `namespaces['ru']` → `TS7053` — while the shipped types match the runtime maps exactly. Docs-only mismatch (the declarations are correct), so it is not counted as a bug.
- `packages/plugin/package.json:16-35` — the plugin ships `/vite` and `/webpack` entries and its `hotUpdate` hook uses Vite's environment API (`this.environment.moduleGraph`, Vite 6.1+/8), but `vite` and `webpack` are not declared in `peerDependencies` (only `@kanjou/core`/`@kanjou/react` are, both optional). A Vite 4/5 or webpack-4 user therefore gets no version warning, and a webpack-only project's public d.ts still needs `vite` types (via unplugin's barrel) to typecheck with `skipLibCheck:false`. Verified that `npm i @kanjou/plugin@0.8.0` alone adds no vite/webpack peer and no warning; the runtime behaviour on Vite 5 was not exercised (BUG-1 blocks real webpack runs), and "no peer range because unplugin is framework-agnostic" is a defensible design choice, so this is not filed.
- `packages/plugin/package.json:8-34` — no `"sideEffects": false` (unlike `@kanjou/core`/`@kanjou/react`). The entries are pure (`createUnplugin` only builds an object), so the missing field is conservative rather than wrong; no user-visible effect found (config-bundler output size only), not filed.

**Round 7 coverage note (verified clean / not testable):** the published artifact was taken from the registry (`@kanjou/plugin@0.8.0`; its `dist` is byte-identical to the repo build) and installed with npm in `/tmp`, including all transitive deps.
- Entry-resolution matrix with TS 7.0.2 and TS 5.9.3: `@kanjou/plugin`, `/vite`, `/webpack`, `/client`, `/client/core` all resolve and typecheck under `moduleResolution: bundler`, `node16` (ESM consumer) and `nodenext`, with `skipLibCheck: true` and (for the two client entries) `skipLibCheck: false`. `moduleDetection: "force"`, `verbatimModuleSyntax`, `types: ["@kanjou/plugin/client"]`, triple-slash references, and a CJS-package `node16` consumer for the client references were also tried (a CJS consumer importing the code entries correctly gets `TS1479`, the package being ESM-only); on the modern modes only node10 failed (BUG-plugin-26).
- `skipLibCheck:false` with the documented dependency set: the only failures are the already-recorded `@farmfe/core`/`@rspack/core`/`webpack`/`rollup`/`rolldown` `TS2307`s coming from `unplugin/dist/index.d.mts` (Round 1 Unconfirmed, same location and root cause — not re-filed) plus the `ErrorOptions`/lib issue above. The client `.d.ts` files themselves are self-contained: `client` (react) and `client/core` both pass `skipLibCheck:false` with `lib: es2022`, in both npm-flat and pnpm-isolated layouts.
- Virtual-module contract: `Register` augmentation through `@kanjou/react` (default `dts.module`) and through `@kanjou/core` (`dts.module: '@kanjou/core'`, with `client/core`) narrows `Locale`, `FlatLocale`, `MessageId` and message value shapes identically; `virtual:kanjou/locales` keys match `flatLocales` (namespace-only locales excluded) and `virtual:kanjou/namespaces` keys/values match `localeNamespaces` (namespace-only locales included) — including the “no namespaces at all → `{}`” and “all namespace-only → `flatLocales: never`” cases. The wildcard-typing holes (`virtual:kanjou/fn/*`, `virtual:kanjou/functions`, unknown locales) are BUG-plugin-3 / the Round 1 Unconfirmed entry, not new.
- Vite 8.2.2 compatibility: `const p: import('vite').PluginOption = kanjou.vite()` and `const q: import('vite').Plugin = kanjou.vite()` compile without casts, `defineConfig({ plugins: [kanjou()] })` compiles, and the repo example (`examples/react-vite-plugin`, both `tsconfig.app.json` and `tsconfig.node.json`) and `examples/next` typecheck unchanged against the built plugin.
- Webpack 5.113.0 compatibility: `webpackPlugin()` is assignable to `import('webpack').WebpackPluginInstance` and to `Configuration['plugins'][number]`; the runtime value is `{ apply }` as declared, and the plugin object returned by `kanjou.vite()` carries the expected Vite hooks. `LoaderDefinitionFunction` is not part of this package's public API (no loader entry is exported or documented — the webpack integration is a plugin instance that injects unplugin's own loader), so that part of the brief is not applicable.
- Docs: the README Vite quick start was built end-to-end with the packed plugin (`vite build` → `✓ 19 modules transformed`, `generated/locales.kanjou.d.ts` emitted with `apples: { count: { __fn: "number" } }`) and compiles verbatim once `generated/` is in the tsconfig `include` (adding it is what the skills doc says; the README itself does not, which is the only README gap and matches how `BUGS-react.md` treated its quick start — not filed). The `vite.config.ts` snippet typechecks as written.
- Not testable here: `moduleResolution: node10` under TS 7 (removed: `TS5108`), any real webpack virtual-module/HMR behaviour (BUG-plugin-1), and Vite < 6 runtime behaviour for the missing `vite` peer range.

### BUGS-plugin.md — Round 8 — performance and memory — 2026-11-25

- **50 MB-class locale file** — `packages/generator/src/generator.ts:58-74` + `packages/plugin/src/index.ts:189`. A single locale with 100k / 300k messages (12.0 / 36.4 MB of TS source) compiles through `Generator.virtual('en')` in 2306 / 7307 ms, producing 14.3 / 43.3 MB of code and using 590 MB / 1.4 GB RSS (`/tmp/opencode/plugin/perf11.ts`). The curve is linear in input size (3× input → 3.2× time, 2.4× RSS), so this is a high but expected constant for parsing 100k-300k MF2 messages at once; a 50 MB file would need roughly 10 s and ~1.9 GB in the Vite process, not a cliff. Not filed as a bug (no superlinear behaviour, no incorrect result); worth a documented limit if 50 MB catalogs are meant to be supported.
- **Retention of deleted locale ids** — already recorded as Unconfirmed in Round 4 (`packages/plugin/src/index.ts:92,205-215`). Re-measured with `--expose-gc` (`/tmp/opencode/plugin/perf9.ts`): 200 create → `transformRequest` → delete cycles of distinct locale names grew the client module graph from 3 to 203 modules and heap from 28.5 to 31.1 MB (+2.6 MB, RSS +46 MB), with the count stable after settling; `virtualDeps` retains the same 200 ids. No handles leak. Not re-filed: the nodes are Vite module-graph entries for file-less virtual ids, Vite never evicts them on delete, and the plugin cannot remove them; the id space is still bounded by real locale names.
- **HMR edits are not a memory leak** — 300 edits of the same base locale (12-20 ms apart, GC every 50) left heap at 27.7 → 28.3 MB, graph at 3 modules and handles at 9 (`perf9.ts`). No per-edit retention.
- **Startup/restart cost** — `buildStart` ran exactly once per dev server (622 ms at 10k messages, all of it `emitDts`) and once per build; no double scan across environments was observed (`perf6.ts`). 20 `createServer()`/`listen()`/`transformRequest`/`close()` cycles in one process left heap at 27.9 → 29.9 MB (flat from cycle 10) and 2 active handles (`perf12.ts`); a control loop run in the same process also showed no upward trend, so there is no plugin-specific restart leak beyond the already-known Round 4 retention note. The per-cycle absolute heap is dominated by Vite's own module graph and was not separable further.
- **Aggregate `virtual:kanjou/locales` map** — at 10k locales the module is 957,797 bytes and its first (warm-server) transform 421 ms (`perf4.ts`); at 1k it is 93,797 bytes / 73 ms. The plugin's own share is 24 ms (generator) + 135 ms (`realpathSync`, BUG-plugin-30) + 5 ms (`readdir`, BUG-plugin-27); the rest is Vite's import analysis of 10k dynamic imports, which is inherent to the map's public shape. Not filed separately: the map is inherently O(N), and no superlinear Vite-side behaviour was observed.
- **HMR payload** — a value edit of a 10k-message locale produced a `full-reload` message of 93 bytes (`perf6.ts`): the whole locale is not sent over the WebSocket, the browser refetches `virtual:kanjou/en?t=…` and Vite's transform cache serves it warm (0.0 ms measured). No `?t=` churn or payload amplification found for flat locales. Namespace-heavy locales do amplify *module count* (BUG-plugin-13 evidence above), not payload bytes per module.
- **Minify/sourcemap interaction** — not measured beyond `minify: false`; the plugin only returns JS source text and writes the dts through `fs` at `buildStart`, so no plausible interaction exists (BUG-plugin-15 already covers the dts/outDir case). Webpack remains untestable (BUG-plugin-1).

## cli (8 sections)

### BUGS-cli.md — Round 1 — whole package: command wiring, arg parsing, commands, config, exit codes — 2026-11-25

- `packages/cli/src/commands/unused.ts:379` — config discovery is strictly
  `path.resolve('tsconfig.json')`/`cwd`; there is no upward search, so running `kanjou unused` from a
  package subdirectory of a workspace fails with "No tsconfig project found". This may be intended
  (the skill docs say "discovers `tsconfig.json` in the workspace", which is ambiguous), so it was not
  filed as a bug.
- `packages/cli/src/commands/unused.ts:442-520` — a translator exported as a default
  (`export default createTranslate(...)`) or reached through a namespace import of a *local* module
  (`import * as i18n from './i18n'; i18n.translator('key')`) is not recognized, so its keys are
  reported unused. Verified, but the docs only promise `useTranslate()`, `defineTranslate`,
  `t(...)`/`t.rich`/`t.parts` and `formatMessage*`, so whether this is a bug or a documented
  limitation could not be determined.
- `packages/cli/src/commands/compare.ts:34` — the message text
  `missing "<key>" from <locale that actually defines it>` is grammatically reversed (the key is
  missing from the *header* locale, present in the listed ones). It is cosmetic and only arguably a
  bug, so it was not filed.
- End-to-end verification of the `--ignore-full-catalog-union` path with a real generated
  `locales.kanjou.d.ts` (`MessageId` union via `Register`) was not possible in the fixture without
  wiring `@kanjou/plugin/client`; the option was exercised with an explicit literal union instead.

### BUGS-cli.md — Round 2 — parser / compiler / codegen — 2026-11-25

- `packages/cli/src/commands/unused.ts:557-566` — computed method access is not recognized:
  `t['rich']('a', …)` and `useTranslate()['rich']('a', …)` are ignored (with catalogue `a,b,c` both print
  `a`,`b`,`c`), because the `.rich/.unsafe/.parts` unwrapping loop only handles `PropertyAccessExpression`,
  not `ElementAccessExpression`. Verified and reproducible, but bracket-method access is unusual and the
  documented surface only promises `t.rich(...)`, so it was not filed as a bug.
- `packages/cli/src/commands/unused.ts:84-98, 578-592` — `isNamedOrNamespaceCall()` matches factory/namespace
  names without resolving the symbol. With `import * as k from '@kanjou/react'` and a local
  `function f(k: { useTranslate: () => (s: string) => string }) { return k.useTranslate()('a') }`, the key
  `a` is treated as used even though `k` is the parameter, not the imported namespace (verified: only `b`
  and `c` printed). Keeping a parameter name identical to an imported namespace is contrived, so this is
  left here rather than reported.
- `packages/cli/src/commands/unused.ts:100-110` — `isKanjouDeclaration()` classifies any declaration whose
  path contains `/packages/core/` or `/packages/react/` as a Kanjou declaration (a dev-only convenience for
  this monorepo). A user monorepo that has its own `packages/core`/`packages/react` with an unrelated
  `formatMessage`/`useTranslate` could therefore have dead keys silently marked used. I could not build a
  realistic failing case (the local helper's parameter names/positions rarely line up with the formatter
  signature), so this is unconfirmed.
- `packages/cli/src/commands/unused.ts:421-429` — a translator created in a *different* project/package
  than the one doing the call (project references, internal `@company/i18n` package, or an installed
  library) is not linked to its uses: translator identity is tracked per-program and only through
  `const x = <factory>()` declarations in the analyzed source. A usage in project B of a translator
  declared in project A is therefore reported unused. Verifying this needs a real composite build with
  emitted `.d.ts`, which was not available here; it is also arguably the same limitation as the round-1
  "default export / local namespace import" note.

### BUGS-cli.md — Round 3 — runtime semantics — 2026-11-25

- `packages/cli/src/cli.ts:1-9`, `src/commands/*` — stdout write failures other than EPIPE: `kanjou compile >/dev/full`
  crashes with an unhandled `ENOSPC` error event and a full Node stack trace (exit 1). Same root cause as
  BUG-cli-9 (no `process.stdout` error handler), so not filed separately. (Writing errors to a closed or
  full stderr is silently discarded and still exits 1, so stderr has no equivalent crash.)
- `packages/cli/src/commands/compile.ts:6-13` — SIGINT/SIGTERM during a multi-locale compile exits 130/143
  and leaves the already-written subset of modules behind. The symptom and the non-atomic write path are
  already covered by BUG-cli-6 / BUG-generator-13, so no separate entry. Signals are delivered promptly
  even during the fully synchronous `unused` analysis (exit 130 within milliseconds at every phase tested);
  no double-Ctrl-C or hang-after-finish behaviour was observed.
- `packages/generator/src/generator.ts:309-312` — output writes are not atomic (truncate + write, no temp
  file/rename). A concurrency probe (two CLI processes compiling different 20 MB catalogues into one
  `outDir`, 3 runs) always left one writer's complete file because each write is a single `write(2)`, so no
  interleaved/truncated output could be reproduced; a concurrent reader can still observe a file mid-write.
  Not filed as a bug without a reproducible corruption.
- `packages/generator/src/loader.ts:127,172` (symlinked locale entries) and
  `packages/generator/src/generator.ts:119-151` (`compile.outDir` nested in `localesDir`): both reproduced
  through the CLI (`compile` silently drops a symlinked `en.ts` and exits 0; a second `compile` fails with
  `Invalid locale file ".../generated/en.js": message "hello" must be a string, received function`, and
  `generate` emits a phantom `"generated"` locale), but they are already filed as BUG-generator-1 and
  BUG-generator-5 and are not duplicated here.
- `packages/cli/src/cli.ts:2` + `packages/cli/src/commands/*` — starting the CLI from a directory that was
  removed prints `ERROR ENOENT: process.cwd failed with error no such file or directory, ... uv_cwd` and
  exits 1. The libuv wording is ugly but the behaviour (non-zero, one line) is not wrong enough to file.
- Config runtime angle (module caching, a config importing a missing dependency, top-level await, getters
  that throw, double evaluation): not applicable. `getConfig()` reads only `kanjou.config.json` through
  `JSON.parse` (`packages/generator/src/config.ts:66-115`); there is no JS/TS config loader, and each
  command calls `getConfig()` exactly once (verified by reading the code and by running every command with
  the config absent/present).
- `TMPDIR`, `HOME`, `XDG_CONFIG_HOME`, `LANG`/`LC_ALL`, `TERM=dumb`, `NODE_ENV=production`, `CI`: verified
  to have no effect on results. `TMPDIR=/nonexistent` and an unwritable `TMPDIR` still complete (jiti
  disables its FS cache). `NO_COLOR=""` (empty) is treated as "disable" by consola although the NO_COLOR
  spec says an empty value should be ignored — dependency-level and cosmetic, not filed. `CONSOLA_LEVEL=0`
  also silences `unused`, but that is an explicit consola opt-out and behaves as documented.
- Resource probes that yielded no bug: 10k TypeScript source files → `unused` 1.75 s / 220 MB; 2100
  namespace files → `compile` 2.8 s / 336 MB with `ulimit -n 64`; 400 locale files with `ulimit -n 16`;
  a 300k-key catalogue → `unused` 1.45 s warm / ~1.4 GB RSS with 3.3 MB of output delivered completely to
  both a pipe and a PTY; a 50 MB single message → `compile` 1.4 s / ~500 MB; 1.23 MB output complete
  through a pipe, a deliberately slow consumer, and a PTY. No file-descriptor leak or EMFILE was hit.
- `packages/cli` has no test files and no `test` script at all (`pnpm --filter @kanjou/cli test` exits 0
  with no output; the root `pnpm -r --if-present test` therefore runs only `@kanjou/core`). All runtime
  behaviour above is untested by the package; this is a package-level gap rather than a runtime semantics
  bug, so it is noted here instead of being counted as a bug.

### BUGS-cli.md — Round 4 — cache and state — 2026-11-25

- `packages/cli/src/commands/unused.ts:380,413` — a hung `unused` leaves orphaned native TypeScript server
  processes behind when the CLI is killed. Every run of `unused` starts a
  `.../@typescript/typescript-linux-x64/lib/tsc --api --cwd <cwd>` child (normal runs and even
  SIGKILL/SIGTERM of a *responsive* run let it exit — verified: no child for the fixture after the CLI was
  killed on an 8,000-file project). But when the server itself never finishes (the circular-`extends` hang
  of BUG-cli-10), it never reads the closed pipe and survives: 7 such processes were still alive after
  ~70 minutes with `PPID 1`, 13–14 MB RSS each, `--cwd /tmp/opencode/cli/r2/fx/{x-self,x-cycle-root,
  ts-extends-self}` (directories already deleted), stdin/stdout still on sockets, stderr on a deleted file.
  This is a consequence of BUG-cli-10 (the fix there removes the trigger), so it is not filed separately;
  a `SIGTERM` handler in `findUnusedKeys` that calls `api.close()` would only help the signal case, not
  `SIGKILL`.
- `packages/cli/src/commands/unused.ts:380` — repeated in-process `findUnusedKeys()` calls leave transient
  `[tsc] <defunct>` children: 15 synchronous calls produced 15 zombies, but they are reaped as soon as the
  event loop turns (5 → 0 after a 500 ms timer; 0 after an async loop with 50 ms gaps). No daemon survives
  normal or error exits, so no lasting leak in a normal async process; only a fully synchronous loop over
  many projects could accumulate PIDs. Not filed.
- `packages/generator/src/generator.ts:309-323` — non-atomic single-file writes (`mkdir` + `writeFile`, no
  temp+rename) and concurrent runs: 8 rounds of two simultaneous `compile` processes over the same
  `outDir`/5,000-message catalogue always left complete, valid modules (`export default {k0:...}` and a
  balanced closing brace, 112,796 bytes). Killing `compile` mid-write was already covered by
  BUG-cli-6/BUG-generator-13 and the Round 3 unconfirmed notes; no new reproducible corruption was found.
- `packages/generator/src/generator.ts:314-323` vs `155-177` — `compile()` rewrites every output module on
  every run even when the bytes are identical (verified: mtimes of `generated/en.js`/`fr.js` changed on a
  second no-op compile), whereas `emitDts()` skips the write when the content is unchanged. This is a
  missed cache optimisation that retriggers mtime-based watchers/bundlers when `compile` is rerun, but
  `tsc` without `--incremental` also re-emits, so it is not clearly a bug and was not filed.
- Verified clean in this round (no bug): config is re-read per command and a `compile.outDir` change
  between two in-process `compile()` calls takes effect (old output is left in the old dir, which is
  expected); `findUnusedKeys`/`unused` are fresh across in-process calls after editing a source file,
  adding a new one, deleting one, and changing `tsconfig` `include`/`exclude` (new API + new program per
  call; new and deleted files are picked up, no stale source text); a changed locale message or a changed
  module imported by the locale is reflected on the next `compile()`; jiti's fs cache does **not** serve
  stale code (content hash); `compare` is deterministic (6 runs over locales created in non-alphabetical
  order produced byte-identical output, same md5, unaffected by `touch`); no `.tsbuildinfo`, `.kanjou*`,
  lock or temp files are created in the project (`incremental: true` + `tsBuildInfoFile` still writes
  nothing); no command modifies `package.json`/lockfiles; a failed compile leaves only the partial
  `generated/` modules already covered by BUG-cli-6 and no temp/lock files; `git status` of the repo stays
  clean after all commands (the jiti cache is outside the repo unless `TMPDIR` points into it — BUG-cli-21).

### BUGS-cli.md — Round 5 — error handling and edge cases — 2026-11-25

- `packages/cli/src/commands/unused.ts:379` + `packages/generator/src/loader.ts:77-81` — a locale module with a source *syntax error that breaks the translator call* makes `unused` silently lose that use and report the key as unused with exit 0: with catalogue `{a,b}` and `app.ts` containing `export const v = t("a)` (unterminated string), `kanjou unused` prints `a` and `b` while `tsc -p .` fails with `TS1005`. Verified and reproducible, but it is the same root cause as BUG-cli-16 (program diagnostics are never inspected), so it is not filed separately; it is the strongest argument for fixing 16.
- `packages/cli/src/commands/unused.ts:385-413` — an existing but **unreadable** `tsconfig.json` (`chmod 000`) is swallowed by `addProject`'s `catch { return }` and surfaces as `No TypeScript project loaded from "<path>"`, i.e. the wrong cause (the file exists); a `--tsconfig` directory whose entry cannot be stat'ed likewise becomes `No tsconfig project found`. Same location/root cause as BUG-cli-16, not re-filed.
- `packages/generator/src/config.ts:45-57` — unknown keys in `kanjou.config.json` are silently stripped (`"localeDir"`, `"compile":{"outdir":…}`, `"dts":{"outdir":…}` all use the defaults and exit 0). Verified via the CLI (`compile` happily writes to `./generated`), but already recorded as Unconfirmed in BUGS-generator.md:585, so not re-filed here. Same for the empty-string variants: `localesDir: ""` is treated as a missing directory (silent `compile`/`compare` success, identical to BUG-cli-7) and `compile.outDir: ""` / `dts.outDir: ""` write `en.js` / `locales.kanjou.d.ts` into the project root; `tsc` also treats `"outDir": ""` as cwd, so the behaviour is arguable rather than clearly wrong.
- `packages/generator/src/loader.ts:77-81` — a locale file containing invalid UTF-8 bytes in a message (`A\xffB`) compiles with exit 0 and the byte becomes U+FFFD in `generated/*.js` (`export default {a:"A\uFFFDB"}`). Verified; `tsc` performs the same lossy UTF-8 decode on the same file (exit 0), so this matches ecosystem behaviour and is not filed as a CLI defect (a warning would still be valuable).
- `packages/cli/src/commands/compile.ts:9` / `packages/generator/src/generator.ts:309-323` — output-write failures (`compile.outDir` is an existing file → `EEXIST: file already exists, mkdir 'kanjou.config.json'`; unwritable dir → `EACCES: permission denied, open 'ro/en.js'`; same for `dts.outDir`) are printed as raw Node errno strings with relative paths and no `KanjouError` wrapping. Exit code (1) and stream (stderr) are correct and the message names the path, so it was left here rather than filed (read-side variants are BUG-generator-10).
- `packages/cli/src/cli.ts:48-59` — repeated string options are not typed: `kanjou unused --tsconfig ./2024 --tsconfig .` reaches `path.resolve()` as an array and crashes with `The "paths[0]" argument must be of type string. Received an instance of Array` (exit 1, stderr, no file context). Same root cause as BUG-cli-4 (option registered without `{ type: [String] }`), so not re-filed; the array instance is just a second manifestation.
- `packages/cli/src/cli.ts:50` — an unknown *command* containing control characters / ANSI escapes is interpolated raw into `Unknown command: <args>` (no escaping), which is the same output-escaping root cause as BUG-cli-17; verified with `kanjou $'\e[31mred'` (ESC reaches the terminal), not re-filed.
- `packages/cli/src/commands/generate.ts:9` + `packages/generator/src/generator.ts:450-455` — invalid Prettier option values forwarded from `kanjou.config.json` surface dependency-internal errors (`Couldn't resolve parser "nonexistent-parser".`, `Cannot find module '/nope' imported from …/prettier/index.mjs`) without naming `kanjou.config.json`; already recorded as Unconfirmed in BUGS-generator.md:586, so not re-filed.
- `packages/cli/src/commands/compare.ts:40-43` — `compare` loads but does not parse/validate messages, so a project where `compile` fails with `Invalid message …` (invalid MF2 syntax) makes `compare` succeed with exit 0 (and no output). This is consistent with `compare`'s key-only purpose and not treated as a bug, but it means the two commands disagree about whether a catalogue is valid.
- Verified clean in this round (no bug): every failure path writes to stderr and never to stdout, and both streams are empty for success-reporting commands with nothing to report; exit code is 1 for config parse/type errors, unreadable config, locale load/parse errors, invalid MF2 messages, missing base locale, unknown command/option, missing required option values and positional args (when placed before `--`; see BUG-cli-25), and 0 otherwise; errors are printed exactly once (no duplicate command+cac output); no ANSI escapes appear on piped stdout/stderr without `FORCE_COLOR`; empty `localesDir`, a single locale, zero keys, `{}` locale files, `.DS_Store`/`README.md`/`dir.ts` entries, hidden `.hidden.ts` locale files, unreadable locale files (clean `Failed to load locale file "…": EACCES…`), locale names with dots/uppercase/spaces/`#`/unicode, duplicate `en.ts`+`en.js`/`en.mts` (clean duplicate-name error), a missing base locale for `compile` (compiles the others, exit 0, base not needed), BOM in config/locale files, CRLF locale files, JSONC comments and duplicate keys in config, `{}`/`$schema` configs, and 100 000-character/unicode/control-character keys (control chars are BUG-cli-17) all behave sanely. Case-folding/NFC-vs-NFD filename collisions could not be exercised on Linux (same limitation as BUGS-generator.md's unconfirmed note).

### BUGS-cli.md — Round 6 — locales / i18n / unicode — 2026-11-25

- `packages/generator/src/loader.ts:127-131` — a locale file whose name is not valid UTF-8 (legal POSIX
  bytes, e.g. `bad\xffname.ts`) is returned by `fs.readdir` with a lossy U+FFFD replacement, so the name
  can never be opened again: `kanjou compile` exits 1 with
  `Failed to load locale file ".../bad<U+FFFD>name.ts": Cannot find module ...` followed by a jiti
  `Require stack`. Reproduced (`src/assets/locales/bad\xffname.ts` on disk); the reported path does not
  exist, which makes it impossible to locate the offender. Not filed: this is an encoding issue rather than
  Unicode normalization, Node cannot round-trip such names through JS strings without Buffer paths, and the
  input is pathological (cf. the `back\slash.ts` note in BUGS-generator.md:584). Possible fix: read entries
  with `{ encoding: 'buffer' }` and skip/report undecodable names explicitly.
- Case folding (Round 5 follow-up): `en.ts`, `EN.ts` and `En.ts` in one directory are accepted as three
  distinct locales — `compile` writes `generated/EN.js`, `generated/En.js`, `generated/en.js` (exit 0),
  `generate` emits `locale: "EN" | "En" | "en"`, and `compare` is silent when their keys match. Likewise
  `baseLocale: "EN"` does not match `en.ts` (`Base locale "EN" not found`). In an ordinary project whose
  `tsconfig.json` has `"include": ["src/**/*"]`, `tsc -p .` rejects the layout with
  `error TS1149: File name '…/en.ts' differs from already included file name '…/EN.ts' only in casing`,
  while `kanjou compile`/`generate` exit 0 and `kanjou unused` still works. Not filed: no file is dropped by
  kanjou and no documented contract promises case-insensitive locale tags (BCP 47 case-insensitivity is not
  mentioned in the skill docs), so exact-name identity is consistent with the rest of the tool; the TS1149
  error comes from the user's own `include` pattern, not from kanjou. On a case-insensitive file system only
  one of the three files can exist (not testable here; already noted as untestable in
  BUGS-generator.md:815).
- `packages/cli/src/commands/compare.ts:5,33` and `packages/cli/src/commands/unused.ts:749` — ordering is
  UTF-16 code-unit order (`compareStrings`), not locale-aware collation: uppercase sorts before lowercase,
  a decomposed `e◌́` key sorts under `e`, and astral emoji sort after all BMP characters. Not documented
  either way; deterministic and not wrong per any stated contract, so not filed.
- `packages/generator/src/generator.ts:415-425` + Prettier — message keys that are valid non-ASCII
  identifiers are emitted *unquoted* in `locales.kanjou.d.ts` (`こんにちは:`, `مرحبا:`, `Ω:`, `é:` and even
  the decomposed `e◌́:`), because the generator's ASCII-only `SIMPLE_IDENT_RE` quotes them but Prettier then
  unquotes valid Unicode identifiers. `tsc --noEmit` accepts the generated file and every key round-trips
  through the type (verified with NFC/NFD/emoji/ZWJ/RTL/`U+2028`/lone-surrogate keys), so it is not a bug —
  but the two visually identical keys `e\u0301:` and `é:` are indistinguishable in the generated file.
- Verified clean in this round (no bug): locale/namespace names that are emoji (`🎉.ts`), CJK (`日本語.ts`,
  `中文/common.ts`), RTL (`العربية.ts`), spaces/`@`/`+`/uppercase still compile, and their generated modules
  import (`generated/🎉.js`, `generated/العربية.js`, `generated/中文/common.js` load with the right default
  export); `locales.kanjou.d.ts` for those locales type-checks with `tsc --noEmit` (union
  `"en" | "العربية" | "中文" | "日本語" | "🎉"`, namespace map `{ 中文: "common" }`), and `Register['locale']`
  / `Register['flatLocales']` / `Register['localeNamespaces']['中文']` accept the unicode names while an
  unknown tag is rejected (`@ts-expect-error`), so names round-trip through `Register`; `unused` handles
  emoji/CJK/RTL/combining/zero-width keys in the catalogue, in string literals and in dynamic key types
  (`'🎉'|'🎉party'`, `` t(`🎉${'party'}`) ``, `` t(`\u{1F389}`) ``, NFC/NFD key literals) without false
  positives, and `t.locale === 'ja'` / `=== 'fr'` branches are not mistaken for key uses (only the genuinely
  unused key is printed); a unicode `--tsconfig` directory and unicode source file names work; `compile.outDir` with a
  unicode path (`./généré`) writes and imports correctly; the base locale works when its on-disk name and
  config spelling use the *same* normalization (NFD config + NFD file); `compare` only compares key sets
  (it never looks at message values, so NFC/NFD value differences are not reported at all, which matches its
  documented "missing keys" purpose).

### BUGS-cli.md — Round 7 — types and public API contracts — 2026-11-25

- `packages/cli/package.json:17-22` — `moduleResolution: node10` consumers cannot resolve the package at all:
  ATTW reports `💀 Resolution failed` for node10 (bundler/node16-ESM are green), and TS 5.9.3 with
  `module: commonjs` + `moduleResolution: node10` reports
  `TS2307: Cannot find module '@kanjou/cli' … There are types at …/dist/index.d.mts, but this result could not
  be resolved under your current 'moduleResolution' setting`. There is no top-level `main`/`types` fallback.
  Likely intentional ESM-only policy (same export shape as `@kanjou/core`/`@kanjou/react`; BUGS-react:272
  treats the missing `require` condition as intentional, and TS 7 removed node10), so not filed as a bug.
- `packages/cli/package.json:11-15` — the packed tarball has no `README.md` and no `LICENSE` (verified: 4
  files total), although `files` lists both. This is the same cross-package `files` gap already filed as
  BUG-plugin-5 and noted in BUGS-react:273; not re-filed here.
- `packages/cli/package.json:17-22` — `import('@kanjou/cli/package.json')` and `require('@kanjou/cli')` both
  fail with `ERR_PACKAGE_PATH_NOT_EXPORTED` (no `./package.json` subpath, no `require`/`default` condition).
  Consistent with the ESM-only policy; the missing `./package.json` subpath is a tooling ergonomics gap, not
  a documented contract.
- `packages/cli/src/index.ts:1-2` — the exported programmatic API is undocumented and cwd-bound: none of
  `compile`/`generate`/`compare`/`unused` accepts a `rootDir`/config (they call `getConfig()` with no
  arguments), so a library user must `chdir` or run in the project directory, and `findUnusedKeys` requires
  an `allKeys` set that can only be built with `@kanjou/generator` (not re-exported). This is an API design
  gap rather than a violated contract (no docs describe the programmatic entry point), so it is not filed.
- `packages/cli/src/commands/unused.ts:775-777`, `packages/cli/src/commands/compare.ts:31-36` — both commands
  exit 0 when they find unused/missing keys (verified; only `compile`/`generate`/usage errors use exit 1).
  No documentation states an exit-code contract for these report commands, so whether CI should fail is
  arguable; not filed.
- `packages/cli/src/cli.ts:34-38` + `cac` — the subcommand help usage lines are generated as
  `$ kanjou unused` / `$ kanjou compile` without `[options]`, even though the commands have options (the
  Options section below them lists them). Cosmetic only ("every documented flag exists" still holds);
  not filed.
- `examples/next/generated/*` — the committed example artifacts do not match what the current CLI produces
  from `examples/next/kanjou.config.json` (`kanjou compile` now emits minified single-line `export default
  {…}` with double quotes, while the committed `en.js`/`uk.js` are Prettier-style multi-line/single-quote;
  `kanjou generate` produces double quotes + semicolons, the committed `locales.kanjou.d.ts` uses single
  quotes and no semicolons). Running both commands on a copy of the example succeeds (exit 0), so this is
  stale committed example output rather than a CLI/docs example that fails. Not filed as a CLI bug.

### BUGS-cli.md — Round 8 — performance and memory — 2026-11-25

Measurements that found no defect, or only a cheap/bounded constant factor. No bug is claimed.

- **Startup cost (slow-ish, not pathological).** Cold `node dist/cli.mjs --help` is 120 ms median
  (min 110 / p90 126, n=15) versus 24 ms for `node -e 0` and 28 ms for a minimal `cac` CLI with one
  command (`const cli = cac('min'); cli.command('compile', 'x').action(() => {}); cli.help();
  cli.parse()`). The ~92 ms delta is module loading: `cli.ts:4` imports every command eagerly, so
  `unused.ts:32` (`typescript/unstable/sync`) and `@kanjou/generator` (which statically imports
  Prettier) are loaded for `--help`, `compile`, `generate` and `compare`. Per-module import times
  (median of 3, fresh process): `cac` 1.5 ms, `jsonc-parser` 3.9 ms, `consola` 17 ms,
  `typescript/unstable/sync` 25.5 ms, `@kanjou/generator` 35 ms (53 ms cold, includes Prettier + zod +
  messageformat + jiti). 4.3× a minimal CLI is a real constant but not pathological for a build tool,
  so not filed; a dynamic `import()` of `unused`'s TypeScript dependency inside the command would cut
  ~25 ms from every other command.
- **`unused` analysis is linear in file count; no superlinear term.** Same 4-line file shape, 100-key
  catalogue, warm runs, `/usr/bin/time -v`, versus `tsc -p . --noEmit` on the identical project:
  ```
  files   unused wall  unused maxrss   tsc wall  tsc maxrss
  1000      0.56 s       111 MB         0.11 s     61 MB
  5000      2.07 s       199 MB         0.18 s    126 MB
  10000     3.91 s       250 MB         0.30 s    204 MB
  20000     7.45 s       357 MB         0.52 s    356 MB
  ```
  Log-log slope for `unused` = `log(7.45/0.56)/log(20) ≈ 0.86` (linear/slightly sublinear); memory is
  the same as `tsc`'s at 20k files. The 5–14× wall-clock factor is dominated by BUG-cli-33: each file
  in the fixture contains one call to an imported translator (`t('k0')`), i.e. one call site and two
  `getAliasedSymbol` RPCs per file (~190 µs × 20k ≈ 3.8 s of the 7.45 s). The remainder is
  `program.getSourceFile()` per file (a separate binary RPC per file, no batch API in
  `typescript/unstable/sync`), which is inherent to the API rather than a CLI bug.
- **Catalogue size is linear for `unused`/`compile`; `generate` is covered by BUG-generator-36.**
  Single locale, one message per key, warm runs:
  ```
  keys     unused            compile            generate (prettier default)
  10k      0.22 s / 110 MB   0.15 s / 105 MB    0.43 s / 206 MB
  100k     0.61 s / 312 MB   0.44 s / 253 MB    1.81 s / 686 MB
  300k     2.13 s / 541 MB   1.14 s / 505 MB    5.83 s / 1657 MB
  ```
  `generate`'s peak is Prettier formatting the whole d.ts in one call: with `prettier: false` the same
  300k-key catalogue takes 2.27 s / 521 MB, and under `--max-old-space-size=512` `generate` aborts
  with `FATAL ERROR: Ineffective mark-compacts near heap limit … JavaScript heap out of memory`
  (SIGABRT, exit 134) while `compile` succeeds in 1.21 s / 452 MB. This is the same code path and
  root cause as **BUG-generator-36** (`generator/src/generator.ts:448-455`), so it is not re-filed
  here; it is only noted that the CLI's `kanjou generate` inherits the OOM. At 1M keys (30 MB source)
  the warm runs are `unused` 6.82 s / 1.41 GB and `compile` 3.32 s / 915 MB (≈×2.6 RSS for ×3.3 keys
  against the 300k row — linear), while the *cold* first `unused` run on that fixture (jiti transpiling
  the 30 MB module) peaks at 25.3 s / 3.41 GB; a 50 MB variant of the same 1M-key catalogue peaked at
  27.1 s / 3.47 GB for cold `compile`. The cold transform, not the analysis, is the ~70×-source spike;
  it is linear-but-heavy in jiti and not filed as a separate defect.
  `generate` at 1M keys is 41.6 s / 4.19 GB cold, 21.3 s / 4.13 GB warm.
- **A 50 MB single message is cheap and linear in `compile`.** 1/10/25/50 MB message bodies (all other
  content constant), warm: 0.15 s/88 MB, 0.15 s/96 MB, 0.17 s/110 MB, 0.23 s/132 MB. No parser or
  memory pathology (the Round 3 "1.4 s/500 MB" figure was presumably a cold-jiti first run; the warm
  cost is ~4.6 ms per MB).
- **A 1 MB single message key is fine:** catalogue `{ "<1 MiB key>": "Big", a: "A" }` — `unused`
  0.26 s/112 MB, `compile` 0.12 s/96 MB, `generate` 0.17 s/108 MB (1.05 MB `en.js`/d.ts).
- **`unused` with 10,000 namespace files** (one `locales/en/` directory with `ns0.ts … ns9999.ts`):
  1.40 s/279 MB at 1,000 files, 10.19 s/602 MB at 10,000 (linear-ish, ~1 ms/file). This machine's
  `ulimit -n` is 1,048,576, so the unbounded `Promise.all` over namespace files did not hit `EMFILE`;
  on a normal 1024-fd limit the same fan-out is the already-filed **BUG-generator-34**
  (`loader.ts:208-217/226-234`), not re-reported.
- **Repeated in-process `findUnusedKeys()` (1000-file project, 100 synchronous calls).** 32.9 s total,
  ~330 ms per call; heap oscillates 18→94 MB with GC, RSS stays flat at 213–253 MB across the whole
  run (no retained programs/heap growth); each call spawns a fresh native `tsc --api` server — 101
  live children immediately after the loop, 1 after a 500 ms timer (the other 100 are `[tsc] <defunct>`
  zombies reaped when the event loop turns). The zombie accumulation is exactly the already-recorded
  Round 4 Unconfirmed note (`unused.ts:380`), so it is not filed; the ~330 ms per call for a 1000-file
  project is the server spawn + snapshot setup, and there is no API to reuse a server across calls.
- **`deleteMatchingKeys()` scans the whole remaining key set once per finite dynamic pattern
  (`unused.ts:226-231`), which is O(patterns × keys) but with a small constant.** Catalogue of
  100,000 keys plus P call sites of a non-matching template type (``declare const k: `zzz${number}`;
  t(k)``), warm:
  ```
  P=0   0.57 s      P=10  0.57 s      P=100 0.67 s
  P=300 0.94 s      P=600 1.26 s      (~1.2 ms per pattern, linear in P×K)
  ```
  A pattern that matches everything (`string`/`any` → `.*`) empties the set on the first key, after
  which later scans are O(1). Not filed: no superlinear exponent beyond the inherent P×K product, and
  600 dynamic key types is already an unusual source shape.
- **Large output to a slow pipe is not buffered pathologically.** `unused` over the 300,000-key
  catalogue produces 3,188,890 bytes; with a consumer that sleeps 2 s before draining, the full
  3,188,890 bytes arrive, wall time = 1.63 s compute + 2 s stall, peak RSS 536 MB versus 535 MB when
  redirected to `/dev/null`. The same holds at 12 MB: the 1,000,000-key catalogue produces exactly
  12,000,000 bytes, all of which arrive through a 3 s-stalled consumer; producer wall 6.77 s vs 6.82 s
  for the same run redirected to `/dev/null`, peak RSS 1.37 GB vs 1.41 GB (the stall overlaps the
  catalogue load; the output itself does not add a buffering spike). The early-close crash is already
  BUG-cli-9.
- **`compare` reads every locale into memory at once** (`Promise.all` over locales in
  `compare.ts:48-56`): peak RSS 450 MB / 754 MB / 1.34 GB for 100 / 200 / 400 locales × 10k keys
  (1M–4M keys, 42–168 MB of locale source). It is linear in total keys and required by the current
  whole-set algorithm; the superlinear *time* is BUG-cli-32. Under a low fd limit the concurrent
  loading has the same `EMFILE` risk as BUG-generator-34.
- **Sorting is not a factor:** `compare` sorts the locale list (L log L) and each locale's missing
  keys (K log K); the 100k-key `unused` sort of the final array is included in the 0.6–2.1 s rows
  above. No measurement singled out sorting as significant.
- **Not tested:** spinning-disk/NFS latency (all fixtures on tmpfs), Windows/macOS path handling, a
  cold jiti `fsCache` for the per-run figures (each fixture was warmed once so the numbers isolate
  analysis rather than the compiler transform), and `typescript/unstable/sync` versions other than
  7.0.2 (`packages/cli/node_modules/typescript`).

## mf2 (8 sections)

### BUGS-mf2-conformance.md — Round 1 — differential MF2 conformance corpus (core + generator) — 2026-11-25

- **Bidi isolation (intentional, per review brief).** The reference's default (`bidiIsolation: 'default'`)
  wraps every RTL/unknown-direction expression in U+2068/U+2069. Kanjou never emits isolation marks.
  The prompt treats this as intentional unless documented; it is not mentioned in `README.md`/`docs/`.
  All comparisons above use `bidiIsolation: 'none'`. Verified: `{$name}` with `name: 'مرحبا'`,
  `locale: 'en'` → reference `\u2068مرحبا\u2069`, kanjou `مرحبا`.
- **Date/time functions accept extra raw `Intl.DateTimeFormat` options** (`dateStyle`, `timeStyle`,
  `year`, `month`, `day`, `hour`, `minute`, `second`, `weekday`, `era`, `timeZoneName`, `hourCycle`,
  `formatMatcher`; compiler `DIRECT_DATE_OPTIONS` at `packages/generator/src/compiler.ts:92-106`).
  The reference ignores all of these (its date implementation only knows
  `calendar`/`hour12`/`timeZone`/`fields`/`length`/`precision`/`timeZoneStyle`), and kanjou's
  `skills/messageformat-2/references/functions.md` does not document them, so this looks like a
  deliberate extension. It nevertheless renders differently from every other conformant MF2
  implementation: verified `{$d :date dateStyle=long}` → kanjou `March 5, 2020`, reference
  `Mar 5, 2020`; `{$d :date year=numeric}` → `2020` vs `Mar 5, 2020`; `{$d :time hourCycle=h23}` →
  `15:45` vs `3:45 PM`.
- **Number-like functions apply options that MF2 defines for `:number` only.** Kanjou's generic
  `compileNumberLikeOptions` lets `:currency` use `signDisplay`/`minimumFractionDigits`/
  `maximumFractionDigits` and `:offset` use the whole number-formatting option set, while the
  reference's `currency`/`offset` implementations ignore anything except their documented options.
  These options are not in kanjou's own function reference, so this is likely an intentional
  passthrough. Verified: `{$n :currency currency=GBP maximumFractionDigits=1}` → kanjou `1,0 £`,
  reference `1,00 £`; `{$n :offset add=0 roundingMode=halfEven maximumFractionDigits=1}` → kanjou
  `1 234,6`, reference `1 234,568`; `{$n :offset subtract=1 useGrouping=min2}` → kanjou `-1235.5`,
  reference `-1,235.5`.
- **Unknown functions throw instead of degrading to the fallback.** `{$n :bogus}` →
  kanjou `KanjouFormatError` (cause `KanjouError: Unknown message function ":bogus"`), reference
  `{$n}` (its `onError` reports `unknown-function` and uses the fallback source). This is consistent
  with kanjou's documented error contract ("runtime translation fails → structured `KanjouError`"),
  so it is not filed; note that the reference never throws from `format()` for this.
- **Prototype access is deliberately hardened.** The reference resolves variables and dotted paths
  with the `in` operator, so `{$toString}`, `{$constructor}`, `{$a.toString}`,
  `{$a.constructor.name}` read `Object.prototype` members (verified: reference prints
  `function toString() { [native code] }`, `Object`, …). Kanjou's `buildOwnRootAccess` /
  `DOTTED_GET_HELPER` use own properties (and a special case for `Object.prototype` names), producing
  the fallback. This looks like an intentional security hardening; it is also inconsistent in that
  **simple** names not present on `Object.prototype` still use `v?.name` (so inherited values from a
  custom prototype are readable). Not filed, but note the asymmetry.
- **Locale validation differs.** `locale: ''` is treated by the reference as "no locale" (falsy →
  default locale; `{$n :number}` → `1`), while kanjou passes `''` to `Intl` and throws
  `KanjouFormatError` (cause `RangeError: Invalid language tag:`). Conversely, a plain-text message
  with an invalid tag (`locale: 'en_US'`, source `hello`) renders `hello` in kanjou but the reference
  throws `RangeError: Incorrect locale information provided` from its constructor. Both orderings are
  defensible for invalid configuration (and both throw for messages that actually use `Intl`), so
  this is not filed.
- **Reference quirks where kanjou behaves differently but arguably better.**
  - Re-annotating an ordinal declaration (`.input {$n :number select=ordinal}` +
    `.local $m = {$n :number}` + `.match $m`) makes the reference lose selectability (the `select`
    option is inherited from the operand but not a literal option of the new expression →
    `bad-option`/`bad-selector` → fallback), while kanjou inherits `select` and selects the ordinal
    category. Verified: n=22 → kanjou `two`, reference `fb`.
  - An unannotated `{$x}` with `x = null` makes the reference throw internally
    (`TypeError: Cannot read properties of null`) and emit its replacement placeholder `{�}`, while
    kanjou emits `{$x}`. The reference behavior is a bug, so kanjou is not filed for it.
  - `u:id` markup options: the reference maps `u:id` to `part.id` in `formatToParts`, and reports a
    `bad-option` for `u:dir`; kanjou's `compileMarkupPart` drops every `u:` option. String output is
    identical; this only affects `t.parts()` structure.
  - Attributes (`{expr @attr=value}`, `{#tag @attr}`): both parsers model them, both formatters ignore
    them for string output (kanjou's compiler drops them); no string divergence found.
  - Scalar option values that the reference reads through `valueOf()`/`asString` (e.g. a `.local`
    `:string` used as a numeric option) match in both when the wrapped value is valid; only the
    lenient cases in BUG-mf2-7 diverge.
- **Already-reported generator divergences observed in this corpus but not re-filed (same root cause):**
  `BUG-generator-6` (`timeZone=input`/`calendar=input` dropped by the compiler — still reproducible,
  and now also covered as part of BUG-mf2-2), `BUG-generator-9` (`hour12` not inherited across
  date-function re-annotation), `BUG-generator-11` (same-function date chains over-inherit
  `fields`/`length`/`precision`), `BUG-generator-12` (`roundingIncrement` without compatible fraction
  digits throws), `BUG-core-2` (out-of-range date number), `BUG-core-3`/`BUG-core-4` (invalid option
  values throw; Intl option cache keys) and the core Unconfirmed items for boxed `Number` and
  null-prototype objects. Invalid `:currency`/`:timeZone`/`:roundingIncrement` values reproduce the
  `BUG-core-3` fallback-vs-throw divergence and are not listed again.
- **Not exercised / unverifiable here:** Windows path/case behavior, browser-only `Intl` variants
  (the corpus used Node 26 ICU), very large generated catalogs, and non-`Intl` custom-function
  selector protocols beyond the documented `selectKey` shape.

### BUGS-mf2-conformance.md — Round 2 — Unconfirmed / Intentional divergences

- **A throwing custom `selectKey` aborts the message instead of failing selection (likely intentional,
  not filed).** The reference wraps `sc.selectKey(keys)` in `try/catch` (`select-pattern.js`) and
  converts a throw into `bad-selector` → the catch-all variant. Kanjou calls `result.selectKey(...)`
  without a `try/catch` (`packages/core/src/runtime.ts:271-273`), so the error bubbles out of
  `formatMessage` as `KanjouFormatError`. Kanjou's documented error contract ("runtime translation
  fails → structured `KanjouError`", same rationale as Round 1's "unknown functions throw" item)
  makes throwing on user-callback errors defensible, and `selectKey` is documented to return a key or
  `null`, so a throwing selector is outside the documented protocol. Verified with
  `repro-12.ts`:
  ```
  [custom-selectKey-throws] ".input {$v :strict}\n.match $v\n|X| {{MATCH-X}}\n* {{FALLBACK}}"  values={"v":1}
    kanjou: "THREW KanjouFormatError: Failed to format message \"m\" for locale \"en\" | cause Error: strict selector rejects this candidate set"
    mf2   : "FALLBACK"
  ```
- **A mutating `selectKey` is isolated from retries (intentional, tested by kanjou).** `rtSelect`
  passes `new Set(keys)` to `selectKey` (`packages/core/src/runtime.ts:272`), so deleting entries does
  not affect the compiler's retry loop. The reference passes its own mutable `sc.keys`, so a
  `selectKey` that deletes a key loses that key for later backtracking. Kanjou's own test asserts the
  isolated behavior ("Should let a custom selector inspect and modify its candidate set without
  affecting retries", `packages/core/src/translate.test.ts:556-577`), so this is a deliberate design
  choice; verified difference: same message, `role: 'guest'` → kanjou `Silver`, reference `Fallback`
  (the reference deletes `silver`, then exhausts the tier key set and never retries it).
- **Extensions of already-reported root causes (not re-filed).**
  - `select` with an unrecognised literal value is dropped instead of disabling selection — the same
    `select` branch/root cause as BUG-mf2-8 (`packages/generator/src/compiler.ts:359-369`). Verified:
    `.input {$n :number select=bogus}` with `n = 1` → kanjou `one`, reference `*` (`FB`); with
    `select=ORDINAL` and `n = 2` → kanjou falls back to cardinal (`OTHER`), reference `FB`; with
    `select=| |` and `n = 1` → kanjou `one`, reference `FB`.
  - Lenient integer-option parsing for `:offset` deltas — the same trim/`JSON_NUMBER_RE`/`isInteger`
    rule as BUG-mf2-7, but in `packages/generator/src/compiler.ts:604-609`. Verified selection
    divergence: `.input {$n :offset add=| 1 |}` (and `add=1.0`) with `n = 1` → kanjou matches the
    adjusted key `2` (`K2`), reference throws `bad-option`, making the value non-selectable → `*`
    (`FB`). Plain `add=1` agrees.
  - `:number` with `NaN` still selects `NaN`/`other` in the reference and `*` in kanjou
    (BUG-mf2-4); `:string` with `null` still selects `""` instead of `"null"` (BUG-mf2-3). Both
    reproduce in `.match` exactly as described in Round 1.
  - A `:date`-annotated declaration re-annotated as a number is **selectable** in kanjou (the Date
    is unwrapped to its timestamp) but non-selectable in the reference (`readNumericOperand` sees a
    Date value and reports `bad-operand` → `bad-selector` → `*`). This is the selection-visible
    consequence of BUG-mf2-6 (the compiler keeps only the raw operand and drops the date
    annotation), so it is not re-filed. Verified:
    `.input {$d :date}` + `.local $n = {$d :number}` + `.match $n` with
    `|1583415900000|`/`other` keys and `d = new Date('2020-03-05T13:45:00Z')` → kanjou `TS`,
    reference `FB`; `:integer` and `:offset` re-annotations behave the same way, while a plain
    `Date` passed directly to `.input {$d :number}` selects `TS` in both.
- **`:offset offset=N` is a kanjou extension (intentional, covered by kanjou's tests).** Kanjou
  treats `offset=N` like `add=N` (`packages/generator/src/compiler.ts:588-593`) and its own test
  suite pins it (`fn.offset.offsetProp` → `OffsetProp: 15`, `packages/core/src/translate.test.ts:62,
  297`). The reference throws `bad-option` for `:offset` without `add`/`subtract`, so the value
  becomes non-selectable. Verified: `.input {$n :offset offset=2}` with `n = 1` → kanjou `K3`,
  reference `FB`. Not filed; it is a documented kanjou extension, but it is another case where a
  `.match` on an offset declaration selects differently from MF2.
- **The reference implementation hangs on some valid 3-selector messages (harness limitation, not a
  kanjou bug).** `select-pattern.js` can loop forever when a failure occurs at selector `i` while
  `ctx[i-1].best` is already `null`: it clears an already-empty key set, resets only the later
  selectors and restarts from selector 0, whose non-null best key is never retried. This is
  reachable with an ordinary valid table:
  ```
  .input {$a :number}
  .input {$b :string}
  .input {$c :number}
  .match $a $b $c
  1 * 2 {{ONE-TWO}}
  * * * {{FALLBACK}}
  ```
  with `{ a: 1, b: 'x', c: 1 }`: kanjou returns `FALLBACK` (the only variant whose keys all match
  the resolved keys `1`/none/none), while `messageformat@4.0.0` does not terminate (`timeout 10`
  exits 124 at 100 % CPU). 4 of 40 randomly generated 3-selector tables hit this loop; their
  reference outputs could not be compared, so the 3-selector sweep covers 36/40 messages. Kanjou's
  selector-major tree with an explicit catch-all branch reproduces the intended "first matching
  variant after backtracking" result and is the safer behavior here.
- **Custom `selectKey` contract violations are not filed.** Returning a key that is not in the
  supplied set (or a non-string, e.g. `1`) makes kanjou fall back to `*` (it checks
  `keys.has(key)`), while the reference's filter drops every candidate and reports `no-match`
  (empty output). Both behaviors are outside the documented "return one of those keys or `null`"
  protocol. Verified: `selectKey: () => 'zzz'` → kanjou `FALLBACK`, reference `""`.
- **Not expressible / not tested.** MF2 has no nested `.match` (a message is either a pattern or a
  select message, and variant patterns cannot contain select messages), so "nested selection" was
  represented only by `.local` chains/re-annotations and by variants whose bodies format the
  selector (all agree). Selector *expressions* with options are not valid syntax (selectors are
  variable refs); the equivalent declarations were tested instead. `t.parts()` for selected
  variants was not re-checked here (selection determines the same pattern; string output is the
  observable under review).

### BUGS-mf2-conformance.md — Round 3 — Unconfirmed / Intentional divergences

- **Extensions of Round 1's "number-like functions apply options MF2 defines for `:number` only"
  note (same root cause, not re-filed).** The shared allowlist in `compileNumberLikeOptions` applies
  `roundingMode`/`roundingPriority`/`trailingZeroDisplay` to `:integer` and `minimumIntegerDigits`/
  `roundingIncrement` to `:percent`, while the reference's `integer`/`percent` switches ignore them.
  Verified: `{$n :integer maximumSignificantDigits=2 roundingMode=trunc}` with `n=1555` → kanjou
  `1,500`, reference `1,600`; `{$n :integer maximumSignificantDigits=1 roundingMode=floor}` with
  `n=2500` → kanjou `2,000`, reference `3,000`; `{$n :percent minimumIntegerDigits=3}` with `n=0.5` →
  kanjou `050%`, reference `50%`. This is worth noting separately from the currency/offset examples in
  Round 1 because kanjou's own option table
  (`skills/messageformat-2/references/functions.md:17-22`) explicitly marks `roundingMode`,
  `roundingPriority` and `trailingZeroDisplay` as "no" for `:integer`, so the compiler contradicts the
  package's documented behavior, not just MF2. Same code path/root cause as the documented passthrough,
  so not filed.
- **Selection effects of the same passthrough.** `:offset minimumFractionDigits=N` /
  `minimumSignificantDigits=N` change the plural category in kanjou because the option is copied into
  `selectOptsExpr` (`NUMBER_SELECT_INT_OPTIONS`), while the reference's `:offset` ignores all formatting
  options: `.input {$n :offset add=0 minimumFractionDigits=2}` + `.match $n` with `n=1` → kanjou
  `OTHER`, reference `ONE` (also with `ru`); `minimumSignificantDigits=2` behaves the same. This is
  Round 1's `:offset` passthrough reaching `.match` (BUG-mf2-9 already covers the `select` option
  itself), so it is listed here rather than filed.
- **Dynamic option values are not checked against MF2's `asString`/`asPositiveInteger` conversions
  (extension of BUG-mf2-7's third bullet, not re-filed).** The reference rejects non-string values for
  string options and silently ignores the option; kanjou passes them through:
  `{$n :number useGrouping=$g}` with `g=false`, `n=1234.5` → kanjou `1234.5`, reference `1,234.5`;
  `{$n :currency currency=USD fractionDigits=$d}` with `d=3` (a number) → kanjou `$1.234`, reference
  `$1.23` (the reference applies it only for the string `'3'`, where both agree); `signDisplay=$s` with
  `s=true` → kanjou throws `KanjouFormatError` (`cause RangeError`), reference `1` (BUG-core-3's
  throw-vs-fallback class). Invalid literal values (`currency=EURO`, `unit=bogus`, out-of-range
  digits/roundingIncrement) reproduce the already-filed BUG-core-3/BUG-generator-12 classes and are not
  listed again.
- **`notation`, `compactDisplay`, `numberingSystem`, `style` and the other `Intl` options kanjou/reference
  both ignore are conformant.** Verified across `standard|scientific|engineering|compact`,
  `compactDisplay=long`, `numberingSystem=arab|deva|latn`, and `style=percent|currency currency=EUR`:
  both implementations ignore them (string output identical over 9 locales). `-u-nu-arab`/`-u-nu-deva`
  locales are also identical.
- **Intentional/known:** `:currency` applying `signDisplay`/`minimumFractionDigits`/
  `maximumFractionDigits` (Round 1), `:offset` applying the whole `:number` option set (BUG-mf2-9 /
  Round 1), invalid-option throw vs fallback (BUG-core-3), `roundingIncrement` without compatible digits
  (BUG-generator-12), `NaN` (BUG-mf2-4), operand-options objects (BUG-mf2-1), lax numeric/option
  literals (BUG-mf2-7), and bidi isolation (Round 1) all still reproduce and are not re-filed.

### BUGS-mf2-conformance.md — Round 4 — Unconfirmed / Intentional divergences

- **`dateStyle`/`timeStyle` are kanjou-only extensions and a missing dynamic value wipes the skeleton**
  (extension documented in Round 1, not filed). A dynamic direct-style option is treated as “direct
  style present” whenever the option *key* exists, so a missing value removes all draft fields:
  `{$d :time timeStyle=$s}` with `s = undefined` → kanjou `3/5/2020` (**a date** is printed for a
  `:time` expression; `Intl.DateTimeFormat` with no fields falls back to numeric date) vs reference
  `3:45 PM`; `{$d :date dateStyle=$s}` with `s = undefined` → `3/5/2020` vs `Mar 5, 2020`; an invalid
  value (`dateStyle=bogus`) throws `KanjouFormatError` (`RangeError`) where the reference ignores the
  option. Same root area as the intentional direct-option passthrough, so not filed; noted because
  `:time` silently rendering a date is a sharp edge for anyone using the documented extension.
- **`:currency`/`:unit` also show the `BUG-mf2-6` date→number defect (same root cause, not re-filed).**
  `.input {$d :date}` + `{{{$d :currency currency=USD}}}` → kanjou `$1,583,415,900,000.00`, reference
  `{$d}` (and `:unit` → `1,583,415,900,000 km` vs `{$d}`); the same happens from `:time`/`:datetime`.
  BUG-mf2-6 covers the compiler branch and the number functions; `:currency`/`:unit` are simply the
  same number-like branch.
- **A *variable* that resolves to `timeZone=input` aborts instead of using the operand zone** — extension
  of `BUG-generator-6`/`BUG-mf2-2`, not a new root cause. The compiler only special-cases the *literal*
  `input` (it drops it); `{$d :time timeZone=$z}` with `z = 'input'` is forwarded to `Intl`, which rejects
  it: kanjou `THREW KanjouFormatError … cause RangeError: Invalid time zone specified: input`, reference
  `3:45 PM` (host zone). `calendar=$c` with `c = 'input'` happens to match (ICU maps `input` to gregory).
- **`currencyDisplay=never` is dropped by the reference but crashes kanjou** (`BUG-core-3` invalid-value
  class). The reference reports `unsupported-operation` and leaves the option unset
  (`{$n :currency currency=USD currencyDisplay=never}` → `$42.00`, accounting → `($42.00)`); Node 26's
  `Intl` rejects the value, so kanjou throws `KanjouFormatError` (`RangeError: Value never out of range`).
  `never` is not in kanjou's documented `:currency` option values
  (`skills/messageformat-2/references/functions.md:64`), so this is the already-known invalid-option
  throw-vs-fallback behavior.
- **Literal `fractionDigits` leniency extends `BUG-mf2-7` to `:currency`** (not re-filed).
  `{$n :currency currency=JPY fractionDigits=| 2 |}` (and `2.0`) is trimmed/coerced by
  `packages/generator/src/compiler.ts:392-399` and prints `¥1,234.57`, while the reference's
  `asPositiveInteger` rejects it → `bad-option` → JPY's default 0 digits (`¥1,235`). Same
  trim/`JSON_NUMBER_RE` rule as BUG-mf2-7's digit options.
- **Object option values on the number functions** are the same missing coercion as BUG-mf2-14's
  throw side: `{$n :unit unit=kilometer unitDisplay=$u}` with `u = { valueOf: () => 'long' }` throws
  `Value [object Object] out of range`, `useGrouping={ valueOf: () => false }` throws, while the
  reference's `asString` unwraps them (`5 kilometers`, `1,234 km`). Listed with BUG-mf2-14 rather than
  as a separate item, since the fix is the same `asString` conversion.
- **Verified conformant, no divergence found** (so no bug filed): every `dateFields`/`fields` value and
  combination × `length` (204 cases), every `precision` × `timeZoneStyle` × `hour12` variant (235),
  `:datetime` date+time option matrices (including `length` applying only to the date part, conflicting
  `fields`/`dateFields`/`precision` names, `:date`+`timePrecision`, `:time`+`dateFields`, 108),
  operand types (`Date`, ISO date-only/date-time with `Z`/`+02:00`/`-00:00`/no offset, timestamp
  numbers and numeric strings, seconds timestamps, year 0/1/9999/10000/negative, leap day/second,
  invalid dates, `-0`, BigInt, booleans, `null`/`undefined`, boxed `Number`, `valueOf` objects, 306),
  IANA/offset/UTC/alias/invalid zones and date-only values crossing midnight (211), 18 ICU calendars and
  `dateFields` under them (190), 3,000 randomized date/time/datetime cases over 10 locales and another
  2,000 over 48 additional locales, all byte-identical to the reference. `:currency` 165 targeted +
  1,500 randomized cases (code casing/aliases, all `currencyDisplay`/`currencySign` values, JPY/KWD/CLF/
  ISK/BHD/TND/UYW default digits, custom `fractionDigits`, Slavic `currencyDisplay=name` plurals) and
  `:unit` 260 targeted + 1,500 randomized cases (47 unit identifiers across length/mass/time/volume/
  area/speed/temperature/digital/angle/compound, all `unitDisplay` values, `ru`/`pl`/`ar` plurals) were
  identical apart from the items above; implicit host `TZ` (three zones) and the AOT build match `src`
  on every sampled case.
- **Not testable here:** `Temporal` objects (no `Temporal` polyfill installed; the reference only accepts
  `Date`, so both fall back for a `Temporal` instance), browser-only `Intl` variants (Node 26 ICU used
  throughout), and ICU versions that support `currencyDisplay=never` (would change that Unconfirmed item
  from throw to silent set).

### BUGS-mf2-conformance.md — Round 5 — Unconfirmed / Intentional divergences

- **Every escape/quote/whitespace acceptance rule is shared, so there is no accept-vs-reject divergence to report.**
  Kanjou fails and the reference throws identically for a `\` before anything other than `\`, `{`, `}` or `|`
  (source `a\q`, `a\$`, a backslash before a backtick, `a\"`, `a\'`, `a\${` → `MessageSyntaxError: bad-escape`), a trailing `\` at EOF
  (`bad-escape`), a single `\` before `b` (source `a\b`; `\\` is the only way to write a literal backslash),
  an unterminated quoted literal (`{|a`, `{|a|` → `Missing |`), an unescaped `|` inside a quoted literal
  (`{|a|b|}` → `Missing ' '`), backtick-quoted names and operands (`{$\u0060a b\u0060}`, `{$\u0060a\u0060}`,
  an option value written in backticks → `empty-token` / `parse-error`), quote characters in unquoted literals
  (`{a'b}`, `{a"b}`, `{a` + U+0060 + `b}`, `{$a'b}`), and non-whitespace padding around tokens (NBSP, narrow
  NBSP, NEL, form feed, vertical tab are **not** whitespace to the parser; only `\t`, `\n`, `\r`, space and
  U+3000 are). Wildcard quoted keys (`|*|`), empty quoted literals (`||`), quoted keys/option values with
  spaces/newlines/tabs, and escaped `\|`/`\\`/`\{`/`\}` at the start/end of a quoted literal parse identically.
  Since kanjou wraps the shared parser's errors in `KanjouMessageError` (reference: raw `MessageSyntaxError`),
  only the wrapper differs — not MF2 acceptance.
- **Escaped/whitespace-padded literal option values that are invalid for the target function reproduce
  BUG-core-3, not a new bug.** Whitespace inside a quoted literal is *part of the value* for both implementations
  (neither trims it), so these are invalid option values: `{$n :currency currency=|USD |}` and
  `{$d :time timeZone=|UTC |}` throw `KanjouFormatError` (cause `RangeError: Invalid currency code : USD ` /
  `Invalid time zone specified: UTC `) while the reference reports `bad-option` and falls back (`{$n}` / `{$d}`);
  the same holds for `useGrouping=| never |`, `signDisplay=| |`, `trailingZeroDisplay=2`, `roundingMode=auto`
  (verified; ~370 of the 500 option-spelling cases hit this class). This is the already-documented
  throw-vs-fallback divergence (`BUG-core-3`, listed in Round 1's Unconfirmed as covering invalid
  `:currency`/`:timeZone`/`:roundingIncrement` values), now shown to be reachable through *quoting/whitespace*.
- **Quoted/whitespace-padded digit options reproduce BUG-mf2-7's trim/leniency.** Verified:
  `{|\u00a01| :number}` → kanjou `1`, reference `{|\u00a01|}` (operand string trimmed with `String#trim`, which
  strips NBSP); `{$n :number maximumFractionDigits=| 1|}` and `=|1 |` → kanjou `1.2`, reference `1.235`;
  `maximumFractionDigits=2.0` and `=|2.0|` → kanjou `1.23`, reference `1.235`;
  `{$n :number minimumIntegerDigits=|2.0|}` → `01.235` vs `1.235`;
  `{$n :currency currency=JPY fractionDigits=| 2 |}` → `¥1,234.57` vs `¥1,235` (the reference's
  `asPositiveInteger` rejects all of these and leaves the option unset). Same root cause and code path as
  BUG-mf2-7 (Round 4 already noted the `:currency` extension), not re-filed.
- **Quoted-literal fallback placeholders reproduce BUG-core-5.** `{|a\|b| :number}` → kanjou `{|a|b|}`,
  reference `{|a\|b|}`; `{|a\\b| :date}` → kanjou `{|a\b|}`, reference `{|a\\b|}` (verified in the 2,072-case
  sweep; the only two divergences in that run). Not re-filed.
- **Unrecognized/whitespace-padded `select` literals reproduce BUG-mf2-8.** `select=| |`, `select=| ordinal|`,
  `select=|always|` etc. are ignored by kanjou (cardinal selection), while the reference treats them as a bad
  option → non-selectable → `*` (Round 2 already recorded `select=| |` and `select=bogus`). Not re-filed.
- **Lone surrogates in message text are BUG-generator-15, not re-filed here.** A message with an expression and
  text `A\uD800B` is corrupted to `A\uFFFDB` when the generated module is written as UTF-8 (template-literal
  path), while a text-only message survives via `JSON.stringify`. This round confirmed the same in the escaping
  sweep; the bug, location and fix are already recorded in `BUGS-generator.md` (`BUG-generator-15`).
- **`.match` normalizes exactly like the reference.** Variant keys are NFC-normalized by the shared parser;
  kanjou additionally `.normalize()`s string-selector keys and operands, which is a no-op on already-normalized
  keys. NFD keys match NFC operands and vice versa in both; `\u3000`, tab, LF/CRLF, NBSP, ZWSP, astral and
  combining chars in quoted keys/values are byte-identical. No NFC or whitespace normalization of *text* exists
  on either side (NFD text, U+2028/2029, NUL, BOM, CR/CRLF all survive).
- **Text emission is lossless for every code point except unpaired surrogates.** 2,700 randomized
  text/quoted-pattern/declaration cases — including escaped braces/pipes/backslashes adjacent to expressions,
  `` ` ``/`"`/`'`/`$`/`${` in text, tab/CR/LF/CRLF, NBSP/narrow NBSP/U+3000/ZWSP/ZWJ/BOM, form feed/VT/NUL,
  U+2028/2029, astral emoji and combining sequences, leading/trailing whitespace, empty and whitespace-only
  messages, whitespace-only patterns and indented multi-line variants — produced no divergence.
  `escapeTemplateChunk` covers `\`, `` ` ``, CR, LF and `${`; `JSON.stringify` covers the fast/parts paths.
- **Not exercised here:** the `t.parts()` structure for escapes (string output only, as in Rounds 1–4),
  browser-only `Intl`, and the `messageformat` *resource* parser (`parseCST`), which kanjou never uses
  (`\n`-continuation escapes like `\uXXXX`/`\x41` are therefore `bad-escape` for both, verified).

### BUGS-mf2-conformance.md — Round 6 — Unconfirmed / Intentional divergences

- **The markup *parts model* for expressions is a documented kanjou design choice (not filed).** Kanjou's
  `t.parts()` emits `{ type:'text', value }` for every built-in/draft function, while the reference emits
  typed parts (`{ type:'string', locale, value }`, `{ type:'number', locale, dir, parts:[…] }`); verified
  for `{$x}`, `{$x :string}`, `{$n :number}`, `{$n :currency}`, `{$d :date}`, etc. inside and outside
  markup. `skills/kanjou/references/runtime-api.md:60` states that built-in and draft functions "emit
  text parts in `t.parts()`", so this is intentional; markup node structure itself (`kind`
  open/standalone/close, `name`, `options`, order, adjacency, nesting) is byte-identical to
  `formatToParts()`. Text output is identical for every case tested.
- **`u:` markup options are dropped wholesale, and the reference surfaces part of them (already reported
  in `BUGS-generator.md:812`, not re-filed).** `{#a u:id=foo href=|/x|}` → kanjou
  `options:{href:'/x'}`, reference `options:{href:'/x'}, id:'foo'`; `{#a u:dir=ltr}` → kanjou no
  `options` key, reference `options:{}` (plus a `bad-option` report); `{#a u:foo=bar}` → kanjou
  `options` absent, reference `options:{'u:foo':'bar'}` (the reference only special-cases `u:id`/`u:dir`).
  Round 1 already recorded that `compileMarkupPart` drops every `u:` option and that only `t.parts()`
  differs, so these are not re-filed. New observation this round: dropping `u:` options also skips their
  *resolution*, so `{#a u:id=$missing}`/`{#a u:dir=$v}` produce no `unresolved-variable`/`bad-option`
  report in kanjou (the reference reports on its `onError` channel); text output is still identical.
- **Markup option values are not resolved to scalar values (same call site as `BUGS-generator.md:812`,
  not re-filed).** The reference's `formatMarkup` unwraps `valueOf()` before storing `part.options[name]`;
  kanjou forwards the compiled expression. Verified variants: `{#a x=$v}` with
  `v={ valueOf: () => 5 }` → kanjou `{"x":{}}`, reference `{"x":5}` (already recorded in BUGS-generator);
  `.local $m = {$n :number}` + `{#a x=$m}` with `n='42'` → kanjou `{"x":"42"}`, reference `{"x":42}`;
  `:integer` (`42.9` → both `43`) and `:offset`/`:currency`/`:unit` happen to agree because those
  bindings already compile to numbers. The `.local :number` case is the same missing value-resolution
  step as the valueOf item, so it is listed here rather than filed; it is nevertheless what a rich-text
  renderer receives as a prop.
- **Attributes are supported by both parsers and ignored by both formatters — no divergence found.**
  Executed: `{#b @a=1}B{/b}`, `{#b @a}B{/b}`, `{#b x=2 @a=1}B{/b}`, `{#b @a=1 @a=2}` (duplicate
  attribute → shared `duplicate-attribute`), `{#b @a=1 x=2}` (attributes must follow options → shared
  `Missing }`), `{#br @a=1/}`, `{#br/ @a=1}` (shared error), `{/b @a=1}`, `{$x @a=1}`,
  `{$x :number @a=1}`, `{#b @a=|héllo ☃|}B{/b}`, and a variable attribute value
  (`{#b @a=$v}`, `{$x @a=$v}` → shared parse error). `formatToParts()` and kanjou's `t.parts()` both
  omit attributes; textual output is byte-identical. Duplicate attributes with NFC/NFD names are
  normalized by the shared parser and rejected identically.
- **Unpaired / mismatched / crossing markup is silently accepted by *both* implementations (not a kanjou
  bug).** `{#b}x{/i}`, `x{/b}`, `{#b}x`, `{#b}{#b}x{/b}{/b}`, `{#b}{#i}x{/b}{/i}`, `{#a}{#b}X{/a}{/b}`
  all render and produce the same flat part list as the reference. `validate()` has no markup-pairing
  rule, so neither implementation is stricter; unknown tags (`{#x-foo}`, `{#u:bold}`, `{#a.b}`,
  `{#a-b}`, `{#héllo}`) pass through verbatim in both. Tag names are NFC-normalized by the shared parser.
  The kanjou-only consequence is in the React tree builder (`BUGS-react.md`, out of scope here).
- **Parse errors for malformed markup are the same as everywhere else: shared `MessageSyntaxError` wrapped
  in `KanjouMessageError`.** Verified identical positions/messages for `{#}` (`empty-token`),
  `{#b@}`, `{#a:b:c}` (only one namespace separator allowed), `{#a}B{/a` (unterminated), invalid
  escapes in text, unterminated quoted patterns, `{#b x=1 x=2}` (`duplicate-option-name`). Not a new
  divergence (same wrapper class as Rounds 1/5).
- **No reference-support question:** `messageformat@4.0.0` fully supports markup in `format()` and
  `formatToParts()`; the `u:id`/`u:dir` handling described above is the only option-level special case.
- **Bidi isolation around markup/expressions** is the Round 1 intentional divergence (reference
  `bidiIsolation:'default'` wraps non-LTR expressions in FSI/PDI; kanjou never emits isolation marks);
  all comparisons here used `bidiIsolation:'none'`.
- **`null` values inside `.local` aliases hit the reference's known null-handling quirk**, not a kanjou
  bug: `.local $a = {$v}` with `v = null` then `{$a :string}` → kanjou `""` (BUG-mf2-3's
  `rtStr(null)`), reference `{$s}` through its internal error/fallback path (the same `null.type` crash
  recorded in Round 1 for `{$x}` with `null`). Not filed.
- **Not exercised here:** `t.rich()`/React component mapping (covered by `BUGS-react.md`; markup
  prop spreading and key collisions are React-layer), browser-only `Intl`, and markup in the
  `messageformat` *CST* parser (`parseCST`), which kanjou never uses.

### BUGS-mf2-conformance.md — Round 7 — Unconfirmed / Intentional divergences

- **Fail-fast vs per-expression recovery: one bad option aborts the whole message; the reference keeps
  formatting the other expressions** (same root cause as BUG-core-3, not re-filed). A compiled ten-
  expression message with one bad option renders
  `1|2|3|4|5|{$x}|{$n}|{$y}|6|7` in the reference (each failing expression gets its own `{$…}`
  placeholder, `bad-option`/`bad-operand` is reported through `onError`) while kanjou throws
  `KanjouFormatError` before returning any text:
  ```
  [partial-bad-option] "{$a}|{$b}|{$c}|{$d}|{$e}|{$x}|{$n :currency currency=EURO}|{$y}|{$f}|{$g}"  values={"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"n":1}  locale=en
    kanjou: "THREW KanjouFormatError: Failed to format message \"m\" for locale \"en\" | locale=\"en\" | messageId=\"m\" | cause=RangeError: Invalid currency code : EURO"
    mf2   : "1|2|3|4|5|{$x}|{$n}|{$y}|6|7"   *** DIVERGE ***
  [partial-bad-digit] "{$a}|{$x}|{$n :number maximumFractionDigits=$m}|{$y}|{$b}"  values={"a":"A","b":"B","n":1.234}  locale=en
    kanjou: "THREW KanjouFormatError: Failed to format message \"m\" for locale \"en\" | locale=\"en\" | messageId=\"m\" | cause=RangeError: maximumFractionDigits value is out of range."
    mf2   : "A|{$x}|1.234|{$y}|B"   *** DIVERGE ***
  ```
  Purely missing values do *not* fail fast: `{$a}|{$n :number}|{$b}|…` with no data renders
  `{$a}|{$n}|{$b}|…` in both (verified over 300 sweep cases), so kanjou's fail-fast boundary is exactly
  "a built-in function threw", which is BUG-core-3 / the documented unknown-function contract.
- **kanjou has no counterpart to the reference's `onError` channel, so every non-fatal MF2 resolution
  error is silent** (design; the package documents throwing only for "runtime translation fails").
  Captured with `mf.format(values, onError)`: the reference reports
  `unresolved-variable`/`source="$a"` for a missing variable, `bad-operand` for `:number`/`:date`
  operands, `bad-option`/`source="$n"` for `maximumFractionDigits=foo` (and still returns `1.234` — the
  option is not fatal at all), `unknown-function`/`source="$n"`, and `bad-selector`/`source="$c"` for
  `:currency`/`:date` selectors, then continues. Kanjou produces the same *text* for unresolved
  variables and bad selectors, but exposes no error code/source and no hook to log them; for
  bad-option/unknown-function it throws instead (see above). Not filed because the throw/no-throw
  contract is documented and the reference's reporting is an API the package has chosen not to model.
- **A custom function that returns something other than `string`/`MessageValue` degrades differently**
  (custom-function contract violation, not filed). The reference checks `typeof res === 'object' &&
  typeof res.type === 'string'`, reports `bad-function-result` and emits the expression fallback for
  anything else. Kanjou accepts whatever is returned and stringifies it (or renders `''` for
  `undefined`/`null`):
  ```
  [custom-undefined] "{$v :undef}"
    kanjou: ""
    mf2   : "{$v}"
  [custom-null] "{$v :nul}"
    kanjou: ""
    mf2   : "{$v}"
  [custom-number] "{$v :num}"
    kanjou: "5"
    mf2   : "{$v}"
  [custom-string] "{$v :str}"
    kanjou: "X"
    mf2   : "{$v}"
  ```
  String returns are a documented kanjou extension (`MessageFunctionResult` includes `string`), and
  returning `undefined`/`null`/a number violates the documented `MessageFunctionResult` type, so this is
  misuse rather than a conformance defect. It is listed because the `''` output loses the whole
  expression silently while the reference shows `{$v}`.
- **The missing-message/locale fallback chain is not modelled and is undocumented.** In core,
  `t('missing.key')` / `t.unsafe('missing.key')` return the **id string** (`'missing.key'`), `t('')`
  returns `''`, a catalog entry whose value is `null`/`0`/`undefined` also returns the id, and
  `t.parts.unsafe('missing.key')` returns `[]` — so the same missing key shows as `missing.key` through
  the text API and as nothing through the parts API (and therefore in `t.rich`). There is no base-locale
  fallback in `createTranslate`; `@kanjou/react/server`'s `defineTranslate` throws `KanjouReactError`
  ("No resources defined for locale …") instead. The reference has no catalog layer, so this cannot be
  diffed; the id-as-text default is a deliberate-looking choice (matches i18n libraries) but the
  text/parts asymmetry and the absence of any locale chain are not documented in
  `skills/kanjou/references/runtime-api.md`.
- **Build-time errors expose `messageKey`, not the `messageId` named in the docs.** A bad message gives
  `KanjouMessageError` with `name='KanjouMessageError'`, `filePath`, `messageKey='bad'` and **no**
  `messageId` (`Object.keys` → `["name","filePath","messageKey"]`), while
  `skills/kanjou/references/runtime-api.md:64-66` advertises `locale`/`messageId`/`filePath` as the
  structured metadata. A single handler that reads `err.messageId` therefore works for runtime
  `KanjouFormatError`s and silently gets `undefined` for build errors. (Also noted:
  `KanjouMessageError.message` embeds the message key and file path, so the reference's
  `MessageSyntaxError` text is a suffix of kanjou's.)
- **Runtime error messages do not identify the failing expression, unlike the reference's fallback
  source.** `Failed to format message "m" for locale "en"` carries only the message id/locale; the
  `cause` is the raw `RangeError` (`maximumFractionDigits value is out of range.`) with no `source`,
  `type` or `code` property. The reference, for the same failure, reports `bad-option`/`source="$n"`
  and renders `{$n}` for that expression only. The placeholder text itself contains the source (so the
  *output* is faithful), but locating a bad expression in a 100-expression message means bisecting the
  source. This is a diagnosability gap rather than an output divergence; not filed.
- **Overriding a built-in via `options.functions` is ignored (documented).** The reference merges
  `options.functions` over `DefaultFunctions`, so `functions: { number: () => … }` replaces `:number`
  (verified: reference `OVERRIDDEN`, kanjou `5`). `runtime-api.md:60` states built-ins "cannot be
  overridden via `options.functions`", so this is intentional; listed for completeness because it is
  the one place where a "function throws/returns" experiment can silently test a dead code path.
- **Extensions of already-filed root causes reproduced this round and not re-filed.**
  - `:string` of a *failed* declaration still loses the original fallback: `.local $a = {$x :number}` +
    `{{{$a :string}}}` with `x='abc'` → kanjou `{$a}`, reference `{$x}`; the same happens for an inline
    re-annotation `{{{$a :string}}}` and for `.local $a = {$x}` + `{{{$a :string}}}` (absent `x`) →
    kanjou `''`, reference `{$x}`. Root cause and fix are BUG-mf2-16 ("use the source binding's
    `fallbackName`"); a 400-case fuzz over declaration chains with absent values produced 9 text
    divergences, all of this class.
  - Missing/`null` values keep the Round 1 classes: `{$x}` with `null` → kanjou `{$x}` vs reference
    `{�}` (reference crash, documented); `:string` of `null` → `''` vs `"null"` (BUG-mf2-3); `NaN`
    through every number-like function and selector (BUG-mf2-4); an unannotated numeric alias losing
    implicit `:number` (BUG-mf2-17); `:offset` `select` / `:string` `selectKey` (BUG-mf2-9/10/11).
  - Invalid option *literals* stay lenient exactly as in BUG-mf2-7:
    `{$n :number maximumFractionDigits=foo}` → `1.234` in both (the reference reports `bad-option` and
    drops the option; kanjou silently drops it), but `maximumFractionDigits=| 2 |`/`2.0` still applies
    in kanjou only.
- **Not exercised here:** browser-only `Intl` differences, a `Temporal` polyfill, custom `onError`-like
  hooks (kanjou has none), and per-locale catalog fallback in the plugin/CLI layers (out of this file's
  core/generator scope). The 3-selector reference hang recorded in Round 2 was not revisited.

### BUGS-mf2-conformance.md — Round 8 — Unconfirmed / Intentional divergences

- **Locale validation timing: kanjou accepts any locale string for plain-text messages and only fails when
  a message actually formats something; the reference validates eagerly in the constructor via
  `new Intl.Locale(locale)`.** This is the same root cause as Round 1's "Locale validation differs" item
  (`en_US`/`''`), now measured over the full tag matrix: of 864 tag × shape cases, the only differences
  are **29 one-side-throws, all on a text-only message** — `no-bok`, `no-nyn`, `i-klingon`, `i-default`,
  `i-enochian`, `zh-min`, `zh-min-nan`, `sgn-BE-FR`, `x-foo`, `x-private`, `x-x`,
  `en_US.UTF-8`, `en_US`, `C`, `C.UTF-8`, `de_DE@euro`, `en-US.utf8`, `en-u-nu-arab-u-ca-buddhist`,
  `en-u`, `en-u-`, `en-u-nu-`, `en--US`, `-en`, `en-`, `123`, `en US`, `en.UTF-8`, `root`,
  `en-GB-oed` (i.e. POSIX-style underscore tags, private-use-only, grandfathered and structurally
  invalid tags; these are exactly the tags for which `new Intl.Locale(tag)` throws). Kanjou renders
  `hello` for all of them; the reference throws `RangeError: Incorrect locale information provided` from the
  constructor. For every message that touches `Intl` (`:number`, `:percent`, `:currency`, `:date`,
  `:time`, a mixed pattern, a numeric `.match`) the two sides **both** reject the tag (0 value diffs,
  0 one-side-throws), so the difference is error timing/consistency within a catalog, not formatting.
  Since Round 1 already judged both orderings defensible for invalid configuration, this is not re-filed;
  the new observation is that the failure is inconsistent *within one locale* (same locale renders
  text-only keys and throws on formatted keys), and that `t.locale` reports the unusable tag (next item).
- **`t.locale` echoes the raw, non-canonicalized tag, and a valid-but-unsupported tag formats in ICU's
  default locale while `t.locale` still reports the request; built-in parts carry no resolved
  `locale`/`dir`.** Verified (`repro-bidi-meta.ts`):
  ```
  requested="EN-us"        t.locale="EN-us"        canonical="en-US"       parts=[text parts]
  requested="ar-u-nu-arab" t.locale="ar-u-nu-arab" canonical="ar-u-nu-arab" parts=[…,{"type":"text","value":"١٬٢٣٤٫٥"},…]
  requested="zz-ZZ"        t.locale="zz-ZZ"        canonical="zz-ZZ"       parts=[…,{"type":"text","value":"1,234.5"},…]
  ```
  i.e. for `zz-ZZ` the number is formatted with the default locale (`1,234.5`) while `t.locale` says
  `zz-ZZ`, and the reference's `formatToParts` exposes the resolved data
  (`{"type":"number","dir":"rtl","locale":"ar","parts":[…]}`). Kanjou's `MessageFormattedPart` type
  declares `locale`/`dir`, but built-ins emit `{type:'text'}` (documented in Round 6 /
  `skills/kanjou/references/runtime-api.md:60`), so there is no way for a caller to discover the
  fallback. Not filed: `t.locale` is documented only as "metadata", the reference has no `t.locale`
  property (it exposes resolved data per part), and the parts model is already a documented divergence.
  The unsupported-locale fallback itself is silently identical to the reference's formatting, so there
  is no text divergence to report.
- **`-u-` extensions, script/region forms, case variants, 3-letter and grandfathered tags are handled
  identically wherever both sides accept them.** 864 tag/form cases (`repro-locales-bidi.ts`): 0 value
  diffs. Verified specifically `-u-nu-arab/deva/latn`, `-u-ca-buddhist/islamic/persian/gregory`,
  `-u-hc-h11/h12/h23/h24`, `-u-co-phonebk`, `-u-kb/kn/rg/sd/tz/fw`, `en-u-nu-arab-u-ca-buddhist`
  (both sides reject the second `-u-` sequence), `en-u-nu-foobar`/`en-u-ca-bogus`/`en-u-hc-bogus` (both format
  with defaults), `-t-`/`-a-`/`-x-` extensions, `zh-Hant-HK`, `sr-Latn-RS`, `es-419`, `en-001`,
  `ar-001`, `de-CH-1901`, `sl-rozaj(-biske)`, `ja-Latn`, `en-US-POSIX`, aliases `iw/in/ji/sh/mo/tl`,
  `fil/haw/yue/ceb` and uppercase forms. ICU canonicalizes aliases the same way whether it receives a
  string (kanjou) or an `Intl.Locale` (reference), so no output difference exists.
- **`u:dir` / a message-level `dir` option do not exist in kanjou.** `compileCustomOptions` and
  `compileMarkupPart` drop every `u:` option (already recorded in `BUGS-generator.md:812` and Round 6),
  and `MessageFormatOptions` has no `dir`; the reference uses `u:dir`/`options.dir` for the same bidi
  isolation and parts metadata only. Under `bidiIsolation: 'none'` (all Round 1–7 comparisons) this has
  no text effect; under the default it is subsumed by BUG-mf2-20. Not separately filed.
- **All remaining divergences in the selector sweep reproduce already-filed classes; there are none in
  `:number`/`:integer`/`:percent`.** A 2,500-case randomized selector fuzz (20 locales × 5 functions ×
  option bags from 22 digit/rounding/grouping options × 4 `select` modes × 24 values, variant tables with
  every category plus exact keys) produced 423 diffs, **0 outside `:offset`**: 386 are
  `:offset ... select=…` (BUG-mf2-9), 28 are `:offset … roundingIncrement=…` throwing in kanjou where the
  reference ignores the option (BUG-generator-12 / the documented `:offset` option passthrough), and 9
  are `:offset … minimumFractionDigits`/`maximumFractionDigits`/`minimum|maximumSignificantDigits`
  changing the selected category in kanjou (Round 3's "selection effects of the same passthrough"
  Unconfirmed item). `:number`, `:integer` and `:percent` selectors matched in every case, including
  percent exact-key scaling (`0.5` → key `50`), ordinal categories (`en`, `cy` six-way, `ru`, `mr`),
  `minimumFractionDigits=2` (e.g. `1` → `other`), and `1e21`/`-1`/`1.5`.
- **Not exercised here:** browser/non-V8 `Intl` (Node 26.5.0, ICU 78.3 throughout), ICU/CLDR versions other
  than the one both sides share (a category difference would require the two sides to use different
  `Intl` implementations), `Temporal` values, and the React render layer's own `dir`/`<bdi>` handling
  (covered by `BUGS-react.md`, out of this file's core/generator scope).

The environment-gated confirmed cases moved with their reports and repros to
[`ready/`](../ready/repro-notes.md#environment-gated-confirmed-bugs).
