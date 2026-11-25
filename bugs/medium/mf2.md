# Medium — mf2

Deduplicated from `BUGS-mf2-conformance.md`.

Chunk repro: [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs).

---

### BUG-mf2-2: Date/time functions ignore the operand's `timeZone` / `calendar` / `hour12` options
- **Severity:** medium
- **Location:** `packages/core/src/runtime.ts:102-115` (`parseDateOperand`), `packages/core/src/runtime.ts:128-137` (`rtDate`), `packages/core/src/runtime.ts:178-225` (`rtDateOpts`); compiler path `packages/generator/src/compiler.ts:488-504` and `:638-651`
- **Repro:** [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs) — case `BUG-mf2-2`.
- **What's wrong:** the MF2 date/time contract has the same operand-options protocol as the numeric
  functions: a resolved date value may carry `options` (`timeZone`, `calendar`, `hour12`), and the
  reference copies them onto the formatter (and treats an expression `timeZone` that conflicts with
  the operand's as `bad-option` → fallback). Kanjou's `parseDateOperand` only keeps the converted
  `Date`, so:
  - `{$d :time}` with an operand `{ valueOf: () => date, options: { timeZone: 'America/New_York' } }`
    is formatted in the **host** zone (`3:45 PM` on this `Europe/Kiev` host) instead of `8:45 AM`;
  - `calendar: 'buddhist'` is ignored (`Mar 5, 2020` vs `Mar 5, 2563 BE`) and `hour12: false` is
    ignored (`3:45 PM` vs `15:45`);
  - `{$d :time timeZone=UTC}` with the conflicting operand zone prints `1:45 PM` where MF2 falls back
    to `{$d}`;
  - the documented `timeZone=input` form is still ignored.
  This is the general form of the same code path as `BUG-generator-6`; that bug is specifically about
  the compiler dropping `timeZone=input`, and its first suggested fix (implement `input`) would not
  fix the plain `{$d :time}` / `calendar` / `hour12` cases here, so this is reported separately with a
  cross-reference.
- **Why it's a bug:** formatting an instant in the wrong zone or calendar is silent user-visible data
  corruption, and the reference's fallback on conflicting annotations is part of MF2 semantics.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-2.ts
  import { show } from './common.ts'

  const d = new Date('2020-03-05T13:45:00Z')
  await show('timeZone', '{$d :time}', { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } })
  await show('calendar', '{$d :date}', { d: { valueOf: () => d, options: { calendar: 'buddhist' } } })
  await show('hour12', '{$d :datetime}', { d: { valueOf: () => d, options: { hour12: false } } })
  await show('tz-conflict', '{$d :time timeZone=UTC}', { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } })
  await show('tz-input', '{$d :time timeZone=input}', { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } })
  ```
- **Actual output:**
  ```
  host time zone: Europe/Kiev
  [timeZone] "{$d :time}"  values={"d":{"valueOf":"<fn>","options":{"timeZone":"America/New_York"}}}
    kanjou: "3:45 PM"
    mf2   : "8:45 AM"
  [calendar] "{$d :date}"  values={"d":{"valueOf":"<fn>","options":{"calendar":"buddhist"}}}
    kanjou: "Mar 5, 2020"
    mf2   : "Mar 5, 2563 BE"
  [hour12] "{$d :datetime}"  values={"d":{"valueOf":"<fn>","options":{"hour12":false}}}
    kanjou: "Mar 5, 2020, 3:45 PM"
    mf2   : "Mar 5, 2020, 15:45"
  [tz-conflict] "{$d :time timeZone=UTC}"  values={"d":{"valueOf":"<fn>","options":{"timeZone":"America/New_York"}}}
    kanjou: "1:45 PM"
    mf2   : "{$d}"
  [tz-input] "{$d :time timeZone=input}"  values={"d":{"valueOf":"<fn>","options":{"timeZone":"America/New_York"}}}
    kanjou: "3:45 PM"
    mf2   : "8:45 AM"
  ```
- **Possible fix:** make `parseDateOperand` return `{ value, options }`; in `rtDate` merge
  `options.calendar` / `options.hour12` / `options.timeZone` into the `Intl.DateTimeFormat` options
  (expression values win), reproduce the reference's "time zone conversion is not supported" fallback
  when an explicit expression `timeZone` differs from the operand's, and implement `timeZone=input` /
  `calendar=input` (see BUG-generator-6).

### BUG-mf2-3: `:string` renders `null` as `""` and string selectors match the empty key
- **Severity:** medium
- **Location:** `packages/core/src/runtime.ts:291-304` (`rtStr`), reached from `packages/generator/src/compiler.ts:666-693` (`:string` compilation) and `packages/generator/src/compiler.ts:1091-1093` (string selector dispatch)
- **Repro:** [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs) — case `BUG-mf2-3`.
- **What's wrong:** MF2's `:string` function formats the string representation of its operand and only
  treats `undefined` as empty (`string()` in the reference: `operand === undefined ? '' : String(operand)`).
  Kanjou's `rtStr` special-cases both `null` and `undefined` to `''`. Consequently
  `{$n :string}` with `n = null` renders `""` instead of `"null"`, and in
  `.input {$s :string} .match $s` a `null` value is selected as the **empty-string** key (`||`) instead
  of the `|null|` key.
- **Why it's a bug:** `null` and `undefined` are distinct MF2 values (`undefined` means "no value",
  `null` is a value whose string representation is `"null"`); the divergence changes both formatted
  text and `.match` variant selection. Unlike the `null`-vs-`{$x}` case (where the reference itself
  crashes on `null`), `:string` is well-defined in the reference and returns `"null"`.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-3.ts
  import { show } from './common.ts'

  await show('string-null', '{$n :string}', { n: null })
  await show('string-undefined', '{$n :string}', { n: undefined })
  await show(
    'select-null',
    '.input {$s :string}\n.match $s\n|null| {{null-key}}\n|| {{empty-key}}\n* {{fallback}}',
    { s: null },
  )
  ```
- **Actual output:**
  ```
  [string-null] "{$n :string}"  values={"n":null}
    kanjou: ""
    mf2   : "null"
  [string-undefined] "{$n :string}"  values={}
    kanjou: ""
    mf2   : ""
  [select-null] ".input {$s :string}\n.match $s\n|null| {{null-key}}\n|| {{empty-key}}\n* {{fallback}}"  values={"s":null}
    kanjou: "empty-key"
    mf2   : "null-key"
  ```
- **Possible fix:** in `rtStr` (and the string-selector path) return `''` only for `undefined` and
  `String(null)` → `'null'` for `null`; keep `rtVal`'s existing `null → fallback` behaviour by
  handling `null` before delegating to `rtStr` (it already does).

### BUG-mf2-4: `NaN` is treated as a missing numeric operand instead of being formatted
- **Severity:** medium
- **Location:** `packages/core/src/runtime.ts:86-90` (`parseNumberOperand` maps `NaN` to `null`), with `packages/core/src/runtime.ts:139-143`, `:227-249`
- **Repro:** [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs) — case `BUG-mf2-4`.
- **What's wrong:** `parseNumberOperand` returns `null` for `typeof value === 'number' && Number.isNaN(value)`.
  The reference's `readNumericOperand` accepts any `number`, including `NaN`, and `Intl` formats it
  (`NaN`, `$NaN`, `NaN%`). Selection is also affected: the reference's selector yields the exact key
  `"NaN"` (`String(NaN)`) or the plural category `"other"`, while kanjou treats the value as
  unselectable and falls to the `*` variant.
- **Why it's a bug:** real runtime data can be `NaN` (e.g. `Number(undefined)`, a failed parse). MF2
  and the reference define the output as the formatted `NaN`, and a `.match` on a `NaN` operand can
  legitimately choose an `other`/`NaN` variant. Kanjou instead emits the fallback placeholder or a
  different variant, which is silent misrendering. Severity is medium rather than high because it
  requires a non-finite value at runtime, but the divergence is deterministic and also changes
  `.match` selection.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-4.ts
  import { show } from './common.ts'

  await show('number', '{$n :number}', { n: NaN })
  await show('integer', '{$n :integer}', { n: NaN })
  await show('percent', '{$n :percent}', { n: NaN })
  await show('currency', '{$n :currency currency=USD}', { n: NaN })
  await show('unannotated', '{$n}', { n: NaN })
  await show('select-exact', '.input {$n :number}\n.match $n\nNaN {{nan}}\n* {{fallback}}', { n: NaN })
  await show('select-category', '.input {$n :number}\n.match $n\nother {{other}}\n* {{fallback}}', { n: NaN })
  ```
- **Actual output:**
  ```
  [number] "{$n :number}"  values={"n":"<number NaN>"}
    kanjou: "{$n}"
    mf2   : "NaN"
  [integer] "{$n :integer}"  values={"n":"<number NaN>"}
    kanjou: "{$n}"
    mf2   : "NaN"
  [percent] "{$n :percent}"  values={"n":"<number NaN>"}
    kanjou: "{$n}"
    mf2   : "NaN%"
  [currency] "{$n :currency currency=USD}"  values={"n":"<number NaN>"}
    kanjou: "{$n}"
    mf2   : "$NaN"
  [unannotated] "{$n}"  values={"n":"<number NaN>"}
    kanjou: "{$n}"
    mf2   : "NaN"
  [select-exact] ".input {$n :number}\n.match $n\nNaN {{nan}}\n* {{fallback}}"  values={"n":"<number NaN>"}
    kanjou: "fallback"
    mf2   : "nan"
  [select-category] ".input {$n :number}\n.match $n\nother {{other}}\n* {{fallback}}"  values={"n":"<number NaN>"}
    kanjou: "fallback"
    mf2   : "other"
  ```
  (The `values=` printer renders the real `NaN` number as `<number NaN>`; the repro sources pass a
  genuine `NaN`.)
- **Possible fix:** keep `NaN` as a valid numeric operand (return it from `parseNumberOperand`), let
  `Intl.NumberFormat` format it, and let `rtSelect`/`rtSelectPlural` use `String(NaN)` and
  `Intl.PluralRules.select(NaN)` exactly as they already do for other numbers.

### BUG-mf2-5: Dotted variable references do not implement MF2's longest-prefix resolution
- **Severity:** medium
- **Location:** `packages/generator/src/compiler.ts:7-8` (`DOTTED_GET_HELPER`), `packages/generator/src/compiler.ts:226-229` (`buildVarAccess`), `packages/generator/src/compiler.ts:271-277` (`resolveVarRaw`)
- **Repro:** [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs) — case `BUG-mf2-5`.
- **What's wrong:** the reference resolves a dotted variable name by checking the full name first and
  then successively shorter prefixes: "To refer to an inner property of an object value, use `.` as a
  separator; in case of conflict, the longest starting substring wins" (`MessageFormat` docstring,
  `getValue()` in `resolve/resolve-variable.js`). Kanjou's helper instead does
  `Object.hasOwn(o, fullName)`, then splits the name left-to-right and requires each dot-delimited
  segment to be an own property of the previous value. So when a value legitimately has a key that
  contains a dot, kanjou misses it:
  - `{$a.b.c}` with `{ a: { 'b.c': 'LONG' } }` → reference `LONG`, kanjou `{$a.b.c}`;
  - `{$a.b.c}` with `{ 'a.b': { c: 'MID' } }` → reference `MID`, kanjou `{$a.b.c}`.
- **Why it's a bug:** dotted names are valid MF2 variable names, and the reference documents this
  resolution rule. Values whose keys contain dots (flat config objects, `Intl`-style keys, BCP-47
  locale keys, etc.) are silently replaced by the fallback placeholder. Kanjou's helper clearly
  intends to support dotted access, so this is a partial implementation rather than a deliberate
  limitation. (The reference's `in`-based lookup also walks the prototype chain; kanjou deliberately
  uses own properties — that part is intentional, see Unconfirmed.)
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-5.ts
  import { show } from './common.ts'

  await show('dotted-key', '{$a.b.c}', { a: { 'b.c': 'LONG' } })
  await show('dotted-prefix', '{$a.b.c}', { 'a.b': { c: 'MID' } })
  await show('dotted-plain', '{$a.b.c}', { a: { b: { c: 'DEEP' } } })
  ```
- **Actual output:**
  ```
  [dotted-key] "{$a.b.c}"  values={"a":{"b.c":"LONG"}}
    kanjou: "{$a.b.c}"
    mf2   : "LONG"
  [dotted-prefix] "{$a.b.c}"  values={"a.b":{"c":"MID"}}
    kanjou: "{$a.b.c}"
    mf2   : "MID"
  [dotted-plain] "{$a.b.c}"  values={"a":{"b":{"c":"DEEP"}}}
    kanjou: "DEEP"
    mf2   : "DEEP"
  ```
- **Possible fix:** mirror `getValue`'s longest-prefix algorithm in `DOTTED_GET_HELPER`: try the full
  name, then split at the last dot and recurse on the head (repeat), instead of consuming one segment
  at a time. Keep own-property checks if prototype hardening is intended (this only changes which
  prefixes are attempted).

### BUG-mf2-12: Number re-annotation inherits the source declaration's *declared* option bag instead of the source function's *effective* options
- **Severity:** medium
- **Location:** `packages/generator/src/compiler.ts:630-636` (`mergeDeclarationOptions`, `isNumberPair` branch), fed by `sourceOptions: effectiveOptions` at `packages/generator/src/compiler.ts:707-762`; the per-function filtering/defaults it ignores live in `compileNumberLikeOptions` at `packages/generator/src/compiler.ts:334-450`
- **Repro:** [`repro/medium-mf2.mjs`](../repro/medium-mf2.mjs) — case `BUG-mf2-12`.
- **What's wrong:** when a number-like expression re-uses a number-like `.input`/`.local`, kanjou merges
  `binding.sourceOptions` — the option object **as written by the author**, before the function applies
  its own defaults and drops the keys it does not support. The reference merges the resolved value's
  `options` getter, i.e. the options the source function actually applied
  (`getMessageNumber(...).options → { ...options }`, then `readNumericOperand` → `Object.assign({},
  input.options, {...})`). Because the two option sets differ in both directions, legal chains render
  differently:
  1. **Under-inheritance (implicit/expanded options are lost).** `:integer` resolves with
     `maximumFractionDigits: 0`, but that key is not in the author's option bag, so
     `.input {$n :integer}` + `{{{$n :currency currency=USD}}}` formats the rounded value as a normal
     currency with two decimals (`$1,235.00` instead of `$1,235`). Likewise `:currency fractionDigits=N`
     expands to `minimumFractionDigits`/`maximumFractionDigits` in the reference's effective options,
     but kanjou inherits the unexpanded `fractionDigits` key, which `:number`/`:unit` then ignore
     (`1.234` / `1.234 km` instead of `1` / `1.2 km`), and selection changes because `PluralRules`
     never sees the inherited `minimumFractionDigits: 2` (`ONE` instead of `OTHER` for `1`).
  2. **Over-inheritance (options the source function ignores are propagated).** `minimumFractionDigits`
     on `:integer`, `minimumIntegerDigits` on `:percent`, and `fractionDigits`/`unitDisplay` on
     `:number` are all silently discarded by the source function in both implementations, so the
     reference never inherits them; kanjou copies them from the raw bag and the *target* applies
     them (`$1` instead of `$1.23`, `1.234 kilometers` instead of `1.234 km`, `1.0` instead of `1`,
     `001.234` instead of `1.234`).
- **Why it's a bug:** `.input`/`.local` re-annotation is a documented, common MF2 pattern (`$count
  :integer` for pluralization, then `$count :currency`), and both the formatting text and `.match`
  variant selection silently change. The reference behavior is deterministic and is exactly what
  kanjou's `mergeDeclarationOptions` is trying to reproduce (its date counterpart is
  `BUG-generator-9`/`BUG-generator-11`), so this is a partial reimplementation, not a documented
  limitation. It is distinct from BUG-mf2-1: that bug is about an **input value object's** runtime
  `options` property (`readNumericOperand` on external data); here the options never leave the
  compiler — `{{{$n :currency}}}` emits `_rn(r, _ri(v.n), {style:"currency",...})`, so the integer's
  effective options are not even present at runtime, and the BUG-mf2-1 fix (`parseNumberOperand`
  returning options) would not change these results.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-12.ts
  import { show } from './common.ts'

  // Under-inheritance: implicit/expanded options of the source declaration are lost.
  await show('int->currency', '.input {$n :integer}\n{{{$n :currency currency=USD}}}', { n: 1234.5678 })
  await show('int->currency-de', '.input {$n :integer}\n{{{$n :currency currency=EUR}}}', { n: 1234.5678 }, 'de')
  await show('cur-fd0->number', '.input {$n :currency currency=USD fractionDigits=0}\n.local $m = {$n :number}\n{{{$m}}}', { n: 1.234 })
  await show('cur-fd1->unit', '.input {$n :currency currency=EUR fractionDigits=1}\n.local $m = {$n :unit unit=kilometer}\n{{{$m}}}', { n: 1.234 })
  await show('cur-fd2-select', '.input {$n :currency currency=USD fractionDigits=2}\n.local $m = {$n :number}\n.match $m\none {{ONE}}\nother {{OTHER}}\n* {{FB}}', { n: 1 })

  // Over-inheritance: options the source function itself ignores are propagated.
  await show('num-fd0->currency', '.input {$n :number fractionDigits=0}\n.local $m = {$n :currency currency=USD}\n{{{$m}}}', { n: 1.234 })
  await show('num-unitDisplay->unit', '.input {$n :number unitDisplay=long}\n.local $m = {$n :unit unit=kilometer}\n{{{$m}}}', { n: 1.234 })
  await show('int-minFrac->number', '.input {$n :integer minimumFractionDigits=1}\n.local $m = {$n :number}\n{{{$m}}}', { n: 1.234 })
  await show('pct-minInt->number', '.input {$n :percent minimumIntegerDigits=3}\n.local $m = {$n :number}\n{{{$m}}}', { n: 1.234 })
  ```
- **Actual output:**
  ```
  [int->currency] ".input {$n :integer}\n{{{$n :currency currency=USD}}}"  values={"n":1234.5678}  locale=en
    kanjou: "$1,235.00"
    mf2   : "$1,235"   *** DIVERGE ***
  [int->currency-de] ".input {$n :integer}\n{{{$n :currency currency=EUR}}}"  values={"n":1234.5678}  locale=de
    kanjou: "1.235,00 €"
    mf2   : "1.235 €"   *** DIVERGE ***
  [cur-fd0->number] ".input {$n :currency currency=USD fractionDigits=0}\n.local $m = {$n :number}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "1.234"
    mf2   : "1"   *** DIVERGE ***
  [cur-fd1->unit] ".input {$n :currency currency=EUR fractionDigits=1}\n.local $m = {$n :unit unit=kilometer}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "1.234 km"
    mf2   : "1.2 km"   *** DIVERGE ***
  [cur-fd2-select] ".input {$n :currency currency=USD fractionDigits=2}\n.local $m = {$n :number}\n.match $m\none {{ONE}}\nother {{OTHER}}\n* {{FB}}"  values={"n":1}  locale=en
    kanjou: "ONE"
    mf2   : "OTHER"   *** DIVERGE ***
  [num-fd0->currency] ".input {$n :number fractionDigits=0}\n.local $m = {$n :currency currency=USD}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "$1"
    mf2   : "$1.23"   *** DIVERGE ***
  [num-unitDisplay->unit] ".input {$n :number unitDisplay=long}\n.local $m = {$n :unit unit=kilometer}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "1.234 kilometers"
    mf2   : "1.234 km"   *** DIVERGE ***
  [int-minFrac->number] ".input {$n :integer minimumFractionDigits=1}\n.local $m = {$n :number}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "1.0"
    mf2   : "1"   *** DIVERGE ***
  [pct-minInt->number] ".input {$n :percent minimumIntegerDigits=3}\n.local $m = {$n :number}\n{{{$m}}}"  values={"n":1.234}  locale=en
    kanjou: "001.234"
    mf2   : "1.234"   *** DIVERGE ***
  ```
  (AOT path: `compileMessages` from `packages/generator/dist/index.mjs` + `createTranslate` from
  `packages/core/dist/index.mjs` returns `"$1,235.00"`, `"1.234"`, `"$1"`, `"$1.2"` for the first,
  third, sixth and `auto` cases — identical to the `src` path.)
- **Possible fix:** store, per binding, the option object the function actually applied (normalized
  `Intl` keys, with `:integer`'s `maximumFractionDigits: 0` and `:currency fractionDigits=N` expanded to
  min/max, and with keys the function ignores deleted), and merge *that* as the lowest-precedence layer
  under the target's own options. `compileNumberLikeOptions` already knows the differences
  (`INTEGER_INT_OPTIONS`, `NUMBER_INT_OPTIONS`, the `fractionDigits` branch); it should also produce the
  inheritance layer, or `mergeDeclarationOptions` should run the same normalization for the source.
