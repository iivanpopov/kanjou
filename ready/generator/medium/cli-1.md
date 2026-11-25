# Medium — cli (chunk 1)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs).

---

### BUG-cli-27: Locale identity is compared by raw code units, so NFC/NFD spellings of the same locale become two locales, or make an existing base locale "not found"

- **Severity:** medium
- **Location:** `packages/generator/src/loader.ts:135-145` (`seen = new Map<string, ParsedFile>()` keyed by
  the raw `file.name` from `path.parse`), `packages/generator/src/loader.ts:201-205` (locale list built with
  a raw-string `Set`), consumed by `packages/generator/src/generator.ts:263`
  (`localeFiles.find((file) => file.name === this.config.baseLocale)`) and
  `packages/cli/src/commands/unused.ts:760` (same `===` lookup for the base locale)
- **Duplicates merged:** `BUG-plugin-24` (NFC/NFD locale identity — same unnormalised loader)
- **Repro:** [`repro/medium-cli-1.mjs`](../repro/medium-cli-1.mjs) — case `BUG-cli-27`.
- **What's wrong:** `readLocaleFiles()` derives a locale's name from the file name with
  `path.parse(entry.name).name` and never Unicode-normalizes it. Duplicate detection is an exact-string
  `Map`, `readAllLocales()` unions the names with an exact-string `Set`, and every command resolves the
  configured base locale with `===`. Consequences on a file system that can hold both spellings (Linux):
  - two files whose names differ only by normalization (`café.ts` NFC and `café.ts` NFD) are accepted as
    **two distinct locales** — no duplicate error, although the tool *does* reject `en.ts` + `en.js`
    ("Duplicate locale/namespace name \"en\""). `compile` writes two modules, `generate` emits
    `locale: "café" | "café"`, and `compare` prints two identical-looking blocks, each claiming the other
    is missing keys;
  - a flat locale file (`café.ts`, NFC) and a namespace directory (`café/`, NFD) are likewise two locales,
    so the namespace messages are never merged into the flat locale;
  - if `baseLocale` is written in the other normalization than the file on disk, `generate` and `unused`
    fail with `Base locale "café" not found` even though `ls` shows exactly that file, while `compile`
    compiles it happily. (This is the realistic cross-platform case: macOS HFS+/APFS store/give back NFD
    file names, so a repo committed from macOS and built on Linux CI has NFD locale file names while the
    config value is typically NFC.)
  The only way to tell the two locales apart in any output is `xxd`; `compare`/`generate`/`compile` all
  render them identically.
- **Why it's a bug:** A locale name is a user-visible identifier, and a name that only differs from another
  by Unicode normalization is the *same* identifier to every human, editor and language tag. The generator
  already treats same-name files (`en.ts`/`en.js`) as a hard error, so silently splitting (`café` NFC,
  `café` NFD) into two locales — or refusing to find the base locale under its visually identical spelling —
  is inconsistent and produces wrong catalogues (`Register['locale']`/`messages` in `locales.kanjou.d.ts`,
  two `generated/*.js` modules). Severity medium: `compile` still exits 0, so CI does not catch the split,
  and on a normalization-insensitive file system (macOS HFS+/APFS, where both spellings map to one path and
  only one of the files can exist — not testable here) the on-disk name may not match the config spelling
  either, so the same "Base locale not found" failure appears without any duplicate to detect.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r6/bug27 — both spellings of "café" exist as separate files
  #   src/assets/locales/café.ts (NFC, 63 61 66 c3 a9) -> { a, only_nfc }
  #   src/assets/locales/café.ts (NFD, 63 61 66 65 cc 81) -> { a, only_nfd }
  #   kanjou.config.json baseLocale "café" (NFC)
  cd /tmp/opencode/cli/r6/bug27
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  python3 -c "import os; [print(n.encode('unicode_escape').decode(), '|', ' '.join('%02x'%b for b in n.encode())) for n in sorted(os.listdir('src/assets/locales'))]"
  node $K compile;  echo "exit=$?"; ls generated
  node $K generate; echo "exit=$?"; grep 'locale:' generated/locales.kanjou.d.ts
  node $K compare;  echo "exit=$?"
  node $K unused;   echo "exit=$?"

  # /tmp/opencode/cli/r6/bug27b — only the NFD file exists, config uses the NFC spelling
  cd /tmp/opencode/cli/r6/bug27b
  node $K compile;  echo "compile exit=$?"
  node $K generate; echo "generate exit=$?"
  node $K unused;   echo "unused exit=$?"
  # rewriting kanjou.config.json with the NFD spelling of the same name makes both commands succeed
  ```
- **Actual output:**
  ```
  $ python3 -c "..."
  cafe\u0301.ts | 63 61 66 65 cc 81 2e 74 73
  caf\xe9.ts | 63 61 66 c3 a9 2e 74 73

  $ ls -b src/assets/locales
  café.ts
  café.ts

  $ node $K compile
  ✔ src/assets/locales/café.ts -> generated/café.js
  ✔ src/assets/locales/café.ts -> generated/café.js
  exit=0

  $ ls generated          # hex: 63616665cc812e6a73 / 636166c3a92e6a73
  café.js
  café.js

  $ node $K generate
  ✔ generated generated/locales.kanjou.d.ts
  exit=0

  $ grep 'locale:' generated/locales.kanjou.d.ts
      locale: "café" | "café";       # unicode-escaped: "cafe\u0301" | "caf\xe9"

  $ node $K compare
  café
    missing "only_nfc" from café
  café
    missing "only_nfd" from café
  exit=0

  $ node $K unused              # base = NFC file only; NFD file is invisible to this command
  a
  only_nfc
  exit=0

  --- bug27b: only the NFD file exists, baseLocale is NFC ---
  $ ls -b src/assets/locales
  café.ts
  $ node $K compile
  ✔ src/assets/locales/café.ts -> generated/café.js
  compile exit=0
  $ node $K generate

   ERROR  Base locale "café" not found

  generate exit=1
  $ node $K unused

   ERROR  Base locale "café" not found

  unused exit=1
  # after changing baseLocale to the NFD spelling of the same string:
  $ node $K generate
  ✔ generated generated/locales.kanjou.d.ts
  exit=0

  --- split fixture: flat NFC file + NFD namespace directory, base = NFC ---
  $ ls -b src/assets/locales
  café
  café.ts
  $ node $K compile
  ✔ src/assets/locales/café.ts -> generated/café.js
  ✔ src/assets/locales/café/common.ts -> generated/café/common.js
  exit=0
  $ node $K compare              # two locales again; the NFD namespace is not merged into the NFC file
  café
    missing "flat" from café
  café
    missing "ns" from café
  exit=0
  ```
  For comparison, the same tree with `en.ts` + `en.js` is rejected up front:
  `ERROR  Duplicate locale/namespace name "en": conflicting files "src/assets/locales/en.js" and "src/assets/locales/en.ts"` (exit 1).
- **Possible fix:** Normalize for identity: use `file.name.normalize('NFC')` as the key of the duplicate
  `Map`, as the element of the `locales` set, and when comparing `config.baseLocale` (normalize the config
  value the same way). Either keep the on-disk name for I/O but use the NFC form for all emitted locale
  names/types/module ids, or reject a normalization collision with the existing
  `Duplicate locale/namespace name "…"` error naming both files. Do the same for namespace directory names
  and for the flat-file-vs-namespace merge, and add a test fixture with an NFD file name (CI on Linux can
  create both spellings).
