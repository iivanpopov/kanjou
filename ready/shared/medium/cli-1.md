# Medium — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs).

---

### BUG-cli-6: `kanjou compile` leaves partially generated output when one locale fails
- **Severity:** medium
- **Location:** `packages/cli/src/commands/compile.ts:6-13` (cause:
  `packages/generator/src/generator.ts:119-150` writes each file as soon as its own load/compile
  succeeds inside `Promise.all`)
- **Duplicates merged:** `BUG-generator-13` (non-atomic `compile()` output — same generator write path)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-6`.
- **What's wrong:** Compilation of all locales runs concurrently and each result is written
  immediately. If any locale is invalid, the command rejects and exits 1, but every locale whose
  compilation finished first has already been written to `compile.outDir`. With one good and one bad
  locale the result is deterministic in practice: `generated/fr.js` exists while `generated/en.js`
  does not.
- **Why it's a bug:** A failed build leaves a half-populated output directory. A dev server started
  from the same tree (or a CI step that ignores the exit code) then serves a mix of new and missing
  locale modules, e.g. French works and English is missing.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/partial
  #   src/assets/locales/en.ts -> { good: 'Fine', bad: 'Hello {name' }   (invalid MF2)
  #   src/assets/locales/fr.ts -> { ok: 'Bonjour' }
  cd /tmp/opencode/cli/partial
  rm -rf generated
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compile
  echo "exit=$?"
  find generated -type f | sort
  ```
- **Actual output:**
  ```
  $ kanjou compile

   ERROR  Invalid message "bad" in "src/assets/locales/en.ts": Missing ' ' at 11

  exit=1

  $ find generated -type f
  generated/fr.js
  ```
- **Possible fix:** Compile/validate every locale into memory first and only then write all outputs, or
  clean up files written by the failed run.

---

### BUG-cli-22: A locale load that never settles makes every command exit 0 with no output (and can leave a partially written `generated/` tree)
- **Severity:** medium
- **Location:** `packages/cli/src/cli.ts:55-59` (`cli.parse()` starts the action but its promise is never awaited / completion is never checked), `packages/generator/src/loader.ts:77-81` (`load()` → `await jiti.import(filePath, { default: true })`), reached from `packages/cli/src/commands/compile.ts:9`, `generate.ts:12`, `compare.ts:50-54`, `unused.ts:759,769`
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-22`.
- **What's wrong:** `cli.parse()` calls `runMatchedCommand()` synchronously and discards the promise returned by the action. If the action's first `await` is a promise that never settles and creates no libuv handle, the event loop empties and Node exits with code 0 as if the command had succeeded. Two reachable triggers:
  - a locale whose default export is *thenable* — any object with a callable `then` (`export default { then: () => {}, a: "A" }`); jiti's `import(..., { default: true })` resolves its promise with that object, the promise machinery calls `then(resolve, reject)` and the object's function never calls either, so `load()` never resolves. Validation never runs, so instead of the clean `message "then" must be a string, received function` that the identical file gets when the function is under any other key, the file is silently skipped;
  - a locale module with a never-settling top-level `await` (`await new Promise(() => {})`), a plausible shape when a locale (or a module it imports) does a hanging fetch/init.
  In a project with two locales (`en.ts` thenable/infinite, `fr.ts` valid) `compile` exits 0 with empty stdout/stderr, writes `generated/fr.js`, and never writes `generated/en.js`; `generate`, `compare` and `unused` exit 0 with empty stdout/stderr and do nothing. There is no message, no non-zero exit and no hint that the command did not finish.
- **Why it's a bug:** A build tool must not report success for a command that did not complete. Here the failure is worse than the already-filed partial-write case (BUG-cli-6): exit code 0 means CI, `&&` chains and pre-commit hooks pass while nothing (or only a subset) was compiled/generated/compared. The thenable trigger is an *invalid input* that the loader already detects for every other key (`message "…" must be a string`) — so the error-reporting contract is broken for exactly one legal message id (`then`), which is not reserved by the loader. (Distinct from BUG-generator-18: that bug is in the *emitted* `virtual:kanjou/locales` loader map when a compiled message function is named `then`; this one is in the source-locale loader used by every CLI command and also has a non-thenable trigger. Fixing 18 by wrapping the emitted loaders would not fix this.)
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r5/silent
  #   kanjou.config.json: {"baseLocale":"en","localesDir":"./src/assets/locales"}
  #   src/assets/locales/en.ts: export default { then: () => {}, a: "A" }
  #   src/assets/locales/fr.ts: export default { a: "B" }
  #   tsconfig.json: strict, include ["src/**/*"]
  cd /tmp/opencode/cli/r5/silent
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  rm -rf generated
  node $K compile >out.txt 2>err.txt; echo "compile exit=$?"
  echo "stdout bytes=$(wc -c <out.txt) stderr bytes=$(wc -c <err.txt)"; find generated -type f | sort
  for c in generate compare unused; do
    node $K $c >out.txt 2>err.txt; echo "$c exit=$? stdout=$(wc -c <out.txt) stderr=$(wc -c <err.txt)"
  done
  # control: the same invalid value under a different key is reported normally
  printf 'export default { other: () => {}, a: "A" }\n' > src/assets/locales/en.ts
  node $K compile; echo "control exit=$?"
  # second trigger: never-settling top-level await
  printf 'await new Promise(() => {})\nexport default { a: "A" }\n' > src/assets/locales/en.ts
  rm -rf generated
  timeout 8 node $K compile >out.txt 2>err.txt; echo "tla exit=$? generated=$(ls generated 2>/dev/null | wc -l)"
  # loader alone (source, not dist) never resolves:
  node --import /tmp/opencode/_harness/register.mjs --input-type=module -e '
    import { load } from "/home/user/architect/kanjou/packages/generator/src/loader.ts"
    const t = (ms) => new Promise((r) => setTimeout(() => r("__TIMEOUT__"), ms))
    console.log(await Promise.race([load("/tmp/opencode/cli/r5/silent/src/assets/locales/en.ts"), t(1500)]))
  '
  ```
- **Actual output:**
  ```
  compile exit=0
  stdout bytes=0 stderr bytes=0
  generated/fr.js
  generate exit=0 stdout=0 stderr=0
  compare exit=0 stdout=0 stderr=0
  unused exit=0 stdout=0 stderr=0

  control exit=1

   ERROR  Invalid locale file "/tmp/opencode/cli/r5/silent/src/assets/locales/en.ts": message "other" must be a string, received function

  tla exit=0 generated=1
  __TIMEOUT__
  ```
  (`generated/` contains only `fr.js` in both silent runs; `en.js` is absent and the success line for
  `fr.js` is never printed. For comparison, a normal `compile` in the same tree prints
  `✔ src/assets/locales/en.ts -> generated/en.js` and `✔ …/fr.ts -> generated/fr.js`.)
- **Possible fix:** In the CLI, keep the action's promise and actually await its completion (e.g. store it in `withErrorHandler` and `await` it in a top-level `await`, or set a flag/unhandled-completion guard) so an unfinished command can never exit 0; additionally, install a `beforeExit` check that fails if a command started but never settled. In `load()`, do not use jiti's `{ default: true }` interop (import the module namespace and read `.default` yourself, or wrap the resolved value in a non-thenable container) so a callable `then` is rejected by the existing plain-object/string validation, and consider guarding `jiti.import` with a timeout so a hanging top-level await surfaces as a `KanjouLoadError` instead of a silent no-op.
