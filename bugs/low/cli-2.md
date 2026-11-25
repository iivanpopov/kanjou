# Low — cli (chunk 2)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs).

---

### BUG-cli-25: Everything after `--` bypasses command and operand validation (`kanjou -- compile` prints help and exits 0; `kanjou compile -- <anything>` is silently accepted)
- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:48-59` (no handling of `parsed.options['--']`/`cli.args` after `--`), dependency behaviour in `cac@7.0.0` (`mri()` moves all post-`--` argv into `options['--']`, so they are neither a command nor `args`)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-25`.
- **What's wrong:** The CLI never inspects `options['--']`. Consequences:
  - `kanjou compile typo` → `ERROR Unused args: typo`, exit 1, but `kanjou compile -- typo --bogus` runs `compile` normally, ignores both operands/flag, prints the success lines and exits 0. The `Unused args`/`Unknown option` guards only see argv before `--`, so a wrapper that forwards its own arguments after `--` (`kanjou compile -- "$@"`) loses that validation.
  - `kanjou -- compile` does not run the command at all: everything after `--` is dropped from `cli.args`, so the fallback at `cli.ts:57` prints the top-level help and exits 0 (with no error and no `generated/` output), which is the same silent-success outcome as BUG-cli-1 but through a different mechanism (no unknown option involved).
- **Why it's a bug:** `--` means "no more options", not "ignore the rest of the command line"; for a subcommand CLI the first operand should still be the command, and extra operands for a command that accepts none should be rejected exactly as they are without `--`. Reporting success while doing nothing (or ignoring stray operands) makes scripting and CI wrappers unsafe. (Not BUG-cli-1: there is no unknown global option here and the help path is triggered by `--` semantics, not by the missing-command fallback.)
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r5/dashes: valid kanjou.config.json + src/assets/locales/en.ts
  cd /tmp/opencode/cli/r5/dashes
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  node $K compile typo >o 2>e; echo "no --: exit=$?"; cat -v e
  rm -rf generated
  node $K compile -- typo --bogus >o 2>e; echo "with --: exit=$?"; cat -v o; cat -v e
  find generated -type f | sort
  rm -rf generated
  node $K -- compile >o 2>e; echo "command after --: exit=$?"; head -3 o; echo "stderr: [$(cat e)]"
  echo "generated dirs: $(ls generated 2>/dev/null | wc -l)"
  ```
- **Actual output:**
  ```
  no --: exit=1

   ERROR  Unused args: typo

  with --: exit=0
  ✔ src/assets/locales/en.ts -> generated/en.js
  generated/en.js
  command after --: exit=0
  kanjou

  Usage:
  stderr: []
  generated dirs: 0
  ```
  (stdout empty for the first run; the error on stderr. In the third run the help went to stdout and
  `compile` never ran.)
- **Possible fix:** Reject non-empty `parsed.options['--']` with `KanjouCliError`/`CACError` ("unexpected arguments after --") or append it to `cli.args` before the unused-args check; special-case `-- <command>` (or document that `--` must follow the command) so the fallback never prints help when a command was supplied but swallowed.

---

### BUG-cli-26: Any invalid `dts` sub-field is reported only as `dts: Invalid input`, losing the field and expected type
- **Severity:** low
- **Location:** `packages/generator/src/config.ts:36-52` (`DtsOptionsSchema` nested in `z.union([z.literal(false), DtsOptionsSchema])`), surfaced by `packages/cli/src/cli.ts:6-9`; compare `CompileOptionsSchema` at `config.ts:41-43`
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-26`.
- **What's wrong:** `compile` and `dts` are validated by structurally identical object schemas, but the `dts` one is wrapped in `z.union([z.literal(false), DtsOptionsSchema])`. Zod reports a failed union as a single `invalid_union` issue without the branch issues, so every mistake inside `dts` — a wrong `outDir` type, a typo'd/invalid `module`, `dts: true`, `dts: []` — is printed as `Invalid kanjou.config.json: dts: Invalid input`. The equivalent `compile.outDir` error names the exact path and expected type (`compile.outDir: Expected string, received number`). Developers cannot tell whether they should change `outDir`, `module`, or the `dts` shape from the message.
- **Why it's a bug:** This is the only config section where a nested type error loses its location; `dts` is also the field users most often get wrong (`dts: true` is a natural "turn it on" guess, and `module` takes two specific string literals). The information is available before the union is collapsed, and the CLI's whole config-error contract is otherwise "field: expected …, received …".
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r5/dtscfg
  cd /tmp/opencode/cli/r5/dtscfg
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  for dts in '{"outDir":5}' '{"module":"react"}' 'true' '[]'; do
    printf '{"baseLocale":"en","localesDir":"./src/assets/locales","dts":%s}\n' "$dts" > kanjou.config.json
    echo "### dts=$dts"; node $K generate; echo "exit=$?"
  done
  # control: same mistake in compile
  printf '{"baseLocale":"en","localesDir":"./src/assets/locales","compile":{"outDir":5}}\n' > kanjou.config.json
  node $K compile; echo "exit=$?"
  ```
- **Actual output:**
  ```
  ### dts={"outDir":5}

   ERROR  Invalid kanjou.config.json: dts: Invalid input

  exit=1
  ### dts={"module":"react"}

   ERROR  Invalid kanjou.config.json: dts: Invalid input

  exit=1
  ### dts=true

   ERROR  Invalid kanjou.config.json: dts: Invalid input

  exit=1
  ### dts=[]

   ERROR  Invalid kanjou.config.json: dts: Invalid input

  exit=1

   ERROR  Invalid kanjou.config.json: compile.outDir: Expected string, received number
  exit=1
  ```
  (all on stderr, stdout empty)
- **Possible fix:** Give the union an explicit error map (`expected \`false\` or { outDir?: string, module?: "@kanjou/react" | "@kanjou/core" }\``) and, when `dts` is an object, validate it with `DtsOptionsSchema` directly first so nested issues keep their `dts.outDir` / `dts.module` paths (e.g. `z.union([z.literal(false), z.custom(...)...])` with a pre-check, or `z.preprocess` that reports the object branch's issues).

---

### BUG-cli-30: An empty-string command exits 0 with no output and silently skips the rest of the command line

- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:48-58` (the `command:*` listener guards on cac's truthy `args[0]`,
  the fallback help guards on `cli.args.length === 0`)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-30`.
- **What's wrong:** `kanjou ""` and `kanjou "" compile` both exit 0 with **zero bytes on stdout and stderr**;
  the following command is never run. cac dispatches `command:*` only when `cli.args[0]` is truthy, and the
  CLI's own fallback only prints help when `cli.args.length === 0`, so argv `[""]` / `["", "compile"]` falls
  through both paths. For comparison, `kanjou` (no args) prints the 507-byte help with exit 0, and
  `kanjou bogus` prints `Unknown command: bogus` to stderr with exit 1, so the empty command is the only
  argv shape that reports success while doing nothing. The same hole is reachable from a shell with an unset
  variable (`kanjou "$CMD"`, `kanjou "$CMD" compile`) or from a wrapper that appends `''` as a placeholder.
- **Why it's a bug:** Exit 0 with no output is indistinguishable from a successful build. In
  `kanjou "" compile` even a valid following command is dropped, so a wrapper that forwards
  `"" "$@"` silently skips compilation; in CI/`&&` chains that passes while `generated/` is never written.
  It is the same "silent success" failure mode as BUG-cli-1/25, but with a different trigger and a different
  code path (no unknown option and no `--`).
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r7/installed: valid kanjou.config.json + src/assets/locales/{en,fr}.ts
  cd /tmp/opencode/cli/r7/installed
  K=node_modules/@kanjou/cli/dist/cli.mjs
  rm -rf generated
  node "$K" "" >o 2>e; echo "empty: exit=$? stdout=$(wc -c <o) stderr=$(wc -c <e)"
  node "$K" "" compile >o 2>e; echo "empty+compile: exit=$? stdout=$(wc -c <o) stderr=$(wc -c <e)"; ls generated 2>/dev/null | wc -l
  node "$K" compile >o 2>e; echo "control: exit=$? stdout=$(wc -c <o) stderr=$(wc -c <e)"; ls generated
  ```
- **Actual output:**
  ```
  empty: exit=0 stdout=0 stderr=0
  empty+compile: exit=0 stdout=0 stderr=0
  0
  control: exit=0 stdout=96 stderr=0
  en.js
  fr.js
  ```
  and `node "$K"` with no arguments prints the 507-byte help with exit 0 while
  `node "$K" bogus` writes ` ERROR  Unknown command: bogus` (33 bytes) to stderr with exit 1.
- **Possible fix:** After `cli.parse()`, treat an empty first argument as a missing/invalid command, e.g.
  `if (cli.args.length === 0 || cli.args[0] === '')` → print help (and, when `cli.args.length > 1`, report
  `Unknown command: <args>` / a `KanjouCliError`) instead of falling through; or make the unknown-command
  dispatch fire for `cli.args.length > 0` and handle `''` explicitly (cac's `if (!this.matchedCommand &&
  this.args[0])` is the reason the listener never fires).

---

### BUG-cli-31: `npm pack` in a clean checkout produces a tarball with only `package.json` — no `dist/`, so the declared `bin` and `exports` do not exist

- **Severity:** low
- **Location:** `packages/cli/package.json:8-15` (`bin` + `files`), `packages/cli/package.json:23-26`
  (`scripts`: only `build` and `prepublishOnly`)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-31`.
- **What's wrong:** `dist/` is git-ignored (root `.gitignore:2`), so a clean checkout has no `dist`; the
  package builds only via `prepublishOnly`, which npm runs on `publish` but **not** on `npm pack` (verified
  by adding a side-effecting `prepublishOnly` to a copy and running `npm pack`: the marker file was not
  created) and there is no `prepare`/`prepack`. Consequently `npm pack --dry-run --json` on a copy of the
  git-tracked files reports `entryCount: 1` and a single file, `package.json`: no `dist/cli.mjs` (the `bin`
  target), no `dist/index.mjs`/`dist/index.d.mts` (the `exports`/`types` targets). Installing that tarball
  (or publishing it directly with `npm publish <tarball>`, or installing the package from git) yields a
  package with a dangling `bin` (`kanjou` → missing `./dist/cli.mjs`) and unresolvable
  `exports`, i.e. neither the CLI nor the documented programmatic entry point exists. In the built working
  tree the same command correctly reports 4 files with `dist/cli.mjs` mode 493 (0755), and the extracted
  tarball is runnable — the bug is that a clean checkout cannot reproduce it, which is exactly what `npm
  pack` and `npm install <git-url>` exercise. (`BUGS-react.md:147` mentions the missing fresh-clone `dist`
  in the context of the react test suite; the CLI packing consequence — dangling `bin`/`exports` — is not
  filed for this package.)
- **Why it's a bug:** `bin`/`exports`/`files` are the package contract for distribution. `npm pack` is an
  ordinary operation (creating a tarball artifact, vendoring a dependency, installing from git) and it
  succeeds silently while producing an unusable package; only `pnpm publish`/`npm publish` happen to run a
  build first. A consumer who installs from git gets an empty package with no error at install time.
- **Minimal repro:**
  ```sh
  # simulate a clean checkout: copy only the git-tracked files
  rm -rf /tmp/opencode/cli/r7/freshpack
  mkdir -p /tmp/opencode/cli/r7/freshpack/packages/cli
  cd /home/user/architect/kanjou
  git ls-files packages/cli | while read f; do
    mkdir -p "/tmp/opencode/cli/r7/freshpack/$(dirname "$f")"
    cp "$f" "/tmp/opencode/cli/r7/freshpack/$f"
  done
  cd /tmp/opencode/cli/r7/freshpack/packages/cli
  npm pack --dry-run --json
  # control: the built working tree
  cd /home/user/architect/kanjou/packages/cli && npm pack --dry-run --json
  ```
- **Actual output:**
  ```
  # clean checkout copy
  [{"path":"package.json","size":794,"mode":420}]
  entryCount 1

  # built working tree
  files: dist/cli.mjs (mode 493), dist/index.d.mts (420), dist/index.mjs (420), package.json (420)
  entryCount 4

  # prepublishOnly does not run on npm pack (copy with a marker-writing prepublishOnly):
  prepublishOnly did NOT run on npm pack
  ```
- **Possible fix:** Add `"prepare": "pnpm build"` (npm runs `prepare` before packing and for git installs)
  or `"prepack": "pnpm build"` to `packages/cli/package.json`, or stop git-ignoring `dist/` for this package
  if committing build output is acceptable. A `prepack` failure should fail the pack, not be ignored.

---

### BUG-cli-34: The AST walk in `unused` is recursive, so a valid deeply nested expression (≈2,500-deep `+` chain) aborts the whole command with `Maximum call stack size exceeded`, while `tsc` handles 50,000

- **Severity:** low
- **Location:** `packages/cli/src/commands/unused.ts:442-475` (`collectDeclarations`, recursive
  `node.forEachChild(collectDeclarations)` at 474) and `packages/cli/src/commands/unused.ts:554-616`
  (`collectCalls`, recursive `node.forEachChild((child) => collectCalls(child, aliases))` at 612)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-34`.
- **What's wrong:** Both per-file visitors are plain recursive descent: every AST level adds two JS stack
  frames (the visitor closure plus `forEachChild`). The TypeScript parser builds a **left-nested**
  `BinaryExpression` for `a + a + a + …`, so a flat line of 2,500 additions is a 2,500-level-deep tree;
  array/object literals nest one level per bracket. At ~2,000–2,500 levels the CLI exhausts V8's stack and
  the whole analysis aborts with `Maximum call stack size exceeded`. The failure is not per-file: one such
  file anywhere in the project makes `unused` unusable, and the message names neither the file nor the
  construct.
- **Why it's a bug:** These are valid TypeScript programs that the compiler itself handles: `tsc -p . --noEmit`
  exits 0 with no diagnostics at depth 50,000 for the same `1+1+…` file. Long `+` chains and deeply
  nested literals are exactly what code generators, inliners and minifier output produce (e.g. a
  generated `const FLAGS = 1|2|4|…`, big concatenated SQL/HTML strings, or JSON-ish literals). A
  key-usage analyser only needs to *visit* those nodes, which is trivially doable with an explicit
  worklist; the depth of the data is not a limit of the task. Severity low because the input is unusual
  and the failure is a clean exit 1, but it is a hard block on such a project.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r8/deep2.mjs writes a one-file project with a flat N-term addition
  #   tsconfig: strict, ESNext/ES2022, Bundler, include ["src/**/*"]
  #   src/assets/locales/en.ts: export default { k0: "M0", k1: "M1" }
  #   src/app.ts:              export const x = 1+1+1+…   (N terms)
  cat > /tmp/opencode/cli/r8/deep2.mjs <<'EOF'
  import fs from 'node:fs'; import path from 'node:path'
  const [shape, depth] = [process.argv[2], Number(process.argv[3])]
  const dir = `/tmp/opencode/cli/r8/deep/${shape}-${depth}`
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'src/assets/locales'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'kanjou.config.json'),
    '{"baseLocale":"en","localesDir":"./src/assets/locales"}\n')
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    strict: true, module: 'ESNext', target: 'ES2022', moduleResolution: 'Bundler', skipLibCheck: true },
    include: ['src/**/*'] }))
  fs.writeFileSync(path.join(dir, 'src/assets/locales/en.ts'),
    'export default { k0: "M0", k1: "M1" }\n')
  const app = shape === 'binary'
    ? `export const x = 1${'+1'.repeat(depth)}\n`
    : shape === 'array'
      ? `export const x = ${'['.repeat(depth)}0${']'.repeat(depth)}\n`
      : `export const x = ${'{a:'.repeat(depth)}0${'}'.repeat(depth)}\n`
  fs.writeFileSync(path.join(dir, 'src/app.ts'), app)
  EOF
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  TSC=/home/user/architect/kanjou/packages/cli/node_modules/.bin/tsc
  for d in 1000 2000 2500 5000 10000 50000; do
    node /tmp/opencode/cli/r8/deep2.mjs binary $d
    ( cd /tmp/opencode/cli/r8/deep/binary-$d
      node $K unused >/dev/null 2>k.err; echo "kanjou depth=$d exit=$? $(cat k.err | tr '\n' ' ')"
      $TSC -p . --noEmit >/dev/null 2>&1; echo "  tsc depth=$d exit=$?" )
  done
  # other shapes: nested array `[[[…0…]]]` and nested object `{a:{a:…0…}}`
  for d in 1000 2000; do
    node /tmp/opencode/cli/r8/deep2.mjs array $d
    ( cd /tmp/opencode/cli/r8/deep/array-$d && node $K unused >/dev/null 2>k.err; echo "array depth=$d exit=$? $(head -c 55 k.err)" )
    node /tmp/opencode/cli/r8/deep2.mjs object $d
    ( cd /tmp/opencode/cli/r8/deep/object-$d && node $K unused >/dev/null 2>k.err; echo "object depth=$d exit=$? $(head -c 55 k.err)" )
  done
  ```
- **Actual output:**
  ```
  binary depth=1000 kanjou_exit=0 tsc_exit=0
  binary depth=2000 kanjou_exit=0 tsc_exit=0
  binary depth=2500 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
    tsc_exit=0
  binary depth=3000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
    tsc_exit=0
  binary depth=5000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
    tsc_exit=0
  binary depth=10000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
    tsc_exit=0
  binary depth=50000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
    tsc_exit=0

  array depth=1000 kanjou_exit=0
  array depth=2000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
  object depth=1000 kanjou_exit=0
  object depth=2000 kanjou_exit=1 stderr=  ERROR  Maximum call stack size exceeded
  ```
  (The CLI reporter prints only the message; calling the same project through the public
  `findUnusedKeys` shows the recursion that overflows:)
  ```
  RangeError: Maximum call stack size exceeded
      at RemoteNode.getOrCreateChildAtNodeIndex (typescript/dist/api/node/node.generated.js:272:32)
      at RemoteNode.forEachChild (typescript/dist/api/node/node.generated.js:196:36)
      at collectCalls (packages/cli/dist/index.mjs:483:12)
      at packages/cli/dist/index.mjs:483:36
      at RemoteNode.forEachChild (typescript/dist/api/node/node.generated.js:212:36)
      at collectCalls (packages/cli/dist/index.mjs:483:12)
      ... (repeating collectCalls <-> forEachChild frames)
  ```
  (`tsc` exits 0 with no diagnostics for the 50,000-term file; stdout was empty in the failing runs and
  the error went to stderr with exit 1.)
- **Possible fix:** Traverse iteratively: keep an explicit `Node[]` worklist (push `node`'s children via
  `forEachChild`, pop and repeat) in both `collectDeclarations` and `collectCalls`, which removes the
  stack-depth dependency entirely and also avoids re-entering the same closure per level. As a cheaper
  stopgap, catch `RangeError` per file and report `Skipping "<file>": AST nesting too deep`, so the rest
  of the project is still analysed.
