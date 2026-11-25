# Low — generator (chunk 3)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-3.mjs`](../repro/low-generator-3.mjs).

---

### BUG-generator-32: Public error constructors use `ErrorOptions`, so consumers with `lib` below ES2022 and `skipLibCheck:false` cannot typecheck the package
- **Severity:** low
- **Location:** `packages/generator/src/errors/kanjou-error.ts:2` (and the three subclass constructors: `kanjou-config-error.ts:6`, `kanjou-load-error.ts:6`, `kanjou-message-error.ts:7`), emitted as `packages/generator/dist/index.d.mts:37,43,49,56`
- **Repro:** [`repro/low-generator-3.mjs`](../repro/low-generator-3.mjs) — case `BUG-generator-32`.
- **What's wrong:** All four public error classes declare `constructor(..., options?: ErrorOptions)`. `ErrorOptions` is declared in `lib.es2022.error.d.ts`, so a consumer whose `lib` is `es2020` (a normal target for Node 20-era projects, and unrelated to the declared `engines.node: ">=20"`) and who enables `skipLibCheck: false` gets four `TS2304: Cannot find name 'ErrorOptions'` errors from the generator's own declaration file before any of their code is checked. The package's skill docs only recommend `skipLibCheck: true` "when using `@kanjou/plugin`", and nowhere state an ES2022 lib requirement. With `lib: ES2022` the same consumer is clean, so the declaration is correct only under an undocumented compiler assumption.
- **Why it's a bug:** The constructor signature is part of the published type surface; using a lib-gated global without declaring the requirement makes the package unimportable for a valid compiler configuration. `{ cause?: unknown }` (or `ErrorOptions` guarded behind its own type) would express the same thing without requiring ES2022. The same class of issue is already recorded for `@kanjou/react` in `BUGS-react.md`'s Round 6 Unconfirmed (line 1190); this is the generator's own copy of the error hierarchy (BUG-generator-25) and is reproduced against the packed tarball.
- **Minimal repro:**
  ```bash
  cd /tmp/opencode/generator/r7-npm   # packed tarball installed, @types/node available
  # tsconfig.es2020.json:
  # { target: es2020, lib: ["es2020"], module: esnext, moduleResolution: bundler,
  #   strict: true, noEmit: true, skipLibCheck: false, types: ["node"] }
  # include: ["src/use.ts"]  (imports { compileMessages, getConfig, Generator, Config } from '@kanjou/generator')
  ./node_modules/.bin/tsc -p tsconfig.es2020.json
  ```
- **Actual output:**
  ```
  node_modules/@kanjou/generator/dist/index.d.mts(37,42): error TS2304: Cannot find name 'ErrorOptions'.
  node_modules/@kanjou/generator/dist/index.d.mts(43,62): error TS2304: Cannot find name 'ErrorOptions'.
  node_modules/@kanjou/generator/dist/index.d.mts(49,60): error TS2304: Cannot find name 'ErrorOptions'.
  node_modules/@kanjou/generator/dist/index.d.mts(56,80): error TS2304: Cannot find name 'ErrorOptions'.
  exit=2
  ```
  (identical fixture with `lib: ["es2022"]` exits 0; TS 7.0.2 behaves the same.)
- **Possible fix:** Declare the option bag as `{ cause?: unknown }` in the four constructors, or make the classes generic/typed without relying on the lib-gated `ErrorOptions`, and document the required `lib` if the ES2022 type is kept.
