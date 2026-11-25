# Low — core (chunk 2)

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/low-core-2.mjs`](../repro/low-core-2.mjs).

---

### BUG-core-19: The public `Message`/`CompiledMessage` declarations do not match the renderers the generator emits: `runtime` is declared optional (type-legal call → `TypeError`) and `CompiledRichMessage.render` rejects the generated union-returning implementation
- **Severity:** low
- **Location:** `packages/core/src/types.ts:82-92` (`CompiledMessage`, `CompiledPartsMessage`, `CompiledRichMessage`, `Message`); producer `packages/generator/src/compiler.ts:1135-1216` / emitted form verified from `compileMessages()`
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-19`.
- **What's wrong:** Two independent mismatches in the same public union:
  1. `CompiledMessage = (values?: Record<string, any>, runtime?: MessageContext) => string` and `CompiledPartsMessage.parts(...)` declare the second argument **optional**, but every generated renderer that needs a formatting helper dereferences it. `compileMessages({ num: '{$n :number}' })` emits `num:(v,r)=>`${_rn(r,v?.n,undefined,"{$n}")}`` and `_rn` reads `ctx.cache`; calling the message with only values (which the type accepts) throws `TypeError: Cannot read properties of undefined (reading 'cache')`. `t.messages[id]` is typed `Message`, and `Message`/`CompiledMessage` are exported, so the type-legal one-argument call is reachable from the public surface.
  2. `CompiledRichMessage.render` is declared as two overloads discriminated by the literal `asParts: false | true`, but the generator emits a single implementation `custom:{render:(v,r,p)=>p?[...parts]:`${text}`}` whose third parameter is `boolean` and whose return type is `string | MessagePart[]`. That function cannot be assigned to `CompiledRichMessage` (nor to `Message`), so the declaration cannot represent the compiler's own output for custom functions that can produce parts (the only messages the generator emits in this shape). Generated JS avoids the check by being untyped, but a hand-written message, a `checkJs` project, or any TS facade over the compiled module gets a spurious type error.
- **Why it's a bug:** these are the package's declared contracts for the objects it tells the generator/plugin to produce. An optional parameter that the implementation requires is an unsoundness (a type-legal call crashes with a raw `TypeError`), and an overload type that rejects the compiler's own emitted object is a declaration bug even when JS hides it. Severity is low because normal consumers pass messages straight to `createTranslate`, which always supplies the runtime, and the direct-call pattern is not documented; the `render` half only bites `checkJs`/hand-written messages.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/final/message/consumer.ts
  import type { CompiledMessage, Message, MessageContext, MessagePart } from '@kanjou/core'

  declare const compiled: CompiledMessage
  const s1: string = compiled({ n: 1 })
  const s2: string = compiled()        // accepted although the renderer needs `runtime`

  // shape emitted by compileMessages for a custom function that returns toParts():
  const render = (
    values: Record<string, any> | undefined,
    runtime: MessageContext,
    asParts: boolean,
  ): string | MessagePart[] => (asParts ? [] : 'x')
  const rich: Message = { render }     // rejected by CompiledRichMessage

  // /tmp/opencode/core/final/message/runtime.ts
  import messages from './generated.mjs'   // compileMessages({ num: '{$n :number}' })
  const num = messages.num as (values?: Record<string, any>) => string
  try { console.log(num({ n: 1 })) } catch (e: any) { console.log(e.constructor.name + ': ' + e.message) }
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json
  consumer.ts(13,25): error TS2322: Type '(values: Record<string, any> | undefined, runtime: MessageContext, asParts: boolean) => string | MessagePart[]' is not assignable to type '{ (values: Record<string, any> | undefined, runtime: MessageContext, asParts: false): string; (values: Record<string, any> | undefined, runtime: MessageContext, asParts: true): MessagePart<...>[]; }'.
    Type 'string | MessagePart[]' is not assignable to type 'string'.
      Type 'MessagePart[]' is not assignable to type 'string'.

  $ node --import /tmp/opencode/_harness/register.mjs runtime.ts
  TypeError: Cannot read properties of undefined (reading 'cache')
  ```
- **Possible fix:** make `runtime: MessageContext` required on `CompiledMessage`/`CompiledPartsMessage` (or split runtime-free messages into a separate type produced by the `plain`/`simple` tiers that do not use it), and declare `CompiledRichMessage.render` as `(values, runtime, asParts: boolean) => string | MessagePart[]` — or make the generator emit overload-shaped functions if the discriminated form is desired.

---

### BUG-core-21: `package.json` has no top-level `types`/`main`, so TypeScript `moduleResolution: node10` (still the default in many TS 4/5 `tsconfig.json` files) cannot resolve `@kanjou/core` at all
- **Severity:** low
- **Location:** `packages/core/package.json:15-20` (only an `exports` map; no `main`, `module`, `types`, `typings` or `typesVersions`)
- **Duplicates merged:** `BUG-generator-31` (no node10 `types`/`main` entry — same packaging policy), `BUG-plugin-26` (no node10 `types`/`main` entry — same packaging policy)
- **Repro:** [`repro/low-core-2.mjs`](../repro/low-core-2.mjs) — case `BUG-core-21`.
- **What's wrong:** `exports` is ignored by the legacy `node`/`node10` resolver. TS then looks for `types`/`typings`, then `main` + `.d.ts`, then `index.d.ts` in the package root — none exist (`index.d.ts` lives only at `dist/index.d.mts`). A consumer with `"moduleResolution": "node"` gets `TS2307: Cannot find module '@kanjou/core'` even though the package is installed. Verified with TypeScript 5.9.3 (TS 7 removed the mode, so this only affects the still-widely-used TS ≤5.x configurations). `moduleResolution: bundler`, `node16` and `nodenext` all resolve and type-check correctly.
- **Why it's a bug:** `@kanjou/core` is the runtime package that all apps install; the other packages' `engines.node >= 20` sets a runtime floor, but nothing documents a *TypeScript* floor or a required `moduleResolution`. An older app that only adds `@kanjou/react`/`@kanjou/core` and runs `tsc` gets a hard module-resolution error with no hint that the package has no legacy entry. The fix is one field and cannot break the modern paths. Severity is low because the error is immediate and the fix/diagnosis is simple, and modern Vite/Next templates use `bundler`/`node16`; ESM-only packaging is the repo-wide choice.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/final/node10/consumer.ts
  import { createTranslate } from '@kanjou/core'
  const t = createTranslate({ locale: 'en', messages: { hi: 'Hi' } })
  console.log(t('hi'))
  // tsconfig: { "module": "esnext", "moduleResolution": "node" }
  ```
- **Actual output:**
  ```
  $ node /tmp/opencode/core/ts59/package/bin/tsc -p tsconfig.json
  consumer.ts(1,33): error TS2307: Cannot find module '@kanjou/core' or its corresponding type declarations.
    There are types at '/tmp/opencode/core/final/node10/node_modules/@kanjou/core/dist/index.d.mts', but this result could not be resolved under your current 'moduleResolution' setting. Consider updating to 'node16', 'nodenext', or 'bundler'.
  ```
- **Possible fix:** add `"types": "./dist/index.d.mts"` (and optionally `"main": "./dist/index.mjs"`) at the top level of `package.json`; `exports` keeps precedence for modern resolvers. Alternatively document the minimum TypeScript/moduleResolution in the README.
