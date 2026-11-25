# Low — plugin (chunk 1)

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs).

---

### BUG-plugin-3: `functions` locale / `virtual:kanjou/fn/*` types disagree with runtime (one is typed as removed but served, the other is typed as messages but throws)

- **Severity:** low
- **Location:** `packages/plugin/client.d.ts:1-9` (and `packages/plugin/client-core.d.ts:1-9`), `packages/plugin/src/index.ts:195-203`
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-3`.
- **What's wrong:** `client.d.ts` hardcodes `virtual:kanjou/functions` as a module whose default export is the literal string `'virtual:kanjou/functions was removed…'`, while the generic `declare module 'virtual:kanjou/*'` still types `virtual:kanjou/fn/*` as a normal messages module. The runtime does the opposite in both directions:
  - A locale file named `functions.ts` is **not** a reserved name (`@kanjou/generator`'s `RESERVED_LOCALE_NAMES` only contains `locales`/`namespaces`), so `generator.virtual('functions')` finds it and the plugin serves it — but TypeScript types the import as the removed-string literal, so indexing the messages is a type error.
  - `virtual:kanjou/fn/<ns>` type-checks as `Readonly<Record<string, Message>>` (the wildcard matches nested paths), but the plugin throws `KanjouPluginError` at build/runtime.
- **Why it's a bug:** The declared public types and the actual virtual-module behavior contradict each other. A project that legitimately has a `functions` locale compiles with Vite but fails `tsc`; a project that still imports `virtual:kanjou/fn/number` passes `tsc` and then fails the build. Either reserve `functions`/`fn` in the generator and/or add an explicit `declare module 'virtual:kanjou/fn/*'` removed-type declaration (and drop the wildcard's match of `functions`).
- **Minimal repro:**
  ```ts
  // A) locale named "functions": Vite build succeeds
  // /tmp/opencode/plugin/repro-functions-locale.ts
  import { build } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'
  import fs from 'node:fs/promises'
  const root = '/tmp/opencode/plugin/proj18'
  await build({ root, configFile: false, logLevel: 'silent', build: { outDir: 'dist', minify: false }, plugins: [kanjou()] })
  const files = await fs.readdir(root + '/dist/assets')
  const all = (await Promise.all(files.map(f => fs.readFile(root + '/dist/assets/' + f, 'utf8')))).join('')
  console.log('build ok, bundle has FnLocale:', all.includes('FnLocale'))
  ```
  with `locales/functions.ts` = `export default { hello: 'FnLocale' }` and `src/main.js` importing `virtual:kanjou/functions`.

  ```ts
  // B) same import under tsc (bundler resolution, client.d.ts referenced)
  /// <reference types="@kanjou/plugin/client" />
  import fn from 'virtual:kanjou/functions'
  export const m = fn['hello']
  ```
  ```ts
  // C) fn/* passes tsc but fails the Vite build
  /// <reference types="@kanjou/plugin/client" />
  import fn from 'virtual:kanjou/fn/number'
  export const m = fn['anything']
  ```
- **Actual output:**
  ```
  # A
  build ok, bundle has FnLocale: true

  # B (tsc --noEmit)
  src/a.ts(3,28): error TS7015: Element implicitly has an 'any' type because index expression is not of type 'number'.

  # C (tsc --noEmit)
  tsc exit: 0
  # C (vite build of proj17)
  build failed: Error: Build failed with 1 error:

  [plugin kanjou]
  KanjouPluginError: Virtual module "virtual:kanjou/fn/number" was removed in favour of AOT-compiled built-in functions.
      at LoadPluginContextImpl.load (file:///home/user/architect/kanjou/packages/plugin/src/index.ts:197:17)
      ...
  ```
- **Possible fix:** Add `functions` (and the `fn` namespace root) to generator's reserved locale names so `readLocaleFiles`/`buildStart` reject them with a clear error, and declare `virtual:kanjou/fn/*` in `client.d.ts`/`client-core.d.ts` with the removed-string type (same pattern as `virtual:kanjou/functions`).

---

### BUG-plugin-11: Generated `locales`/`namespaces` import specifiers are not URL-encoded, so locale names containing `#`, `%` or `..` are unusable in dev (wrong locale / 404 / 500) while `vite build` succeeds

- **Severity:** low (pathological file names; every case builds fine, so the failure only shows up in `vite dev`)
- **Location:** `packages/generator/src/generator.ts:458-475` (`virtualLocalesToString` / `virtualNamespacesToString` emit `import("virtual:kanjou/<raw name>")`), `packages/plugin/src/index.ts:178-193` (`resolveId`/`load` match the raw name; no percent-decoding), interacts with Vite's `/@id/__x00__…` URL rewriting.
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-11`.
- **What's wrong:** The plugin's own generated loader maps contain dynamic imports built from the raw file name. Vite rewrites those to browser URLs (`/@id/__x00__virtual:kanjou/<name>`), and the browser/HTTP layer then interprets URL syntax inside the name:
  - `#`: the browser treats everything after `#` as a fragment, so `import("virtual:kanjou/en#frag")` requests `/@id/__x00__virtual:kanjou/en` and the map key `en#frag` resolves to the **messages of locale `en`** (silent wrong data).
  - `%`: `en%20pct` is percent-decoded by the HTTP server to `en pct`; `load` then fails with `file for locale "en pct" not found` → **500**.
  - `..`: the URL parser normalises the dot segment away (`/@id/__x00__virtual:kanjou/..` → `/@id/__x00__virtual:kanjou/`), so the module **404s**.
  All three names build correctly (`vite build` emits separate chunks and the runtime values are right), so a project can pass CI and only break when developers run the dev server.
- **Why it's a bug:** The generated module is the plugin's own code; it should either emit an encoded specifier that round-trips through Vite's URL layer (and decode it in `resolveId`/`load`) or reject names that cannot be represented. Emitting a specifier that silently resolves to a *different* locale (`#`) is the worst of the three.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/b-dev-maps.ts (abridged)
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const root = '/tmp/opencode/plugin/names/all'
  // locales/en.ts, locales/en#frag.ts, locales/en%20pct.ts, locales/...ts (= locale ".."), each `export default { hi: 'MSG:<name>' }`
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, plugins: [kanjou()] })
  await server.listen(0)
  const origin = `http://127.0.0.1:${(server.httpServer!.address() as any).port}`
  const m = await server.transformRequest('virtual:kanjou/locales')
  for (const [key, spec] of [...String(m?.code).matchAll(/\["([^"]*)"\]: \(\) => import\("([^"]+)"\)/g)].map((x) => [x[1], x[2]] as const)) {
    const res = await fetch(new URL(spec, origin).href)
    const text = await res.text()
    console.log(JSON.stringify(key), '->', res.status, text.includes('MSG:' + key) ? 'OK' : 'BAD')
  }
  await server.close()
  ```
- **Actual output:**
  ```
  locales[ ".." ] -> 404 want "MSG:.." got "" BAD
  locales[ "en" ] -> 200 want "MSG:en" got "MSG:en" OK
  locales[ "en#frag" ] -> 200 want "MSG:en#frag" got "MSG:en" BAD
  locales[ "en%20pct" ] -> 500 want "MSG:en%20pct" got "" BAD
  ```
  (`vite build` for the same fixture emits chunks `en_frag-*.mjs`, `en_20pct-*.mjs`, `_virtual_kanjou/..-*.mjs` and the runtime map returns `{"..":"MSG:..","en#frag":"MSG:en#frag","en%20pct":"MSG:en%20pct",…}` — all correct.)
- **Possible fix:** Emit `import("virtual:kanjou/" + encodeURIComponent(name))` (and accept/decode percent-encoded names in `resolveId`/`load`), or normalise the id through an opaque index as suggested in BUG-plugin-10; additionally reject names containing URL delimiters (`#`, `%`, `..` segments) during `readAllLocales` with a clear error.

---

### BUG-plugin-13: Editing one namespace file invalidates every namespace module of that locale (and the flat locale module) in dev HMR

- **Severity:** low (no stale data — the opposite: unrelated modules are invalidated and re-transformed; matters for namespace code-splitting)
- **Location:** `packages/generator/src/generator.ts:208-236` (`virtualNamespace` records `readLocaleWatchFiles(localesDir, locale)`, i.e. *all* files in the locale's namespace directory, as the module's `watchFiles`), consumed by `packages/plugin/src/index.ts:205-215` (`virtualDeps`) and `packages/plugin/src/index.ts:125-147` / `278-303` (`collectAffectedVirtualIds`, `hotUpdate`).
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-13`.
- **What's wrong:** `virtual:kanjou/en/a` and `virtual:kanjou/en/b` are independent modules compiled from `locales/en/a.ts` and `locales/en/b.ts`, but each module's `watchFiles` list contains all files in `locales/en/`. When `locales/en/a.ts` changes, `collectAffectedVirtualIds` therefore invalidates `virtual:kanjou/en/a`, **`virtual:kanjou/en/b`**, every other namespace module of `en`, plus `virtual:kanjou/en` (which only compiles the flat `en.ts` and does not include namespace messages at all). Actual Vite 8 dev-server instrumentation shows the plugin's `hotUpdate` returning all of them, and `invalidateModule` being called for each.
- **Why it's a bug:** The plugin's own HMR logic is built around "invalidate exactly the virtual modules whose compiled output depends on the changed file" (`collectAffectedVirtualIds` even distinguishes structural vs content changes), and the round-1 fix explicitly added per-file dependency tracking. A namespace module's output depends only on its own file (plus its imports — BUG-plugin-8), so a sibling edit should not invalidate it. With lazy namespace loading and HMR accept handlers this causes every open namespace of a locale to be re-fetched/re-transformed on each edit; with many namespaces (50+) each keystroke-save re-transforms the whole directory.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/m-hmr2.ts (real Vite dev server, plugin's vite.hotUpdate wrapped)
  // locales/en.ts, locales/en/{a,b,c}.ts; entry imports virtual:kanjou/en, en/a, en/b, en/c, namespaces, locales
  const raw: any = kanjouPluginFactory(undefined, { framework: 'vite' })
  const origHot = raw.vite.hotUpdate
  raw.vite.hotUpdate = async function (ctx: any) {
    const res = await origHot.call(this, ctx)
    if (Array.isArray(res)) console.log('hotUpdate(' + ctx.file + ') ->', res.map((m: any) => m.id?.replace('\0', '')))
    return res
  }
  // createServer({ root, plugins: [createUnplugin(() => raw).vite()] }), transformRequest all modules,
  // then write locales/en/a.ts with a new message and wait for the watcher
  ```
- **Actual output:**
  ```
  --- edit locales/en/a.ts ---
  hotUpdate(file=a.ts) returns: ["/tmp/opencode/plugin/hmr2/locales/en/a.ts","virtual:kanjou/en","virtual:kanjou/en/a","virtual:kanjou/en/b","virtual:kanjou/en/c","virtual:kanjou/namespaces"]
  invalidateModule calls: {"client:virtual:kanjou/en":5,"client:/tmp/opencode/plugin/hmr2/src/main.js":45,"client:virtual:kanjou/locales":5,"client:virtual:kanjou/en/a":5,"client:virtual:kanjou/namespaces":20,"client:virtual:kanjou/en/b":5,"client:virtual:kanjou/en/c":5,"client:/tmp/opencode/plugin/hmr2/locales/en/a.ts":2}
  ```
  (`en/b` and `en/c` are unaffected by the edit; only `en/a` should be invalidated, plus `namespaces` whose map lazily imports all of them.)
- **Possible fix:** In `virtualNamespace`, watch only `nsFile.absolute` for the namespace module itself (`watchFiles: [nsFile.absolute]`), and keep the directory-wide list only for modules that really merge namespaces (none of the current virtual modules do — `virtualLocale` compiles just the flat file, so its `nestedWatchFiles` can be dropped too; only `virtualNamespaces` needs all namespace files because its map lists them). Also let `collectAffectedVirtualIds` invalidate `virtual:kanjou/<locale>` only for structural changes of a namespace (new/removed file), not for content edits.
