# Backlog — deduplicated bug reports

**83 confirmed reports still to review:** 57 need a decision (`review`),
26 need comparison with normative MF2 (`spec-check`), as recorded in
[`cases.json`](cases.json). The **69 agreed** reports and their runnable cases
moved to [`ready/`](../ready/index.md) and are no longer listed here.

Together the two queues retain the 152 canonical IDs from 168 original filed
entries. Root `BUGS-*.md` files are historical source material, not active
queues. The [decision record](fix-direcxtion.md) retains agreed contracts;
[unverified findings](unverified.md) remain separate from both counts.

## Backlog counts

| Package | Critical | High | Medium | Low | Total |
|---|---:|---:|---:|---:|---:|
| core | 0 | 0 | 1 | 11 | 12 |
| generator | 0 | 0 | 1 | 12 | 13 |
| react | 0 | 0 | 0 | 10 | 10 |
| plugin | 0 | 0 | 3 | 6 | 9 |
| cli | 0 | 1 | 7 | 13 | 21 |
| mf2 | 0 | 1 | 5 | 12 | 18 |
| **Total** | 0 | 2 | 17 | 64 | 83 |

## Backlog chunks

| Report | Cases | Repro |
|---|---:|---|
| [`high/cli.md`](high/cli.md) | 1 | [`repro/high-cli.mjs`](repro/high-cli.mjs) |
| [`high/mf2.md`](high/mf2.md) | 1 | [`repro/high-mf2.mjs`](repro/high-mf2.mjs) |
| [`medium/cli-1.md`](medium/cli-1.md) | 6 | [`repro/medium-cli-1.mjs`](repro/medium-cli-1.mjs) |
| [`medium/cli-2.md`](medium/cli-2.md) | 1 | [`repro/medium-cli-2.mjs`](repro/medium-cli-2.mjs) |
| [`medium/core.md`](medium/core.md) | 1 | [`repro/medium-core.mjs`](repro/medium-core.mjs) |
| [`medium/generator.md`](medium/generator.md) | 1 | [`repro/medium-generator.mjs`](repro/medium-generator.mjs) |
| [`medium/mf2.md`](medium/mf2.md) | 5 | [`repro/medium-mf2.mjs`](repro/medium-mf2.mjs) |
| [`medium/plugin.md`](medium/plugin.md) | 3 | [`repro/medium-plugin.mjs`](repro/medium-plugin.mjs) |
| [`low/cli-1.md`](low/cli-1.md) | 8 | [`repro/low-cli-1.mjs`](repro/low-cli-1.mjs) |
| [`low/cli-2.md`](low/cli-2.md) | 5 | [`repro/low-cli-2.mjs`](repro/low-cli-2.mjs) |
| [`low/core-1.md`](low/core-1.md) | 6 | [`repro/low-core-1.mjs`](repro/low-core-1.mjs) |
| [`low/core-2.md`](low/core-2.md) | 5 | [`repro/low-core-2.mjs`](repro/low-core-2.mjs) |
| [`low/generator-1.md`](low/generator-1.md) | 5 | [`repro/low-generator-1.mjs`](repro/low-generator-1.mjs) |
| [`low/generator-2.md`](low/generator-2.md) | 6 | [`repro/low-generator-2.mjs`](repro/low-generator-2.mjs) |
| [`low/generator-3.md`](low/generator-3.md) | 1 | [`repro/low-generator-3.mjs`](repro/low-generator-3.mjs) |
| [`low/mf2-1.md`](low/mf2-1.md) | 10 | [`repro/low-mf2-1.mjs`](repro/low-mf2-1.mjs) |
| [`low/mf2-2.md`](low/mf2-2.md) | 2 | [`repro/low-mf2-2.mjs`](repro/low-mf2-2.mjs) |
| [`low/plugin-1.md`](low/plugin-1.md) | 5 | [`repro/low-plugin-1.mjs`](repro/low-plugin-1.mjs) |
| [`low/plugin-2.md`](low/plugin-2.md) | 1 | [`repro/low-plugin-2.mjs`](repro/low-plugin-2.mjs) |
| [`low/react-1.md`](low/react-1.md) | 7 | [`repro/low-react-1.mjs`](repro/low-react-1.mjs) |
| [`low/react-2.md`](low/react-2.md) | 3 | [`repro/low-react-2.mjs`](repro/low-react-2.mjs) |

## Merge map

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

The map uses canonical IDs in either queue. Use the [ready index](../ready/index.md)
for relocated cases.

## Reproduction

Each chunk has one script and at most 10 entries. The last full pre-split run
reproduced all 150 runnable cases at 50/50; the two `ENV` cases now live
in [ready](../ready/repro-notes.md). See [the repro guide](repro/README.md).
