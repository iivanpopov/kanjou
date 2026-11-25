# Medium — cli (chunk 2)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-2.mjs`](../repro/medium-cli-2.mjs).

---

### BUG-cli-28: `kanjou unused` and `findUnusedKeys` crash on Node 20.0–20.3 with `TypeError: Object is not disposable`

- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:413` (`using snapshot = api.updateSnapshot(...)`),
  `packages/cli/package.json:37-39` (`engines`), emitted helper `packages/cli/dist/cli.mjs:81-91` and call
  site `packages/cli/dist/cli.mjs:373`; dependency behaviour in
  `packages/cli/node_modules/typescript/dist/api/sync/api.js:183`
- **Repro:** [`repro/medium-cli-2.mjs`](../repro/medium-cli-2.mjs) — case `BUG-cli-28`.
- **What's wrong:** `unused` is the only command that touches the TypeScript API, and it disposes the snapshot
  with an explicit-resource-management `using` declaration. tsdown/oxc downlevels that to the `_usingCtx`
  helper, whose `using()` does
  `o = e[Symbol.dispose || Symbol.for('Symbol.dispose')]` and throws
  `TypeError("Object is not disposable.")` when no disposer is found. The TypeScript 7 sync API defines the
  snapshot's disposer as `[globalThis.Symbol.dispose]()`, so on a runtime without `Symbol.dispose` the
  property key evaluates to `undefined` (a property literally named `"undefined"`) and the helper can never
  find it. `Symbol.dispose` is **missing in Node 20.0.0–20.3.x** and present from Node 20.4.0
  (`/tmp/.../node -e "console.log(typeof Symbol.dispose)"` → `undefined`, `undefined`, `symbol` for
  20.0.0 / 20.3.0 / 20.4.0). Every one of those versions is inside the package's declared
  `"node": ">=20"` and inside the docs' "Node >= 20". `compile`, `generate` and `compare` do not use `using`
  and work there; `unused` and the exported `findUnusedKeys` fail, and the programmatic API throws a raw
  `TypeError` (not a `KanjouError`).
- **Why it's a bug:** A command that is documented as a Node >= 20 feature (`skills/kanjou/SKILL.md:12,39`)
  cannot run on Node 20.0–20.3; it exits 1 with an implementation-level message that names
  neither Node nor kanjou, and the same call through the public API rejects with a non-Kanjou error. The
  failure is not a graceful "unsupported runtime" diagnostic, and nothing in `package.json` or the docs
  narrows the supported range.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r7/n20
  #   kanjou.config.json: {"baseLocale":"en","localesDir":"./src/assets/locales"}
  #   src/assets/locales/en.ts: export default { a: "A", b: "B" }
  #   src/app.ts: import { useTranslate } from '@kanjou/react'; const t = useTranslate(); export const v = t('a')
  #   tsconfig.json: strict, ES2022, Bundler, include ["src/**/*"]
  cd /tmp/opencode/cli/r7/n20
  for v in 20.0.0 20.3.0 20.4.0; do
    curl -sSLo /tmp/n$v.tar.xz https://nodejs.org/dist/v$v/node-v$v-linux-x64.tar.xz
    tar -xJf /tmp/n$v.tar.xz -C /tmp
  done
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  for v in 20.0.0 20.3.0 20.4.0; do
    echo "--- Node v$v"; /tmp/node-v$v-linux-x64/bin/node $K unused; echo "exit=$?"
  done
  for v in 20.0.0 20.3.0 20.4.0; do
    echo -n "$v Symbol.dispose: "; /tmp/node-v$v-linux-x64/bin/node -e "console.log(typeof Symbol.dispose)"
  done
  # same result from the packed tarball (npm pack -> extract to node_modules/@kanjou/cli):
  #   /tmp/node-v20.3.0-linux-x64/bin/node node_modules/@kanjou/cli/dist/cli.mjs unused
  # and through the public API (in /tmp/opencode/cli/r7/installed, which has @kanjou/cli installed):
  cd /tmp/opencode/cli/r7/installed
  /tmp/node-v20.3.0-linux-x64/bin/node --input-type=module -e \
    "import { findUnusedKeys } from '@kanjou/cli'; try { console.log(findUnusedKeys({ allKeys: ['hello','x'] })) } catch (e) { console.log('THREW', e.constructor.name, e.message) }"
  ```
- **Actual output:**
  ```
  --- Node v20.0.0

   ERROR  Object is not disposable.

  exit=1
  --- Node v20.3.0

   ERROR  Object is not disposable.

  exit=1
  --- Node v20.4.0
  b
  exit=0
  20.0.0 Symbol.dispose: undefined
  20.3.0 Symbol.dispose: undefined
  20.4.0 Symbol.dispose: symbol

  $ ... --input-type=module -e "import { findUnusedKeys } ..."   # Node 20.3.0
  THREW TypeError Object is not disposable.
  $ ...                                                          # Node 20.4.0
  [ 'x' ]
  ```
  (`b` is the only unused key; Node 20.18.1, 22.11.0 and 26 all print `b` and exit 0. From the packed
  tarball the CLI output is identical.)
- **Possible fix:** Stop relying on `using`/`Symbol.dispose` for the snapshot: bind it with `const` and rely
  on the already-present `finally { api.close() }`, or dispose it only when `Symbol.dispose` exists.
  Verified in a patched copy of the packed `dist/cli.mjs` (replace
  `_usingCtx$1.u(api.updateSnapshot({ openProjects: [...projects] })).getProjects()` with
  `api.updateSnapshot({ openProjects: [...projects] }).getProjects()` and keep the existing `finally`):
  Node 20.0.0 and 20.3.0 then print `b` and exit 0. Alternatively/also narrow `engines.node` to a range the
  TypeScript API supports (see BUG-cli-29), but the code-level fix keeps the documented Node 20 support.
