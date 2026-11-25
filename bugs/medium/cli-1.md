# Medium — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs).

---

### BUG-cli-3: `--ignore-full-catalog-union=false` is treated as `true`
- **Severity:** medium
- **Location:** `packages/cli/src/cli.ts:35-38`, `packages/cli/src/commands/unused.ts:690-719`
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-3`.
- **What's wrong:** cac/mri does not know that `--ignore-full-catalog-union` is a boolean option for
  this hyphenated name (option names are camel-cased before being handed to mri), so
  `--ignore-full-catalog-union=false` and `--ignore-full-catalog-union false` produce the string
  `"false"` instead of the boolean `false`. The CLI forwards that string to `unused()` and
  `options.ignoreFullCatalogUnion ?? false` is truthy, so the flag is enabled exactly when the user
  asked to disable it. `--no-ignore-full-catalog-union` happens to work.
- **Why it's a bug:** The documented switch cannot be turned off with the conventional
  `=false`/`false` syntax; the analysis silently runs in the opposite mode and can hide unused keys.
- **Minimal repro:**
  ```sh
  cd /tmp/opencode/cli/fullunion   # catalog a,b,c,d; source uses 'a' and 'b' via a dynamic union
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --ignore-full-catalog-union=false
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --no-ignore-full-catalog-union
  ```
- **Actual output:**
  ```
  $ kanjou unused
  c
  d
  exit=0

  $ kanjou unused --ignore-full-catalog-union=false
  a
  b
  c
  d
  exit=0

  $ kanjou unused --no-ignore-full-catalog-union
  c
  d
  exit=0
  ```
  (`a` and `b` are used, so they must not be reported. `=false` produces the flag-on result.)
- **Possible fix:** Register the option with an explicit string/boolean type (`{ type: [Boolean] }`)
  or coerce/normalize `options.ignoreFullCatalogUnion` in the action
  (`v === true || v === 'true'`), and reject other values.

---

### BUG-cli-4: `--tsconfig` values that look numeric (including `""`) crash with an internal Node TypeError
- **Severity:** medium
- **Location:** `packages/cli/src/cli.ts:34`, `packages/cli/src/commands/unused.ts:379`
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-4`.
- **What's wrong:** `--tsconfig <path>` is not registered with an explicit string type, so mri
  number-coerces numeric-looking values (`--tsconfig 2024` → number `2024`, `--tsconfig ""` → `0`).
  The action type annotation says `string`, but at runtime a number reaches
  `path.resolve(options.tsconfigPath)`, which throws a Node-internal `TypeError`
  (`The "paths[0]" argument must be of type string...`). A valid project directory literally named
  `2024` therefore cannot be used, while `./2024` works.
- **Why it's a bug:** The command crashes with an implementation-level message instead of accepting a
  valid path or reporting "no tsconfig found"; `--tsconfig=2024` is broken the same way. An unset shell
  variable expanding to an empty argument (`--tsconfig "$TSCONFIG"`) is a very common trigger.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/numeric: cwd catalogue a,b; src uses 'a'; valid project in ./2024/tsconfig.json
  cd /tmp/opencode/cli/numeric
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --tsconfig 2024
  echo "exit=$?"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --tsconfig ./2024
  echo "exit=$?"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused --tsconfig ""
  echo "exit=$?"
  ```
- **Actual output:**
  ```
  $ kanjou unused --tsconfig 2024

   ERROR  The "paths[0]" argument must be of type string. Received type number (2024)

  exit=1

  $ kanjou unused --tsconfig ./2024
  b
  exit=0

  $ kanjou unused --tsconfig ""

   ERROR  The "paths[0]" argument must be of type string. Received type number (0)

  exit=1
  ```
  (`b` is the only genuinely unused key.)
- **Possible fix:** Register the option with `{ type: [String] }`, or validate
  `typeof options.tsconfigPath === 'string'` in `findUnusedKeys` (fall back to `String(...)`) and emit a
  `KanjouCliError` for non-strings.

---

### BUG-cli-5: A tsconfig whose `references` is not an array of `{ path: string }` crashes `unused` with a raw JS TypeError
- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:395-403`
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-5`.
- **What's wrong:** `addProject()` parses the tsconfig as `any`, annotates it as
  `{ references?: { path: string }[] }` and then blindly does
  `for (const reference of config?.references ?? [])` +
  `path.resolve(dirname, reference.path)`. jsonc-parser happily returns non-array values and
  non-object/`null` entries, so a syntactically valid but semantically malformed tsconfig makes the
  CLI throw internal `TypeError`s (`number 5 is not iterable`, `Cannot read properties of null`,
  `paths[1] must be of type string ...`) instead of a `KanjouCliError`.
- **Why it's a bug:** Bad user input (a mistyped/legacy `references` block) produces confusing
  implementation errors; a string value is even iterated character by character before failing. The
  CLI otherwise reports all input problems as clean one-line errors.
- **Minimal repro:**
  ```sh
  cd /tmp/opencode/cli/nots    # has kanjou.config.json, locales, src/app.ts
  echo '{"references": 5}' > tsconfig.json
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  echo '{"references": {}}' > tsconfig.json
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  echo '{"references": [{"path": 5}]}' > tsconfig.json
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  echo '{"references": [null]}' > tsconfig.json
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  $ kanjou unused            # {"references": 5}

   ERROR  number 5 is not iterable (cannot read property Symbol(Symbol.iterator))

  exit=1

  $ kanjou unused            # {"references": {}}

   ERROR  object is not iterable (cannot read property Symbol(Symbol.iterator))

  exit=1

  $ kanjou unused            # {"references": [{"path": 5}]}

   ERROR  The "paths[1]" argument must be of type string. Received type number (5)

  exit=1

  $ kanjou unused            # {"references": [null]}

   ERROR  Cannot read properties of null (reading 'path')

  exit=1
  ```
- **Possible fix:** Validate the parsed tsconfig with a small schema (or `Array.isArray` + per-entry
  checks) and either ignore invalid references or throw a `KanjouCliError` naming the tsconfig file.

---

### BUG-cli-10: A tsconfig whose `extends` chain cycles back to the root hangs `kanjou unused` forever
- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:385-413` (hand-off to `api.updateSnapshot` at line 413)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-10`.
- **What's wrong:** `addProject()` reads the tsconfig with `jsonc-parser`, follows `references`, and then
  passes the config path straight to `api.updateSnapshot({ openProjects: [...] })`. It never inspects
  `extends`, so a config that (directly or indirectly) extends itself reaches the TypeScript API and the
  process blocks indefinitely: no output, no exit, ~80 MB RSS, ~5 % CPU (sleeping, not spinning). A
  10-second `timeout -s KILL` kills it with exit 124. `tsc -p .` on the same project reports a clean
  `error TS18000: Circularity detected while resolving configuration` and exits 1.
  Note: a cycle that does *not* include the root config (`tsconfig.json` → `a.json` → `b.json` → `a.json`)
  is handled fine; only a cycle through the root (the project actually opened) hangs.
- **Why it's a bug:** A malformed/self-extending tsconfig is a common accident (a base config that adds
  `"extends": "./tsconfig.json"`, or a bad merge). `kanjou unused` then hangs CI or a pre-commit hook
  forever instead of printing an error; the command has no timeout or cycle detection even though the
  TypeScript compiler itself detects this case.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/fx/x-self
  #   tsconfig.json: {"extends": "./tsconfig.json", "include": ["src/**/*"]}
  #   src/app.ts: imports useTranslate, const t = useTranslate(), t('a')
  #   catalogue: a, b, c
  cd /tmp/opencode/cli/r2/fx/x-self
  timeout -s KILL 10 node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused
  echo "exit=$?"
  # contrast: the TypeScript compiler on the same project
  timeout -s KILL 10 /home/user/architect/kanjou/packages/cli/node_modules/.bin/tsc -p . --noEmit
  echo "tsc-exit=$?"
  ```
- **Actual output:**
  ```
  $ timeout -s KILL 10 node .../dist/cli.mjs unused
  (no output; killed after 10 s)
  exit=124

  $ timeout -s KILL 10 .../node_modules/.bin/tsc -p . --noEmit
  error TS18000: Circularity detected while resolving configuration: {0}
  src/app.ts(1,30): error TS2307: Cannot find module '@kanjou/react' or its corresponding type declarations.
  tsc-exit=1
  ```
  (A normal project, and the non-root `a.json`→`b.json`→`a.json` cycle, both finish in <1 s and print
  `b` / `c`.)
- **Possible fix:** Resolve `extends` in `addProject()` with the same cycle guard as `projects` (or read
  the chain with TypeScript's `getParsedCommandLineOfConfigFile` and surface its diagnostics), and throw a
  `KanjouCliError` mentioning the circular `extends` path before calling `updateSnapshot`.

---

### BUG-cli-11: A translator declared with `as` / `satisfies` / `!` / parentheses is not recognized, so every key it uses is reported unused
- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:442-473` (`collectDeclarations`, esp. `isCallExpression(node.initializer)` at 445-448 and the fallback at 470-472)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-11`.
- **What's wrong:** The declaration scanner only accepts a *bare* call expression as a translator factory call:
  `node.initializer && isCallExpression(node.initializer)` followed by `node.initializer.expression`. Unlike
  the callee side (which calls `unwrapExpression` at line 449), the initializer is never unwrapped. So
  ```ts
  const t = useTranslate() as Translate
  const t = useTranslate() satisfies Translate
  const t = useTranslate()!
  const t = (useTranslate())
  ```
  all fall through: `t` never enters `translatorNames`/`translators`, and every `t('key')` is treated as an
  unrelated call. `decl-as-create` (same shape with `createTranslate`) fails identically, including the
  symbol-based fallback path for local re-exports. The inline form `(useTranslate() as Translate)('a')`
  *does* work (it goes through `unwrapExpression`), so the analysis is inconsistent between the two
  spellings of the same call.
- **Why it's a bug:** `const t = useTranslate()!` and `const t = useTranslate() as Translate` are common
  idioms. When the project's main translator is written this way, `kanjou unused` prints the **entire
  catalogue** as unused (exit 0) — the dangerous false-positive direction for a dead-key tool, one step
  away from deleting all messages.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro11
  #   kanjou.config.json: baseLocale en, localesDir ./src/assets/locales
  #   src/assets/locales/en.ts: export default { a: "A", b: "B", c: "C" }
  #   tsconfig.json: strict, ES2022, Bundler, include ["src/**/*"]
  #   src/app.ts (shown for each run below)
  cd /tmp/opencode/cli/r2/repro11
  # variant 1:
  #   import { useTranslate } from '@kanjou/react'
  #   type Translate = (id: string) => string
  #   const t = useTranslate()
  #   export const v = t('a')
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  # variant 2: same, but `const t = useTranslate()!`
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  # variant 3: `const t = useTranslate() as Translate`
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  # variant 4: `const t = (useTranslate())`
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  # variant 5: `const t = useTranslate() satisfies Translate`
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  --- const t = useTranslate()
  b
  c
  exit=0

  --- const t = useTranslate()!
  a
  b
  c
  exit=0

  --- const t = useTranslate() as Translate
  a
  b
  c
  exit=0

  --- const t = (useTranslate())
  a
  b
  c
  exit=0

  --- const t = useTranslate() satisfies Translate
  a
  b
  c
  exit=0
  ```
  (`a` is used in every variant, so it must not be printed. Only the bare form is correct.)
- **Possible fix:** Unwrap the initializer before classifying it, e.g.
  `const init = node.initializer && unwrapExpression(node.initializer)` and use `init` for both the
  `isCallExpression` test and the `.expression`/fallback handling (this also makes the two spellings
  consistent).

---

### BUG-cli-19: `NODE_ENV=test` silences the entire output of `unused` and `compare` (exit 0), because the commands' only output goes through a level-filtered `consola` logger
- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:776` (`consola.log`), `packages/cli/src/commands/compare.ts:35` (`consola.log`), and `packages/cli/src/cli.ts:1-7` (no explicit `consola` level is configured anywhere)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-19`.
- **What's wrong:** `consola@3.4.2` starts with `level = 1` (errors only) whenever `NODE_ENV === 'test'`
  instead of the normal `level = 3` (verified: `NODE_ENV=test node -e "import('consola').then(m=>console.error(m.default.level))"`
  prints `1`, without it `3`). The CLI never overrides the level, and `unused`/`compare` use level-3
  `consola.log` for *all* of their results. As a result, every child process spawned from a test runner
  (Vitest/Jest set `NODE_ENV=test` and `child_process` inherits the environment by default) sees
  `kanjou unused` and `kanjou compare` produce **zero bytes on stdout and exit 0**, no matter what the
  catalogue contains. `compile`/`generate` still do their work but lose their success lines; only
  `consola.error` (level 1) survives. The behaviour is not documented anywhere in the CLI docs and is
  invisible unless the user happens to know consola's test-env default.
- **Why it's a bug:** These two commands exist solely to print a report; when the report is silently
  dropped the command is indistinguishable from "no unused keys / no missing keys" and the exit status
  does not signal the difference (both are 0 even when keys are found). Any CI step, pre-commit hook or
  integration test that shells out to the CLI with `NODE_ENV=test` gets a false all-clear. The logger's
  test-mode default is meant for library unit tests that call `consola` in-process, not for a CLI's
  user-facing output; the CLI should pin its own level.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r3/base — catalogue a,b,c; src/app.ts calls t('a') -> unused keys b,c
  cd /tmp/opencode/cli/r3/base
  NODE_ENV=test node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  node          /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"

  # /tmp/opencode/cli/r3/cmp — en={a,b}, fr={a}; compare must report b missing from fr
  cd /tmp/opencode/cli/r3/cmp
  NODE_ENV=test node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compare; echo "exit=$?"
  node          /home/user/architect/kanjou/packages/cli/dist/cli.mjs compare; echo "exit=$?"

  # consola level itself
  NODE_ENV=test node -e "import('consola').then(m=>console.error('level', m.default.level))"
  ```
- **Actual output:**
  ```
  $ NODE_ENV=test kanjou unused
  exit=0                     # b and c are unused, but nothing is printed

  $ kanjou unused
  b
  c
  exit=0

  $ NODE_ENV=test kanjou compare
  exit=0                     # b is missing from fr, but nothing is printed

  $ kanjou compare
  fr
    missing "b" from en
  exit=0

  $ NODE_ENV=test node -e "import('consola').then(m=>console.error('level', m.default.level))"
  level 1

  # compile still writes files but prints no success lines:
  $ NODE_ENV=test kanjou compile; echo "exit=$?"; find generated -type f
  exit=0
  generated/en.js
  ```
- **Possible fix:** Create the logger explicitly in `cli.ts`, e.g.
  `const logger = consola.create({ level: Number(process.env.CONSOLA_LEVEL ?? 3) })`, and use it in the
  commands (or set `consola.level = 3` before parsing), so `NODE_ENV=test` only affects colour/fancy
  output, not whether results are printed. If the test-mode silence is desired, at least make `unused` and
  `compare` exit non-zero or emit a warning when their result output is suppressed.
