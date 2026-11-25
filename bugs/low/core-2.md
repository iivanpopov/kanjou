# Low — core (chunk 2)

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/low-core-2.mjs`](../repro/low-core-2.mjs).

---

### BUG-core-20: `formatMessageParts` with a dynamic/non-registered id returns `MessagePart<unknown>[]` (the declared `… ? Id : never` fallback resolves to `unknown`), so `part.type` is `unknown` and text parts cannot be narrowed
- **Severity:** low
- **Location:** `packages/core/src/runtime.ts:400-406` (the public overload's `MessagePart<InferPartsType<Id extends MessageId ? Id : never>>[]`) with `packages/core/src/types.ts:96-105` (`MapPartsType`/`InferPartsType`)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-20`.
- **What's wrong:** The overload clearly intends non-registered ids to fall back to `never` (`MessagePart<never>` = `MessageTextPart | MessageMarkupPart`). Instead `InferPartsType<never>` evaluates to `unknown`, so `MessagePart<unknown>` includes `MessageFormattedPart<unknown>` with `type: unknown`. Verified: `formatMessageParts('en', messages, 'not-a-message', {}, ctx)` and `formatMessageParts('en', messages, someString, {}, ctx)` are both typed `MessagePart<unknown>[]`; assigning to `MessagePart<never>[]` fails, and after `if (part.type === 'text')` the `value` is `unknown` rather than `string`. `formatMessageParts` is a named export (the AOT output and `t.parts` use the narrower generic path, so the typed callable is unaffected).
- **Why it's a bug:** the declaration's own conditional says non-`MessageId` ids should produce text/markup parts, and the public helper is the one place users can pass an id that is not in `Register` (or a widened `string`). `unknown` is not unsafe in the `any` sense, but it silently loses the discriminant and makes the fallback branch unhelpful: the type says a part may have any `type`, which is not what the runtime can produce for a message that is not in the catalog (a missing message yields `[]`, a string message yields text parts). Same class as `BUG-core-4`/`BUG-core-12` in spirit (a declared key/fallback not matching what the code does), but this one is purely the conditional-type implementation.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/final/fmp/consumer.ts
  import { formatMessageParts, createTranslateCache } from '@kanjou/core'
  import type { MessagePart, Message, MessageContext } from '@kanjou/core'

  const ctx: MessageContext = { locale: 'en', cache: createTranslateCache() }
  const messages: Record<string, Message> = {}

  // Registered id -> 'b' parts are modelled
  const rich = formatMessageParts('en', messages, 'rich', { b: 'x' }, ctx)
  const richParts: MessagePart<'b'>[] = rich

  // Dynamic / non-registered id: the declared return type is
  // MessagePart<InferPartsType<never>>[] and InferPartsType<never> is `unknown`,
  // so part.type is `unknown` instead of the intended text|markup union.
  const dynamic = formatMessageParts('en', messages, 'not-a-message', {}, ctx)
  const narrowed: MessagePart<never>[] = dynamic          // expected to be fine per the declaration
  const first = dynamic[0]
  if (first && first.type === 'text') {
    const text: string = first.value                         // runtime value is a string
  }
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json
  consumer.ts(15,7): error TS2322: Type 'MessagePart<unknown>[]' is not assignable to type 'MessagePart<never>[]'.
    Type 'MessagePart<unknown>' is not assignable to type 'MessagePart<never>'.
      Type 'MessageFormattedPart<unknown>' is not assignable to type 'MessagePart<never>'.
        Type 'MessageFormattedPart<unknown>' is not assignable to type 'MessageTextPart'.
          Types of property 'type' are incompatible.
            Type 'unknown' is not assignable to type '"text"'.
  consumer.ts(20,9): error TS2322: Type 'unknown' is not assignable to type 'string'.
  ```
- **Possible fix:** avoid instantiating the alias with `never`: use `Id extends MessageId ? MessagePart<InferPartsType<Id>>[] : MessagePart<never>[]` (condition on the whole return type), or constrain the overload to `Id extends MessageId` and add a separate `unsafe`-style overload returning `MessagePart<never>[]` for dynamic ids.

---

### BUG-core-22: `files` lists `README.md` and `LICENSE`, but neither exists in `packages/core`, so the published tarball contains only `dist` + `package.json` and has no README or license text
- **Severity:** low
- **Location:** `packages/core/package.json:8-12` (`files`), with the package root containing only `CHANGELOG.md`, `dist`, `package.json`, `src`, `tsconfig.json`, `tsdown.config.ts`
- **Duplicates merged:** `BUG-plugin-5` (README/LICENSE listed in `files` but absent — same packaging policy)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-22`.
- **What's wrong:** `npm pack --dry-run` for `packages/core` emits exactly three paths: `dist/index.d.mts`, `dist/index.mjs`, `package.json`. `README.md` does not exist in the package directory (only at the repo root), and `LICENSE` exists only at the repo root; npm/pnpm do not copy a workspace root's README/LICENSE into a subpackage tarball. So the published metadata (`"license": "ISC"`, `repository`) points at a package that ships no license file and no README, even though `files` names both. `CHANGELOG.md` is also not included.
- **Why it's a bug:** every published package is expected to carry its license text (the ISC declaration alone is not the license grant the repo distributes) and a README; the `files` entries advertise them, so the intent is clearly to ship them. The defect is invisible locally (both files exist at the repo root) and only shows up on the npm page/tarball. Severity low: no runtime impact.
- **Minimal repro:**
  ```bash
  cd packages/core
  npm pack --dry-run --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s)[0];console.log(j.files.map(f=>f.path).join('\n'))})"
  ```
- **Actual output:**
  ```
  dist/index.d.mts
  dist/index.mjs
  package.json
  ```
  (`ls packages/core/LICENSE packages/core/README.md` → both "No such file or directory"; the repo root has only `LICENSE`, no `README.md` in the package.)
- **Possible fix:** add `packages/core/README.md` and a `LICENSE` copy (or a prepack step that copies the root files), and add `CHANGELOG.md` to `files`; otherwise remove the dead entries so the manifest matches reality.

---

### BUG-core-23: A single `Register.messages` property makes two generated `locales.kanjou.d.ts` catalogs unmergeable — with the recommended `skipLibCheck: true` the second catalog is silently discarded (first file wins)
- **Severity:** low
- **Location:** `packages/core/src/types.ts:80` (`export interface Register {}`) and `:234-236` (`Messages = Register extends { messages: infer … }`), produced by `packages/generator/src/generator.ts:415-424` (`messages: { … }` inside the generated module augmentation, template at `:435-446`)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-23`.
- **What's wrong:** every generated declaration augments the *same* `Register` interface with a complete `messages` object, and object properties declared by two interface augmentations must have identical types. In a project that includes two generated catalogs (two `kanjou.config.json` files/apps in one TS program, different `outDir`s but the same `include`, or a workspace package that ships its own `locales.kanjou.d.ts`), TypeScript reports `TS2717: Subsequent property declarations must have the same type` when `skipLibCheck: false`. Under the configuration the docs tell users to enable — `skipLibCheck: true` (`compilation-and-setup.md:34-36`, `SKILL.md` rule 3) — `TS2717` is suppressed, the **first** file in program order wins, and the other catalog's ids are silently absent: `MessageId` is only the first catalog's key union, so `t('b')` fails with `Argument of type '"b"' is not assignable to parameter of type '"a"'` while `t('a')` works. Reversing the file order reverses which catalog is typed, so the behaviour depends on tsconfig `files`/`include` order.
- **Why it's a bug:** `Register` is the documented extension point and the generated `messages` map is the only way to get typed ids; a project with more than one catalog has no way to combine them, and the recommended `skipLibCheck` turns the real cause (`TS2717`) into a misleading "not assignable" error and arbitrary first-wins typing. Severity low because the multi-catalog single-program setup is uncommon and the failure is a compile error (not silent wrong output), but the design has no merge point.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/final/multi/a.d.ts (generated for catalog A)
  import type { DefaultMessageValue } from '@kanjou/core'
  declare module '@kanjou/core' {
    export interface Register {
      locale: 'en'
      messages: { a: { name: DefaultMessageValue } }
    }
  }
  // b.d.ts (generated for catalog B)
  import type { DefaultMessageValue } from '@kanjou/core'
  declare module '@kanjou/core' {
    export interface Register {
      locale: 'en'
      messages: { b: { count: { __fn: 'number' } } }
    }
  }
  // consumer.ts
  import { createTranslate } from '@kanjou/core'
  import type { MessageId } from '@kanjou/core'
  const t = createTranslate({ locale: 'en', messages: {} })
  t('a', { name: 'x' })
  t('b', { count: 1 })
  const ids: MessageId[] = ['a', 'b']
  ```
- **Actual output:**
  ```
  # skipLibCheck: false (files: a.d.ts, b.d.ts)
  b.d.ts(5,5): error TS2717: Subsequent property declarations must have the same type.  Property 'messages' must be of type '{ a: { name: DefaultMessageValue; }; }', but here has type '{ b: { count: { __fn: "number"; }; }; }'.
  consumer.ts(5,3): error TS2345: Argument of type '"b"' is not assignable to parameter of type '"a"'.
  consumer.ts(6,32): error TS2322: Type '"b"' is not assignable to type '"a"'.

  # skipLibCheck: true (the documented configuration) — TS2717 disappears, first catalog still wins
  consumer.ts(5,3): error TS2345: Argument of type '"b"' is not assignable to parameter of type '"a"'.
  consumer.ts(6,32): error TS2322: Type '"b"' is not assignable to type '"a"'.

  # files: ["b.d.ts", "a.d.ts", …] — the reverse wins
  consumer.ts(4,3): error TS2345: Argument of type '"a"' is not assignable to parameter of type '"b"'.
  consumer.ts(6,27): error TS2322: Type '"a"' is not assignable to type '"b"'.
  ```
- **Possible fix:** make the message map mergeable across augmentations, e.g. declare `export interface RegisterMessages {}` in core, derive `Messages` from it (`Register['messages']` stays for back-compat), and have the generator emit `interface RegisterMessages { 'a': {…} }` per catalog; alternatively generate a per-catalog interface name derived from the config and union them. At minimum, document that only one `locales.kanjou.d.ts` may participate in a TS program.

---

### BUG-core-24: `.match` dispatch is a linear `if`-chain, so every render costs O(variants) — 46 µs per call for a 5000-variant table (337x the matching-key-first case)
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:1008-1020` (`dispatchVariants`) used for string selectors at `:1091-1093` and exact number keys at `:1106-1111`; the emitted code is executed by `packages/core/src/runtime.ts:371-398` (`formatMessage`) for every `t()`/`t.parts()` on a `.match` message
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-24`.
- **What's wrong:** The AOT compiler turns a `.match` table into a chain of `if(_key==="k0"){…}if(_key==="k1"){…}…`, i.e. a linear scan over **all** variant keys, and the fallback branch is placed after the whole chain. Formatting a message therefore costs one string/number comparison per variant regardless of which variant matches (and the full scan on a miss), instead of a hash/`switch` lookup. A single-selector table with thousands of variants is a legal message (only *selectors*, not variants, hit the compiler recursion of `BUG-core-6`), compiles in tens of ms, and produces a multi-hundred-KB renderer function. Past ~1000 branches V8 stops optimising the function, so the per-comparison cost also rises: 100→1000 variants is 15.5x for 10x input for string selectors (exponent 1.19) and 102x for number selectors (exponent 2.01).
- **Why it's a bug:** a render should not depend on how many rows the translation table has. Measured worst case for a legal message: `t('m', {x:'k4999'})` = 46.1 µs vs 137 ns when the same table is keyed by `k0` (337x), and 169 KB of generated code that must be parsed and kept in memory. A message with a few hundred `.match` keys (status codes, country names, a lookup table) already pays 0.3–4.5 µs per render where a `Map`/`switch` lookup is O(1). The emitted shape also makes the **miss** path the most expensive case (41.8 µs at 5000 variants), i.e. unknown values are punished hardest. This is not the same root cause as `BUG-core-6` (compiler stack overflow on 2000 *selectors*); here compilation succeeds and the runtime is slow.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-match.ts
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import * as coreRuntime from '/home/user/architect/kanjou/packages/core/src/index.ts'

  function compileBundle(messages: Record<string, string>): Record<string, any> {
    const code = compileMessages(messages)
    const m = code.match(/^import \{([^}]+)\} from '@kanjou\/core';\n/)!
    const body = code.slice(m[0].length).replace(/^export default /m, 'return ')
    const specs = m[1].split(',').map((s) => { const [e, a] = s.trim().split(/\s+as\s+/); return { e, a: a ?? e } })
    return new Function(...specs.map((s) => s.a), body)(...specs.map((s) => (coreRuntime as any)[s.e]))
  }
  function src(n: number, kind: 'string' | 'number') {
    const rows = Array.from({ length: n }, (_, i) => `${kind === 'number' ? i : 'k' + i} {{v${i}}}`).join('\n')
    return `.input {$x :${kind}}\n.match $x\n${rows}\n* {{other}}`
  }
  function time(t: any, key: any, iters: number) {
    for (let i = 0; i < Math.min(1000, iters); i++) t('m', { x: key })
    const t0 = performance.now()
    for (let i = 0; i < iters; i++) t('m', { x: key })
    return ((performance.now() - t0) * 1e6) / iters
  }

  const out: Record<string, number> = {}
  for (const kind of ['string', 'number'] as const) {
    for (const n of [100, 1_000, 5_000]) {
      const s = src(n, kind)
      const code = compileMessages({ m: s })
      const t = createTranslate({ locale: 'en', messages: compileBundle({ m: s }), cache: createTranslateCache() })
      const iters = n <= 100 ? 50_000 : n <= 1000 ? 20_000 : 2_000
      const first = time(t, kind === 'string' ? 'k0' : 0, iters)
      const last = time(t, kind === 'string' ? 'k' + (n - 1) : n - 1, iters)
      out[`${kind}:${n}`] = last
      console.log(`${kind} n=${String(n).padStart(5)} variants: generated=${String((code.length / 1024).toFixed(0)).padStart(4)} KB  first-key=${first.toFixed(0).padStart(6)} ns  last-key=${last.toFixed(0).padStart(7)} ns  last/first=${(last / first).toFixed(0).padStart(3)}x`)
    }
  }
  for (const kind of ['string', 'number']) {
    const a = out[`${kind}:100`], b = out[`${kind}:1000`], c = out[`${kind}:5000`]
    console.log(`${kind}: 100->1000 ${(b / a).toFixed(1)}x for 10x input (exponent ${Math.log10(b / a).toFixed(2)}); 1000->5000 ${(c / b).toFixed(1)}x for 5x input (exponent ${Math.log10(c / b).toFixed(2)})`)
  }
  const sample = compileMessages({ m: src(5, 'string') })
  console.log('\nemitted shape:', sample.slice(sample.indexOf('{const _key'), sample.indexOf('{const _key') + 210))
  ```
- **Actual output:**
  ```
  string n=  100 variants: generated=   3 KB  first-key=    54 ns  last-key=    293 ns  last/first=  5x
  string n= 1000 variants: generated=  32 KB  first-key=    68 ns  last-key=   4537 ns  last/first= 66x
  string n= 5000 variants: generated= 169 KB  first-key=   137 ns  last-key=  46067 ns  last/first=337x
  number n=  100 variants: generated=   3 KB  first-key=    38 ns  last-key=     42 ns  last/first=  1x
  number n= 1000 variants: generated=  31 KB  first-key=    51 ns  last-key=   4257 ns  last/first= 83x
  number n= 5000 variants: generated= 164 KB  first-key=   125 ns  last-key=  44894 ns  last/first=358x
  string: 100->1000 15.5x for 10x input (exponent 1.19); 1000->5000 10.2x for 5x input (exponent 1.01)
  number: 100->1000 102.0x for 10x input (exponent 2.01); 1000->5000 10.5x for 5x input (exponent 1.02)

  emitted shape: {const _key=_d0.normalize();if(_key==="k0"){return `v0`;}if(_key==="k1"){return `v1`;}if(_key==="k2"){return `v2`;}if(_key==="k3"){return `v3`;}if(_key==="k4"){return `v4`;}}return `other`;}}
  ```
  (A miss costs the full scan: 41.8 µs at 5000 variants, measured separately.)
- **Possible fix:** hoist a lookup table per selector — `ctx.hoist('new Map(' + JSON.stringify([...groups]) + ')')` and dispatch with `map.get(key)` (string selectors keep the existing `.normalize()`); for dense integer keys emit a `switch` (V8 compiles dense switches to a jump table), and for very large sparse tables emit a sorted-key binary search. Keep the fallback branch first-class so misses stay cheap.

---

### BUG-core-25: Every option-carrying format call re-derives the cache key with `Object.keys().sort()` + `JSON.stringify`, so a cache *hit* is 2.4–2.9x the cost of the direct `Intl` formatting it is meant to accelerate
- **Severity:** low
- **Location:** `packages/core/src/formatters.ts:4-10` (`serializeFlatOptions`) called from `:44-48` in `getIntlFormatter`; reached from every helper with options (`packages/core/src/translate.ts:80-96`) and from every compiled expression whose options are not a hoisted `CompiledIntlOptions` tuple (`packages/core/src/runtime.ts:125,136,233,258`, e.g. dynamic options such as `{$n :number maximumFractionDigits=$d}`)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-25`.
- **What's wrong:** For any call that does not take the compiled-tuple fast path, `getIntlFormatter` builds the key from scratch on **every** call: `Object.keys(options).sort()` (allocates an array + sorts), `JSON.stringify(options, keys)` (allocates the whole serialisation) and a template string for `locale.length:locale:…`. Only then does it hit the Map and call `.format()`. A warm cache hit with a 1-key options object costs ~520 ns of key building on top of ~300 ns of `Intl.NumberFormat.format`; with 4 keys the key building is ~700 ns while the format itself stays ~290 ns, and the map lookup for the no-options case (which skips serialisation) is only 48 ns. The same path is used by the documented dynamic-option form: a compiled `{$n :number …4 dynamic options}` renders in 1.28 µs vs ~0.29 µs for a direct `Intl` call with the same options (4.3x). In a mixed workload (text + plural + dynamic fraction digits + per-row currency, 300k renders) `serializeFlatOptions` is **14.7 % of all core-attributed CPU**, about the same as the entire cache lookup layer (`cache.get` 14.2 %).
- **Why it's a bug:** the cache exists to make repeated formatting cheap, but after the first call the only remaining per-call work is re-deriving a key that is byte-for-byte identical to the previous call's. A React/SSR table that formats a price per row with `style=currency currency=$c` (or digits per row) spends a large fraction of its formatting time rebuilding these strings, and the cost scales with the number of option properties. The fix does not require giving up content-based keys; it only requires not recomputing them. Severity is low because output is correct and a cache is still used (this is a constant factor, not a scaling defect), but the factor is larger than the actual formatting work and it is on the default path for dynamic options.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-opts.ts
  import { createTranslate, createTranslateCache, getIntlFormatter } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { compileBundle } from './compile.ts'
  import { bench } from './bench-util.ts'

  const N = 100_000
  const cache = createTranslateCache()
  const t = createTranslate({ locale: 'en', messages: {}, cache })
  const nf0 = new Intl.NumberFormat('en')
  const nf1 = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
  const nf4 = new Intl.NumberFormat('en', { minimumIntegerDigits: 1, maximumFractionDigits: 2, minimumFractionDigits: 2, useGrouping: true })
  const o1 = () => ({ maximumFractionDigits: 2 })
  const o4 = () => ({ minimumIntegerDigits: 1, maximumFractionDigits: 2, minimumFractionDigits: 2, useGrouping: true })
  getIntlFormatter(cache.number, 'en', o4(), Intl.NumberFormat)   // warm the entry

  bench('raw Intl, no options', N, () => nf0.format(1234.5678))
  bench('t.number(x), no options', N, () => t.number(1234.5678))
  bench('raw Intl, 1 option', N, () => nf1.format(1234.5678))
  bench('t.number(x, 1 option)', N, () => t.number(1234.5678, o1()))
  bench('raw Intl, 4 options', N, () => nf4.format(1234.5678))
  bench('getIntlFormatter hit, 4 options', N, () => getIntlFormatter(cache.number, 'en', o4(), Intl.NumberFormat))
  bench('getIntlFormatter hit, no options', N, () => getIntlFormatter(cache.number, 'en', undefined, Intl.NumberFormat))

  const m = compileBundle({
    dyn4: '{$n :number minimumIntegerDigits=$a maximumFractionDigits=$b minimumFractionDigits=$c useGrouping=$e}',
  })
  const t2 = createTranslate({ locale: 'en', messages: m, cache: createTranslateCache() })
  bench('compiled message, 4 dynamic options', N, () => t2('dyn4', { n: 123.456, a: 1, b: 2, c: 2, e: true }))
  ```
- **Actual output:**
  ```
  raw Intl, no options                                    30.9 ms     3,239,027 ops/s     308.73 ns/op
  t.number(x), no options                                 46.9 ms     2,131,992 ops/s     469.04 ns/op
  raw Intl, 1 option                                      29.9 ms     3,340,580 ops/s     299.35 ns/op
  t.number(x, 1 option)                                   84.9 ms     1,177,335 ops/s     849.38 ns/op
  raw Intl, 4 options                                     28.6 ms     3,493,621 ops/s     286.24 ns/op
  getIntlFormatter hit, 4 options                         74.7 ms     1,338,423 ops/s     747.15 ns/op
  getIntlFormatter hit, no options                         4.8 ms    20,645,008 ops/s      48.44 ns/op
  compiled message, 4 dynamic options                    128.3 ms       779,566 ops/s    1282.77 ns/op
  ```
  CPU profile of a mixed render loop (`--cpu-prof`, 300k iterations of text + plural + dynamic digits + per-row currency + helper):
  ```
  core-attributed CPU: 897 ms
     469.9 ms  52.4%  rtNumber @ runtime.ts:116
     132.0 ms  14.7%  serializeFlatOptions @ formatters.ts:3
     127.7 ms  14.2%  get @ cache.ts:24
      67.4 ms   7.5%  rtSelectPlural @ runtime.ts:250
      34.8 ms   3.9%  formatMessage @ runtime.ts:370
      18.5 ms   2.1%  getIntlFormatter @ formatters.ts:24
      17.4 ms   1.9%  number @ translate.ts:79
      13.0 ms   1.5%  resolveMessage @ runtime.ts:37
  ```
- **Possible fix:** stop re-deriving the key on hits: (a) memoise `serializeFlatOptions` by options-object identity in a module-level `WeakMap<object, string>` (covers hoisted/shared options objects, and is safe because frozen/hoisted objects are the common compiled case); (b) have the generator emit the canonical key for dynamic options — it already knows the option names and order at build time, so it can produce `_o0 + '|' + _o1 + …` (or a `CompiledIntlOptions` tuple with that string) instead of letting the runtime re-serialise an object; (c) at minimum, drop `Object.keys().sort()` from the hot path (insertion order is stable per call site; a different order merely creates a second equivalent entry) and reuse the previous call's `(object, serialised)` pair as a one-entry cache.
