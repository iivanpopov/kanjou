# Low — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs).

---

### BUG-cli-2: No `--version`/`-v` support; version flags print help and exit 0
- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:54`
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-2`.
- **What's wrong:** The CLI never calls `cli.version(...)`, so `--version` and `-v` are unknown global
  options. They fall into BUG-cli-1's path and print the help text with exit code 0 instead of the
  package version (`0.7.0`).
- **Why it's a bug:** `--version` is a standard CLI contract; scripts commonly use it to check the
  installed tool version. Returning help text with success makes version checks silently wrong.
- **Minimal repro:**
  ```sh
  cd /tmp/opencode/cli/proj
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs --version
  echo "exit=$?"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs -v
  echo "exit=$?"
  ```
- **Actual output:**
  ```
  kanjou

  Usage:
    $ kanjou <command> [options]
  ... (help text, no version number) ...
  exit=0
  ```
- **Possible fix:** Call `cli.version('0.7.0')` (or read the package version) before `cli.parse()`.

---

### BUG-cli-9: Piping large command output into a closing consumer crashes with an unhandled `EPIPE` stack trace
- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:6-9` and the unconditional `consola.log`/`consola.success`
  writes in the commands (e.g. `packages/cli/src/commands/unused.ts:776`)
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-9`.
- **What's wrong:** The CLI does not handle `EPIPE` on stdout. When output is piped to a consumer that
  exits early (`kanjou unused | head -1`, `| less` then `q`, etc.), Node emits an unhandled `error`
  event on the socket and the process dies with a full Node stack trace (`Error: write EPIPE ...
  Node.js v26.5.0`).
- **Why it's a bug:** This is normal shell usage and the tool leaks an internal stack trace instead of
  exiting quietly. It is easy to hit because `unused`/`compare` print one line per key/locale.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/big: catalogue with 20,000 unused keys
  cd /tmp/opencode/cli/big
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused 2>/tmp/opencode/cli/epipe.err | head -1
  cat /tmp/opencode/cli/epipe.err
  ```
- **Actual output:**
  ```
  key_0
  node:events:487
        throw er; // Unhandled 'error' event
        ^

  Error: write EPIPE
      at WriteWrap.onWriteComplete [as oncomplete] (node:internal/stream_base_commons:87:19)
  Emitted 'error' event on Socket instance at:
      at emitErrorNT (node:internal/streams/destroy:170:8)
      at emitErrorCloseNT (node:internal/streams/destroy:129:3)
      at process.processTicksAndRejections (node:internal/process/task_queues:90:21) {
    errno: -32,
    code: 'EPIPE',
    syscall: 'write'
  }

  Node.js v26.5.0
  ```
- **Possible fix:** Install a `process.stdout.on('error', ...)` handler that ignores `EPIPE` (exit 0),
  or write through a wrapper that catches `EPIPE`.

---

### BUG-cli-12: Template literals made only of substitutions are never resolved, even when every span has a literal-union type
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:208-224` (`templateToPattern`, guard at line 214)
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-12`.
- **What's wrong:** `templateToPattern()` bails out with `if (!texts.some((text) => text.length > 0)) return null`.
  That guard is meant to avoid turning an unbounded template (`\`${string}\``) into `.*`, but it also drops
  templates whose substitutions are fully known. For a key expression `` t(`${x}`) `` with
  `x: 'a' | 'b'` the expression's inferred type is `string`, so the code falls back to the span-based
  template analysis; `texts` is `['', '']`, the guard returns `null`, and no key is matched. The same
  happens for multi-span templates: `` t(`${x}${y}`) `` with `x: 'a'`, `y: 'b'` reports `ab` unused.
  A single literal span is enough to reproduce: with catalogue `a,b`, `declare const x: 'a'` and
  `` t(`${x}`) `` the command prints both `a` and `b` (so even the trivially-known value `a` is lost).
  Prefixing any static text makes the identical expression work (`` t(`p${x}`) `` correctly marks
  `pa`/`pb` used), which shows the only difference is the guard.
- **Why it's a bug:** The keys produced by the template are statically known finite strings, and the tool
  already implements exactly this analysis for templates with static text. Reporting those keys as unused
  is a pure false positive (the user could delete used messages).
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro12
  #   catalogue: { a, b, pa, pb, ab }
  #   src/app.ts:
  #     import { useTranslate } from '@kanjou/react'
  #     const t = useTranslate()
  #     declare const x: 'a' | 'b'
  #     declare const y: 'b'
  #     export const one = t(`${x}`)          // -> "a" | "b"
  #     export const two = t(`p${x}`)         // -> "pa" | "pb"
  #     export const three = t(`${'a'}${y}`)  // -> "ab"
  cd /tmp/opencode/cli/r2/repro12
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  a
  ab
  b
  exit=0
  ```
  (`a`, `b` and `ab` are all used by the three calls, so the expected output is empty; only `pa`/`pb` are
  genuinely unused, and they were correctly removed.)
- **Possible fix:** Distinguish "no static text" from "unbounded span": when all `texts` are empty, still
  build the pattern from the span types if every span resolves to a finite pattern (i.e. the result is not
  `.*`); only return `null` when a span type is unbounded (`string`/`any`/`unknown`).

---

### BUG-cli-13: A translator called through a comma expression — `(0, t)('key')` — is not recognized
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:142-153` (`unwrapExpression`), used by the call scanner at 554-608
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-13`.
- **What's wrong:** `unwrapExpression()` only strips parentheses/`as`/`!`/`satisfies`. A comma expression
  `(0, t)` (a `BinaryExpression` with `CommaToken`) is not unwrapped, so for `(0, t)('a')` the callee is
  neither an identifier nor a property access and the call is ignored. Every key used that way is reported
  unused. In an `allowJs` project this form is emitted by transpilers (e.g. `(0, _i18n.t)("key")`), so a
  JavaScript codebase using kanjou gets false positives for its most common call shape; it also occurs in
  hand-written TS/JS when the author wants to drop the receiver.
- **Why it's a bug:** `(0, t)('a')` invokes the same translator function with the same key; the
  comma/sequence expression has no effect on which message is referenced, so treating it as "unknown" is
  wrong.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro13 — catalogue a,b,c; src/app.ts:
  #   import { useTranslate } from '@kanjou/react'
  #   const t = useTranslate()
  #   export const v = (0, t)('a')
  cd /tmp/opencode/cli/r2/repro13
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  a
  b
  c
  exit=0
  ```
  (`a` is used; only `b` and `c` should be printed. The equivalent `t('a')` prints `b`/`c`.)
- **Possible fix:** In `unwrapExpression`, handle `BinaryExpression` with `operatorToken.kind ===
  SyntaxKind.CommaToken` by unwrapping to its `right` operand (recursively), or explicitly accept a comma
  expression around the callee in `collectCalls`/`collectDeclarations`.

---

### BUG-cli-14: Translator bindings that are not a direct factory-call declaration are not followed (`const tr = t`, `let t; t = useTranslate()`, `export { translate as t }`)
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:442-473` (only `VariableDeclaration` initializers that
  are themselves factory calls are collected) and `unused.ts:512-539` (translator symbol/name collection;
  the import-alias loop only looks at `spec.propertyName`), applied at the name gate `unused.ts:574`
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-14`.
- **What's wrong:** Translator variables are tracked by the name of the variable that directly received a
  factory call (`const t = useTranslate()` / `createTranslate()` / `defineTranslate()`) plus one special
  case: `import { t as tr } from '…'` is handled by inspecting `spec.propertyName`. Any other way of
  binding the same function is invisible:
  - `const tr = t; tr('a')` — initializer is an identifier, not a factory call, so `tr` never enters
    `translatorNames` and the call is skipped;
  - `let t: Translate; t = useTranslate(); t('a')` — the assignment is never scanned (only declaration
    initializers are), so `t` is unknown and the key is printed unused;
  - `const translate = createTranslate({}); export { translate as t }` then `import { t } from './i18n'` —
    the import has no `propertyName`, so the alias loop does not map `t` back to `translate`;
  - destructuring/property storage follows the same pattern (`const { t } = obj`, `const ctx = { t }`).
  The result in each case is that the key is printed as unused.
- **Why it's a bug:** Renaming a value does not change which translator is called or which message id it
  receives; the tool's symbol-based checks already prove it can resolve the underlying symbol, but the
  name-matching gate (`translatorNames.has(unwrappedExpr.text)`) prevents the candidate from ever being
  looked at. The same false-positive direction as BUG-cli-11/13 (potentially deleting used messages).
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro14 — catalogue a,b,c; src/app.ts:
  #   import { useTranslate } from '@kanjou/react'
  #   const t = useTranslate()
  #   const tr = t
  #   export const v = tr('a')
  cd /tmp/opencode/cli/r2/repro14
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"

  # /tmp/opencode/cli/r2/repro15 — same catalogue
  #   src/i18n.ts: import { createTranslate } from '@kanjou/react'
  #               const translate = createTranslate({})
  #               export { translate as t }
  #   src/app.ts:  import { t } from './i18n'
  #               export const v = t('a')
  cd /tmp/opencode/cli/r2/repro15
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"

  # /tmp/opencode/cli/r2/p-assign — same catalogue
  #   type Translate = (id: string) => string
  #   let t: Translate
  #   t = useTranslate()
  #   export const v = t('a')
  cd /tmp/opencode/cli/r2/p-assign
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  $ cd /tmp/opencode/cli/r2/repro14 && node .../cli.mjs unused
  a
  b
  c
  exit=0

  $ cd /tmp/opencode/cli/r2/repro15 && node .../cli.mjs unused
  a
  b
  c
  exit=0

  $ cd /tmp/opencode/cli/r2/p-assign && node .../cli.mjs unused
  a
  b
  c
  exit=0
  ```
  (`a` is used through the alias/assignment in all three projects; only `b`/`c` should be printed.)
- **Possible fix:** Record the *symbols* of translator declarations (already done in `translators`) and
  resolve call callees by symbol instead of gating on `translatorNames`: collect every identifier/
  property-access callee, call `getSymbolAtLocation`/`unwrapAliasedSymbol` and check membership in
  `translators`. Keep the name sets only as a fast pre-filter. Also extend the import-alias pass to
  `ExportDeclaration`s (`export { translate as t }`) or, better, rely on symbol resolution so renames are
  transparent.

---

### BUG-cli-17: Message keys, locale names and file names are interpolated raw into line-oriented output — newlines/CR/ANSI break the format and inject terminal control sequences
- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:776` (`consola.log(unusedKeys.join('\n'))`), `packages/cli/src/commands/compare.ts:35` (`` `missing "${key}" from …` ``), `packages/cli/src/commands/compile.ts:12` and `packages/cli/src/commands/generate.ts:21` (raw `inputFile`/`outputFile`/`file` paths)
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-17`.
- **What's wrong:** The CLI's entire machine-readable surface is "one item per line" (there is no `--json` /
  `--null` mode), but every key/path is printed raw. MF2 message ids are arbitrary strings: a key may
  contain `\n`, `\r`, `\t` or ESC. `unused` joins the keys with `\n`, so a single key containing a newline
  is printed as two or more lines and cannot be recovered; a key containing `\r` overwrites the line in a
  terminal; a key containing an ANSI/OSC sequence (e.g. `\u001b[31m`, OSC 52) is executed by the terminal.
  `compare` additionally wraps keys in double quotes without escaping, so a key containing `"` makes its
  own report line ambiguous (`missing "quote"key" from en`). `compile`/`generate` render file names the
  same way, so a locale file named `bad\nname.ts` produces a two-line "success" record. (Keys are legal
  arbitrary strings — the compiler itself explicitly handles hostile ids such as `__proto__` via
  `formatObjectKey` in `packages/generator/src/generator.ts:66-70` — so this is not an unsupported input.)
- **Why it's a bug:** A caller that consumes the only output format the tool offers (e.g. a pre-commit
  script collecting `kanjou unused` output to delete keys, or a CI parser) cannot distinguish one key from
  two, and a key containing `\r` can visually spoof an additional line of output. Raw ESC sequences from a
  catalogue (or a file name) let terminal control codes through to the developer's terminal. This is a
  correctness/escaping bug in the output layer, not a rendering choice.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r3/keys — catalogue with control-character keys
  #   src/assets/locales/en.ts:
  #     const m = { ["line\nbreak"]: "A", ["esc\u001b[31mred"]: "B",
  #                 ["quote\"key"]: "C", normal: "D" }
  #     export default m
  #   src/assets/locales/fr.ts:
  #     const m = { ["cr\rkey"]: "A", ["tab\tkey"]: "B" }
  #     export default m
  #   src/app.ts uses only 'normal'
  cd /tmp/opencode/cli/r3/keys
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused | cat -v
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused | wc -l
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compare | cat -v
  printf 'export default { k: "K" }' > "$(printf 'src/assets/locales/bad\nname.ts')"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compile | cat -v
  ```
- **Actual output:**
  ```
  $ kanjou unused | cat -v
  esc^[[31mred
  line
  break
  quote"key

  $ kanjou unused | wc -l
  4                      # three keys, four lines (terminal sees the raw ESC)
  $ kanjou compare | cat -v
  en
    missing "cr^Mkey" from fr
    missing "tab	key" from fr
  fr
    missing "esc^[[31mred" from en
    missing "line
  break" from en
    missing "normal" from en
    missing "quote"key" from en

  $ kanjou compile | cat -v
  ✔ src/assets/locales/bad
  name.ts -> generated/bad
  name.js
  ✔ src/assets/locales/en.ts -> generated/en.js
  ```
- **Possible fix:** Print machine-consumable data escaped (e.g. `JSON.stringify(key)` per key, a
  `--null`/`--json` output mode, or at least `JSON.stringify` for keys and paths in messages), and strip
  or escape C0/C1 control characters before handing human messages to `consola`. `compare` should escape
  the key it quotes rather than inserting it between literal quotes.

---

### BUG-cli-18: `FORCE_COLOR=0` (and `FORCE_COLOR=false`) still emits ANSI colours into redirected stdout/stderr
- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:1-7` (no colour/TTY policy is configured; every command writes through the default `consola` instance)
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-18`.
- **What's wrong:** Colour detection is entirely delegated to `consola@3.4.2`, whose support check is
  presence-based: `shared/consola.DXBYu-KD.mjs:8-14` computes `isForced = "FORCE_COLOR" in env`, so *any*
  `FORCE_COLOR` value — including the conventional "off" values `0` and `false` — forces colour. The CLI
  never normalises or overrides this, so `FORCE_COLOR=0 kanjou compile > build.log 2>&1` writes
  `ESC[32m…ESC[39m` and `ESC[41mESC[30m ERROR …` into the log even though stdout/stderr are not TTYs.
  `NO_COLOR=1` works (control), and `FORCE_COLOR=1` intentionally works, so only the disable values are
  broken. The same environment handling is observable on the error path (`generate` with a missing base
  locale).
- **Why it's a bug:** `FORCE_COLOR=0` is the standard, documented way to suppress colour (Node itself and
  `supports-color`/chalk treat `0` as "disable"); users and CI images set it to keep logs clean. The
  current behaviour does the opposite and embeds escape sequences in build logs/artifacts, making grep,
  log viewers and diffing noisy. The root cause sits in the dependency, but the observable contract
  belongs to the CLI, which can fix it by parsing the env or creating its own reporter.
- **Minimal repro:**
  ```sh
  cd /tmp/opencode/cli/r3/base     # valid project
  FORCE_COLOR=0 node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compile 2>&1 | cat -v
  NO_COLOR=1   node /home/user/architect/kanjou/packages/cli/dist/cli.mjs compile 2>&1 | cat -v
  cd /tmp/opencode/cli/r3/err      # missing base locale
  FORCE_COLOR=0 node /home/user/architect/kanjou/packages/cli/dist/cli.mjs generate 2>&1 | cat -v
  ```
- **Actual output:**
  ```
  $ FORCE_COLOR=0 kanjou compile | cat -v
  ^[[32mM-bM-^\M-^T^[[39m src/assets/locales/en.ts -> generated/en.js

  $ NO_COLOR=1 kanjou compile | cat -v          # control: correctly plain
  M-bM-^\M-^T src/assets/locales/en.ts -> generated/en.js

  $ FORCE_COLOR=0 kanjou generate | cat -v
  ^[[41m^[[30m ERROR ^[[39m^[[49m Base locale "en" not found
  ```
- **Possible fix:** Before creating the `consola` instance, normalise the environment (`FORCE_COLOR` of
  `0`/`false` ⇒ disable, `NO_COLOR` non-empty ⇒ disable, `TERM=dumb`/non-TTY ⇒ disable) and pass an
  explicit reporter/`isColorSupported`, or upgrade to a consola version that parses the value instead of
  testing membership. Keep `FORCE_COLOR=1` forcing colour.

---

### BUG-cli-21: All commands persist transpiled copies of the locale sources in a shared, never-pruned jiti filesystem cache; with a project-local `TMPDIR` the cache is created inside the repo and makes `git status` dirty
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:38`
  (`const jiti = createJiti(import.meta.url, { moduleCache: false, tryNative: false })`), reached by
  `packages/cli/src/commands/compile.ts:9`, `generate.ts:12`, `compare.ts:50-54`, `unused.ts:759,769`
- **Repro:** [`repro/low-cli-1.mjs`](../repro/low-cli-1.mjs) — case `BUG-cli-21`.
- **What's wrong:** The loader explicitly turns off jiti's *module* cache (`moduleCache: false`) so every
  run re-reads the locale files, but jiti's separate *filesystem* cache (`fsCache`, default `true`, not set
  here) stays on. Every command that loads a locale therefore transpiles it and writes the JS to
  `$TMPDIR/jiti` (observed `/tmp/jiti`), one `<dir>-<stem>.<8-hex md5 of absolute path>.mjs` file per
  distinct locale path ever loaded. Validation is content-based (the file ends with
  `/* v9-<16-hex md5 of source> */`), so editing a message rewrites the same cache file and never serves
  stale code — verified: after editing `en.ts`, a second `compile` added **0** new files and emitted the new
  messages; editing a module imported by the locale was picked up too. The problem is that nothing ever
  prunes or scopes the directory:
  - a fresh fixture's first `compile` added 3 files; deleting the whole project left its cache entries
    behind (`cache entry for deleted project still present: true`, project dir absent);
  - the shared `/tmp/jiti` on this machine held **3,925 files / 120 MB** after the rounds' fixtures, with
    every entry owned by the user and mode 644 (directory 755), i.e. every locale source text ever
    transpiled on this machine is retained in a shared temp dir and readable after the project is gone;
  - `TMPDIR` is honoured (`os.tmpdir()`), so with a project-local `TMPDIR` (common in sandboxes/CI, e.g.
    `TMPDIR=$PWD/tmp`) the cache is created *inside the working tree*: a single `kanjou compile` on a clean
    git repo turned `git status --porcelain` from empty into `?? tmp/`, with `tmp/jiti/locales-en....mjs`
    containing the compiled locale. The command otherwise writes only `generated/`.
  `JITI_FS_CACHE=0` (an undocumented-by-kanjou jiti env var) is the only way to turn it off, and it changes
  the CLI's on-disk behaviour based on ambient environment.
- **Why it's a bug:** Commands are documented to write only `compile.outDir`/`dts.outDir`, but they also
  create hidden, unbounded persistent state in a shared location (or in the repository itself when
  `TMPDIR` is project-local), with no configuration, no cleanup, and no removal when the source project is
  deleted. The loader's `moduleCache: false` shows that caching was deliberately disabled; the filesystem
  cache was overlooked rather than intended. It is not a correctness/staleness bug (the source hash makes
  cache hits safe), hence low severity, but the growth and the `git status` side effect are real.
- **Minimal repro:**
  ```sh
  # fresh project
  mkdir -p /tmp/opencode/cli/r4/cachetest/src/assets/locales
  cd /tmp/opencode/cli/r4/cachetest
  printf '{ "baseLocale": "en", "localesDir": "./src/assets/locales" }\n' > kanjou.config.json
  printf 'export default { a: "A" }\n'  > src/assets/locales/en.ts
  printf 'export default { a: "B" }\n'  > src/assets/locales/fr.ts
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  ls /tmp/jiti | wc -l; du -sh /tmp/jiti
  node $K compile
  ls /tmp/jiti | wc -l
  node -e '
    const fs=require("fs"),crypto=require("crypto");
    for (const p of ["'"$PWD"'/src/assets/locales/en.ts","'"$PWD"'/src/assets/locales/fr.ts"]) {
      const h=crypto.createHash("md5").update(p).digest("hex").slice(0,8);
      const f="/tmp/jiti/locales-"+p.split("/").pop().replace(".ts","")+"."+h+".mjs";
      console.log(f, fs.existsSync(f), fs.existsSync(f) && fs.readFileSync(f,"utf8").slice(-40));
    }'
  # same path, edited content -> no new entry (cache is content-addressed)
  printf 'export default { a: "A2", b: "Bee" }\n' > src/assets/locales/en.ts
  node $K compile
  ls /tmp/jiti | wc -l
  # delete the project -> entries remain
  P=/tmp/opencode/cli/r4/cachetest/src/assets/locales/en.ts
  H=$(node -e "console.log(require('crypto').createHash('md5').update('$P').digest('hex').slice(0,8))")
  cd /tmp; rm -rf /tmp/opencode/cli/r4/cachetest
  test -f "/tmp/jiti/locales-en.$H.mjs" && echo "cache entry for deleted project still present"

  # repository pollution when TMPDIR is project-local
  cd /tmp/opencode/cli/r4/gitfx   # git init + committed project, .gitignore has node_modules/ generated/
  git status --porcelain
  TMPDIR=$PWD/tmp node $K compile
  git status --porcelain
  find tmp -type f
  ```
- **Actual output:**
  ```
  $ ls /tmp/jiti | wc -l; du -sh /tmp/jiti
  3925
  120M

  $ node .../cli.mjs compile      # fresh fixture
  ✔ src/assets/locales/en.ts -> generated/en.js
  ✔ src/assets/locales/fr.ts -> generated/fr.js
  new cache entries after 1 compile: 3  total=3925
  /tmp/jiti/locales-en.35056681.mjs exists
    len 171 tail "= { a: \"A\" }; /* v9-4aace70a6f00ea01 */\n"
  /tmp/jiti/locales-fr.aa546ee4.mjs exists
    len 171 tail "= { a: \"B\" }; /* v9-f63505580aade22a */\n"

  --- edit en.ts content (same path), compile again:
  new entries after content edit: 0 total=3925

  --- delete project and check cache entry:
  cache entry for deleted project still present: true
  project dir exists: false

  $ git status --porcelain          # before
  (empty)
  $ TMPDIR=/tmp/opencode/cli/r4/gitfx/tmp node .../cli.mjs compile
  ✔ src/assets/locales/en.ts -> generated/en.js
  compile exit=0
  $ git status --porcelain          # after
  ?? tmp/
  $ find tmp -type f
  tmp/jiti/locales-en.ad80aac1.mjs
  $ cat tmp/jiti/locales-en.ad80aac1.mjs
  "use strict";Object.defineProperty(exports, "__esModule", { value: true });exports.default = void 0;var _default = exports.default = { a: "A" }; /* v9-4aace70a6f00ea01 */
  ```
- **Possible fix:** Pass `fsCache: false` to `createJiti` to match `moduleCache: false` (simplest, no
  persistent state), or point `fsCache` at a kanjou-managed, project-scoped directory that is cleaned up
  (e.g. `<cwd>/node_modules/.cache/kanjou`) and document an opt-out. At minimum, document
  `JITI_FS_CACHE=0` and avoid writing into an arbitrary `TMPDIR` that may be inside the project.
