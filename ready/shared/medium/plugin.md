# Medium — plugin

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs).

---

### BUG-plugin-8: Modules imported by a locale file are not watch dependencies — editing them leaves the virtual module (and dev HMR / build watch) stale

- **Severity:** medium
- **Location:** `packages/plugin/src/index.ts:205-216` (deps come only from `mod.watchFiles`), `packages/generator/src/generator.ts:227-252`/`packages/generator/src/loader.ts:161-164` (`readLocaleWatchFiles` lists only files in `localesDir`)
- **Repro:** [`repro/medium-plugin.mjs`](../repro/medium-plugin.mjs) — case `BUG-plugin-8`.
- **What's wrong:** Locale files are loaded through `jiti` (`packages/generator/src/loader.ts:77-88`), so they may import shared modules (`import { shared } from '../shared'`). The plugin only registers the locale file itself (and, for namespaces, files in the same namespace directory) via `this.addWatchFile`, and `watchChange`/`hotUpdate` ignore everything outside `localesDir`. If a shared module imported by a locale file changes, no virtual module is invalidated and no dts is regenerated: the dev server keeps serving the old compiled messages and `vite build --watch` keeps the old bundle, until some file inside `localesDir` is touched (which re-runs `generator.virtual` and `jiti` re-imports the shared module because `moduleCache: false`).
- **Why it's a bug:** `jiti` is used precisely so locale sources can be normal TS modules with imports; the compiled output depends on those imports at build time. Recording only the entry file makes the watch graph incomplete, so edits to a dependency produce silently stale translations in dev and in watch builds (a manual page refresh fixes dev; a build-watch user has no hint).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-transitive.ts
  import { createServer } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'
  import fs from 'node:fs/promises'
  const root = '/tmp/opencode/plugin/proj29'
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {} }, plugins: [kanjou()] })
  await server.listen(0)
  await server.transformRequest('/src/main.js')
  console.log('initial:', (await server.transformRequest('virtual:kanjou/en'))?.code.trim())
  await fs.writeFile(root + '/shared.ts', "export const shared = { hello: 'SharedV2' }\n")
  await new Promise(r => setTimeout(r, 1500))
  console.log('after edit shared.ts:', (await server.transformRequest('virtual:kanjou/en'))?.code.trim())
  await fs.writeFile(root + '/locales/en.ts', "import { shared } from '../shared.ts'\nexport default { ...shared, touched: '1' }\n")
  await new Promise(r => setTimeout(r, 1500))
  console.log('after also touching en.ts:', (await server.transformRequest('virtual:kanjou/en'))?.code.trim())
  await server.close()
  ```
  Project: `shared.ts` = `export const shared = { hello: 'SharedV1' }`; `locales/en.ts` = `import { shared } from '../shared.ts'\nexport default { ...shared }`; `src/main.js` imports `virtual:kanjou/en`.
- **Actual output:**
  ```
  initial: export default {hello:"SharedV1"}
  after edit shared.ts: export default {hello:"SharedV1"}
  after also touching en.ts: export default {hello:"SharedV2",touched:"1"}
  ```
- **Possible fix:** Capture the module graph `jiti` actually loaded (e.g. resolve imports yourself with `jiti.esmResolve` recursively, or instrument the loader to record every file it evaluates) and add all of them to `mod.watchFiles`, or at minimum invalidate the virtual modules for *any* changed file that is not obviously unrelated (and document that locale files must be self-contained).
