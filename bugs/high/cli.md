# High — cli

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/high-cli.mjs`](../repro/high-cli.mjs).

---

### BUG-cli-1: Unknown global options are silently accepted, exit 0, and can swallow the subcommand
- **Severity:** high
- **Location:** `packages/cli/src/cli.ts:48-59`
- **Repro:** [`repro/high-cli.mjs`](../repro/high-cli.mjs) — case `BUG-cli-1`.
- **What's wrong:** The global command has no action, so cac never runs `checkUnknownOptions()` for
  options placed before the command name. Any unknown global option is stored as a normal option and
  ignored. Because `cli.args` is then empty and `options.help` is unset, the fallback at `cli.ts:57`
  prints the help text and the process exits 0. When the unknown option is followed by the command
  name, mri treats the command name as the option's *value* (`--bogus compile` → `bogus: "compile"`),
  so the command never runs either. Per-command unknown options *are* rejected (`kanjou compile
  --bogus` → `Unknown option --bogus`, exit 1), so the global behaviour is also inconsistent.
- **Why it's a bug:** A typo such as `kanjou --compile`, `npx kanjou --frozen compile`, or
  `kanjou --config x compile` silently does nothing and reports success. In CI this means no locales are
  compiled and the build "passes" with stale/absent `generated/` output.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/proj has a valid kanjou.config.json + locales
  cd /tmp/opencode/cli/proj
  rm -rf generated
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs --bogus compile
  echo "exit=$?"; test -d generated && echo "generated: yes" || echo "generated: no"
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs --compile
  echo "exit=$?"
  ```
- **Actual output:**
  ```
  kanjou

  Usage:
    $ kanjou <command> [options]

  Commands:
    compile   AOT-compile locale messages into JavaScript modules.
    generate  Generate locale .d.ts type declarations.
    compare   Cross-compare locale files and output missing keys for each.
    unused    Output unused keys from the base locale.

  For more info, run any command with the `--help` flag:
    $ kanjou compile --help
    $ kanjou generate --help
    $ kanjou compare --help
    $ kanjou unused --help

  Options:
    -h, --help  Display this message
  exit=0
  generated: no

  kanjou

  Usage:
    $ kanjou <command> [options]
  ... (same help) ...
  exit=0
  ```
  (For contrast, `kanjou compile` in the same directory prints
  `✔ src/assets/locales/en.ts -> generated/en.js` / `✔ src/assets/locales/fr.ts -> generated/fr.js`
  and creates `generated/`.)
- **Possible fix:** Validate `parsed.options` against the known global options after `cli.parse()`
  (when no command matched), or register a global default command/action so cac runs
  `checkUnknownOptions()`. Do not print help when unknown options were supplied.
