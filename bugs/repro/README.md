# Backlog repro scripts

One script per backlog chunk. Each script uses the built `dist` entry points
in the current worktree. Moved cases are run through [`ready/`](../../ready/README.md).

```sh
node bugs/repro/<chunk>.mjs                 # 100 iterations per case
node bugs/repro/<chunk>.mjs --iterations 10 # shorter run
node bugs/repro/<chunk>.mjs --only BUG-x-y  # one case
node bugs/repro/<chunk>.mjs --list          # registered cases, no execution
bash bugs/repro/run-all.sh                  # all backlog chunks
```

`PASS` means the defect reproduced on every iteration; `FAIL` means at least
one iteration did not reproduce it. These are not post-fix regression tests.
Fixtures are created under `/tmp/opencode/bugs-repro` and removed on exit.

| Script | Cases | IDs |
|---|---:|---|
| [`high-cli.mjs`](high-cli.mjs) | 1 | cli-1 |
| [`high-mf2.mjs`](high-mf2.mjs) | 1 | mf2-1 |
| [`medium-cli-1.mjs`](medium-cli-1.mjs) | 6 | cli-3, cli-4, cli-5, cli-10, cli-11, cli-19 |
| [`medium-cli-2.mjs`](medium-cli-2.mjs) | 1 | cli-33 |
| [`medium-core.mjs`](medium-core.mjs) | 1 | core-2 |
| [`medium-generator.mjs`](medium-generator.mjs) | 1 | generator-34 |
| [`medium-mf2.mjs`](medium-mf2.mjs) | 5 | mf2-2, mf2-3, mf2-4, mf2-5, mf2-12 |
| [`medium-plugin.mjs`](medium-plugin.mjs) | 3 | plugin-4, plugin-27, plugin-29 |
| [`low-cli-1.mjs`](low-cli-1.mjs) | 8 | cli-2, cli-9, cli-12, cli-13, cli-14, cli-17, cli-18, cli-21 |
| [`low-cli-2.mjs`](low-cli-2.mjs) | 5 | cli-25, cli-26, cli-30, cli-31, cli-34 |
| [`low-core-1.mjs`](low-core-1.mjs) | 6 | core-3, core-5, core-7, core-10, core-13, core-14 |
| [`low-core-2.mjs`](low-core-2.mjs) | 5 | core-20, core-22, core-23, core-24, core-25 |
| [`low-generator-1.mjs`](low-generator-1.mjs) | 5 | generator-6, generator-8, generator-9, generator-11, generator-12 |
| [`low-generator-2.mjs`](low-generator-2.mjs) | 6 | generator-15, generator-16, generator-20, generator-21, generator-27, generator-30 |
| [`low-generator-3.mjs`](low-generator-3.mjs) | 1 | generator-32 |
| [`low-mf2-1.mjs`](low-mf2-1.mjs) | 10 | mf2-6, mf2-7, mf2-8, mf2-9, mf2-10, mf2-13, mf2-14, mf2-15, mf2-16, mf2-17 |
| [`low-mf2-2.mjs`](low-mf2-2.mjs) | 2 | mf2-18, mf2-19 |
| [`low-plugin-1.mjs`](low-plugin-1.mjs) | 5 | plugin-6, plugin-7, plugin-10, plugin-12, plugin-14 |
| [`low-plugin-2.mjs`](low-plugin-2.mjs) | 1 | plugin-30 |
| [`low-react-1.mjs`](low-react-1.mjs) | 7 | react-1, react-3, react-4, react-5, react-6, react-8, react-12 |
| [`low-react-2.mjs`](low-react-2.mjs) | 3 | react-15, react-18, react-20 |

## Evidence caveats

- `BUG-plugin-27`: compares smaller fixture timings, not the full 10k run.
- `BUG-plugin-29`: checks the full rescan path and a 100-event timing floor.
- `BUG-plugin-30`: checks the per-request realpath loop and a 50-request timing floor.
- Comparative MF2 output is evidence, not a specification. For `spec-check`
  cases cite the applicable normative rule before proposing a change.
