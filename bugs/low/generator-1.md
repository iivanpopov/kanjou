# Low — generator (chunk 1)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs).

---

### BUG-generator-6: `timeZone=input` is accepted by the compiler but silently ignored (formats in the host time zone)
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:493-496` (`if (val.type === 'literal' && val.value === 'input') continue`) together with `packages/core/src/runtime.ts:102-115` (`parseDateOperand` never reads operand `options`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-6`.
- **What's wrong:** For `:date`/`:time`/`:datetime`, the MF2 draft function and the repo's own skill docs (`skills/messageformat-2/references/functions.md:82`: "Unicode calendar id / IANA zone or `input`") document the special `timeZone=input` value, meaning "use the time zone carried by the operand". The compiler recognizes the literal and deliberately drops it (`continue`), apparently expecting the runtime to handle it — but the runtime's `parseDateOperand` only calls `valueOf()` and never looks at the operand's `options.timeZone`. Result: the option has no effect and the message is formatted in the process's local time zone, silently producing a different wall-clock time than the reference implementation (and than the message author asked for). No error is raised, so this is a silent wrong-output bug rather than a missing-feature error.
- **Why it's a bug:** A documented option value is accepted, compiled, and then ignored. Formatting a timestamp in the wrong zone is silent data corruption in user-visible text. (`calendar=input` has the same problem.)
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-timezone-input.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import { MessageFormat } from 'messageformat'
  import { DraftFunctions } from 'messageformat/functions'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')

  const src = '{$d :time timeZone=input}'
  const code = compileMessages({ m: src }, 'repro.ts')
  fs.mkdirSync('/tmp/opencode/generator/out', { recursive: true })
  fs.writeFileSync('/tmp/opencode/generator/out/tz.mjs', code)
  const mod = await import('/tmp/opencode/generator/out/tz.mjs?1')
  const t = createTranslate({ locale: 'en', messages: mod.default })

  const date = new Date('2020-03-05T13:45:00Z')
  const withZone = { valueOf: () => date, options: { timeZone: 'America/New_York' } }
  console.log('process TZ =', Intl.DateTimeFormat().resolvedOptions().timeZone)
  console.log('kanjou:', JSON.stringify(t('m' as any, { d: withZone } as any)))
  const mf = new MessageFormat('en', src, { bidiIsolation: 'none', functions: DraftFunctions } as any)
  console.log('mf2   :', JSON.stringify(mf.format({ d: withZone } as any)))
  ```
- **Actual output:**
  ```
  generated: import {rtDate as _rd} from '@kanjou/core';
  const _c0=[{hour:"numeric",minute:"numeric"},"{\"hour\":\"numeric\",\"minute\":\"numeric\"}"];
  export default {m:(v,r)=>`${_rd(r,v?.d,_c0,"{$d}")}`}
  process TZ = Europe/Kiev
  kanjou (operand tz America/New_York): "3:45 PM"
  mf2    (operand tz America/New_York): "8:45 AM"
  ```
  (`13:45Z` is `15:45` in Kiev and `08:45` in New York; kanjou ignored the requested America/New_York zone.)
- **Possible fix:** Either implement it (have `parseDateOperand`/`rtDate` read `options.timeZone` when the compiled options contain the `input` marker, e.g. emit a distinct runtime option) or reject `timeZone=input`/`calendar=input` at compile time with a `KanjouMessageError` instead of dropping the option.

---

### BUG-generator-8: `default: true` interop leaks jiti errors and silently accepts locale files without a default export
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:77-96` (`load` calls `jiti.import(filePath, { default: true })`; the `result === null || result === undefined` guard is never reached)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-8`.
- **What's wrong:** `load()` relies on jiti's `default: true` interop instead of unwrapping `mod.default` itself. Two consequences:
  1. For a locale file exporting `null`, `jiti.import(..., { default: true })` throws an internal `TypeError: Cannot read properties of null (reading 'then')` before returning, so the loader wraps that message verbatim: `Failed to load locale file "…": Cannot read properties of null (reading 'then')`. For `export default undefined`, jiti falls back to the module namespace, producing `message "default" must be a string, received undefined`. Both are inconsistent with the clear messages the loader produces for `false`/`0` (`default export must be a plain object…`), and the `if (result === null || result === undefined) return {}` branch intended to handle them is dead code.
  2. When a file has **no default export at all**, jiti returns the module namespace, so named string exports are silently accepted as messages: a helper module `locales/constants.ts` containing `export const DEFAULT_LOCALE = 'en'` becomes a phantom locale named `constants` with messages `DEFAULT_LOCALE`/`VERSION`, gets compiled to `generated/constants.js`, and is added to the generated `Register['locale']` union. Nothing warns that the documented `export default { … }` contract was not met.
- **Why it's a bug:** A trivial authoring mistake either surfaces an internal module-loader exception (`reading 'then'`) or silently produces a bogus locale/messages that flow all the way into compiled output and type declarations.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-null-export.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'

  const jiti = createJiti(import.meta.url)
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const { KanjouLoadError }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/errors.ts')

  const root = '/tmp/opencode/generator/fx-null-export'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  for (const [name, src] of [
    ['null.ts', 'export default null\n'],
    ['undefined.ts', 'export default undefined\n'],
    ['false.ts', 'export default false\n'],
    ['zero.ts', 'export default 0\n'],
  ] as const) {
    fs.writeFileSync(`${root}/${name}`, src)
    try {
      console.log(name, 'loaded ->', JSON.stringify(await loader.load(`${root}/${name}`)))
    } catch (e: any) {
      console.log(name.padEnd(14), 'THREW', e.name + ':', JSON.stringify(e.message), '| isKanjouLoadError=', e instanceof KanjouLoadError, '| cause=', e.cause?.constructor?.name + ': ' + e.cause?.message)
    }
  }

  // /tmp/opencode/generator/probe34.ts (missing default export)
  // locales/en.ts -> export default { hi: "Hi" }
  // locales/constants.ts -> export const DEFAULT_LOCALE = 'en'; export const VERSION = '1.0'
  // config: { localesDir: './locales', dts: { outDir: './gen' }, prettier: false }
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const path = await import('node:path')
  const root2 = '/tmp/opencode/generator/fx-nodefault'
  // (files written as described above)
  const cfg = getConfig({}, root2)
  const all = await loader.readAllLocales(cfg.localesDir)
  console.log('locales =', JSON.stringify(all.locales))
  console.log('constants messages =', JSON.stringify(await loader.load(all.localeFiles.find((f: any) => f.name === 'constants'))))
  console.log('compile =', (await new Generator(cfg).compile()).map((r: any) => path.relative(root2, r.outputFile)))
  ```
- **Actual output:**
  ```
  null.ts        THREW KanjouLoadError: "Failed to load locale file \"/tmp/opencode/generator/fx-null-export/null.ts\": Cannot read properties of null (reading 'then')" | isKanjouLoadError= true | cause= TypeError: Cannot read properties of null (reading 'then')
  undefined.ts   THREW KanjouLoadError: "Invalid locale file \"/tmp/opencode/generator/fx-null-export/undefined.ts\": message \"default\" must be a string, received undefined" | isKanjouLoadError= true | cause= undefined: undefined
  false.ts       THREW KanjouLoadError: "Invalid locale file \"/tmp/opencode/generator/fx-null-export/false.ts\": default export must be a plain object mapping message keys to strings" | isKanjouLoadError= true | cause= undefined: undefined
  zero.ts        THREW KanjouLoadError: "Invalid locale file \"/tmp/opencode/generator/fx-null-export/zero.ts\": default export must be a plain object mapping message keys to strings" | isKanjouLoadError= true | cause= undefined: undefined
  ```
  and, for the missing-default-export helper file:
  ```
  locales = ["constants","en"]
  constants messages = {"DEFAULT_LOCALE":"en","VERSION":"1.0"}
  compile = [ 'generated/constants.js', 'generated/en.js' ]
  dts locale line:           locale: "constants" | "en";
  ```
- **Possible fix:** Import without the interop shortcut (`const mod = await jiti.import(filePath)`), then take `mod.default`; validate that it is a non-null plain object and raise the existing `KanjouLoadError` otherwise (including a specific message when `default` is absent). Only fall back to the namespace if named-export locales are an intentionally supported feature, and document it.

---

### BUG-generator-9: `hour12` is not inherited when a date/time declaration is re-annotated with a different date function
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:638-651` (`mergeDeclarationOptions`, cross-function date branch only copies `timeZone` and `calendar`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-9`.
- **What's wrong:** When a declaration's value is reused with a *different* date function, e.g. `.input {$d :time hour12=false}` then `.local $u = {$d :datetime}`, the generated code does not carry the source's `hour12` option into the new call. The reference implementation of the same draft functions (messageformat's `dateTimeImplementation`, which the generator otherwise mirrors) copies `calendar`, `hour12` (for non-`:date` targets) and `timeZone` from the operand's options, so mf2 renders `15:45` while kanjou renders `3:45 PM` — silently switching 24-hour input to 12-hour output. The same happens in the other direction (`:datetime hour12=false` → `:time`). `timeZone`/`calendar` *are* copied by the generator, so the omission of `hour12` in the same list looks like an oversight.
- **Why it's a bug:** A legal message renders a different (AM/PM-flipped) time than the MF2 reference implementation because a declaration option is lost during codegen; no error or warning is emitted.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-hour12-inherit.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import { MessageFormat } from 'messageformat'
  import { DraftFunctions } from 'messageformat/functions'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')

  const cases: [string, string][] = [
    ['time -> datetime', '.input {$d :time hour12=false}\n.local $u = {$d :datetime}\n{{{$u}}}'],
    ['datetime -> time', '.input {$d :datetime hour12=false}\n.local $u = {$d :time}\n{{{$u}}}'],
  ]
  const date = new Date('2020-03-05T13:45:00Z')

  for (const [label, src] of cases) {
    const code = compileMessages({ m: src }, 'repro.ts')
    fs.mkdirSync('/tmp/opencode/generator/out', { recursive: true })
    const file = `/tmp/opencode/generator/out/hour12-${label.replaceAll(' ', '-')}.mjs`
    fs.writeFileSync(file, code)
    const mod = await import(file + '?1')
    const t = createTranslate({ locale: 'en', messages: mod.default })
    console.log(label)
    console.log('  kanjou:', JSON.stringify(t('m' as any, { d: date } as any)))
    const mf = new MessageFormat('en', src, { bidiIsolation: 'none', functions: DraftFunctions } as any)
    console.log('  mf2   :', JSON.stringify(mf.format({ d: date } as any)))
  }
  ```
- **Actual output:**
  ```
  time -> datetime
    kanjou: "Mar 5, 2020, 3:45 PM"
    mf2   : "Mar 5, 2020, 15:45"
  datetime -> time
    kanjou: "3:45 PM"
    mf2   : "15:45"
  ```
- **Possible fix:** Add `hour12` to the cross-function copy list (it is harmless for `:date`, where the compiler ignores `hour12`), i.e. `for (const key of ['timeZone', 'calendar', 'hour12'] as const)`.

---

### BUG-generator-11: Chaining a date/time declaration with the same date function over-inherits formatting options
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:638-643` (`mergeDeclarationOptions`, `targetFnName === sourceFn` branch copies every option of the source declaration)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-11`.
- **What's wrong:** For same-function chains (`.input {$d :date fields=weekday}` + `.local $u = {$d :date}`), the compiler copies *all* source options into the new call, including formatting-style options (`fields`, `length`, `precision`, `timeZoneStyle`, …). The MF2 reference implementation deliberately does **not** inherit those: `dateTimeImplementation` copies only `calendar`, `hour12` and `timeZone` from the operand's options, so `{$d :date}` re-formats with default date fields. As a result, legal messages render differently: kanjou prints `Thu` (inherited `fields=weekday`) where mf2 prints `Mar 5, 2020`; `precision=hour` leaks into a later plain `:time` (`3 PM` vs `3:45 PM`); a later explicit `fields=month-day` keeps the earlier `length=long` (`March 5` vs `Mar 5`).
- **Why it's a bug:** The generator's entire `mergeDeclarationOptions` function exists to reproduce the reference implementation's option inheritance (the cross-function branch copies exactly mf2's `timeZone`/`calendar` set; see BUG-generator-9 for the missing `hour12`). The same-function branch over-inherits, so alias declarations silently change the formatting of the expression they are used in, diverging from the MF2 draft functions the library advertises. Expected behavior here is arguable (one could argue alias chaining *should* preserve the annotation), so this is marked low.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-date-decl-chain.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import { MessageFormat } from 'messageformat'
  import { DraftFunctions } from 'messageformat/functions'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')

  const cases: [string, string][] = [
    ['date -> date (fields)', '.input {$d :date fields=weekday}\n.local $u = {$d :date}\n{{{$u}}}'],
    ['date -> date (length)', '.input {$d :date length=long}\n.local $u = {$d :date fields=month-day}\n{{{$u}}}'],
    ['time -> time (precision)', '.input {$d :time precision=hour}\n.local $u = {$d :time}\n{{{$u}}}'],
    ['datetime -> datetime (precision)', '.input {$d :datetime timePrecision=second}\n.local $u = {$d :datetime}\n{{{$u}}}'],
  ]
  const date = new Date('2020-03-05T13:45:12Z')

  for (const [label, src] of cases) {
    const code = compileMessages({ m: src }, 'repro.ts')
    fs.mkdirSync('/tmp/opencode/generator/out', { recursive: true })
    const file = `/tmp/opencode/generator/out/chain-${label.replaceAll(/[^a-z]/g, '')}.mjs`
    fs.writeFileSync(file, code)
    const mod = await import(file + '?1')
    const t = createTranslate({ locale: 'en', messages: mod.default })
    const mf = new MessageFormat('en', src, { bidiIsolation: 'none', functions: DraftFunctions } as any)
    console.log(label.padEnd(32), 'kanjou=', JSON.stringify(t('m' as any, { d: date } as any)), ' mf2=', JSON.stringify(mf.format({ d: date } as any)))
  }
  ```
- **Actual output:**
  ```
  date -> date (fields)            kanjou= "Thu"  mf2= "Mar 5, 2020"
  date -> date (length)            kanjou= "March 5"  mf2= "Mar 5"
  time -> time (precision)         kanjou= "3 PM"  mf2= "3:45 PM"
  datetime -> datetime (precision) kanjou= "Mar 5, 2020, 3:45:12 PM"  mf2= "Mar 5, 2020, 3:45 PM"
  ```
- **Possible fix:** Make the same-function branch copy only the input-option keys that the reference implementation inherits (`timeZone`, `calendar`, plus `hour12` per BUG-generator-9), i.e. treat same-fn and cross-fn date merges uniformly, or document the intentional difference.

---

### BUG-generator-12: `:number roundingIncrement=…` compiles into an `Intl` call that always throws when used with the default fraction-digit settings
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:402-421` / `454-467` (`compileNumberLikeOptions`/`compileIntlOptions` emit the user's `roundingIncrement` as-is, without emitting a compatible `maximumFractionDigits`/`minimumFractionDigits`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-12`.
- **What's wrong:** `roundingIncrement` is a documented, valid `:number` option (`skills/messageformat-2/references/functions.md:17` lists `1, 2, 5, 10, 20, …`). The compiler emits it directly into the hoisted `Intl.NumberFormat` options (`{roundingIncrement:5}`). ECMA-402 rejects `roundingIncrement != 1` when the fraction-digit settings are the defaults (3/undefined): `Intl.NumberFormat` throws `RangeError: maximumFractionDigits value is out of range.` So `{$x :number roundingIncrement=5}` compiles fine but every render of that message fails with `KanjouFormatError`. The user gets no compile-time diagnostic and the option is unusable on its own. (For comparison, messageformat reports `bad-option`/uses its fallback text instead of throwing out of `format`.)
- **Why it's a bug:** A documented option value turns a message into a guaranteed runtime exception, discovered only in production. Expected behavior is arguably "the generated call should be valid" — the fix could be to pair the increment with compatible digit settings, or (safer) to reject this combination at compile time with `KanjouMessageError` (the package already validates other invalid message constructs at compile time).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-rounding-increment.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')

  const src = '{$x :number roundingIncrement=5}'
  const code = compileMessages({ m: src }, 'repro.ts')
  console.log('compiled:', code)
  fs.mkdirSync('/tmp/opencode/generator/out', { recursive: true })
  fs.writeFileSync('/tmp/opencode/generator/out/rounding.mjs', code)
  const mod = await import('/tmp/opencode/generator/out/rounding.mjs?1')
  const t = createTranslate({ locale: 'en', messages: mod.default })
  try {
    console.log('result:', JSON.stringify(t('m' as any, { x: 1234.5678 } as any)))
  } catch (e: any) {
    console.log('THREW', e.constructor.name + ':', e.message, '| cause:', e.cause?.constructor?.name + ': ' + e.cause?.message)
  }
  ```
- **Actual output:**
  ```
  compiled: import {rtNumber as _rn} from '@kanjou/core';
  const _c0=[{roundingIncrement:5},"{\"roundingIncrement\":5}"];
  export default {m:(v,r)=>`${_rn(r,v?.x,_c0,"{$x}")}`}
  THREW KanjouFormatError: Failed to format message "m" for locale "en" | cause: RangeError: maximumFractionDigits value is out of range.
  ```
- **Possible fix:** When `roundingIncrement` is present, emit compatible fraction-digit defaults (e.g. `maximumFractionDigits` derived from the increment, or 0), or validate the combination at compile time and throw `KanjouMessageError` explaining that `roundingIncrement` requires explicit `minimumFractionDigits`/`maximumFractionDigits`.
