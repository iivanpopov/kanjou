# Medium — plugin

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs).

---

### BUG-plugin-2: `vite build --watch` never notices newly added locale files (create events are never delivered; `addWatchFile(dir)` is ineffective)

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:169-176` (buildStart), `packages/plugin/src/index.ts:220-258` (watchChange)
- **Additional evidence:** webpack `watch()` never rebuilds on a locale edit — see the `BUG-plugin-17` note in `BUGS-plugin.md` (not a separate bug).
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-2`.
- **What's wrong:** `buildStart` calls `this.addWatchFile(realLocalesDir)` on the locales **directory**, and `watchChange` contains explicit `event === 'create'` / `delete` handling for structural changes (see `collectAffectedVirtualIds(..., isStructural)` at `index.ts:240-252`). In Vite/Rolldown build watch mode, watching a directory does not deliver events for files that did not exist when the watcher started: only already-watched file paths produce `watchChange`/rebuilds. So creating a new locale or namespace file while `vite build --watch` is running is silently ignored — no `watchChange`, no rebuild, no bundle update, and no `emitDts()` (generated `locales.kanjou.d.ts` keeps the old locale union). Editing an existing locale does trigger a rebuild, so watch mode otherwise works; the `create` path is dead in build watch.
- **Why it's a bug:** The plugin explicitly implements structural/create handling (and its unit tests assert `watchChange(..., 'create')` invalidates the `locales`/`namespaces` virtual modules), so new-locale discovery is an intended feature of watch mode. With `vite build --watch` (a normal Vite workflow) a developer adds `locales/fr.ts`, the watcher stays completely silent, and the production bundle/types remain stale until an *existing* file is touched or the process restarts.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-watch-create4.ts
  import { build } from 'vite'
  import { createUnplugin } from 'unplugin'
  import { kanjouPluginFactory } from '/home/user/architect/kanjou/packages/plugin/src/index.ts'
  import fs from 'node:fs/promises'

  const root = '/tmp/opencode/plugin/proj9'
  const raw: any = kanjouPluginFactory({ localesDir: './locales' }, { framework: 'vite' })
  const orig = raw.watchChange
  raw.watchChange = function (...args: any[]) {
    console.log('watchChange:', args[0].replace(root, ''), JSON.stringify(args[1]))
    return orig.apply(this, args)
  }
  const events: string[] = []
  const watcher: any = await build({
    root, configFile: false, logLevel: 'silent',
    build: { outDir: 'dist', watch: {}, minify: false },
    plugins: [createUnplugin(() => raw).vite()],
  })
  watcher.on('event', (e: any) => { events.push(e.code); console.log('event:', e.code) })
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const bundle = async () =>
    (await fs.readdir(root + '/dist/assets').then(async (files) =>
      (await Promise.all(files.map((f) => fs.readFile(root + '/dist/assets/' + f, 'utf8')))).join('')))
  await wait(2500)
  console.log('initial has Hello:', (await bundle()).includes('Hello'))
  events.length = 0
  console.log('=== editing locales/en.ts ===')
  await fs.writeFile(root + '/locales/en.ts', "export default { hello: 'Hello2' }\n")
  await wait(2500)
  console.log('events after edit:', JSON.stringify(events), '| bundle has Hello2:', (await bundle()).includes('Hello2'))
  console.log('=== adding locales/fr.ts ===')
  events.length = 0
  await fs.writeFile(root + '/locales/fr.ts', "export default { hello: 'Bonjour' }\n")
  await wait(2500)
  console.log('events after add:', JSON.stringify(events), '| bundle has Bonjour:', (await bundle()).includes('Bonjour'))
  await watcher.close()
  ```
  Project: `kanjou.config.json` = `{ "localesDir": "./locales" }`, `locales/en.ts` = `export default { hello: 'Hello' }`,
  `src/main.js` imports `virtual:kanjou/en` and `virtual:kanjou/locales`, `index.html` loads it.
- **Actual output:**
  ```
  event: START
  event: BUNDLE_START
  event: BUNDLE_END
  event: END
  initial has Hello: true
  === editing locales/en.ts ===
  watchChange: /locales/en.ts {"event":"update"}
  event: START
  event: BUNDLE_START
  event: BUNDLE_END
  event: END
  events after edit: ["START","BUNDLE_START","BUNDLE_END","END"] | bundle has Hello2: true
  === adding locales/fr.ts ===
  events after add: [] | bundle has Bonjour: false
  ```
  (Same run in `/tmp/opencode/plugin/repro-watch-create3.ts` also shows `generated/locales.kanjou.d.ts` still declaring `locale: "en"; flatLocales: "en"` after the add.)
- **Possible fix:** Do not rely on `addWatchFile(<directory>)` for discovery in build watch. Register the locales directory with the underlying watcher (`server.watcher` in dev; for build watch, `rollupOptions.watch.chokidar`/`vite`'s watcher cannot be reached from a plugin), or watch each directory recursively via a small `fs.watch`/chokidar watcher owned by the plugin (and close it in `buildEnd`/`closeBundle`), or add the glob of locale files via a Vite-specific `buildStart` + `watchChange` pair that also re-globs on every rebuild. At minimum document that adding locale files requires a restart in build watch.

---

### BUG-plugin-18: Adding a locale/namespace file in dev invalidates the aggregate maps but never notifies the browser — the new locale stays invisible in the running app

- **Severity:** medium (dev only, but the primary "add a locale" workflow silently produces a stale app; a manual reload fixes it)
- **Location:** `packages/plugin/src/index.ts:241-252` (`watchChange` derives `isStructural` from the event and then calls `syncKnownFiles()`), `packages/plugin/src/index.ts:286-291` (`hotUpdate` re-derives `isStructural` from `knownLocaleFiles`/`existsSync` and returns early when no ids are affected), `packages/plugin/src/index.ts:125-148` (`collectAffectedVirtualIds`)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-18`.
- **What's wrong:** Vite 8 delivers every dev watcher event to plugins twice: first `pluginContainer.watchChange(file, { event: 'create' })`, then `hotUpdate({ file, modules })`. The create branch of `watchChange` correctly treats the event as structural, invalidates `virtual:kanjou/locales` / `virtual:kanjou/namespaces`, emits the dts and then calls `syncKnownFiles()`, which adds the new file to `knownLocaleFiles`. `hotUpdate` receives no event type and infers structural-ness from `!knownLocaleFiles.has(realFile) || !existsSync(realFile)`; by the time it runs, the file it just synced **is** in `knownLocaleFiles` and does exist, so `isStructural` is `false`. `collectAffectedVirtualIds(file, false, false)` then finds no loaded module whose recorded deps contain the new file (nothing has ever loaded it) and no module for its own id (`virtual:kanjou/de` was never requested), so `affectedIds` is empty and `hotUpdate` returns `undefined`. Vite has no modules to update and sends nothing over HMR — no `update`, no `full-reload` — even though the aggregate modules were invalidated in the module graph. The browser therefore keeps the old `virtual:kanjou/locales` / `namespaces` content. The second edit of the same new file is silent as well (it never became a dependency), so the stale state persists until an unrelated HMR event triggers a reload.
- **Why it's a bug:** the plugin implements explicit structural handling for `create` events (invalidate the aggregate maps, regenerate the dts, re-sync the known-file snapshot) and its unit tests assert that `watchChange(..., 'create')` invalidates `virtual:kanjou/locales`, so picking up a newly added locale in dev is intended behavior. The notification half is lost because `watchChange` mutates the very snapshot `hotUpdate` uses to classify the same event. Observable effect: after `locales/de.ts` is created, `locales['de']` is `undefined` in the open app and stays undefined after editing `de.ts`, while a page reload immediately serves the correct map (`de,en`). This is a different mechanism from BUG-plugin-2: there the events never arrive (Vite build watch + `addWatchFile(<directory>)`); here they do arrive and the module graph is correctly invalidated, only the browser notification is dropped.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-18.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer } from 'vite'
  import { createUnplugin } from 'unplugin'
  import { kanjouPluginFactory } from '/home/user/architect/kanjou/packages/plugin/src/index.ts'

  const root = '/tmp/opencode/plugin/ws2'
  // locales/en.ts = { hi: 'EN' }, locales/en/common.ts = { save: 'Save' },
  // src/main.js imports virtual:kanjou/locales + virtual:kanjou/namespaces
  const raw: any = kanjouPluginFactory({}, { framework: 'vite' })
  const origHot = raw.vite.hotUpdate
  raw.vite.hotUpdate = async function (ctx: any) {
    const res = await origHot.call(this, ctx)
    if (String(ctx.file).includes('/locales/') && this.environment?.name === 'client') {
      console.log('  hotUpdate(client, ' + path.basename(ctx.file) + ') ->',
        Array.isArray(res) ? res.map((m: any) => String(m.id).replace('\0', '')) : res)
    }
    return res
  }
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom',
    server: { watch: {} }, plugins: [createUnplugin(() => raw).vite()] })
  await server.listen(0)
  const port = (server.httpServer!.address() as any).port
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  // simulate a page load: entry + both aggregate maps
  await server.transformRequest('/src/main.js')
  await server.transformRequest('virtual:kanjou/locales')
  await server.transformRequest('virtual:kanjou/namespaces')

  const messages: any[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, 'vite-hmr')
  ws.addEventListener('message', (ev) => { try { messages.push(JSON.parse(String(ev.data))) } catch {} })
  await new Promise<void>((r) => ws.addEventListener('open', () => r()))
  await wait(400)

  const round = async (tag: string, fn: () => Promise<void>) => {
    messages.length = 0
    await fn()
    await wait(2200)
    console.log(tag.padEnd(44), '-> ws:', messages.map((m) => m.type).join(',') || '<no message>')
  }
  await round('create locales/de.ts', () => fs.writeFile(path.join(root, 'locales/de.ts'), "export default { hi: 'DE' }\n"))
  await round('edit locales/de.ts (no page reload between)', () => fs.writeFile(path.join(root, 'locales/de.ts'), "export default { hi: 'DE2' }\n"))
  await round('edit locales/en.ts (control: existing dep)', () => fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'EN2' }\n"))
  await round('create locales/uk/common.ts (new namespace)', async () => {
    await fs.mkdir(path.join(root, 'locales/uk'), { recursive: true })
    await fs.writeFile(path.join(root, 'locales/uk/common.ts'), "export default { save: 'Zber' }\n")
  })
  const map = String((await server.transformRequest('virtual:kanjou/locales'))?.code)
  const ns = String((await server.transformRequest('virtual:kanjou/namespaces'))?.code)
  console.log('locales map keys:', [...map.matchAll(/\["([^"]+)"\]/g)].map((m) => m[1]).join(','))
  console.log('namespaces map keys:', [...ns.matchAll(/\["([^"]+)"\]/g)].map((m) => m[1]).join(','))
  ws.close()
  await server.close()
  ```
  (The final `transformRequest('virtual:kanjou/locales')` performs what a manual reload does.)
- **Actual output:**
  ```
  ws channel: connected
    hotUpdate(client, de.ts) -> undefined
  create locales/de.ts                         -> ws: <no message>
    hotUpdate(client, de.ts) -> undefined
  edit locales/de.ts (no page reload between)  -> ws: <no message>
    hotUpdate(client, en.ts) -> [ '/tmp/opencode/plugin/ws2/locales/en.ts', 'virtual:kanjou/locales' ]
  edit locales/en.ts (control: existing dep)   -> ws: full-reload
    hotUpdate(client, common.ts) -> undefined
  create locales/uk/common.ts (new namespace)  -> ws: <no message>
  --- what a manual page reload fetches from the same server: ---
  locales map keys: de,en
  namespaces map keys: en,common,uk,common
  ```
  (the two created entries are present in the module graph / freshly computed map — only the browser was never told; the control edit of an already-tracked locale file produces `full-reload`.)
- **Possible fix:** Keep the "this event is a create" information across the two hooks instead of mutating `knownLocaleFiles` before `hotUpdate` runs: e.g. record created locale paths in a short-lived set in `watchChange` and consume it in `hotUpdate`; or, since `hotUpdate` already knows the file is a locale source inside `realLocalesDir`, treat "not referenced by any `virtualDeps` entry" as structural and return `collectAffectedVirtualIds(file, false, true)` (the extra aggregate invalidation is cheap and is exactly what `watchChange` does). Deferring `syncKnownFiles()` in the create branch until after `hotUpdate` would also restore the current heuristic.

---

### BUG-plugin-20: A locale/namespace that fails to compile is never registered as a dependency, so neither dev HMR nor `vite build --watch` recovers after the file is fixed

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:184-218` (the `await generator.virtual(target)` at line 189 precedes both `this.addWatchFile(realFile)` at line 210 and `virtualDeps.set(...)` at lines 212-215), `packages/plugin/src/index.ts:278-303` (`hotUpdate` can only see ids in `virtualDeps`)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-20`.
- **What's wrong:** All dependency bookkeeping happens *after* the module has been compiled successfully. If `generator.virtual(target)` throws (invalid MF2, a locale module with a syntax error, a module that throws at import, a non-object default export, an unreadable file, …) the hook exits before `this.addWatchFile(realFile)` and before `virtualDeps.set(id, deps)`. Consequences:
  1. **Dev:** Vite sends the error to the browser (overlay appears), the developer fixes `locales/en.ts`, the watcher delivers the change, but `hotUpdate` computes `affectedIds` from an empty `virtualDeps` → returns `undefined` → **no `update`, no `full-reload`, no error-clearing message is ever sent**. The overlay stays and the app keeps the old/failed state until a manual browser reload (after which the module loads fine and subsequent edits do HMR normally). A direct request on the server already returns the fixed module, which proves only the notification is missing.
  2. **`vite build --watch`:** the failed locale file was never added via `addWatchFile`, so fixing it produces no watcher event and no rebuild at all (`events after the fix: []`, bundle missing) even though the file existed the whole time. (This half also intersects BUG-plugin-2's ineffective directory watch, but the file itself should have been a watch dependency as soon as it was identified, independent of the compile result.)
  This is different from BUG-plugin-18 (create-event snapshot) and BUG-plugin-8 (transitive imports): here the file that broke is the locale source itself and the plugin knows its path before compiling it.
- **Why it's a bug:** The plugin's HMR model is "invalidate exactly the virtual modules that depend on the changed file" and it registers dependencies precisely so the failure can be repaired in place. A compile error is the normal way a locale file becomes wrong during development; after the fix, the running app must be notified (that is what the error overlay is for). Instead the developer must reload the page / restart the watcher, and the build-watch case is completely stuck. The registration calls are already written for the success path — they are just placed after the throwing call.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/r5/repro-20.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { build, createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const root = '/tmp/opencode/plugin/r5/repro20'

  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'Hi {' }\n") // broken MF2
  await fs.writeFile(path.join(root, 'src/main.js'), "import en from 'virtual:kanjou/en'\nexport const hi = en.hi\n")

  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  await server.listen(0)
  const port = (server.httpServer!.address() as any).port
  const hmr: any[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, 'vite-hmr')
  ws.addEventListener('message', (ev) => {
    try {
      const m = JSON.parse(String(ev.data))
      hmr.push(m.type === 'error' ? 'error:' + String(m.err?.message).split('\n')[0] : m.type + (m.path ? ':' + m.path : ''))
    } catch {}
  })
  await new Promise<void>((r) => ws.addEventListener('open', () => r()))
  await wait(300)

  // ---- page load: entry + the failing virtual module
  await server.transformRequest('/src/main.js').catch(() => {})
  await fetch(`http://127.0.0.1:${port}/@id/__x00__virtual:kanjou/en?import`)
  await wait(600)
  console.log('1. overlay payload after page load:', JSON.stringify(hmr))

  // ---- fix the message
  hmr.length = 0
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'Fixed' }\n")
  await wait(2500)
  console.log('2. ws messages after fixing the file:', JSON.stringify(hmr))
  console.log('3. a direct transform now succeeds:', JSON.stringify((await server.transformRequest('virtual:kanjou/en'))?.code))

  // ---- control: after a successful load, edits do notify
  hmr.length = 0
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'Fixed2' }\n")
  await wait(2500)
  console.log('4. control: edit after a successful load ->', JSON.stringify(hmr))
  ws.close()
  await server.close()

  // ---- build --watch: a failed initial build is not retried after the fix
  const wroot = '/tmp/opencode/plugin/r5/repro20w'
  await fs.rm(wroot, { recursive: true, force: true })
  await fs.mkdir(path.join(wroot, 'locales'), { recursive: true })
  await fs.mkdir(path.join(wroot, 'src'), { recursive: true })
  await fs.writeFile(path.join(wroot, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
  await fs.writeFile(path.join(wroot, 'locales/en.ts'), "export default { hi: 'Hi {' }\n")
  await fs.writeFile(path.join(wroot, 'src/main.js'), "import en from 'virtual:kanjou/en'\nexport const hi = en.hi\n")
  const events: string[] = []
  const watcher: any = await build({
    root: wroot, configFile: false, logLevel: 'silent', plugins: [kanjou()],
    build: { outDir: 'dist', minify: false, watch: {}, lib: { entry: 'src/main.js', formats: ['es'], fileName: 'out' } },
  })
  watcher.on('event', (e: any) => events.push(e.code))
  await wait(2500)
  console.log('5. build --watch events after failed start:', JSON.stringify(events))
  events.length = 0
  await fs.writeFile(path.join(wroot, 'locales/en.ts'), "export default { hi: 'Fixed' }\n")
  await wait(3000)
  console.log('6. build --watch events after the fix:', JSON.stringify(events), '| bundle:', await fs.access(path.join(wroot, 'dist/out.mjs')).then(() => 'written', () => 'missing'))
  await watcher.close()
  ```
- **Actual output:**
  ```
  1. overlay payload after page load: ["connected","error:Invalid message \"hi\" in \"/tmp/opencode/plugin/r5/repro20/locales/en.ts\": parse-error at 4"]
  2. ws messages after fixing the file: []
  3. a direct transform now succeeds: "export default {hi:\"Fixed\"}"
  4. control: edit after a successful load -> ["full-reload:*"]
  5. build --watch events after failed start: ["START","BUNDLE_START","ERROR","END"]
  6. build --watch events after the fix: [] | bundle: missing
  ```
  (The same silence is observed for a namespace file, a TS syntax error and a module that throws at import: the first failed load of `virtual:kanjou/<id>` leaves that id untracked; subsequent edits of the same source file only notify once the module has been loaded successfully at least once.)
- **Possible fix:** Register the source path before compiling: derive the candidate file from the target (or record `this.addWatchFile` for the file(s) earlier from a scan) and add a "pending/unknown dependencies" entry keyed by the target so `watchChange`/`hotUpdate` invalidate `\0virtual:kanjou/<target>` on any change to that locale's source file even if the last compile failed. At minimum, wrap the `generator.virtual()` call so the intended `virtualDeps.set(baseVirtualId, …)` / `addWatchFile` still run for the file being compiled (the changed-locale id is derivable from the path, as `collectAffectedVirtualIds` already does).

---

### BUG-plugin-21: With `dts` enabled (the default) a message error aborts dev lifecycle hooks: `vite dev` refuses to start, and a live edit produces no overlay/HMR

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:169-176` (`buildStart` → `generator.emitDts()` at line 174), `packages/plugin/src/index.ts:254-257` (`watchChange` → `emitDts()` after invalidation, before Vite gets to call `hotUpdate`), `packages/generator/src/generator.ts:155-177` / `337-375` (`emitDts` parses every base-locale message)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-21`.
- **What's wrong:** `emitDts()` parses and validates the whole base-locale catalog (`loadBaseLocaleData` → `buildDtsStructure` → `parseAndValidateMessage`). It is called from `buildStart`, i.e. while Vite is starting the dev server, even though the dts is a type artifact and the message error will later be reported by the `load` hook anyway. Therefore:
  1. **Startup:** with the default `dts` config, one bad MF2 message in the base locale makes `createServer()` succeed but `server.listen()` reject with `KanjouMessageError`. The real `vite` CLI prints `error when starting dev server: KanjouMessageError: …` and exits 1, so the developer never reaches the error-overlay workflow. With `dts: false` the identical project starts normally and the overlay appears when the module is imported (`ready in 152 ms` in the CLI control).
  2. **No retry:** Vite caches the rejected `buildStart` promise for the lifetime of the environment. After fixing the file, a second `listen()` on the same server still rejects with the *old* cached error, even though `transformRequest('virtual:kanjou/en')` already returns the fixed module (`listen retried after fix THREW: …`). The server object is unusable and must be recreated.
  3. **Live edit:** breaking the base locale while a dev server is running throws from `watchChange` before Vite calls `hotUpdate` (`emitDts` is called at line 256, after `invalidateViteModules` at line 248). No HMR message is emitted at all (`ws messages …: []`), so the open browser shows neither an overlay nor a reload and keeps the previous translations, while the terminal only prints the raw `KanjouMessageError` stack. `dts: false` on the same project sends `full-reload` instead.
  The same abort happens for any other `buildStart` failure (e.g. `ENOTDIR`/`EACCES` from a bad `localesDir`, already reported as BUG-generator-10; a dts write failure, BUG-generator-20's area), but message errors are the everyday case.
- **Why it's a bug:** `dts` is the default, so an ordinary typo in a message turns into "dev server does not start" rather than the documented Vite error overlay, and in an already-running server it silently suppresses the change notification. The plugin already distinguishes dev (where errors should be surfaced in the browser) from build; dts generation should not be the reason a dev server cannot start or an HMR update is dropped. `emitDts()` is also pure output generation — its failure should not cancel the module-graph invalidation/notification that was already computed.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/r5/repro-21.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const brief = (e: any) => `${e?.name}: ${String(e?.message).split('\n')[0]}`
  const mk = async (root: string) => {
    await fs.rm(root, { recursive: true, force: true })
    await fs.mkdir(path.join(root, 'locales'), { recursive: true })
    await fs.mkdir(path.join(root, 'src'), { recursive: true })
    await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales' })) // dts ON (default)
    await fs.writeFile(path.join(root, 'src/main.js'), "import en from 'virtual:kanjou/en'\nexport const hi = en.hi\n")
  }

  // A. broken base locale at startup
  const a = '/tmp/opencode/plugin/r5/repro21a'
  await mk(a)
  await fs.writeFile(path.join(a, 'locales/en.ts'), "export default { hi: 'Hi {' }\n")
  const s1 = await createServer({ root: a, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  console.log('1. createServer: OK')
  try { await s1.listen(0); console.log('2. listen: OK (unexpected)') } catch (e: any) { console.log('2. listen THREW:', brief(e)) }
  await fs.writeFile(path.join(a, 'locales/en.ts'), "export default { hi: 'Fixed' }\n")
  await wait(300)
  try { await s1.listen(0); console.log('3. listen retried after fix: OK (unexpected)') } catch (e: any) { console.log('3. listen retried after fix THREW:', brief(e)) }
  console.log('4. transform virtual:kanjou/en:', await s1.transformRequest('virtual:kanjou/en').then((m) => String(m?.code), (e: any) => 'THREW ' + brief(e)))
  await s1.close()

  // B. live edit of the base locale
  const b = '/tmp/opencode/plugin/r5/repro21b'
  await mk(b)
  await fs.writeFile(path.join(b, 'locales/en.ts'), "export default { hi: 'V1' }\n")
  const s2 = await createServer({ root: b, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  await s2.listen(0)
  const port = (s2.httpServer!.address() as any).port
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
  await fetch(`http://127.0.0.1:${port}/@id/__x00__virtual:kanjou/en?import`)
  await wait(600)
  hmr.length = 0
  await fs.writeFile(path.join(b, 'locales/en.ts'), "export default { hi: 'V2 {' }\n")
  await wait(2500)
  console.log('5. ws messages after breaking the base locale live:', JSON.stringify(hmr))
  console.log('6. direct transform while broken:', await s2.transformRequest('virtual:kanjou/en').then((m) => String(m?.code), (e: any) => 'THREW ' + brief(e)))
  hmr.length = 0
  await fs.writeFile(path.join(b, 'locales/en.ts'), "export default { hi: 'V3' }\n")
  await wait(2500)
  console.log('7. ws messages after fixing:', JSON.stringify(hmr))
  ws.close()
  await s2.close()
  ```
- **Actual output:**
  ```
  1. createServer: OK
  2. listen THREW: KanjouMessageError: Invalid message "hi" in "/tmp/opencode/plugin/r5/repro21a/locales/en.ts": parse-error at 4
  3. listen retried after fix THREW: KanjouMessageError: Invalid message "hi" in "/tmp/opencode/plugin/r5/repro21a/locales/en.ts": parse-error at 4
  4. transform virtual:kanjou/en: export default {hi:"Fixed"}
  5. ws messages after breaking the base locale live: []
  6. direct transform while broken: THREW KanjouMessageError: Invalid message "hi" in "/tmp/opencode/plugin/r5/repro21b/locales/en.ts": parse-error at 4
  7. ws messages after fixing: ["full-reload"]
  ```
  Real Vite 8 CLI (`vite` resolving `vite.config.mjs` with `plugins: [kanjou()]`, config-loader warnings omitted), same project with the default `dts`:
  ```
  error when starting dev server:
  KanjouMessageError: Invalid message "hi" in "/tmp/opencode/plugin/r5/cli/locales/en.ts": parse-error at 4
      at parseAndValidateMessage (.../generator/dist/index.mjs:1113:9)
      at Generator.buildDtsStructure (.../generator/dist/index.mjs:1256:16)
      ...
      at async EnvironmentPluginContainer.buildStart (.../vite/dist/node/chunks/node.js:30801:3)
      at async httpServer.listen (.../vite/dist/node/chunks/node.js:26677:5) {
    filePath: '/tmp/opencode/plugin/r5/cli/locales/en.ts',
    messageKey: 'hi',
    [cause]: MessageSyntaxError: parse-error at 4
  ```
  same CLI run with `"dts": false`:
  ```
    VITE v8.2.2  ready in 152 ms
    ➜  Local:   http://localhost:5173/
  ```
  and a live break/fix of `locales/en.ts` in the running CLI server:
  ```
  KanjouMessageError: Invalid message "hi" in "/tmp/opencode/plugin/r5/cli/locales/en.ts": parse-error at 4
      ... (raw stack; no "[vite] ... error" line, no HMR payload)
  3:05:33 AM [vite] (client) page reload locales/en.ts      ← only after the file is fixed again
  ```
- **Possible fix:** Do not let dts generation abort hooks: wrap the `emitDts()` calls in `buildStart`/`watchChange` in try/catch (log a `Kanjou*` error/warning and continue), so invalidation and `hotUpdate` still run and the browser receives the overlay/reload. In dev, prefer not to run dts generation before the first successful module load at all (or treat its errors as warnings); in build, either keep failing loudly or defer the failure to `buildEnd` with the plugin name attached.
