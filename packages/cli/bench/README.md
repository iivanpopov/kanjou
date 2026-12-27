# CLI startup benchmark

Run `pnpm --filter @kanjou/cli bench` from the workspace root.
This command builds the standalone Bun executable and runs [the Vitest benchmark](../test/cli.bench.ts) with Vite+.

Each sample starts a new process, runs `kanjou --help`, and reads its output.
The measurement includes process startup and excludes compilation.
Compare the mean and p99 latency in milliseconds with [the saved baseline](help.json).
Use the same machine and Bun version for both runs.

To check the size of the executable on Linux, run `stat -c %s packages/cli/dist/kanjou` after the build.

## Update the baseline

Run `VITE_WRITE_BENCH=1 pnpm --filter @kanjou/cli bench` to replace the saved measurements.
Run the benchmark again without the environment variable to check the comparison.
