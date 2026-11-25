# Medium — plugin

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs).

---

### BUG-plugin-4: One plugin instance cannot serve two Vite roots — the last `configResolved`/`configureServer` wins and the first server serves the other project's translations

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:86-105` (mutable closure: `rootDir`, `config`, `generator`, `realLocalesDir`, `viteServer`), `packages/plugin/src/index.ts:261-276`
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-4`.
- **What's wrong:** All runtime state is a single mutable closure shared by every server created with the same plugin object. When a second Vite server with a different `root` is created with the same plugin instance, `configResolved` calls `reloadConfig(newRoot)` and overwrites `rootDir`/`config`/`generator`/`configFilePath`/`realLocalesDir`, and `configureServer` overwrites the single `viteServer` reference. From then on:
  - the first server's `load` uses the second project's `generator`/`config`, so it serves the second project's messages (and resolves `virtual:kanjou/locales` against the second project's directory);
  - `watchChange`/`hotUpdate` compare paths against the second project's `configFilePath`/`realLocalesDir`, so edits inside the first project's `localesDir` are no longer recognized (the first server's module is invalidated — by Vite — but re-loaded with the wrong config);
  - the first server's watcher gets the second project's `localesDir` added (`reloadConfig` → `viteServer.watcher.add`, and `viteServer` itself now points at the second server).
  Reusing one plugin instance across servers can happen with multi-project/multi-root tooling (e.g. Vitest workspace projects that inherit the root config's `plugins` array); the cross-contamination was reproduced directly with two `createServer()` calls sharing one instance.
- **Why it's a bug:** A Vite plugin object is plain data that can be placed in more than one config; nothing in the plugin's public API says the instance is single-use. The plugin even implements re-rooting on `configResolved`, but it stores the result in per-instance mutable state instead of per-server state, so two roots cannot coexist. The observable result is silently wrong translations (not a crash), which is worse than an error.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-multiroot3.ts
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'
  import fs from 'node:fs/promises'

  const A = '/tmp/opencode/plugin/multi/A'
  const B = '/tmp/opencode/plugin/multi/B'
  process.chdir(A)
  const shared = kanjou()
  const serverA = await createServer({ root: A, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [shared] })
  await serverA.listen(0)
  await serverA.transformRequest('/src/main.js')
  console.log('A initial en:', (await serverA.transformRequest('virtual:kanjou/en'))?.code.trim())
  const serverB = await createServer({ root: B, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [shared] })
  await serverB.listen(0)
  await serverB.transformRequest('/src/main.js')
  await fs.writeFile(A + '/locales/en.ts', "export default { hello: 'FromA2' }\n")
  await new Promise(r => setTimeout(r, 1200))
  console.log('A en after editing A/locales/en.ts:', (await serverA.transformRequest('virtual:kanjou/en'))?.code.trim())
  console.log('A uk (never loaded before):', (await serverA.transformRequest('virtual:kanjou/uk'))?.code.trim())
  await serverA.close()
  await serverB.close()
  ```
  Fixtures: `A/kanjou.config.json` and `B/kanjou.config.json` both `{ "localesDir": "./locales", "dts": false }`;
  `A/locales/en.ts` = `FromA` initially, `A/locales/uk.ts` = `UkA`, `B/locales/en.ts` = `FromB`, `B/locales/uk.ts` = `UkB`;
  each `src/main.js` imports `virtual:kanjou/en`.
- **Actual output:**
  ```
  A initial en: export default {hello:"FromA"}
  A en after editing A/locales/en.ts: export default {hello:"FromB"}
  A uk (never loaded before): export default {hello:"UkB"}
  ```
  (Instrumenting server A's module graph shows the virtual module is invalidated on the edit, then re-loaded through the shared, now-B-configured `generator`, hence `FromB` instead of `FromA2`/`FromA`.)
- **Possible fix:** Move `rootDir`/`config`/`generator`/`configFilePath`/`realLocalesDir`/`viteServer` into per-server state (e.g. a `WeakMap` keyed by the Vite `server`/`resolvedConfig`, or split the factory so each Vite config gets an instance), and drive root resolution from the per-server state in `load`/`watchChange`/`hotUpdate`. Alternatively document/enforce that a plugin instance must not be reused across roots (throw when a second distinct root is observed).

---

### BUG-plugin-27: Every locale module load re-lists the entire `localesDir`, so serving N locale modules costs O(N²) — 10k locales take 4.5 minutes instead of 6 seconds

- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:238-253` (`virtualLocale()` → `readLocaleFiles()` at line 239), `packages/generator/src/loader.ts:122-152`, same pattern in `virtualLocales()` (`packages/generator/src/generator.ts:186-194`) and `virtualNamespace()` (`packages/generator/src/generator.ts:223`); called from `packages/plugin/src/index.ts:189`
- **Duplicates merged:** `BUG-generator-35` (`virtual()` rescans `localesDir` — same O(N²) call)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-27`.
- **What's wrong:** `Generator.virtualLocale(locale)` starts with `readLocaleFiles(this.config.localesDir)`, which does a fresh `fs.readdir(dir, { withFileTypes: true })`, a `path.parse()` per entry, a sort and a duplicate `Map` — and neither the `Generator` nor the plugin caches the result. The same module is then also scanned by `readLocaleWatchFiles()` (line 246) which calls `readLocaleFiles(localesDir/<locale>)`: for a flat locale that directory does not exist, so every single locale load performs an extra `readdir` that rejects with `ENOENT` and is swallowed by `readLocaleFiles`'s catch. Serving N locale modules therefore does N full directory scans of N entries (plus N failed scans), i.e. quadratic work with a synchronous-syscall component.
- **Why it's a bug:** The plugin's own model is "each virtual module is compiled from one locale file"; the directory listing is invariant between watcher events and could be computed once per build/change. Measured against a control plugin that serves the same virtual ids from memory (no fs), the plugin is 5.9× slower at 1k files and 42× slower at 10k, and the gap grows with N (the control is linear at ~0.6-0.7 ms/module; the plugin is 4.35 → 26.68 ms/module). This is not just "large catalog is slow": the same scan is repeated for files that were already scanned a millisecond earlier, and every scan is a blocking filesystem call on the dev server's event loop.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/perf2.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const BASE = '/tmp/opencode/plugin/perf2'
  const N = Number(process.argv[2] ?? 1000)
  const now = () => performance.now()

  const realReaddir = fs.readdir.bind(fs) as any
  let readdirLocales = 0, readdirMissingNs = 0
  ;(fs as any).readdir = (p: any, ...rest: any[]) => {
    const s = String(p)
    if (s === path.join(BASE, `n${N}`, 'locales')) readdirLocales++
    else if (s.startsWith(path.join(BASE, `n${N}`, 'locales') + path.sep)) readdirMissingNs++
    return realReaddir(p, ...rest)
  }

  // fixture: locales/l0.ts .. l(N-1).ts, each `export default { hello: 'Hi {$name}', plain: 'Plain' }`
  const root = path.join(BASE, `n${N}`)
  // ...write kanjou.config.json {localesDir:'./locales',dts:false}, src/main.js, N locale files...
  process.chdir(root)
  const alias = { '@kanjou/core': '/home/user/architect/kanjou/packages/core/dist/index.mjs' }

  async function run(label: string, plugins: any[]) {
    const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, resolve: { alias }, plugins })
    await server.listen(0)
    await server.transformRequest('virtual:kanjou/l0')
    readdirLocales = 0; readdirMissingNs = 0
    const t = now()
    for (let i = 0; i < N; i++) await server.transformRequest(`virtual:kanjou/l${i}`)
    const total = now() - t
    console.log([label, N, Math.round(total) + 'ms', (total / N).toFixed(2) + 'ms/module',
      'readdir(locales)=' + readdirLocales, 'readdir(locales/<x>)=' + readdirMissingNs].join(' | '))
    await server.close()
  }
  await run('kanjou  ', [kanjou()])
  await run('control ', [{ name: 'control', enforce: 'pre', resolveId: (id) => id.startsWith('virtual:kanjou/') ? '\0' + id : undefined,
    load: (id) => id.startsWith('\0virtual:kanjou/') ? 'export default {hello:"Hi",plain:"Plain"}' : undefined }])
  ```
  Run: `node --expose-gc --import /tmp/opencode/_harness/register.mjs perf2.ts 1000` and `… perf2.ts 10000`.
- **Actual output:**
  ```
  kanjou   | 1000 | 4351ms | 4.35ms/module | readdir(locales)=999 | readdir(locales/<x>)=999 | readdir(other)=0 | modules=1001 | heap +19.4MB | rss=354MB
  control  | 1000 | 740ms | 0.74ms/module | readdir(locales)=0 | readdir(locales/<x>)=0 | readdir(other)=0 | modules=1000 | heap +-0.5MB | rss=354MB
  ```
  ```
  kanjou   | 10000 | 266812ms | 26.68ms/module | readdir(locales)=9999 | readdir(locales/<x>)=9999 | readdir(other)=0 | modules=10001 | heap +48.0MB | rss=599MB
  control  | 10000 | 6339ms | 0.63ms/module | readdir(locales)=0 | readdir(locales/<x>)=0 | readdir(other)=0 | modules=10000 | heap +-7.6MB | rss=596MB
  ```
  The cost is exactly one `readdir(localesDir)` plus one failed `readdir(localesDir/<locale>)` per module load. Timed in isolation (`/tmp/opencode/plugin/perf1.ts`, median of 5): `readLocaleFiles` takes 0.2 / 0.4 / 1.7 / 20 ms and `Generator.virtual('l0')` 0.6 / 0.8 / 2.4 / 17 ms for 10 / 100 / 1k / 10k locale files, while the warm Vite request is 0.0 ms — i.e. all of the per-load cost is the repeated scan. Namespace modules have a separate per-module O(N) cost: 1k namespaces in one locale took 25.9 s to load, but the generator's scan there is only 0.23 ms — the bulk is BUG-plugin-13's over-broad watch list plus BUG-plugin-30's `realpathSync` loop (see "Additional evidence for BUG-plugin-13" below).
- **Possible fix:** Build the locale index once per `Generator` (or once per plugin generation) and reuse it for every `virtualLocale`/`virtualLocales`/`virtualNamespace` call; invalidate it in `buildStart`/`watchChange` (and in `reloadConfig`). At minimum, skip the `readLocaleWatchFiles(localesDir/<locale>)` probe for flat locales — the root `readdir(..., { withFileTypes: true })` already distinguishes files from directories — and replace the per-entry `path.parse`+sort with a single pass.

---

### BUG-plugin-29: Every structural filesystem event re-scans the whole `localesDir` (and `realpathSync`s every file), so a bulk add/rename freezes the dev server for 8-13 s

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:220-258` (`watchChange`: `isStructural` → `await syncKnownFiles()` at 250-252), `packages/plugin/src/index.ts:107-123` (`syncKnownFiles()` → `readAllLocales()` + `toRealPath()` per file), `packages/plugin/src/index.ts:278-303` (`hotUpdate`)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-29`.
- **What's wrong:** `watchChange` treats every `create`/`delete` (and any file it has not seen before) as structural, and each such event independently calls `syncKnownFiles()`, which re-reads the entire locales tree and calls `toRealPath()` (a synchronous `realpathSync`) on every locale and namespace file to rebuild `knownLocaleFiles`. There is no debounce, no queue and no incremental update: N events in a burst do N full scans. In a 1000-file locale directory each event therefore costs two root `readdir` calls (`readAllLocales` lists both files and namespace dirs; 0.8 ms) plus 1000 `realpathSync` calls (15.3 ms), i.e. ~16 ms of blocking work per event; Vite delivers create/delete events synchronously through `pluginContainer.watchChange`, so the dev server's event loop is blocked for seconds.
- **Why it's a bug:** Bulk locale changes are normal: `git checkout` of a branch that adds/renames catalogs (a rename produces a delete **and** a create event per file), a codegen step writing all locales, or restoring a directory. The plugin also has all the information needed to update its snapshot incrementally (`create` → add path, `delete` → remove path; both already known via `change.event`), and the scan is only needed to discover files whose events were missed. Control measurement with a no-op plugin on the identical fixture/burst shows the Vite/Rolldown side handles the same 500 events in <100 ms, so the 8-13 s is the plugin's per-event rescan.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/perf8.ts  (real server, dts disabled; argv: M existing files, BURST, [control], [create|unlink|rename])
  const root = '/tmp/opencode/plugin/perf8/kanjou-m1000'   // 1000 × locales/lN.ts
  const dir = path.join(root, 'locales')
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', plugins: [kanjou()] })
  await server.listen(0)
  await server.transformRequest('/src/main.js'); await server.transformRequest('virtual:kanjou/locales')
  // count fs.readdir(localesDir); track event-loop lag with setInterval(10); wrap raw.watchChange/raw.vite.hotUpdate to count calls
  const t = performance.now()
  await Promise.all(Array.from({ length: 500 }, (_, i) => fs.writeFile(`${dir}/new${i}.ts`, "export default { k: 'New' }\n")))
  // wait until watchChange calls stop changing for 2 s, then print calls, readdir count, quiescence, max lag
  ```
  Run: `node --expose-gc --import /tmp/opencode/_harness/register.mjs perf8.ts 1000 500 kanjou create` (and `… rename`), control: `… 1000 500 control create`.
- **Actual output:**
  ```
  fixture: 1000 existing locale files, dts disabled, burst = 500 files, kanjou plugin
  create: writes 136ms | watchChange calls 500 | hotUpdate calls 728 | readdir(localesDir) 1000 | quiescence 7999ms | max event-loop gap 7752ms
  ```
  ```
  fixture: 1000 existing locale files, dts disabled, burst = 500 files, kanjou plugin
  rename: writes 25ms | watchChange calls 1000 | hotUpdate calls 2000 | readdir(localesDir) 2000 | quiescence 13100ms | max event-loop gap 12904ms
  ```
  ```
  fixture: 1000 existing locale files, dts disabled, burst = 500 files, control plugin
  create: writes 138ms | watchChange calls 0 | hotUpdate calls 0 | readdir(localesDir) 0 | quiescence 2230ms | max event-loop gap 88ms
  unlink: writes 26ms | watchChange calls 0 | hotUpdate calls 0 | readdir(localesDir) 0 | quiescence 2094ms | max event-loop gap 71ms
  rename: writes 23ms | watchChange calls 0 | hotUpdate calls 0 | readdir(localesDir) 0 | quiescence 2115ms | max event-loop gap 62ms
  ```
  (The per-event cost is the same work measured directly at 1000 files in `perf4.ts`: 2 × `readdir` (0.8 ms) + 1000 × `realpathSync` (15.3 ms) ≈ 16 ms; 500 creates × ~16 ms ≈ 7.8 s, 1000 rename events ≈ 13 s. `hotUpdate` itself is cheap — 22 ms total over 798 calls in the instrumented run; the block is `watchChange`.)
- **Possible fix:** Update `knownLocaleFiles` incrementally from `change.event` (`create` → add, `delete` → delete) and run at most one trailing full rescan per watcher batch (e.g. a 50-100 ms debounce/serialized promise) instead of per event; keep `syncKnownFiles()` for `buildStart` and config reloads only. Also memoize `toRealPath` (see BUG-plugin-30).
