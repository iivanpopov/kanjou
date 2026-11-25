# High — mf2

Deduplicated from `BUGS-mf2-conformance.md`.

Chunk repro: [`repro/high-mf2.mjs`](../repro/high-mf2.mjs).

---

### BUG-mf2-1: Number-like functions ignore the operand's MF2 `options` object
- **Severity:** high
- **Location:** `packages/core/src/runtime.ts:86-100` (`parseNumberOperand`), `packages/core/src/runtime.ts:117-126` (`rtNumber`), `packages/core/src/runtime.ts:139-143` (`rtInteger`), `packages/core/src/runtime.ts:227-261` (`rtPlural`/`rtNumberForSelection`/`rtSelectPlural`); compiler path `packages/generator/src/compiler.ts:696-742`
- **Repro:** [`repro/high-mf2.mjs`](../repro/high-mf2.mjs) — case `BUG-mf2-1`.
- **What's wrong:** MF2's numeric value protocol allows a resolved operand to be an object with a
  `valueOf()` method **and an optional `options` object**. The reference implementation reads that
  object (`readNumericOperand`: `options = value.options; value = valueOf.call(value)`) and merges it
  as the base formatter options; `:currency` and `:unit` take their required `currency` / `unit`
  option from it. Kanjou's `unwrapValue()`/`parseNumberOperand()` only calls `valueOf()` and throws
  the `options` away, so every number-like function loses those options:
  - `{$n :currency}` with `{ valueOf: () => 42, options: { currency: 'EUR' } }` **throws**
    (`Currency code is required with currency style`) instead of printing `€42.00`;
  - `{$n :unit}` with `options: { unit: 'kilometer' }` **throws** instead of `5 km`;
  - `:number`/`:integer`/`:percent` silently ignore `maximumFractionDigits`, `useGrouping`,
    `signDisplay`, etc. from the operand (e.g. `1.235` instead of `1.23`, `43%` instead of `42.7%`).
- **Why it's a bug:** this is part of the MF2 function contract implemented by the reference
  (`functions/number.js` → `readNumericOperand`) and documented in kanjou's own skill
  (`skills/messageformat-2/references/functions.md`: `:currency` "requires a `currency` ISO 4217 code
  option (or object operand property)", same for `:unit`). A valid message crashes (currency/unit) or
  produces silently wrong output (digits/sign/grouping). This is distinct from `BUG-core-3`, which is
  about invalid **expression** option values; here the options travel on the resolved operand.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/mf2/repro-1.ts
  import { show } from './common.ts'

  await show('currency', '{$n :currency}', { n: { valueOf: () => 42, options: { currency: 'EUR' } } })
  await show('unit', '{$n :unit}', { n: { valueOf: () => 5, options: { unit: 'kilometer' } } })
  await show('number', '{$n :number}', { n: { valueOf: () => 1.2345, options: { maximumFractionDigits: 2 } } })
  await show('integer', '{$n :integer}', { n: { valueOf: () => 1234, options: { useGrouping: false } } })
  await show('percent', '{$n :percent}', { n: { valueOf: () => 0.4267, options: { maximumFractionDigits: 1 } } })
  await show('signDisplay', '{$n :number}', { n: { valueOf: () => 5, options: { signDisplay: 'always' } } })
  ```
- **Actual output:**
  ```
  [currency] "{$n :currency}"  values={"n":{"valueOf":"<fn>","options":{"currency":"EUR"}}}
    kanjou: "THREW KanjouFormatError: Failed to format message \"m\" for locale \"en\" | cause TypeError: Currency code is required with currency style."
    mf2   : "€42.00"
  [unit] "{$n :unit}"  values={"n":{"valueOf":"<fn>","options":{"unit":"kilometer"}}}
    kanjou: "THREW KanjouFormatError: Failed to format message \"m\" for locale \"en\" | cause TypeError: Invalid unit argument for Intl.NumberFormat() ''"
    mf2   : "5 km"
  [number] "{$n :number}"  values={"n":{"valueOf":"<fn>","options":{"maximumFractionDigits":2}}}
    kanjou: "1.235"
    mf2   : "1.23"
  [integer] "{$n :integer}"  values={"n":{"valueOf":"<fn>","options":{"useGrouping":false}}}
    kanjou: "1,234"
    mf2   : "1234"
  [percent] "{$n :percent}"  values={"n":{"valueOf":"<fn>","options":{"maximumFractionDigits":1}}}
    kanjou: "43%"
    mf2   : "42.7%"
  [signDisplay] "{$n :number}"  values={"n":{"valueOf":"<fn>","options":{"signDisplay":"always"}}}
    kanjou: "5"
    mf2   : "+5"
  ```
- **Possible fix:** make `parseNumberOperand` return `{ value, options }` (options read from the
  unwrapped object) and have `rtNumber`/`rtInteger`/`rtPlural` accept them as the lowest-precedence
  options layer, with expression options overriding; for `:currency`/`:unit` fall back to
  `operandOptions.currency` / `.unit` when the expression does not provide them.
