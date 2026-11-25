# Low — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs).

---

### BUG-cli-8: `unused` reports every key as unused when a dynamic key is typed `string`, unlike an equivalent full-catalog union
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:700-720`
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-8`.
- **What's wrong:** `collectExactKeysFromType` only resolves literal/union/template/type-parameter
  types; a `string`-typed key returns `resolved === false` and nothing is deleted from `unusedKeys`.
  The special "covers the whole catalogue" handling (and `--ignore-full-catalog-union`) is only applied
  to literal unions and only after `exactKeys` was built, so:
  - `declare const key: 'a'|'b'|'c'; t(key)` (a union covering the catalogue) → nothing reported
    (all keys treated as used),
  - `declare const key: string; t(key)` (a type that also covers the catalogue) → **all** keys
    reported unused.
- **Why it's a bug:** This is the false-positive direction, which is dangerous for an "unused keys"
  tool: a project that does `t(someStringVariable)` is told every message is unused even though the
  variable may reference any of them. The widening-type case is exactly what the
  `--ignore-full-catalog-union` documentation talks about, yet it is not recognized for `string`.
  (This is a static-analysis trade-off: marking `string` as "may use everything" makes the command
  silent, but reporting everything is the opposite extreme. At minimum it should be consistent with
  the union handling or documented.)
- **Minimal repro:**
  ```sh
  cd /tmp/opencode/cli/dynstr     # catalogue a,b,c; src/app.ts:
                                  #   declare const key: string
                                  #   export const s = t(key)
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused
  echo "exit=$?"
  # contrast: same fixture with `declare const key: 'a' | 'b' | 'c'`
  ```
- **Actual output:**
  ```
  $ kanjou unused            # key: string
  a
  b
  c
  exit=0

  $ kanjou unused            # key: 'a' | 'b' | 'c'
  exit=0

  $ kanjou unused --ignore-full-catalog-union   # key: 'a' | 'b' | 'c'
  a
  b
  c
  exit=0
  ```
  (`t(key)` is a real use of these keys in the first two runs, so the first output is a false
  positive.)
- **Possible fix:** Treat intrinsic `string` (and `any`/`unknown`) as "covers the catalogue" in the
  same branch as full unions (respecting `ignoreFullCatalogUnion`), or explicitly document that
  untyped dynamic keys are reported as unused.

---

### BUG-cli-15: `--ignore-full-catalog-union` uses union *cardinality* instead of coverage, so an unrelated union of the same size discards a real use
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:705-713` (`isFullCatalog` check: `exactKeys.size >= allKeys.size && patterns.size === 0`)
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-15`.
- **What's wrong:** The documented meaning of the flag is "ignore dynamic keys whose type covers the entire
  catalog union". The implementation approximates "covers" with "has at least as many members as the
  catalogue", without checking that the members actually are catalogue keys. A key type such as
  `'a' | 'x' | 'y' | 'z'` with catalogue `a, b, c, d` (4 members, only one of them a message id) satisfies
  `4 >= 4`, so the whole usage is discarded and **every** key is printed as unused — including `a`, which
  the type explicitly allows. Without the flag the same source correctly prints only `b, c, d`.
- **Why it's a bug:** Adding unrelated literal members to a key's union silently flips the result from
  "only these keys can be used" to "nothing is used". The option is opt-in, but its stated condition is
  not met here (the type does not cover the catalogue), so the wrong result is produced by the tool, not
  chosen by the user.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro16 — catalogue a,b,c,d; src/app.ts:
  #   import { useTranslate } from '@kanjou/react'
  #   const t = useTranslate()
  #   declare const key: 'a' | 'x' | 'y' | 'z'
  #   export const v = t(key)
  cd /tmp/opencode/cli/r2/repro16
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --ignore-full-catalog-union; echo "exit=$?"
  ```
- **Actual output:**
  ```
  --- without flag
  b
  c
  d
  exit=0

  --- with flag
  a
  b
  c
  d
  exit=0
  ```
  (`a` is an allowed value of `key`, so the flagged run is a false positive; the flag should only fire when
  every catalogue key is actually a member of the union.)
- **Possible fix:** Test coverage instead of cardinality: treat the type as the full catalogue only when
  every key in `allKeys` is in `exactKeys` (and there are no patterns), e.g.
  `ignoreFullCatalogUnion && [...allKeys].every((key) => exactKeys.has(key)) && patterns.size === 0`.
  Extra non-catalogue members can be ignored safely.
