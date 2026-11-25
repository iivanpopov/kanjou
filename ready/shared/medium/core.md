# Medium — core

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/medium-core.mjs`](../repro/medium-core.mjs).

---

### BUG-core-17: `@kanjou/core` and `@kanjou/generator`/`@kanjou/cli`/`@kanjou/plugin` ship two unrelated `KanjouError` hierarchies, so the documented "catch `KanjouError`" contract misses every build-time error in a normal app
- **Severity:** medium
- **Location:** `packages/core/src/errors.ts:2-7` (`KanjouError`) vs `packages/generator/src/errors/kanjou-error.ts:1-6` (a second, independent `KanjouError`), extended by `packages/cli/src/errors.ts` and `packages/plugin/src/errors.ts`; consumed in the same process by `@kanjou/generator` (`compileMessages`/`Generator.compile`), `@kanjou/cli` and `@kanjou/plugin`
- **Duplicates merged:** `BUG-generator-25` (second `KanjouError` hierarchy — same root cause, generator side)
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-17`.
- **What's wrong:** The reference doc promises one structured hierarchy across the toolchain: `skills/kanjou/references/runtime-api.md:64-66` — "Kanjou surfaces structured `KanjouError` subclasses with contextual metadata (such as `locale`, `messageId`, `filePath`, and `cause`) when **configuration loading, message compilation**, or runtime translation fails". `filePath`/`messageKey` only exist on the generator's class, so the doc is intentionally describing both packages as one taxonomy. At runtime they are two different classes: `@kanjou/generator` has no dependency on `@kanjou/core` (see `packages/generator/package.json`), so it defines its own `KanjouError`; `@kanjou/cli` and `@kanjou/plugin` extend that one, while `@kanjou/react` extends core's. Verified in one process: a parse error from `compileMessages({ bad: 'Hi {$x' })` is a `KanjouMessageError`, `name === 'KanjouMessageError'`, with `filePath`/`messageKey`, but `err instanceof (core.KanjouError) === false`; `new KanjouCliError(...)`/`new KanjouPluginError(...)` are likewise `false` against core's class; and a core runtime `KanjouFormatError` is `false` against the generator's class. `KanjouError === KanjouError` is `false` across packages. The `name` strings collide (`KanjouMessageError`, `KanjouCliError`, …) and both classes look identical to a log consumer, which makes the failure especially confusing: a `try/catch` that checks `instanceof KanjouError` imported from `@kanjou/core` (the only package a runtime app normally installs directly) silently misses compile/config errors and rethrows them.
- **Why it's a bug:** the documented error contract is cross-package, and every real project uses a bundler plugin/CLI at build time and core at runtime. With two hierarchies there is no single class a consumer can catch, and no exported union/base that both satisfy; `err.name` is not a reliable discriminator because the subclasses share names with core's. This is not the same as the dual-package (`dist` vs `src`) hazard noted in `BUGS-react.md`: these are two deliberately separate source hierarchies, reproducible with a single copy of each package. The Round-5 `Unconfirmed` note deferred it as "cross-package layering", but the behaviour is reproducible and contradicts the package's own documented contract, so it belongs in the list; the fix is architectural (a shared errors module / `@kanjou/errors` package, or re-exporting core's class from the generator).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-17.ts
  import { KanjouError as CoreKanjouError, createTranslate, createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import {
    compileMessages,
    KanjouError as GenKanjouError,
    KanjouMessageError as GenKanjouMessageError,
  } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { KanjouCliError } from '/home/user/architect/kanjou/packages/cli/dist/index.mjs'
  import { KanjouPluginError } from '/home/user/architect/kanjou/packages/plugin/dist/index.mjs'

  function describe(label: string, err: any) {
    console.log(
      `${label}: class=${err.constructor.name} name=${JSON.stringify(err.name)} instanceof(core.KanjouError)=${err instanceof CoreKanjouError} instanceof(gen.KanjouError)=${err instanceof GenKanjouError} message=${JSON.stringify(err.message)} keys=${JSON.stringify(Object.keys(err))}`,
    )
  }

  try { compileMessages({ bad: 'Hi {$x' }, 'locales/en.json') } catch (e: any) { describe('generator compile error', e) }
  describe('cli error', new KanjouCliError('cli boom', { localesDir: '/x' }))
  describe('plugin error', new KanjouPluginError('plugin boom', { virtualId: 'v' }))

  try { compileMessages({ bad: 'Hi {$x' }, 'locales/en.json') } catch (e: any) {
    if (e instanceof CoreKanjouError) console.log('consumer catch via core KanjouError: caught')
    else console.log('consumer catch via core KanjouError: MISSED ->', e.constructor.name)
  }

  const t = createTranslate({ locale: 'en', messages: { boom: () => { throw new Error('inner') } }, cache: createTranslateCache() })
  try { t('boom') } catch (e: any) { describe('core format error', e) }

  console.log('\ncore KanjouError === generator KanjouError:', CoreKanjouError === GenKanjouError)
  console.log('cli error reaches generator KanjouError:', new KanjouCliError('x') instanceof GenKanjouError)
  console.log('plugin error reaches generator KanjouError:', new KanjouPluginError('x') instanceof GenKanjouError)
  console.log('generator message error instanceof core:', new GenKanjouMessageError('m', 'f', 'k') instanceof CoreKanjouError)
  ```
- **Actual output:**
  ```
  generator compile error: class=KanjouMessageError name="KanjouMessageError" instanceof(core.KanjouError)=false instanceof(gen.KanjouError)=true message="Invalid message \"bad\" in \"locales/en.json\": Missing ' ' at 6" keys=["name","filePath","messageKey"]
  cli error: class=KanjouCliError name="KanjouCliError" instanceof(core.KanjouError)=false instanceof(gen.KanjouError)=true message="cli boom" keys=["name","localesDir","tsconfigPath"]
  plugin error: class=KanjouPluginError name="KanjouPluginError" instanceof(core.KanjouError)=false instanceof(gen.KanjouError)=true message="plugin boom" keys=["name","virtualId","searchPaths"]
  consumer catch via core KanjouError: MISSED -> KanjouMessageError
  core format error: class=KanjouFormatError name="KanjouFormatError" instanceof(core.KanjouError)=true instanceof(gen.KanjouError)=false message="Failed to format message \"boom\" for locale \"en\"" keys=["name","locale","messageId"]

  core KanjouError === generator KanjouError: false
  cli error reaches generator KanjouError: true
  plugin error reaches generator KanjouError: true
  generator message error instanceof core: false
  ```
- **Possible fix:** move the base class into a dependency-free shared module (e.g. `@kanjou/errors`, or `@kanjou/core/errors` with the generator depending on it for types only) and have generator/cli/plugin/react all extend that one class; or, until then, re-export the generator's `KanjouError` from `@kanjou/core` as the canonical class and make core's runtime errors extend it (no reverse dependency is needed if the base lives in core and the generator imports it). At minimum, document that `KanjouError` is per-package and that consumers must import the class from the package that throws.

---

### BUG-core-18: The generated `Register.messages` types for dotted variables cannot describe the nested values the runtime accepts (and literal-operand custom functions record no parts type)
- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:344-352` (`recordVariable` stores the AST variable name verbatim) and `:354-373` (the `visit` callbacks only record operands whose `expr.arg.type === 'variable'`), consumed as `packages/core/src/types.ts:244-256` (`MessageValues`) and `:96-105` (`InferPartsType`); the emitted file is `locales.kanjou.d.ts` (`generator.ts:387-457`)
- **Duplicates merged:** `BUG-generator-28` (dotted-variable typing — same root cause, generator side)
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-18`.
- **What's wrong:** For a message with a dotted variable such as `{ 'user.dot': 'Hello {$user.name}' }`, `kanjou generate` emits `messages: { 'user.dot': { 'user.name': DefaultMessageValue } }` (verified against the real `Generator.emitDts()`; the key is the raw AST name, dots included). `MessageValues<'user.dot'>` therefore becomes `{ 'user.name': string | number }`, so the typed callable only accepts the flattened quoted key. The runtime accepts **both** shapes: the simple-tier renderer is `_c0(v,"user.name")`, generated by `compiler.ts`, which first checks `Object.hasOwn(o, p)` (flat `{'user.name': …}`) and otherwise walks `o.user.name`; `compilation-and-setup.md:9` documents "supports dotted variable paths (`v?.user?.name` and flat `v?.["user.name"]`)". Result: `t('user.dot', { user: { name: 'Ada' } })` — the natural, documented form — is a compile error, while both forms render "Hello Ada". A second, related gap: a custom function used on a **literal** operand (`{|x| :bold}`) records no variable at all, so the generated type is `{}` and `InferPartsType<'m'>` is `never` although the runtime renderer emits `MessagePart<'b'>` objects from `toParts()`. The type then excludes a value the runtime produces (an unsound narrow), e.g. `t.parts('litcustom')` is `MessagePart<never>[]` while the returned part is `{ type: 'b', value: 'BOLD' }`.
- **Why it's a bug:** `Register.messages` is the only typed contract for `t(id, values)` and `t.parts(id)`. The generator is the producer of that contract, and it silently publishes a contract that disagrees with the AOT renderer it also produces and with the documented value shapes. The mismatch is not a matter of strictness: the nested form works at runtime and is the form users write for `{$user.name}`, but only the undocumented flattened key compiles; the workaround (`{'user.name': …}`) is guessable only from the type error. The literal-operand case goes the other way and under-reports parts, so a typed consumer cannot narrow to the part the runtime actually returned. Severity is medium (type-level only, workarounds exist, no wrong runtime output), but it defeats the "fully type-safe / compile-time validation of values" selling point for two ordinary message shapes.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/final/dotted/register.d.ts — exactly what Generator.emitDts() writes
  import type { DefaultMessageValue } from '@kanjou/core'
  declare module '@kanjou/core' {
    export interface Register {
      locale: 'en'
      flatLocales: 'en'
      localeNamespaces: {}
      messages: { 'user.dot': { 'user.name': DefaultMessageValue } }
    }
  }

  // /tmp/opencode/core/final/dotted/consumer.ts
  import { createTranslate } from '@kanjou/core'
  const t = createTranslate({ locale: 'en', messages: {} })
  t('user.dot', { user: { name: 'Ada' } })   // documented + runtime-supported
  t('user.dot', { 'user.name': 'Ada' })      // only form accepted by the types

  // runtime.ts (generated module from Generator.compile() for the same locale file)
  import { createTranslate, createTranslateCache } from '@kanjou/core'
  import messages from './generated.mjs'
  const rt = createTranslate({ locale: 'en', messages, cache: createTranslateCache() })
  console.log('nested:', rt('user.dot', { user: { name: 'Ada' } }))
  console.log('flat  :', rt('user.dot', { 'user.name': 'Ada' }))
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json
  consumer.ts(3,17): error TS2353: Object literal may only specify known properties, and 'user' does not exist in type '{ 'user.name': DefaultMessageValue; }'.

  $ node --import /tmp/opencode/_harness/register.mjs runtime.ts
  nested: Hello Ada
  flat  : Hello Ada
  ```
  (Literal-operand parts, same generator: emitted `"litcustom": { }`, `InferPartsType<'litcustom'>` asserted equal to `never` compiles with no error, while `t.parts('litcustom')` at runtime returns `[{"type":"b","value":"BOLD"}]`.)
- **Possible fix:** in `buildDtsStructure`, turn dotted names into nested type properties (`user: { name: DefaultMessageValue }`) — or accept both by emitting `user: { name: … }` and `'user.name': …` — and document the canonical shape. For literal operands, record the function reference at message level (e.g. a synthetic `__parts` key read by `InferPartsType`) so parts from literal-operand custom functions are modelled.
