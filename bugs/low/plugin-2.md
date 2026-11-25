# Low — plugin (chunk 2)

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs).

---

### BUG-plugin-30: `load` calls `realpathSync` for every watch file of every module on every request, uncached — 135 ms of blocking syscalls per `virtual:kanjou/locales` reload at 10k locales

- **Severity:** low
- **Location:** `packages/plugin/src/index.ts:205-215` (loop over `mod.watchFiles` → `toRealPath(file)` → `this.addWatchFile`), `packages/plugin/src/index.ts:36-43` (`toRealPath` = `realpathSync`)
- **Repro:** [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs) — case `BUG-plugin-30`.
- **What's wrong:** For every successful `load`, the plugin resolves each entry of `mod.watchFiles` with `realpathSync` (and calls `addWatchFile` for it) without any memoization, even though the path was just produced by `readLocaleFiles()` as `path.resolve(dir, base)` and is normally already real. The aggregate `virtual:kanjou/locales` module lists every locale file, so one load of it performs N synchronous `realpathSync` calls; namespace modules list all sibling namespace files (see BUG-plugin-13), so each of those loads performs N calls too. `virtual:kanjou/locales` is invalidated on *every* locale edit (its deps contain all locale files), so this cost is paid again after each save.
- **Why it's a bug:** A `realpathSync` per file is a blocking syscall on the Vite dev-server event loop; the values are stable for the lifetime of a config generation and the plugin already knows when the tree changes (it invalidates on watcher events). Measured at 10k locales, the `realpathSync` loop alone is 135 ms of the 421 ms first transform of the map (32 %); the generator's own work is 24 ms and `readdir` 5 ms. At 1k files it is 15.3 ms of 72.9 ms. Nothing in the hook requires resolving the same path repeatedly for every request.
- **Minimal repro:** (abridged; full script in the run)
  ```ts
  // /tmp/opencode/plugin/perf4.ts
  // for N in [1000, 10000]: time fs.readdir, N × fs.realpathSync, Generator.virtual('locales'), then
  // createServer + transformRequest('virtual:kanjou/locales') on a warm server
  ```
- **Actual output:**
  ```
  N	readdir(ms)	realpathSync xN(ms)	Generator.virtual("locales")(ms)	map first transform(ms)	map code bytes
  1000	0.4	15.3	4.3	72.9	93797
  10000	5.0	134.9	24.3	421.2	957797
  ```
- **Possible fix:** Cache `toRealPath` results in a `Map<string,string>` per plugin instance (cleared on `reloadConfig`), or skip `realpathSync` when `path.resolve(p) === p` and the locales dir itself is not a symlink (the plugin already resolves `realLocalesDir` once). Long term, resolve the real path when the file is recorded (`watchFiles` from the generator already uses absolute paths) instead of on every request.
