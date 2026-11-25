# Канонические ID: таблица слияний

Снимок Merge map из `bugs/README.md`. В назначениях используются только
канонические ID; исходные подписи и доказательства сохранены в репортах.

Entries removed as duplicates, with the canonical entry that now owns the cause:

| removed | canonical | reason |
|---|---|---|
| `BUG-cli-20` | `BUG-plugin-14` | stale dts after disabling `dts` / failed generate — same never-delete defect |
| `BUG-cli-7` | `BUG-generator-23` | missing `localesDir` treated as empty — same loader/CLI path |
| `BUG-core-6` | `BUG-generator-16` | recursive `.match` compiler stack overflow — same compiler code |
| `BUG-generator-13` | `BUG-cli-6` | non-atomic `compile()` output — same generator write path |
| `BUG-generator-25` | `BUG-core-17` | second `KanjouError` hierarchy — same root cause, generator side |
| `BUG-generator-28` | `BUG-core-18` | dotted-variable typing — same root cause, generator side |
| `BUG-generator-31` | `BUG-core-21` | no node10 `types`/`main` entry — same packaging policy |
| `BUG-generator-35` | `BUG-plugin-27` | `virtual()` rescans `localesDir` — same O(N²) call |
| `BUG-mf2-11` | `BUG-core-7` | custom `MessageValue` without `selectKey` — same runtime path |
| `BUG-plugin-19` | `BUG-plugin-14` | stale dts after `dts.outDir` change / disable — same never-delete defect |
| `BUG-plugin-24` | `BUG-cli-27` | NFC/NFD locale identity — same unnormalised loader |
| `BUG-plugin-26` | `BUG-core-21` | no node10 `types`/`main` entry — same packaging policy |
| `BUG-plugin-28` | `BUG-generator-36` | dts recomputed/reformatted before the change check — same `emitDts` path |
| `BUG-plugin-5` | `BUG-core-22` | README/LICENSE listed in `files` but absent — same packaging policy |
| `BUG-react-9` | `BUG-core-10` | catalog lookup outside the guarded block — same core `resolveMessage` path |
| `BUG-plugin-17` | `BUG-generator-1` / `BUG-plugin-2` | not a bug: cross-reference to `BUG-generator-1` plus extra webpack-watch evidence for `BUG-plugin-2` |
