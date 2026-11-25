# Low — core (chunk 1)

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/low-core-1.mjs`](../repro/low-core-1.mjs).

---

### BUG-core-3: unvalidated Intl option values abort the whole message instead of using the fallback (missing dynamic digit option / invalid time zone)
- **Severity:** low
- **Location:** `packages/core/src/runtime.ts:117-137` (`rtNumber`, `rtDate`) and `packages/core/src/runtime.ts:251-261` (`rtSelectPlural`)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-3`.
- **What's wrong:** Operand values are carefully validated (`parseNumberOperand` / `parseDateOperand`, with a `fallback` for bad operands), but option values are passed straight to the `Intl` constructors. A message option bound to a missing or invalid variable therefore reaches `Intl.NumberFormat`/`Intl.PluralRules`/`Intl.DateTimeFormat` as `NaN`/garbage and throws `RangeError`, which `formatMessage` turns into `KanjouFormatError`. Examples: `{$n :number maximumFractionDigits=$digits}` with `digits` missing (compiler emits `Number($digits)` → `NaN`), `.match` on the same expression (PluralRules), and `{$d :date timeZone=$tz}` with `tz: 'Mars/Phobos'`. Other invalid operands (`{$n :number}` with `n` missing) correctly render `{$n}`, so the failure mode is inconsistent. `rtCurrencyOpts` shows that the runtime is expected to sanitise dynamic options; it validates `fractionDigits`, but nothing else does.
- **Why it's a bug:** an optional formatting option that is not supplied should degrade (ignore the option or use the fallback), not throw and abort the entire message render (in React this propagates out of render). The MF2 reference implementation reports the bad/missing option through its `onError` channel and then formats with the option unset (`{$n :number maximumFractionDigits=$digits}` with no `digits` renders `1.235`), so it never loses the whole message. Severity is low because throwing `KanjouFormatError` on invalid *configuration* is defensible, but the crash-on-missing-optional-data behaviour and the very low-level error (`maximumFractionDigits value is out of range`) are not.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-3.ts
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'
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

  const t = createTranslate({
    locale: 'en',
    messages: compileBundle({
      num: '{$n :number maximumFractionDigits=$digits}',
      plural: '.input {$n :number maximumFractionDigits=$digits}\n.match $n\none {{one}}\n* {{other}}',
      operandOnly: '{$n :number}',
    }),
  })

  console.log('provided digits:', t.unsafe('num', { n: 1.23456, digits: 2 }))
  try {
    console.log('missing digits:', t.unsafe('num', { n: 1.23456 }))
  } catch (err) {
    console.log('missing digits threw:', err.constructor.name, '| cause:', err.cause?.constructor.name, '|', err.cause?.message)
  }
  try {
    console.log('plural missing digits:', t.unsafe('plural', { n: 1 }))
  } catch (err) {
    console.log('plural missing digits threw:', err.constructor.name, '| cause:', err.cause?.constructor.name, '|', err.cause?.message)
  }
  console.log('missing operand falls back:', t.unsafe('operandOnly', {}))
  ```
- **Actual output:**
  ```
  provided digits: 1.23
  missing digits threw: KanjouFormatError | cause: RangeError | maximumFractionDigits value is out of range.
  plural missing digits threw: KanjouFormatError | cause: RangeError | maximumFractionDigits value is out of range.
  missing operand falls back: {$n}
  ```
- **Possible fix:** sanitise option objects before constructing formatters in the runtime path (drop `NaN`/`Infinity`/out-of-range numeric options and invalid `timeZone`/`unit`/`currency` values, or catch the `Intl` construction error and return `fallback ?? '{:number}'` / the select fallback). Alternatively have the generator emit `undefined` instead of `Number(undefined)`; the runtime should still be defensive because `rtNumber`/`rtDate` are exported API.

---

### BUG-core-5: Quoted-literal fallback placeholders are emitted without MF2 escaping, corrupting user-visible fallback text
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:297-305` (`fallbackSourceForExpr`), consumed by `rtNumber`/`rtDate`/... in `packages/core/src/runtime.ts:117-137`
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-5`.
- **What's wrong:** For an operand that is a literal, `fallbackSourceForExpr` builds the fallback source with `` `{|${arg.value}|}` `` — the literal value is interpolated verbatim. MF2 quoted literals require `\` and `|` to be escaped (`messageformat`'s `getValueSource` does `value.replaceAll('\\', '\\\\').replaceAll('|', '\\|')`). Kanjou therefore produces a fallback show-string that is not the original expression, and is not valid MF2 either.
- **Why it's a bug:** The fallback placeholder is documented and tested user-visible output (`{|abc| :number}` → `{|abc|}`); it is what a user sees when an operand cannot be formatted. For literals containing `|` or `\` the placeholder is silently rewritten (`a|b` → `{|a|b|}`), so the rendered text no longer round-trips the message source and, if a caller re-parses it (or just copies it back into a locale file), it is malformed. The reference emits the correctly escaped `{|a\|b|}`.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-5.ts
  import fs from 'node:fs'
  import { createJiti } from 'jiti'
  import { MessageFormat } from 'messageformat'
  import { DraftFunctions } from 'messageformat/functions'
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/generator.ts',
  )

  fs.mkdirSync('/tmp/opencode/core/out', { recursive: true })
  for (const [i, src] of ['{|a\\|b| :number}', '{|a\\\\b| :date}'].entries()) {
    const code = compileMessages({ m: src }, 'repro-5.ts').replaceAll(
      "'@kanjou/core'",
      JSON.stringify('/home/user/architect/kanjou/packages/core/src/index.ts'),
    )
    const file = `/tmp/opencode/core/out/repro5-${i}.mjs`
    fs.writeFileSync(file, code)
    const mod = await import(file)
    const t = createTranslate({ locale: 'en', messages: mod.default, cache: createTranslateCache() })
    const mf = new MessageFormat('en', src, { bidiIsolation: 'none', functions: DraftFunctions } as any)
    console.log('source :', JSON.stringify(src))
    console.log('  kanjou:', JSON.stringify(t.unsafe('m')))
    console.log('  mf2   :', JSON.stringify(mf.format({})))
  }
  ```
- **Actual output:**
  ```
  source : "{|a\\|b| :number}"
    kanjou: "{|a|b|}"
    mf2   : "{|a\\|b|}"
  source : "{|a\\\\b| :date}"
    kanjou: "{|a\\b|}"
    mf2   : "{|a\\\\b|}"
  ```
- **Possible fix:** escape the literal when building its source: `` `{|${arg.value.replaceAll('\\', '\\\\').replaceAll('|', '\\|')}|}` `` (the same helper `messageformat` exposes internally as `getValueSource`).

---

### BUG-core-7: `rtSelect` silently treats a custom `MessageValue` without `selectKey` as a string selector instead of falling back
- **Severity:** low
- **Location:** `packages/core/src/runtime.ts:263-289` (`rtSelect`; the object-without-`selectKey` path falls through to the `coerceMessageResult`/`normalize` branch at `:285-288`), reached from AOT code generated at `packages/generator/src/compiler.ts:1115-1124`
- **Duplicates merged:** `BUG-mf2-11` (custom `MessageValue` without `selectKey` — same runtime path)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-7`.
- **What's wrong:** For a `.match` selector whose value is an object, `rtSelect` only calls `selectKey` when it is a function. If the object has no `selectKey`, it falls through to the generic string branch and compares `String(value)` (via `toString()`) with the candidate keys. The documented custom-selector protocol says selection requires a `MessageValue` with `selectKey(keys)` (`skills/kanjou/references/runtime-api.md`), and MF2 treats a selector without `selectKey` as `bad-selector` and uses the catch-all. The reference does exactly that; kanjou silently picks the variant whose key equals the value's display text.
- **Why it's a bug:** A typical custom function returns `{ type, value/toString, toParts }` for display. If such a value is mistakenly used as a `.match` selector, kanjou matches keys by its formatted text and renders a specific variant, where the reference (and the documented contract) requires the fallback. This is silent misrendering rather than an error. Severity is low because the message uses a custom function as a selector without implementing the selector protocol; the behavior is arguably an undocumented extension, but it contradicts the package's own docs.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-7.ts
  import fs from 'node:fs'
  import { createJiti } from 'jiti'
  import { MessageFormat } from 'messageformat'
  import { createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/generator.ts',
  )

  const src = '.input {$x :noSelect}\n.match $x\n42 {{selected 42}}\n* {{fallback}}'
  const noSelect = (_ctx: any, _opts: any, operand: any) => ({
    type: 'custom',
    toString: () => String(operand),
    toParts: () => [{ type: 'custom', value: String(operand) }],
  })

  const code = compileMessages({ m: src }, 'repro-7.ts').replaceAll(
    "'@kanjou/core'",
    JSON.stringify('/home/user/architect/kanjou/packages/core/src/index.ts'),
  )
  fs.mkdirSync('/tmp/opencode/core/out', { recursive: true })
  fs.writeFileSync('/tmp/opencode/core/out/repro7.mjs', code)
  const mod = await import('/tmp/opencode/core/out/repro7.mjs')
  const t = createTranslate({
    locale: 'en',
    messages: mod.default,
    cache: createTranslateCache(),
    options: { functions: { noSelect } },
  })
  console.log('source :', JSON.stringify(src))
  console.log('  kanjou:', JSON.stringify(t.unsafe('m', { x: 42 })))

  const mf = new MessageFormat('en', src, { bidiIsolation: 'none', functions: { noSelect } as any })
  console.log('  mf2   :', JSON.stringify(mf.format({ x: 42 })))
  ```
- **Actual output:**
  ```
  source : ".input {$x :noSelect}\n.match $x\n42 {{selected 42}}\n* {{fallback}}"
    kanjou: "selected 42"
    mf2   : "fallback"
  ```
- **Possible fix:** in `rtSelect`, if `typeof value === 'object'` and `selectKey` is not a function, return `null` (the value is not selectable), keeping string/number/bigint coercion for primitives only. If string-coercion of arbitrary MessageValues is intended, document it as an extension and note the divergence from MF2 `bad-selector` semantics.

---

### BUG-core-10: `formatMessage`/`formatMessageParts` look up the message *outside* their `try`/`catch`, so a throwing message getter/Proxy or a missing `messages` object escapes as a raw `Error`/`TypeError`
- **Severity:** low
- **Location:** `packages/core/src/runtime.ts:378-380` and `:414-416` (`resolveMessage(messages, id)` before the `try` that starts at `:382`/`:418`), with `packages/core/src/runtime.ts:38-43` (`resolveMessage` → `Object.hasOwn` + `messages[id]`)
- **Duplicates merged:** `BUG-react-9` (catalog lookup outside the guarded block — same core `resolveMessage` path)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-10`.
- **What's wrong:** Every failure that happens while a message is *rendered* is wrapped in `KanjouFormatError` with `locale`, `messageId` and `cause` — including a throw from a getter on the `values` object, which was verified in the same call. But resolving the message itself happens before the guarded block, so a lazy/getter-backed (or Proxy-backed) `messages` object, or a `messages` value that is `null`/`undefined`, throws a raw `Error`/`TypeError` with no Kanjou metadata; `t.parts()` behaves identically. Resources are typed as a plain `Readonly<Record<string, Message>>`, but a getter- or Proxy-backed record satisfies that type, and `BUG-react-4` shows that a `resources[locale]` lookup can legitimately produce `undefined`.
- **Why it's a bug:** `runtime-api.md` promises "structured `KanjouError` subclasses with contextual metadata … when … runtime translation fails", so callers that use `instanceof KanjouError` (the documented way to detect translation failures) see `false`. The inconsistency within one call is the clearest signal: the identical throw from the `values` side is wrapped, the throw from the `messages` side is not. `BUG-react-4` covers the specific `TranslateProvider` path with `messages: undefined`; this is the underlying core lookup gap (any getter/Proxy/`null` messages object through `createTranslate`).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-10.ts
  import fs from 'node:fs'
  import { createJiti } from 'jiti'
  import { createTranslate, createTranslateCache, KanjouError } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  fs.mkdirSync('/tmp/opencode/core/out', { recursive: true })
  const code = compileMessages({ hi: 'Hi {$x}' }, 'repro-10.ts').replaceAll(
    "'@kanjou/core'", JSON.stringify('/home/user/architect/kanjou/packages/core/src/index.ts'))
  fs.writeFileSync('/tmp/opencode/core/out/repro-10.mjs', code)
  const compiled = (await import('/tmp/opencode/core/out/repro-10.mjs')).default

  const lazyMessages: any = {}
  Object.defineProperty(lazyMessages, 'boom', {
    enumerable: true,
    get() { throw new Error('lazy messages getter failed') },
  })
  const tl = createTranslate({ locale: 'en', messages: lazyMessages, cache: createTranslateCache() })
  for (const [label, fn] of [['t("boom")', () => tl('boom')], ['t.parts("boom")', () => tl.parts('boom')]] as const) {
    try { fn() } catch (e: any) {
      console.log(`${label} -> ${e.constructor.name}: ${e.message} | KanjouError=${e instanceof KanjouError} | cause=${e.cause?.message}`)
    }
  }

  const tv = createTranslate({ locale: 'en', messages: compiled, cache: createTranslateCache() })
  const values: any = {}
  Object.defineProperty(values, 'x', { enumerable: true, get() { throw new Error('lazy values getter failed') } })
  try { tv('hi', values) } catch (e: any) {
    console.log(`t("hi", values) -> ${e.constructor.name}: ${e.message} | KanjouError=${e instanceof KanjouError} | cause=${e.cause?.message}`)
  }

  const tn = createTranslate({ locale: 'en', messages: null as any, cache: createTranslateCache() })
  try { tn('x') } catch (e: any) {
    console.log(`messages=null -> ${e.constructor.name}: ${e.message} | KanjouError=${e instanceof KanjouError}`)
  }
  ```
- **Actual output:**
  ```
  t("boom") -> Error: lazy messages getter failed | KanjouError=false | cause=undefined
  t.parts("boom") -> Error: lazy messages getter failed | KanjouError=false | cause=undefined
  t("hi", values) -> KanjouFormatError: Failed to format message "hi" for locale "en" | KanjouError=true | cause=lazy values getter failed
  messages=null -> TypeError: Cannot convert undefined or null to object | KanjouError=false
  ```
- **Possible fix:** move `resolveMessage` (and the `typeof` dispatch that follows it) inside the `try` block in both functions, or wrap the lookup separately in a `KanjouFormatError` with `{ locale, messageId: id }` and the original error as `cause`.

---

### BUG-core-13: The format-error message is built by raw template interpolation of `id`/`locale`, so a non-string id makes the error handler itself throw and the original failure is lost (string ids are embedded unescaped and untruncated)
- **Severity:** low
- **Location:** `packages/core/src/runtime.ts:332` (`rtFn`'s `Unknown message function ":${name}"`), `packages/core/src/runtime.ts:392-396` (`formatMessage` catch), `packages/core/src/runtime.ts:430-434` (`formatMessageParts` catch)
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-13`.
- **What's wrong:** Both `catch` blocks build the public error text with a template literal that interpolates the caller-supplied `id` and `locale` directly: `` `Failed to format message "${id}" for locale "${locale}"` ``. Template-literal interpolation performs `ToString`, which **throws for a `Symbol`**. So when a message stored under a Symbol id (or any message with a Symbol `locale`) throws, the `catch` block throws `TypeError: Cannot convert a Symbol value to a string` instead of constructing the `KanjouFormatError`. The original error is discarded (no `cause`), no `locale`/`messageId` metadata is attached, and `instanceof KanjouError` is `false` — the opposite of the documented contract. `rtFn` has the same interpolation for the function name. For ids that *are* strings, the value is embedded verbatim with no escaping and no length cap: a newline/CRLF forges extra log lines, NUL/ANSI escapes reach the log stream, lone surrogates are mangled, and a 10 000-character id produces a 10 043-character error message. `t.unsafe(id)` is documented for *dynamic* keys, so a string id from a route/cookie/record field is fully typed input. Finally, `details` stores the raw values, so for a non-string id `err.messageId` is an object/Symbol although the field is typed `string`.
- **Why it's a bug:** `skills/kanjou/references/runtime-api.md:64-66` promises that runtime translation failures surface structured `KanjouError` subclasses with `locale`, `messageId` and `cause`; an error-handling path that throws on its own input defeats the wrapper and hides the actual reason. Unescaped dynamic ids in `message` also make structured logs ambiguous/forgeable (log injection), and the missing truncation lets a single bad key produce multi-kilobyte log/telemetry entries. Severity is low because the throwing case needs a non-string id/locale (JS or `as any`), while the injection case needs an unusual key plus a failing render.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-13.ts
  import {
    createTranslate,
    createTranslateCache,
    KanjouError,
    rtFn,
  } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  // 1) A message that legitimately exists under a Symbol id (symbol-keyed catalog).
  const sym = Symbol('sym-id')
  const symMessages: any = {
    [sym]: () => {
      throw new Error('original failure under a symbol id')
    },
  }
  const tSym = createTranslate({ locale: 'en', messages: symMessages, cache: createTranslateCache() })
  try {
    tSym(sym as any)
  } catch (e: any) {
    console.log(
      `symbol id      -> ${e.constructor.name}: ${JSON.stringify(e.message)} | KanjouError=${e instanceof KanjouError} | cause=${e.cause} | messageId=${String(e.messageId)}`,
    )
  }

  // 2) Same via a symbol locale.
  const tLoc = createTranslate({
    locale: Symbol('sym-locale') as any,
    messages: { boom: () => { throw new Error('original failure under a symbol locale') } },
    cache: createTranslateCache(),
  })
  try {
    tLoc('boom')
  } catch (e: any) {
    console.log(
      `symbol locale  -> ${e.constructor.name}: ${JSON.stringify(e.message)} | KanjouError=${e instanceof KanjouError} | cause=${e.cause} | locale=${String(e.locale)}`,
    )
  }

  // 3) rtFn (exported) has the same interpolation.
  try {
    rtFn({ locale: 'en', cache: createTranslateCache(), functions: {} } as any, Symbol('fn') as any, 1)
  } catch (e: any) {
    console.log(`rtFn symbol    -> ${e.constructor.name}: ${JSON.stringify(e.message)} | KanjouError=${e instanceof KanjouError}`)
  }

  // 4) Fully typed: t.unsafe(dynamic string id) with a message that throws.
  const ids: [string, string][] = [
    ['quote+newline', 'evil"\nFAKE LOG LINE {"level":"fatal"}'],
    ['ansi', '\u001b[31mred\u001b[0m'],
    ['nul', 'a\u0000b'],
    ['10k chars', 'x'.repeat(10_000)],
  ]
  for (const [label, id] of ids) {
    const t = createTranslate({
      locale: 'en',
      messages: { [id]: () => { throw new Error('inner') } } as any,
      cache: createTranslateCache(),
    })
    try {
      t.unsafe(id)
    } catch (e: any) {
      const message: string = e.message
      console.log(
        `${label.padEnd(14)} -> len=${String(message.length)} ${JSON.stringify(message.length > 140 ? message.slice(0, 130) + '…' : message)}`,
      )
    }
  }
  ```
- **Actual output:**
  ```
  symbol id      -> TypeError: "Cannot convert a Symbol value to a string" | KanjouError=false | cause=undefined | messageId=undefined
  symbol locale  -> TypeError: "Cannot convert a Symbol value to a string" | KanjouError=false | cause=undefined | locale=undefined
  rtFn symbol    -> TypeError: "Cannot convert a Symbol value to a string" | KanjouError=false
  quote+newline  -> len=80 "Failed to format message \"evil\"\nFAKE LOG LINE {\"level\":\"fatal\"}\" for locale \"en\""
  ansi           -> len=55 "Failed to format message \"\u001b[31mred\u001b[0m\" for locale \"en\""
  nul            -> len=46 "Failed to format message \"a\u0000b\" for locale \"en\""
  10k chars      -> len=10043 "Failed to format message \"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…"
  ```
  (Compare the same failure with a string id: `KanjouFormatError: Failed to format message "boom" for locale "en"`, `KanjouError=true`, `cause=the real error`.)
- **Possible fix:** coerce/validate the id and locale *once*, outside the throw, into a safe display string: `const displayId = typeof id === 'string' ? id : safeToString(id)` where `safeToString` catches `String()` failures and falls back to `typeof id`; then escape control characters (or `JSON.stringify`) and cap the length (e.g. 200 chars) before embedding. Store the same safe value in `details.messageId` so the field really is a string, and wrap the whole construction in a last-resort `try` so the original error is never lost.

---

### BUG-core-14: `KanjouFormatError` has no serialisation contract, so `JSON.stringify` drops `message`/`cause` while `structuredClone` drops `locale`/`messageId`/`name`
- **Severity:** low
- **Location:** `packages/core/src/errors.ts:2-23`
- **Repro:** [`repro/low-core-1.mjs`](../repro/low-core-1.mjs) — case `BUG-core-14`.
- **What's wrong:** The only enumerable own properties of a `KanjouFormatError` are `name`, `locale` and `messageId` (the class assigns `name`, and the two detail fields are class fields); `message` and `cause` are the non-enumerable `Error` properties. There is no `toJSON` anywhere in the package. Consequently `JSON.stringify(err)` yields `{"name":"KanjouFormatError","locale":"en","messageId":"boom"}` — a payload that *looks* like a complete structured error but has lost the human-readable reason and the `cause`. `{ ...err }`/`Object.assign({}, err)` behave the same. The RFC-8785-ish structured-clone route has the opposite failure: `structuredClone(err)` yields a plain `Error` (`name === "Error"`) with `message` and `cause` but `locale === undefined` and `messageId === undefined`. So neither standard transport preserves the documented metadata, and the two disagree about which half survives. The fields are also writable at runtime (`err.messageId = 'rewritten'` succeeds), so `Object.assign`-style decoration can corrupt an already-thrown error.
- **Why it's a bug:** `runtime-api.md:64-66` advertises these errors as *structured* and names `locale`, `messageId` and `cause` as the metadata. A "structured" error that cannot be logged or transported without silently losing half of those fields is a real operational gap: `JSON.stringify(err)` is the default in many loggers and in HTTP/SSE error payloads, and worker/`postMessage` paths use structured clone. The half-populated JSON is worse than an empty one because consumers reasonably treat the missing `message` as "no message". Severity is low because `Error#message`/`#cause` being non-enumerable is stock JS behaviour and callers can map fields manually; the defect is that core neither provides a `toJSON`/`code` payload nor documents the limitation.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-14.ts
  import {
    createTranslate,
    createTranslateCache,
    KanjouFormatError,
  } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const t = createTranslate({
    locale: 'en',
    messages: { boom: () => { throw new TypeError('the real reason') } },
    cache: createTranslateCache(),
  })
  let err: any
  try {
    t('boom')
  } catch (e) {
    err = e
  }

  console.log('class:', err.constructor.name, '| instanceof KanjouFormatError:', err instanceof KanjouFormatError)
  console.log('toJSON:', typeof err.toJSON)
  console.log('Object.keys:', JSON.stringify(Object.keys(err)))
  console.log('own props:', JSON.stringify(Object.getOwnPropertyNames(err)))
  console.log('message enumerable:', Object.getOwnPropertyDescriptor(err, 'message')!.enumerable)
  console.log('cause enumerable:', Object.getOwnPropertyDescriptor(err, 'cause')!.enumerable)
  console.log('locale enumerable:', Object.getOwnPropertyDescriptor(err, 'locale')!.enumerable)

  console.log('\nJSON.stringify(err):')
  console.log(JSON.stringify(err))

  const json = JSON.parse(JSON.stringify(err))
  console.log('reparsed keys:', JSON.stringify(Object.keys(json)), '| message =', json.message, '| cause =', json.cause)

  const spread = { ...err }
  console.log('spread keys:', JSON.stringify(Object.keys(spread)), '| message =', (spread as any).message)

  const clone: any = structuredClone(err)
  console.log('\nstructuredClone: name =', clone.name, '| message =', JSON.stringify(clone.message))
  console.log('structuredClone: locale =', clone.locale, '| messageId =', clone.messageId, '| cause =', clone.cause?.message)

  console.log('\nfields writable:', (() => { err.messageId = 'rewritten'; return err.messageId })())
  ```
- **Actual output:**
  ```
  class: KanjouFormatError | instanceof KanjouFormatError: true
  toJSON: undefined
  Object.keys: ["name","locale","messageId"]
  own props: ["stack","message","cause","name","locale","messageId"]
  message enumerable: false
  cause enumerable: false
  locale enumerable: true

  JSON.stringify(err):
  {"name":"KanjouFormatError","locale":"en","messageId":"boom"}
  reparsed keys: ["name","locale","messageId"] | message = undefined | cause = undefined
  spread keys: ["name","locale","messageId"] | message = undefined

  structuredClone: name = Error | message = "Failed to format message \"boom\" for locale \"en\""
  structuredClone: locale = undefined | messageId = undefined | cause = the real reason

  fields writable: rewritten
  ```
- **Possible fix:** add a `toJSON()` to `KanjouError`/`KanjouFormatError` that returns `{ name, message, ...details, cause: normaliseCause(cause) }` (and optionally `code`), and document that custom properties are not preserved by `structuredClone`/`postMessage`. Alternatively define `message`/`cause` as enumerable own properties and make `locale`/`messageId` non-writable, so at least one serialisation path is lossless and consistent.
