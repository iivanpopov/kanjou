# Low — plugin (chunk 1)

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs).

---

### BUG-plugin-6: `load` strips *any* query suffix, so Vite's `?raw` / `?url` semantics are silently ignored for virtual modules

- **Severity:** low (arguable expectations; `?raw`/`?url` are Vite-documented suffixes, but few users apply them to virtual ids)
- **Location:** `packages/plugin/src/index.ts:184-193`
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-6`.
- **What's wrong:** `load` first tries the raw target (everything after `\0virtual:kanjou/`) and, if no module is found, strips everything from the first `?` and loads the bare target. This is needed for HMR cache-busting (`?t=…`) and `?v=…`, but it also swallows Vite's semantic suffixes: `virtual:kanjou/en?raw` returns the normal compiled JS module (an object at runtime) instead of a raw-source string, and `virtual:kanjou/en?url` returns the compiled module instead of a URL/data-URL string. The import silently "works" with the wrong value instead of either honoring the suffix or failing.
- **Why it's a bug:** Vite documents `?raw` (import asset as string) and `?url` (import asset as URL). Because the plugin's `resolveId` matches the whole id including the suffix and `load` ignores it, user code like `import src from 'virtual:kanjou/en?raw'` gets `{ hello: … }` rather than a string, which can fail far from the import. At minimum only transient/versioning queries (`?t=`, `?v=`, `?import`) should be normalized.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-raw.ts
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const root = '/tmp/opencode/plugin/proj16'
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  await server.listen(0)
  for (const u of ['/src/main.js', 'virtual:kanjou/en?raw', 'virtual:kanjou/en?url', 'virtual:kanjou/en?import', 'virtual:kanjou/en?v=123']) {
    const m: any = await server.transformRequest(u).catch((e) => ({ code: 'THREW: ' + e.message }))
    console.log(JSON.stringify(u), '=>', String(m?.code).replace(/\n/g, ' ').slice(0, 140))
  }
  await server.close()
  ```
  Project: `locales/en.ts` = `export default { hello: 'Hello' }`; `src/main.js` = `import raw from 'virtual:kanjou/en?raw'\nexport default raw`.
- **Actual output:**
  ```
  "/src/main.js" => import raw from "/@id/__x00__virtual:kanjou/en?raw" export default raw
  "virtual:kanjou/en?raw" => export default {hello:"Hello"}
  "virtual:kanjou/en?url" => export default {hello:"Hello"}
  "virtual:kanjou/en?import" => export default {hello:"Hello"}
  "virtual:kanjou/en?v=123" => export default {hello:"Hello"}
  ```
- **Possible fix:** In `resolveId`/`load`, only accept/normalize the query suffixes Vite actually generates for module ids (`?import`, `?v=…`, `?t=…`), and return `undefined` for other recognized Vite suffixes (`?raw`, `?url`, `?worker`, `?inline`, `?no-inline`) so Vite's own plugins handle or reject them.

---

### BUG-plugin-7: The package's 700-line virtual-module/HMR test suite is never executed by any script and tests `dist`, not `src`

- **Severity:** low
- **Location:** `packages/plugin/package.json:36-39`, `packages/plugin/src/plugin.test.ts:1-20`
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-7`.
- **What's wrong:** `package.json` defines only `build` and `prepublishOnly`; there is no `test` script. The workspace root runs `pnpm -r --if-present test`, so `@kanjou/plugin`'s tests are silently skipped (only `packages/core` defines a `test` script). The suite is also written with `node:test` and a TypeScript entry point, so it needs `node --import <ts-loader> --test src/plugin.test.ts` — nothing in the repo provides that invocation. When run manually it tests `@kanjou/plugin` (the built `dist`), not `src`, so source changes are not covered until a build happens.
- **Why it's a bug:** `plugin.test.ts` is the only automated coverage of virtual-module ids, query handling, watch/HMR invalidation, symlinked/out-of-root locales, dts emission and client typings; none of it runs in CI or before publishing. This is why regressions such as BUG-plugin-2 and BUG-plugin-1 were not caught by the suite (the latter is also stubbed out with a fake webpack compiler).
- **Minimal repro:**
  ```sh
  cd packages/plugin
  pnpm run test
  ```
  and, to show the suite itself passes when invoked manually:
  ```sh
  node --import /tmp/opencode/_harness/register.mjs --test src/plugin.test.ts
  ```
- **Actual output:**
  ```
  [ERR_PNPM_NO_SCRIPT] Missing script: test

  But script matched with test is present in the root of the workspace,
  so you may run "pnpm -w run test"
  ```
  ```
  ✔ Should reject virtual:kanjou/functions and virtual:kanjou/fn/* with KanjouPluginError and fail tsc check (174.454708ms)
  ...
  ℹ tests 10
  ℹ pass 10
  ℹ fail 0
  ```
- **Possible fix:** Add `"test": "node --import tsx --test 'src/**/*.test.ts'"` (or a vitest config like `packages/core`) so the suite runs, and import the plugin from `./index` (src) rather than the package name so tests exercise the source.

---

### BUG-plugin-10: Virtual ids keep the source file's extension, so Vite's built-in extension plugins (json/css/html/asset) claim locale/namespace modules — build fails or messages silently become asset URLs

- **Severity:** low (needs a locale/namespace *name* ending in a Vite-handled extension, e.g. a leftover `locales/en.json.ts`)
- **Location:** `packages/plugin/src/index.ts:178-182` (`resolveId` returns `'\0' + id`, preserving the suffix), `packages/plugin/src/index.ts:184-193` (`load` matches the raw name); names come from `packages/generator/src/loader.ts:25-36` (`path.parse().name`) and are embedded verbatim in `virtual:kanjou/<name>` by `packages/generator/src/generator.ts:458-475` and in the `load` lookup.
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-10`.
- **What's wrong:** `virtual:kanjou/<name>` is a plain string whose tail is whatever the file is called (`locales/en.json.ts` → locale `en.json`). Vite/Rolldown dispatch many ids by extension: the built-in `vite:json` plugin parses `.json` modules, `vite:css` compiles `.css`, `vite:html`/asset plugins handle `.html`, and `KNOWN_ASSET_TYPES` (`.txt`, …) turn the module into an asset. Because the id still ends with that suffix, those plugins run on the kanjou virtual module instead of (or after) `kanjou`'s `load`:
  - `en.json`: dev returns **500** (json plugin parses kanjou's JS as JSON), build fails with `[builtin:vite-json] expected value at line 1 column 1`.
  - `en.css`: dev serves a CSS HMR wrapper (the imported value is the CSS module, not messages), build fails `MISSING_EXPORT "default"`.
  - `en.html`: dev works, build fails `MISSING_EXPORT "default"`.
  - `en.txt`: dev works, **build silently replaces the module with its own source text as an asset** — `en.hi` becomes `undefined` in production with no warning.
  Controls with, e.g., `en.svg`, `en.wasm`, `en.js`, `en.mjs`, `zh.Hans` build and run correctly.
- **Why it's a bug:** The plugin documents only `locales`/`namespaces` as reserved locale names and accepts arbitrary file names, but whether a project builds then depends on the file-name suffix matching Vite's plugin table. The failure mode ranges from a confusing parse error to silently missing translations in production. Since the plugin itself chooses the id shape, it can make the id opaque and keep the name purely in its own lookup table.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/g-one.ts (one project per name, real Vite 8 build)
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { build } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  for (const n of ['en', 'en.json', 'en.css', 'en.html', 'en.txt', 'en.svg']) {
    const root = '/tmp/opencode/plugin/extone/' + n.replaceAll('.', '_')
    await fs.rm(root, { recursive: true, force: true })
    await fs.mkdir(path.join(root, 'locales'), { recursive: true })
    await fs.mkdir(path.join(root, 'src'), { recursive: true })
    await fs.writeFile(path.join(root, 'locales', `${n}.ts`), `export default { hi: "MSG:${n}" }\n`)
    await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
    await fs.writeFile(path.join(root, 'src/entry.js'), `import en from ${JSON.stringify('virtual:kanjou/' + n)}\nexport const hi = en.hi\n`)
    try {
      await build({ root, configFile: false, logLevel: 'silent', plugins: [kanjou()],
        build: { outDir: 'dist', minify: false, lib: { entry: 'src/entry.js', formats: ['es'], fileName: 'out' } } })
      const out = await fs.readFile(path.join(root, 'dist/out.mjs'), 'utf-8')
      console.log(n, 'BUILD OK |', JSON.stringify(out.trim().slice(0, 120)))
    } catch (e: any) {
      console.log(n, 'BUILD FAILED:', String(e.message).split('\n').filter((l) => l.trim() && !/^\s*at /.test(l)).slice(0, 4).join(' / '))
    }
  }
  ```
  Project files: `locales/<name>.ts` = `export default { hi: 'MSG:<name>' }`, `src/entry.js` imports `virtual:kanjou/<name>`.
- **Actual output:**
  ```
  "en"         BUILD OK  | bundle contains MSG: true | run: MSG:en
  "en.json"    BUILD FAILED: Build failed with 1 error: / [builtin:vite-json] plugin `builtin:vite-json` threw an error / Caused by: expected value at line 1 column 1
  "en.css"     BUILD FAILED: Build failed with 1 error: / [MISSING_EXPORT] "default" is not exported by "\0virtual:kanjou/en.css".
  "en.html"    BUILD FAILED: Build failed with 1 error: / [MISSING_EXPORT] "default" is not exported by "\0virtual:kanjou/en.html".
  "en.txt"     BUILD OK  | bundle contains MSG: true | run: undefined
  "en.svg"     BUILD OK  | bundle contains MSG: true | run: MSG:en.svg
  ```
  and for `en.txt` the emitted bundle is:
  ```
  var hi = "export default {hi:\"MSG:en.txt\"}".hi;
  ```
  Dev server, same fixtures (`/tmp/opencode/plugin/g-diag.ts`):
  ```
  "en.json"
    dev spec: /@id/__x00__virtual:kanjou/en.json?import | status: 500
  "en.css"
    dev spec: /@id/__x00__virtual:kanjou/en.css | status: 200 | code: "import { createHotContext as __vite__createHotContext } from \"/@vite/client\";import.meta.hot = __vit"
  "en.html"
    dev spec: /@id/__x00__virtual:kanjou/en.html?import | status: 200 | code: "export default {hi:\"MSG:en.html\"} …"
  "en.txt"
    dev spec: /@id/__x00__virtual:kanjou/en.txt?import | status: 200 | code: "export default {hi:\"MSG:en.txt\"} …"
  ```
- **Possible fix:** Do not let the locale name leak into the module id's suffix: resolve to an opaque id (`\0virtual:kanjou:<index>` / `\0virtual:kanjou/<encodeURIComponent(name)>` plus an internal map, or append a marker like `\0virtual:kanjou/en.json?kanjou` that extension-based plugins ignore), and/or return `{ id, moduleSideEffects: false }` and re-assert handling from a `load` hook ordered after the built-ins. Also reject locale/namespace names ending in Vite-reserved extensions with a clear `KanjouLoadError`.

---

### BUG-plugin-12: `kanjou.config.json` is only read once per plugin instance, so a second `build()` in the same process silently uses the first build's `localesDir`/`baseLocale`

- **Severity:** low (requires reusing one plugin instance for more than one Vite build and editing the config in between; a fresh process, `vite build --watch` and `vite dev` all re-read the file)
- **Location:** `packages/plugin/src/index.ts:86-105` (`config` initialized by `getConfig()` at factory time; `reloadConfig` is only called from `configResolved` when the root changes, from `watchChange` for the config file, and from the webpack hook), `packages/plugin/src/index.ts:169-176` (`buildStart` never re-reads the config).
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-12`.
- **What's wrong:** A Vite plugin object is plain data and can be passed to several `build()` calls (a hoisted `plugins: [kanjou()]` array, a build script that builds twice, a test harness). On the second build, `buildStart` only re-emits the dts and re-scans the *already resolved* `config`; `getConfig()` is not called again. If `kanjou.config.json` changed between builds (e.g. `localesDir` pointed at a different directory, or `baseLocale` changed), the second build keeps compiling the first build's locale directory: `load` uses the old `generator`, `buildStart` emits the dts for the old base locale, and nothing warns. `vite build --watch` is safe because the config file is a watched file and `watchChange` calls `reloadConfig`; a second plain `build()` call has no watcher.
- **Why it's a bug:** `buildStart` is the hook where the plugin does config-derived work (`emitDts`, `syncKnownFiles`), so a caller reasonably expects a new build to observe the current config file. The observable result is a production bundle containing translations from a directory the config no longer points at — with no warning. (Locale *content* edits are picked up correctly; only the config file is stale, which makes the failure hard to spot.)
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/o-twobuild2.ts
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { build } from 'vite'
  import { createUnplugin } from 'unplugin'
  import { kanjouPluginFactory } from '/home/user/architect/kanjou/packages/plugin/src/index.ts'

  const root = '/tmp/opencode/plugin/twobuild2'
  // locales/en.ts -> { hi: 'FROM-A' }, other/en.ts -> { hi: 'FROM-B' }
  // kanjou.config.json -> { "localesDir": "./locales", "dts": false }
  // src/entry.js -> import en from 'virtual:kanjou/en'; export const hi = en.hi
  const shared = createUnplugin(() => kanjouPluginFactory(undefined, { framework: 'vite' })).vite()

  async function once(tag: string) {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [shared as any],
      build: { outDir: 'dist', minify: false, lib: { entry: 'src/entry.js', formats: ['es'], fileName: 'out' } } })
    const out = await fs.readFile(path.join(root, 'dist/out.mjs'), 'utf-8')
    console.log(tag, '->', out.match(/var hi = .*/)?.[0])
  }
  await once('build 1 (config: ./locales)      ')
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hi: 'FROM-A2' }\n")
  await once('build 2 (locales/en.ts edited)    ')
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './other', dts: false }))
  await once('build 3 (config switched: ./other)')
  ```
- **Actual output:**
  ```
  build 1 (config: ./locales)       -> hi=FROM-A | "var hi = { hi: \"FROM-A\" }.hi;"
  build 2 (locales/en.ts edited)     -> hi=FROM-A2 | "var hi = { hi: \"FROM-A2\" }.hi;"
  build 3 (config switched: ./other) -> hi=FROM-A2 | "var hi = { hi: \"FROM-A2\" }.hi;"
  expected build 3: hi=FROM-B
  ```
  (the actual script in `/tmp/opencode/plugin/o-twobuild2.ts` also runs each bundle and prints `hi=…`; it imports `execFile` for that.)
  (`vite build --watch` with the same edit does reload the config: editing `kanjou.config.json` to `./other` in a live build-watch session produced `FROM-B`, and the dts was regenerated.)
- **Possible fix:** Re-read the config in `buildStart` (cheap: `getConfig(options, rootDir)` + recreate the `Generator` and `realLocalesDir` when the resolved config differs), or key the config/generator state per `build` invocation (e.g. `WeakMap<ResolvedConfig, State>`) instead of per plugin instance.

---

### BUG-plugin-14: Deleting the last locale / the whole `localesDir` never removes `locales.kanjou.d.ts` — the generated types keep declaring a locale that no longer loads

- **Severity:** low (stale generated artifact; requires deleting the base locale or the locales dir, then rebuilding/restarting dev)
- **Location:** `packages/generator/src/generator.ts:155-166` (`emitDts` returns `[]` when `loadBaseLocaleData()` is `null`), called from `packages/plugin/src/index.ts:169-176` (`buildStart`) and `packages/plugin/src/index.ts:254-257` (`watchChange`)
- **Duplicates merged:** `BUG-plugin-19` (stale dts after `dts.outDir` change / disable — same never-delete defect), `BUG-cli-20` (stale dts after disabling `dts` / failed generate — same never-delete defect)
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-14`.
- **What's wrong:** `emitDts()` computes the dts from the base locale and returns early when there is no base locale data at all. It never deletes the previously written `generated/locales.kanjou.d.ts`. So after the base locale file (or the entire `localesDir`) is deleted, every subsequent `vite build` and every `vite dev` startup leave the old dts in place: it still declares `locale: "en"`, `flatLocales: "en"`, `messages: { hello: … }`, while `virtual:kanjou/en` now throws `file for locale "en" not found.` `tsc` therefore accepts code that fails at runtime (and `Register['locale']` keeps a locale that cannot be imported).
- **Why it's a bug:** the dts is generated output owned by this plugin (`emitDts` is the only writer), and its contract is to describe the current locale tree. An "update" that silently keeps the previous version when the tree becomes empty is a stale-artifact bug: the file is only rewritten when base data exists, never invalidated. The same happens for a *renamed* base locale only because the new file exists; delete-only transitions are never reflected.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/s2-stale-dts.ts
  import { build, createServer } from 'vite'
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const root = '/tmp/opencode/plugin/p2'
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales' }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hello: 'Hello' }\n")
  await fs.writeFile(path.join(root, 'src/entry.js'), 'export const x = 1\n')
  const dtsPath = path.join(root, 'generated/locales.kanjou.d.ts')
  const run = async (tag: string) => {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [kanjou()],
      build: { outDir: 'dist', minify: false, lib: { entry: 'src/entry.js', formats: ['es'], fileName: 'out' } } })
    const txt = await fs.readFile(dtsPath, 'utf8').catch(() => '<missing>')
    console.log(tag, '| dts exists:', txt !== '<missing>', '| locale:', txt.match(/locale: .*/)?.[0], '| messages:', (txt.match(/^\s+([A-Za-z_$][\w$]*): \{\};?$/gm) ?? []).map((s) => s.trim()).join(','))
  }
  await run('build 1 (locales/en.ts present)')
  await fs.rm(path.join(root, 'locales/en.ts'))
  await run('build 2 (locales/en.ts deleted)')
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, plugins: [kanjou()] })
  await server.listen(0)
  console.log('dev after delete -> virtual:kanjou/en:', await server.transformRequest('virtual:kanjou/en').then((m) => String(m?.code), (e) => 'THREW: ' + String(e.message).split('\n')[0]))
  await server.close()
  await run('after dev server start')
  ```
- **Actual output:**
  ```
  build 1 (locales/en.ts present) | dts exists: true | locale: locale: "en"; | messages: localeNamespaces: {};,hello: {};
  build 2 (locales/en.ts deleted) | dts exists: true | locale: locale: "en"; | messages: localeNamespaces: {};,hello: {};
  dev after delete -> virtual:kanjou/en: THREW: file for locale "en" not found.
  after dev server start | dts exists: true | locale: locale: "en"; | messages: localeNamespaces: {};,hello: {};
  ```
  and the stale file on disk after deletion is unchanged:
  ```
  declare module "@kanjou/react" {
    export interface Register {
      locale: "en";
      flatLocales: "en";
      localeNamespaces: {};
      messages: {
        hello: {};
      };
    }
  }
  ```
- **Possible fix:** In `Generator.emitDts()` (or in the plugin's `buildStart`/`watchChange` paths), when there is no base locale data, delete the existing `path.join(dts.outDir, 'locales.kanjou.d.ts')` (and return `[]`), or write a dts with `locale: never`. Alternatively have the plugin track the last dts path and unlink it on structural changes that leave no base locale.
