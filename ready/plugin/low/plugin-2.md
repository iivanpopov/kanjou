# Low — plugin (chunk 2)

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs).

---

### BUG-plugin-22: The most common failure ("file for locale … not found") bypasses `KanjouPluginError` and all kanjou error classes, and the build surfaces it as `RolldownError`

- **Severity:** low
- **Location:** `packages/plugin/src/index.ts:202` (`return this.error(\`file for locale "${target}" not found.\`)`), `packages/plugin/src/errors.ts:1-17` (`KanjouPluginError` with `virtualId`/`searchPaths`), `packages/generator/src/errors.ts` + `errors/kanjou-*.ts`
- **Repro:** [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs) — case `BUG-plugin-22`.
- **What's wrong:** Every other failure in the plugin/generator path is thrown as a `Kanjou*` error (`KanjouConfigError`, `KanjouLoadError`, `KanjouMessageError`, and `KanjouPluginError` for `virtual:kanjou/fn/*`). The by-far most frequent runtime failure — importing a locale/namespace that does not exist (typo, deleted file, namespace-only directory, unsupported file extension) — is raised through Vite's `this.error()` with a bare string instead. Results:
  - dev `transformRequest` and `ssrLoadModule` reject with a plain `Error` (`constructor.name === 'Error'`), not `KanjouPluginError`/`KanjouError`; `virtualId` and `searchPaths` are `undefined`;
  - `vite build` prints `RolldownError: file for locale "zz" not found.` (the class is not even the plugin's), and the thrown build error is a plain `Error` with `plugin: undefined`;
  - the message never says where the plugin looked (no `localesDir`, no candidate extensions, no hint that namespace-only locales have no flat module), although `KanjouPluginErrorOptions.searchPaths` exists for exactly that purpose and is never populated anywhere in the package.
- **Why it's a bug:** The package exports `KanjouPluginError` (and its base `KanjouError`) as its public error contract, and every neighbouring failure path honours it. Integrators and tests that do `catch (e) { if (e instanceof KanjouError) … }` silently miss the most common plugin error, and the build output attributes it to Rolldown instead of the kanjou plugin. Expectations for the *class* are arguable for Vite-idiomatic `this.error()`, but using it with a string (instead of an error object carrying `virtualId`) throws away information the package already models.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/r5/repro-22.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { build, createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'
  import { KanjouPluginError } from '/home/user/architect/kanjou/packages/plugin/src/errors.ts'

  const root = '/tmp/opencode/plugin/r5/repro22'
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'Hi' }\n")
  await fs.writeFile(path.join(root, 'src/main.js'), "import zz from 'virtual:kanjou/zz'\nexport const z = zz.hi\n")

  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, plugins: [kanjou()] })
  await server.listen(0)
  for (const kind of ['transformRequest', 'ssrLoadModule'] as const) {
    const e: any = kind === 'transformRequest'
      ? await server.transformRequest('virtual:kanjou/zz').then(() => undefined, (err: any) => err)
      : await server.ssrLoadModule('virtual:kanjou/zz').then(() => undefined, (err: any) => err)
    console.log(kind, '->', JSON.stringify({
      ctor: e?.constructor?.name, name: e?.name, message: e?.message,
      virtualId: e?.virtualId, searchPaths: e?.searchPaths, plugin: e?.plugin,
      isKanjouPluginError: e instanceof KanjouPluginError,
    }))
  }
  await server.close()

  try {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [kanjou()], build: { outDir: 'dist', minify: false, lib: { entry: 'src/main.js', formats: ['es'], fileName: 'out' } } })
  } catch (e: any) {
    console.log('build ->', JSON.stringify({ ctor: e?.constructor?.name, name: e?.name, isKanjouPluginError: e instanceof KanjouPluginError }))
    console.log('build text:', JSON.stringify(e.message.split('\n').filter((l: string) => l.trim()).slice(0, 3)))
  }
  ```
- **Actual output:**
  ```
  transformRequest -> {"ctor":"Error","name":"Error","message":"file for locale \"zz\" not found.","plugin":"kanjou","isKanjouPluginError":false}
  ssrLoadModule -> {"ctor":"Error","name":"Error","message":"file for locale \"zz\" not found.","plugin":"kanjou","isKanjouPluginError":false}
  build -> {"ctor":"Error","name":"Error","isKanjouPluginError":false}
  build text: ["Build failed with 1 error:","[plugin kanjou]","RolldownError: file for locale \"zz\" not found."]
  ```
- **Possible fix:** Throw `new KanjouPluginError(\`file for locale "${target}" not found; searched ${config.localesDir} (extensions: .ts, .js, .mts, .mjs)\`, { virtualId: \`virtual:kanjou/${target}\`, searchPaths: [config.localesDir] })` instead of `this.error(string)` (or `this.error(err)` with that object), so dev, SSR and build all keep the package's error type and the message carries the lookup context.

---

### BUG-plugin-23: An invalid `kanjou.config.json` saved while the dev server is running throws out of `watchChange` (raw stack, no overlay) and the server silently keeps serving the previous config

- **Severity:** low (the terminal shows the stack; the running app shows nothing, and a full server restart is not required once the config is fixed again)
- **Location:** `packages/plugin/src/index.ts:220-233` (`watchChange` config branch → `reloadConfig(rootDir)` at line 226, unguarded), `packages/plugin/src/index.ts:96-105` (`reloadConfig` calls `getConfig` which throws), `packages/plugin/src/index.ts:282-285` (`hotUpdate` repeats the same unguarded reload)
- **Repro:** [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs) — case `BUG-plugin-23`.
- **What's wrong:** The plugin explicitly watches `kanjou.config.json` and reloads it on change (`reloadConfig` → new `config`/`generator`/`realLocalesDir`, module invalidation, dts regeneration). If the edited file does not parse — the normal state of a file mid-save, or a typo such as a trailing comma — `getConfig` throws `KanjouConfigError` from inside the `watchChange` hook. Vite has no module context for `watchChange` errors: it prints the raw error (with generator internals in the stack) and continues, but it never calls `hotUpdate`, so **no HMR error/overlay message reaches the browser** and the dev server keeps serving the old config's translations (`FROM-LOCALES` after the config was replaced with invalid JSON). Nothing marks the plugin as "config is broken", nothing retries; only another save of the config file triggers `reloadConfig` again. When the config is valid again (pointing at `./other`), a `full-reload` is sent and the new value is served.
- **Why it's a bug:** The plugin chose to make its config a live-reloaded input (unlike Vite's own `vite.config.ts`, which restarts the server and shows an error overlay). Once it takes that responsibility, a config error is a first-class dev-server event and should be surfaced like one: a clear `KanjouConfigError` message in the browser (or at minimum a Vite logger error explicitly naming the kanjou config) and a defined state ("last good config in use" should be announced). Today the browser has no indication, and the only evidence is a stack trace in a terminal that mentions internal `dist` files, which is easy to miss while iterating in the browser.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/r5/repro-23.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const root = '/tmp/opencode/plugin/r5/repro23'
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'other'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  const cfg = path.join(root, 'kanjou.config.json')
  await fs.writeFile(cfg, JSON.stringify({ localesDir: './locales', dts: false }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'FROM-LOCALES' }\n")
  await fs.writeFile(path.join(root, 'other/en.ts'), "export default { hi: 'FROM-OTHER' }\n")
  await fs.writeFile(path.join(root, 'src/main.js'), "import en from 'virtual:kanjou/en'\nexport const hi = en.hi\n")

  const server = await createServer({ root, configFile: false, logLevel: 'info', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  await server.listen(0)
  const port = (server.httpServer!.address() as any).port
  const hmr: any[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, 'vite-hmr')
  ws.addEventListener('message', (ev) => {
    try {
      const m = JSON.parse(String(ev.data))
      hmr.push(m.type === 'error' ? 'error:' + String(m.err?.message).split('\n')[0] : m.type)
    } catch {}
  })
  await new Promise<void>((r) => ws.addEventListener('open', () => r()))
  await wait(300)
  await server.transformRequest('virtual:kanjou/en')

  hmr.length = 0
  await fs.writeFile(cfg, '{ "localesDir": "./locales", ') // invalid JSON while the server is running
  await wait(2000)
  console.log('1. ws messages after saving a broken config:', JSON.stringify(hmr))
  console.log('2. plugin still serves the previous config:', JSON.stringify((await server.transformRequest('virtual:kanjou/en'))?.code))

  hmr.length = 0
  await fs.writeFile(cfg, JSON.stringify({ localesDir: './other', dts: false }))
  await wait(2000)
  console.log('3. ws messages after fixing the config (points at ./other):', JSON.stringify(hmr))
  console.log('4. served config after fix:', JSON.stringify((await server.transformRequest('virtual:kanjou/en'))?.code))
  ws.close()
  await server.close()
  ```
- **Actual output:**
  ```
  KanjouConfigError: Invalid kanjou.config.json: Expected double-quoted property name in JSON at position 29 (line 1 column 30)
      at getConfig (.../packages/generator/dist/index.mjs:82:10)
      at reloadConfig (file:///home/user/architect/kanjou/packages/plugin/src/index.ts:99:14)
      ...
      at PluginContext.watchChange (file:///home/user/architect/kanjou/packages/plugin/src/index.ts:226:9)
      at EnvironmentPluginContainer.watchChange (.../vite/dist/node/chunks/node.js:30958:14)
      at onFileChange (.../vite/dist/node/chunks/node.js:26604:56)
      at FSWatcher.<anonymous> (.../vite/dist/node/chunks/node.js:26609:3) {
    configPath: '/tmp/opencode/plugin/r5/repro23/kanjou.config.json',
    [cause]: SyntaxError: Expected double-quoted property name in JSON at position 29 (line 1 column 30)
        ...
  }
  (nothing sent to the browser; the server keeps running)
  1. ws messages after saving a broken config: []
  2. plugin still serves the previous config: "export default {hi:\"FROM-LOCALES\"}"
  3:07:37 AM [vite] (client) page reload kanjou.config.json
  3. ws messages after fixing the config (points at ./other): ["full-reload"]
  4. served config after fix: "export default {hi:\"FROM-OTHER\"}"
  ```
- **Possible fix:** Catch `KanjouConfigError` around `reloadConfig` in `watchChange`/`hotUpdate`, report it through `server.config.logger.error` (or `this.warn`) with the config path, keep the last good config explicitly (and invalidate the modules only on success), and send an HMR `error` payload so the overlay shows which config line is broken; clear it when a later reload succeeds.

---

### BUG-plugin-31: Changing `localesDir` in `kanjou.config.json` adds a new watcher every time and never removes the old one — 40 config edits leave 40 directories watched and +80 handles

- **Severity:** low
- **Location:** `packages/plugin/src/index.ts:96-105` (`reloadConfig` → `viteServer.watcher.add(realLocalesDir)` at 102-104), also `packages/plugin/src/index.ts:267-276` (`configureServer`)
- **Repro:** [`repro/low-plugin-2.mjs`](../repro/low-plugin-2.mjs) — case `BUG-plugin-31`.
- **What's wrong:** On every successful config reload the plugin adds the new resolved `localesDir` to the dev server's chokidar watcher. Nothing ever calls `watcher.unwatch()` for the previous directory (there is no `closeBundle`/`buildEnd` hook either). If `localesDir` is changed repeatedly in one dev session (per-branch locale directories, a typo followed by a fix, a generator writing into a new directory), watchers and their handles accumulate for the whole session, and events from stale directories keep being delivered to a plugin whose `realLocalesDir` no longer matches.
- **Why it's a bug:** A config file that the plugin deliberately live-reloads (`watchChange` → `reloadConfig`) is expected to release the resources of the old configuration. Here each reload leaks 1 watched directory / 2 active handles in the measured setup, with no upper bound; the plugin is otherwise careful to recompute `realLocalesDir` on every event, so the stale watchers serve no purpose.
- **Minimal repro:** (abridged; full script in the run)
  ```ts
  // /tmp/opencode/plugin/perf10.ts — one dev server, localesDir switches from ./locales to ../watchers/ext0..ext39
  // after each switch: watcher.getWatched() keys matching /watchers/ext, and process._getActiveHandles().length
  ```
- **Actual output:**
  ```
  start: watched ext dirs 0 | handles 9
  after 10 config switches: watched ext dirs 10 | handles 29 | current served export default {k:"Ext9"}
  after 20 config switches: watched ext dirs 20 | handles 49 | current served export default {k:"Ext19"}
  after 30 config switches: watched ext dirs 30 | handles 69 | current served export default {k:"Ext29"}
  after 40 config switches: watched ext dirs 40 | handles 89 | current served export default {k:"Ext39"}
  still watched at end (first 5): ext0,ext1,ext2,ext3,ext4 … total 40
  ```
- **Possible fix:** Remember the last directory passed to `watcher.add()` and `watcher.unwatch(previous)` when `realLocalesDir` changes (and in `closeBundle`/`server.httpServer.on('close')` clear `viteServer`); do not add a directory at all when it is inside the Vite root (the default watcher already covers it, which `configureServer` already checks).
