# CLI startup benchmark

Run `pnpm --filter @kanjou/cli bench` from the workspace root.
This command builds the CLI bundle and runs [run.ts](run.ts) with Bun.

Each case spawns **7 fresh, isolated processes** per runtime (**Node.js** and **Bun**) with no warmup, runs `kanjou --help`, and exits.
The script prints a Markdown table with bundle size, median and p95 latency, min/max range, and the delta against [help.json](help.json).
Use the same machine, Node.js version, and Bun version for both runs.

## Update the baseline

Run `WRITE_BENCH=1 pnpm --filter @kanjou/cli bench` to replace [help.json](help.json).
Run the benchmark again without the environment variable to check the comparison.
