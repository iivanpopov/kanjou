# Low — plugin (chunk 1)

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs).

---

### BUG-plugin-15: `dts.outDir` inside the Vite `build.outDir` silently loses the generated declarations — `emitDts` runs at `buildStart`, before the bundler empties the output directory

- **Severity:** low (needs `dts.outDir` to point into `build.outDir`, e.g. `"dts": { "outDir": "./dist" }`; then the .d.ts is written and immediately wiped by the build)
- **Location:** `packages/plugin/src/index.ts:169-176` (`buildStart` → `generator.emitDts()`), `packages/generator/src/generator.ts:155-178` (`emitDts` writes with `fs.writeFile` at build-start time)
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-15`.
- **What's wrong:** `emitDts()` writes `locales.kanjou.d.ts` during `buildStart`. When `dts.outDir` is a subdirectory of the Vite/Rolldown `build.outDir` (a natural "types next to the JS output" config, and accepted by the config schema), the file exists after `buildStart` but is gone by `writeBundle`: the bundler's out-dir cleanup/write removes it. Nothing warns. With `emptyOutDir: false` the same config keeps the file, which shows the deletion is caused by the output-directory handling, not by the plugin's path logic.
- **Why it's a bug:** the plugin's only consumer-visible artifact from `dts` is that file; `dts.outDir` is a free-form path (`z.string()`), and pointing it at `dist`/`dist/types` is legitimate. Because the file is written through raw `fs` at the earliest hook instead of being emitted at/after `writeBundle` (or via `emitFile`), it is silently destroyed for exactly the configuration where users expect types next to the bundle. Schema-level acceptance without a warning makes this a silent data-loss bug, not user error.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/s10-dts-order.ts
  import { build } from 'vite'
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const root = '/tmp/opencode/plugin/p10'
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: { outDir: './dist/types' } }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { hello: 'Hello' }\n")
  await fs.writeFile(path.join(root, 'src/entry.js'), "export const x = 1\n")
  const dts = path.join(root, 'dist/types/locales.kanjou.d.ts')
  const probe = {
    name: 'probe-after-kanjou',
    enforce: 'post' as const,
    async buildStart() { console.log('probe buildStart: dts exists =', await fs.access(dts).then(() => true, () => false)) },
    async writeBundle() { console.log('probe writeBundle: dts exists =', await fs.access(dts).then(() => true, () => false)) },
    async closeBundle() { console.log('probe closeBundle: dts exists =', await fs.access(dts).then(() => true, () => false)) },
  }
  await build({ root, configFile: false, logLevel: 'silent', plugins: [kanjou(), probe],
    build: { outDir: 'dist', minify: false, lib: { entry: 'src/entry.js', formats: ['es'], fileName: 'out' } } })
  console.log('after build: dts exists =', await fs.access(dts).then(() => true, () => false), '| dist:', await fs.readdir(path.join(root, 'dist')))
  ```
  Control (`/tmp/opencode/plugin/s16-dts-emptyout.ts`): the identical build with `emptyOutDir: false`.
- **Actual output:**
  ```
  probe buildStart: dts exists = true
  probe writeBundle: dts exists = false
  probe closeBundle: dts exists = false
  after build: dts exists = false | dist: [ 'out.mjs' ]
  ```
  ```
  emptyOutDir: true -> dts after build: MISSING | dist: out.mjs
  emptyOutDir: false -> dts after build: present | dist: out.mjs,types
  ```
- **Possible fix:** Emit the dts at `writeBundle`/`closeBundle` (or via `this.emitFile`) when the target is inside `build.outDir`, or at least detect `isInsideDir(resolvedConfig.build.outDir, dts.outDir)` in `configResolved` and warn — the current `buildStart` write cannot survive the bundler's out-dir cleanup.

---

### BUG-plugin-16: The plugin reads `kanjou.config.json` from `process.cwd()` at construction time, so a broken config in an unrelated cwd aborts every Vite server/build, even for a root that has a valid config

- **Severity:** low (needs `root != cwd` and an unreadable/invalid `kanjou.config.json` in cwd; a transient mid-edit save is enough)
- **Location:** `packages/plugin/src/index.ts:86-94` (`let config = getConfig(options, rootDir)` at factory time with `rootDir = process.cwd()`), `packages/plugin/src/index.ts:261-265` (`configResolved` re-reads from the real root only afterwards)
- **Repro:** [`repro/low-plugin-1.mjs`](../repro/low-plugin-1.mjs) — case `BUG-plugin-16`.
- **What's wrong:** `kanjouPluginFactory` eagerly calls `getConfig(options, process.cwd())` (and `new Generator`, `toRealPath`) while the plugin object is constructed. Vite's real root is not known yet and is only applied later in `configResolved`. `getConfig` throws `KanjouConfigError` for invalid JSON/schema, so if the directory Vite was started from contains a `kanjou.config.json` that is momentarily invalid (half-saved, bad value), `createServer()`/`build()` throws immediately — even when the configured `root` is a different project whose own `kanjou.config.json` is perfectly valid. The error message points at the cwd file, which is not part of the build.
- **Why it's a bug:** the plugin has no intent to read cwd's config when a root is supplied (`configResolved` unconditionally replaces it when the root differs), yet the discarded read is a hard failure path that runs first. Monorepos commonly run `vite --root apps/web` from a repo root that may contain another project's kanjou config; a transient syntax error there kills unrelated builds/dev servers with a config error naming a file the project never uses. Because the root is knowable only later, the eager read has no purpose other than to make construction fail.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/s13-cwd-config.ts
  import { createServer } from 'vite'
  import fs from 'node:fs/promises'
  import path from 'node:path'

  const cwd = '/tmp/opencode/plugin/cwd-broken'
  const root = '/tmp/opencode/plugin/p13'
  // root: valid kanjou.config.json ({ localesDir: './locales', dts: false }), locales/en.ts, src/main.js
  // cwd:  kanjou.config.json = '{ "localesDir": "./locales", '   (mid-edit, invalid JSON)
  process.chdir(cwd)
  const { default: kanjou } = await import('/home/user/architect/kanjou/packages/plugin/src/vite.ts')
  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, plugins: [kanjou()] })
  ```
  (In the real script the `createServer` call is wrapped in try/catch and repeated after deleting the cwd config; the full fixture setup is in the file.)
- **Actual output:**
  ```
  cwd config invalid -> THREW: KanjouConfigError | Invalid kanjou.config.json: Expected double-quoted property name in JSON at position 29 (line 1 column 30)
  cwd config removed   -> server started; virtual:kanjou/en = export default {hello:"Hello"}
  ```
  (the `root` project and its config are unchanged between the two runs; only the unrelated cwd file differs.)
- **Possible fix:** Make the initial config lazy: start with `getConfig(options)` only when no root is known yet, or keep `config`/`generator` undefined and initialize them in `configResolved`/`buildStart` from `rootDir`; alternatively fall back to defaults (ignore) when the factory-time read fails, deferring the error to the real root's config read.
