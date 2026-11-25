# Low — cli (chunk 2)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs).

---

### BUG-cli-23: `Base locale "…" not found` drops the `localesDir` that the error object carries, so a wrong `localesDir` is indistinguishable from a missing file
- **Severity:** low
- **Location:** `packages/cli/src/cli.ts:6-9` (`reportCliError` prints only `err.message`), `packages/cli/src/commands/generate.ts:14-18` and `packages/cli/src/commands/unused.ts:763-767` (both construct `KanjouCliError` with `{ localesDir: config.localesDir }`), `packages/cli/src/errors.ts:8-17`
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-23`.
- **What's wrong:** Both commands deliberately attach the resolved `localesDir` to the error (the `KanjouCliError` exposes it as a public field), but the CLI reporter prints only `err.message`. The message is the constant string `Base locale "<locale>" not found`, so a project whose `localesDir` is misspelt (or a base locale symlink that was skipped) and a project whose directory is correct but has no base locale file produce **byte-identical** output. The same reporter prints the resolved path for the sibling `unused` error (`No tsconfig project found at "/abs/path"`), so diagnostics are inconsistent within one command.
- **Why it's a bug:** A typo in `localesDir` is the most common setup mistake and the CLI already knows the directory it searched; without it the error gives the user nothing to act on (and cannot be distinguished from a genuinely missing translation file in CI logs). The context field exists solely to be shown, and the tsconfig error shows the intended pattern.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r5/ctx-typo: kanjou.config.json has
  #   {"baseLocale":"en","localesDir":"./src/locales"}  (directory does not exist)
  # /tmp/opencode/cli/r5/ctx-missing: {"baseLocale":"en","localesDir":"./src/assets/locales"}
  #   with only fr.ts present (base locale file genuinely missing)
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  for d in ctx-missing ctx-typo; do
    echo "### $d"
    ( cd /tmp/opencode/cli/r5/$d && node $K generate >o 2>e; echo "exit=$?"; cat -v e )
  done
  # the structured field is populated, the printed message is not:
  cd /tmp/opencode/cli/r5/ctx-typo
  node --input-type=module -e '
    import { unused } from "/home/user/architect/kanjou/packages/cli/dist/index.mjs"
    try { await unused() } catch (e) {
      console.log("message=" + JSON.stringify(e.message))
      console.log("localesDir=" + JSON.stringify(e.localesDir))
    }'
  # contrast: the tsconfig error does include its resolved path
  cd /tmp/opencode/cli/r5/dashes   # valid en.ts present
  node $K unused --tsconfig ./nope
  ```
- **Actual output:**
  ```
  ### ctx-missing
  exit=1

   ERROR  Base locale "en" not found

  ### ctx-typo
  exit=1

   ERROR  Base locale "en" not found

  message="Base locale \"en\" not found"
  localesDir="./src/locales"

  ERROR  No tsconfig project found at "/tmp/opencode/cli/r5/dashes/nope"
  ```
  (stdout was empty in every run; all errors went to stderr. `context: "./src/locales"` is relative
  because the CLI calls `getConfig()` without a `rootDir`; resolving it before printing would make the
  message fully actionable.)
- **Possible fix:** Render the structured context in `reportCliError` (e.g. for `KanjouCliError` append `(searched: <absolute localesDir>)`), or include `localesDir` in the message at construction time: `Base locale "en" not found in "<abs path>"`.
