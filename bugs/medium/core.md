# Medium — core

Deduplicated from `BUGS-core.md`.

Chunk repro: [`repro/medium-core.mjs`](../repro/medium-core.mjs).

---

### BUG-core-2: `rtDate()` rejects non-finite dates but lets finite out-of-range numbers through, so `:date` throws `RangeError` instead of emitting the fallback
- **Severity:** medium
- **Location:** `packages/core/src/runtime.ts:102-115` (`parseDateOperand`) and `packages/core/src/runtime.ts:128-137` (`rtDate`)
- **Repro:** [`repro/medium-core.mjs`](../repro/medium-core.mjs) — case `BUG-core-2`.
- **What's wrong:** `parseDateOperand` validates numbers only with `Number.isFinite(unwrapped)`. A finite number outside the ECMAScript time-value range (`|t| > 8.64e15`) is returned as a "valid" date operand, and `Intl.DateTimeFormat.prototype.format` then throws `RangeError: Invalid time value`. The declared `fallback` argument is not honoured and the error is not converted into `'{:date}'`/`'{$d}'`. Passing `new Date(8.64e15 + 1)` is handled correctly (its `getTime()` is `NaN` → fallback), but passing the equivalent number is not.
- **Why it's a bug:** the whole point of `parseDateOperand`/`rtDate`'s `fallback` parameter (and the "emit fallback placeholders for missing, null, and invalid built-in operands" contract exercised by the test suite) is that unusable operands degrade to the MF2 fallback placeholder instead of aborting the render. A bogus timestamp is exactly the kind of runtime data this is meant to protect against, yet it crashes the entire message with `KanjouFormatError` (`cause: RangeError`). Strings beyond the range already fall back, so the behaviour is inconsistent between `"8.64e15+1"`-style strings and numbers.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/core/repro-2.ts
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import * as coreRuntime from '/home/user/architect/kanjou/packages/core/src/index.ts'
  import { rtDate } from '/home/user/architect/kanjou/packages/core/src/runtime.ts'
  import { createTranslateCache } from '/home/user/architect/kanjou/packages/core/src/cache.ts'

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

  const ctx = { locale: 'en', cache: createTranslateCache() }
  console.log('boundary 8.64e15 OK:', rtDate(ctx, 8.64e15))
  try {
    console.log('out of range:', rtDate(ctx, 8.64e15 + 1, undefined, '{$d}'))
  } catch (err) {
    console.log('rtDate(8.64e15+1) threw:', err.constructor.name, '|', err.message)
  }

  const t = createTranslate({ locale: 'en', messages: compileBundle({ when: '{$d :date}' }) })
  try {
    console.log('message:', t('when', { d: 8.64e15 + 1 }))
  } catch (err) {
    console.log('t("when") threw:', err.constructor.name, '| cause:', err.cause?.constructor.name, '|', err.cause?.message)
  }
  ```
- **Actual output:**
  ```
  boundary 8.64e15 OK: 9/13/275760
  rtDate(8.64e15+1) threw: RangeError | Invalid time value
  t("when") threw: KanjouFormatError | cause: RangeError | Invalid time value
  ```
- **Possible fix:** in `parseDateOperand`, validate the numeric branch with `Number.isFinite(unwrapped) && Math.abs(unwrapped) <= 8.64e15` (and/or wrap the `Intl.DateTimeFormat.format` call in `rtDate` in a try/catch that returns `fallback ?? '{:date}'`).
