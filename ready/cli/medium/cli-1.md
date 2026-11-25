# Medium — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs).

---

### BUG-cli-16: TypeScript project diagnostics are never surfaced — a broken `extends` (or an `include` that matches nothing) silently reports every key unused with exit 0
- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:396-419` (parse errors are swallowed in `addProject`; after `api.updateSnapshot` only `loadedProjects.length` is checked, no diagnostics)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-16`.
- **What's wrong:** `unused` reads the tsconfig itself with `jsonc-parser` (ignoring parse errors) and then
  hands it to `api.updateSnapshot({ openProjects })`. It never inspects the project's configuration/
  program diagnostics, so all configuration errors that `tsc` reports are invisible. Concrete effects:
  - `"extends": "./tsconfig.base.json"` where the file was renamed/deleted: the base config's
    `compilerOptions.paths` never load, `@/i18n` imports no longer resolve, the translator is not
    identified, and `unused` prints **the whole catalogue** with exit 0. `tsc -p .` reports
    `error TS5083: Cannot read file '…/tsconfig.base.json'`.
  - `"include": ["srcc/**/*"]` (typo) matches no files: same "all unused / exit 0" result, while `tsc`
    reports `error TS18003: No inputs were found`.
  Both are valid JSON and pass the CLI's own checks, so the user gets a confident-looking answer produced
  from an unloadable/empty project.
- **Why it's a bug:** A single-character config typo silently inverts the command's output (no key is
  considered used) and still succeeds, so CI/pre-commit runs pass and a developer may delete used
  messages. The CLI already distinguishes "no tsconfig found" from success; it should similarly fail (or
  at least warn) when the TypeScript project has configuration errors, exactly as `tsc` does.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r2/repro17
  #   catalogue a,b,c; src/i18n.ts: export const t = createTranslate({})   (from @kanjou/react)
  #   src/app.ts: import { t } from '@/i18n'; export const v = t('a')
  #   tsconfig.json extends ./tsconfig.base.json, which supplies paths {"@/*": ["./src/*"]}
  cd /tmp/opencode/cli/r2/repro17
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"   # base present
  mv tsconfig.base.json tsconfig.base.json.bak
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"   # base missing
  /home/user/architect/kanjou/packages/cli/node_modules/.bin/tsc -p . --noEmit; echo "tsc-exit=$?"
  mv tsconfig.base.json.bak tsconfig.base.json
  # include-typo variant: set "include": ["srcc/**/*"] and repeat
  node /home/user/architect/kanjou/packages/cli/dist/cli.mjs unused; echo "exit=$?"
  ```
- **Actual output:**
  ```
  --- base config present
  b
  c
  exit=0

  --- base config missing (typo in extends)
  a
  b
  c
  exit=0

  --- tsc
  error TS5083: Cannot read file '/tmp/opencode/cli/r2/repro17/tsconfig.base.json'.
  src/app.ts(1,19): error TS2307: Cannot find module '@/i18n' or its corresponding type declarations.
  tsc-exit=1

  --- include typo (["srcc/**/*"])
  a
  b
  c
  exit=0

  --- tsc
  error TS18003: No inputs were found in config file '/tmp/opencode/cli/r2/repro17/tsconfig.json'. Specified 'include' paths were '["srcc/**/*"]' and 'exclude' paths were '[]'.
  tsc-exit=2
  ```
  (`b`/`c` are the only genuinely unused keys; in the broken-config runs `a` is used through `@/i18n`.)
- **Possible fix:** Ask the TypeScript API for the project's config-file parsing/options diagnostics (or use
  `ts.getParsedCommandLineOfConfigFile` per project) and throw a `KanjouCliError` listing them before
  analysis; at minimum, error when a project contributes zero source files (`program.getSourceFileNames()`
  is empty) instead of reporting the full catalogue.
