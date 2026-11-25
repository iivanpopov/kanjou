# Low — generator (chunk 1)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs).

---

### BUG-generator-4: Inline config replaces nested config-file objects instead of deep-merging them
- **Severity:** low
- **Location:** `packages/generator/src/config.ts:71-123` (the `{ ...base, ...omitUndefined(inlineConfig) }` merge in `getConfig`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-4`.
- **What's wrong:** The merge between `kanjou.config.json` and the inline (programmatic) config is shallow. Passing a partial nested object wholesale replaces the corresponding nested object from the file, and the replaced object's missing fields fall back to schema defaults rather than to the file's values. Example: `kanjou.config.json` sets `"dts": { "outDir": "./types" }` and the user calls `getConfig({ dts: { module: '@kanjou/core' } })` (as the Vite plugin does with its options) — the resulting `dts.outDir` silently becomes the default `./generated` instead of `./types`. Likewise `getConfig({ compile: {} })` resets `compile.outDir`.
- **Why it's a bug:** `getConfig(options, rootDir)` exists so that plugin options override the file; users expect the unset keys to keep the file's values (that is how every other bundler config behaves). As written, passing one option of a nested object silently discards the rest of the user's config and writes generated typings/JS to an unexpected directory.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-config-merge.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-merge'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({
    baseLocale: 'en',
    localesDir: './locales',
    compile: { outDir: './build-output' },
    dts: { outDir: './types', module: '@kanjou/react' },
    prettier: { semi: false },
  }))

  const fromFile = getConfig({}, root)
  const merged = getConfig({ dts: { module: '@kanjou/core' } }, root)
  console.log('config file dts  =', JSON.stringify(fromFile.dts))
  console.log('inline dts       =', JSON.stringify({ module: '@kanjou/core' }))
  console.log('result dts       =', JSON.stringify(merged.dts))
  const mergedCompile = getConfig({ compile: {} }, root)
  console.log('inline compile={} ->', JSON.stringify(mergedCompile.compile))
  ```
- **Actual output:**
  ```
  config file dts  = {"outDir":"/tmp/opencode/generator/fx-merge/types","module":"@kanjou/react"}
  inline dts       = {"module":"@kanjou/core"}
  result dts       = {"outDir":"/tmp/opencode/generator/fx-merge/generated","module":"@kanjou/core"}
  inline compile={} -> {"outDir":"/tmp/opencode/generator/fx-merge/generated"}
  ```
  (`dts.outDir` came from the file as `.../types`, then was replaced by the default `.../generated`.)
- **Possible fix:** Deep-merge the known nested objects before validation: `dts`, `compile`, and `prettier` (when both sides are objects), treating `false`/`true` as explicit overrides; keep scalar top-level keys shallow.

---

### BUG-generator-5: `compile.outDir` inside `localesDir` makes compiled output be re-scanned as locale sources
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:122-133` (`LOCALE_EXTENSIONS` includes `.js`, `readLocaleFiles` accepts every non-declaration `.js`/`.ts`/`.mjs`/`.mts`), `packages/generator/src/generator.ts:314-323` (`emitCompiled` has no exclusion for `compile.outDir`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-5`.
- **What's wrong:** Compiled locale output is ordinary `*.js`, which is also a supported locale source extension, and `readLocaleFiles`/`readLocaleNamespaces` do not exclude `config.compile.outDir`. If a user points `compile.outDir` at `localesDir` (or a subdirectory of it), the next `compile()` sees the generated files:
  - `outDir === localesDir`: `en.js` + `en.ts` → `KanjouLoadError: Duplicate locale/namespace name "en"`.
  - `outDir === localesDir/generated`: the output directory is discovered as an extra locale namespace (`locales` becomes `["en","generated"]`), a bogus second-level output `generated/generated/en.js` is written, and `emitDts()` adds the phantom locale `"generated"` to the `Register['locale']` union.
  The plugin already guards against exactly this class of self-pollution for `dts.outDir` ("Should exclude dts.outDir inside localesDir so repeated buildStart runs do not create phantom locales" test), but `compile.outDir` has no such guard. Note also that `dts` output is immune only accidentally, because `*.d.ts` is filtered by extension.
- **Why it's a bug:** A configuration accepted by the schema produces non-deterministic, self-amplifying output (each run nests one level deeper / invents locales) instead of either erroring clearly or ignoring its own output.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-selfoutput.ts (abridged)
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')

  async function fixture(name: string, outDir: string) {
    const root = `/tmp/opencode/generator/fx-self-${name}`
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
    fs.writeFileSync(path.join(root, 'locales/en.ts'), 'export default { hi: "Hi" }')
    fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', compile: { outDir }, dts: false }))
    return { root, cfg: getConfig({}, root) }
  }

  {
    const { root, cfg } = await fixture('same', './locales')
    console.log('[a] compile #1 ->', (await new Generator(cfg).compile()).map((r: any) => path.relative(root, r.outputFile)))
    try {
      console.log('[a] compile #2 ->', (await new Generator(cfg).compile()).map((r: any) => path.relative(root, r.outputFile)))
    } catch (e: any) { console.log('[a] compile #2 THREW', e.constructor.name + ':', e.message) }
  }
  {
    const { root, cfg } = await fixture('sub', './locales/generated')
    console.log('[b] compile #1 ->', (await new Generator(cfg).compile()).map((r: any) => path.relative(root, r.outputFile)))
    const after = await loader.readAllLocales(cfg.localesDir)
    console.log('[b] locales seen after compile #1 =', JSON.stringify(after.locales), '| namespace dirs =', JSON.stringify(Object.keys(after.localeNamespaces)))
    console.log('[b] compile #2 ->', (await new Generator(cfg).compile()).map((r: any) => path.relative(root, r.outputFile)))
  }
  ```
- **Actual output:**
  ```
  [a] compile #1 -> [ 'locales/en.js' ]
  [a] compile #2 THREW KanjouLoadError: Duplicate locale/namespace name "en": conflicting files "/tmp/opencode/generator/fx-self-same/locales/en.js" and "/tmp/opencode/generator/fx-self-same/locales/en.ts"
  [b] compile #1 -> [ 'locales/generated/en.js' ]
  [b] locales seen after compile #1 = ["en","generated"] | namespace dirs = ["generated"]
  [b] compile #2 -> [ 'locales/generated/en.js', 'locales/generated/generated/en.js' ]
  ```
- **Possible fix:** In `readLocaleFiles`/`readLocaleNamespaces`, skip paths under `config.compile.outDir` and `config.dts.outDir` (pass the config, or pre-compute excluded absolute dirs), matching what the plugin already does for its dts output. Alternatively reject a `compile.outDir` that is inside `localesDir` during config validation with a clear `KanjouConfigError`.

---

### BUG-generator-7: Locales named `functions` and namespaces under `fn/` shadow the removed virtual modules instead of being rejected
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:41` (`RESERVED_LOCALE_NAMES` only contains `locales` and `namespaces`); interaction with `packages/plugin/src/index.ts:196-202`
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-7`.
- **What's wrong:** The plugin treats `virtual:kanjou/functions` and `virtual:kanjou/fn/*` as removed modules and throws a migration error — but only when `generator.virtual(target)` returns `null`. Because the generator's reserved-name set does not include `functions` or `fn`, a project may have a flat locale file `src/locales/functions.ts` or a namespace `src/locales/fn/number.ts`; `readAllLocales` accepts those names, and `Generator.virtual('functions')` / `virtual('fn/number')` return the user's compiled messages. The plugin then serves those messages for the virtual ids that its own TypeScript client types as the string constant `'virtual:kanjou/functions was removed …'` (see `packages/plugin/client.d.ts`). Runtime and types disagree, and the intended migration diagnostic is bypassed.
- **Why it's a bug:** The generator already reserves virtual-module names (`locales`, `namespaces`) to prevent exactly this kind of collision, but the list is incomplete relative to the virtual ids the plugin defines. Depending on config, the same import either errors or returns an unrelated messages object.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-reserved-functions.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const { kanjouPluginFactory }: any = await jiti.import('/home/user/architect/kanjou/packages/plugin/src/index.ts')

  function fixture(name: string, withShadow: boolean) {
    const root = `/tmp/opencode/generator/fx-reserved-${name}`
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
    fs.writeFileSync(path.join(root, 'locales/en.ts'), 'export default { hi: "Hi" }')
    fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
    if (withShadow) {
      fs.mkdirSync(path.join(root, 'locales/fn'), { recursive: true })
      fs.writeFileSync(path.join(root, 'locales/functions.ts'), 'export default { sneaky: "locale named functions" }')
      fs.writeFileSync(path.join(root, 'locales/fn/number.ts'), 'export default { sneaky2: "namespace fn/number" }')
    }
    return root
  }
  async function pluginLoad(root: string, id: string) {
    const plugin: any = kanjouPluginFactory({ localesDir: path.join(root, 'locales'), dts: false }, root)
    const ctx: any = { addWatchFile() {}, error(m: any) { throw new Error('plugin.error: ' + m) } }
    try { return { ok: true, code: await plugin.load.call(ctx, id) } } catch (e: any) { return { ok: false, message: e.message } }
  }

  {
    const root = fixture('baseline', false)
    console.log('[baseline] virtual("functions") =', await new Generator(getConfig({}, root)).virtual('functions'))
    console.log('[baseline] plugin load virtual:kanjou/functions ->', JSON.stringify(await pluginLoad(root, '\0virtual:kanjou/functions')))
    console.log('[baseline] plugin load virtual:kanjou/fn/number ->', JSON.stringify(await pluginLoad(root, '\0virtual:kanjou/fn/number')))
  }
  {
    const root = fixture('shadow', true)
    const { locales } = await loader.readAllLocales(path.join(root, 'locales'))
    console.log('[shadow] readAllLocales accepts locales =', JSON.stringify(locales))
    const gen = new Generator(getConfig({}, root))
    console.log('[shadow] virtual("functions") code =', JSON.stringify((await gen.virtual('functions'))?.code))
    console.log('[shadow] virtual("fn/number") code =', JSON.stringify((await gen.virtual('fn/number'))?.code))
    console.log('[shadow] plugin load virtual:kanjou/functions ->', JSON.stringify(await pluginLoad(root, '\0virtual:kanjou/functions')))
    console.log('[shadow] plugin load virtual:kanjou/fn/number ->', JSON.stringify(await pluginLoad(root, '\0virtual:kanjou/fn/number')))
  }
  ```
- **Actual output:**
  ```
  [baseline] virtual("functions") = null
  [baseline] plugin load virtual:kanjou/functions -> {"ok":false,"message":"Virtual module \"virtual:kanjou/functions\" was removed in favour of AOT-compiled built-in functions."}
  [baseline] plugin load virtual:kanjou/fn/number -> {"ok":false,"message":"Virtual module \"virtual:kanjou/fn/number\" was removed in favour of AOT-compiled built-in functions."}
  [shadow] readAllLocales accepts locales = ["en","fn","functions"]
  [shadow] virtual("functions") code = "export default {sneaky:\"locale named functions\"}"
  [shadow] virtual("fn/number") code = "export default {sneaky2:\"namespace fn/number\"}"
  [shadow] plugin load virtual:kanjou/functions -> {"ok":true,"code":"export default {sneaky:\"locale named functions\"}"}
  [shadow] plugin load virtual:kanjou/fn/number -> {"ok":true,"code":"export default {sneaky2:\"namespace fn/number\"}"}
  ```
- **Possible fix:** Add `functions` and `fn` to `RESERVED_LOCALE_NAMES` (and reject namespace names `fn`), or have the plugin's `load` check the reserved ids before consulting `generator.virtual()`.

---

### BUG-generator-10: Directory-scan errors other than ENOENT escape the package's error taxonomy as raw Node errors
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:148-151` (`readLocaleFiles`), `packages/generator/src/loader.ts:187-190` (`readLocaleNamespaces`)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-10`.
- **What's wrong:** Both scanners only special-case `ENOENT` (returning `[]`/`{}`) and re-throw everything else unchanged. If `localesDir` points at a regular file (`ENOTDIR`) or a directory without read permission (`EACCES`), `readAllLocales()`/`Generator.compile()` throw a bare Node `Error` — not the package's `KanjouLoadError`, with no `filePath` field and no Kanjou context. Every other failure path in the loader (`load`, config read/parse, reserved names, duplicate names) is wrapped in `KanjouError` subclasses, so programmatic consumers that `catch (e) { if (e instanceof KanjouLoadError) … }` (as the plugin/CLI error hierarchy implies) silently miss these.
- **Why it's a bug:** Misconfiguring `localesDir` (pointing at a file, or an unreadable shared directory in CI) is a normal user error, and it bypasses the package's public error contract. `KanjouLoadError` already has the right shape (`filePath`, `cause`) for this.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-fs-errors.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const errors: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/errors.ts')

  const root = '/tmp/opencode/generator/fx-badfs'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'locales.ts'), 'export default { a: "A" }') // localesDir is a file

  try {
    await loader.readAllLocales(path.join(root, 'locales.ts'))
  } catch (e: any) {
    console.log('ENOTDIR ->', e.constructor.name + ':', e.message.split('\n')[0])
    console.log('  instanceof KanjouLoadError:', e instanceof errors.KanjouLoadError, '| instanceof Error:', e instanceof Error, '| filePath:', e.filePath)
  }
  ```
- **Actual output:**
  ```
  ENOTDIR -> Error: ENOTDIR: not a directory, scandir '/tmp/opencode/generator/fx-badfs/locales.ts'
    instanceof KanjouLoadError: false | instanceof Error: true | filePath: undefined
  ```
  (the same happens with `EACCES` on an unreadable `localesDir`)
- **Possible fix:** Keep the `ENOENT` fast path, but wrap all other `readdir`/`stat`/`readFile` failures from `readLocaleFiles`/`readLocaleNamespaces` in `KanjouLoadError` with `filePath: localesDir` and `{ cause: err }`.

---

### BUG-generator-14: `compile()` never removes compiled modules for locales/namespaces that were deleted or renamed
- **Severity:** low
- **Location:** `packages/generator/src/generator.ts:119-153` (`compile()` only maps over discovered files), `packages/generator/src/generator.ts:314-323` (`emitCompiled` writes, never prunes)
- **Repro:** [`repro/low-generator-1.mjs`](../repro/low-generator-1.mjs) — case `BUG-generator-14`.
- **What's wrong:** `compile.outDir` is owned by the generator, but `compile()` only writes files for the currently discovered locales/namespaces and never deletes anything under the output directory. Deleting `locales/fr.ts` (or converting `locales/en/common.ts` into a flat key) leaves `generated/fr.js` / `generated/en/common.js` in place. Those modules still import and still export the old messages, while `emitDts()` (same `Generator`, same config) has already dropped the locale from `Register['locale']` and the namespace from `Register['namespace']`/`localeNamespaces`. Types and files therefore disagree: the package's declared set of locales no longer contains `fr`, but `./generated/fr.js` is still importable and will be bundled by any code that imports it. There is no `kanjou compile --clean` and the docs never tell users to delete the output directory, so a project that renames a locale accumulates dead modules indefinitely (a stale module is also the only trace of the removed locale).
- **Why it's a bug:** The generator emits a *directory* of artifacts derived from a source directory; when the source set shrinks, the derived set must shrink too, or the "compiled from `localesDir`" invariant is broken. `emitDts()` shows the intended behaviour (it is regenerated, so removed locales disappear from types) and `compile()` is the inconsistent half. `tsc` behaves similarly, but `tsc` output is per-source-file and never imported by path from user code, while these modules are consumed by `import ... from './generated/<locale>.js'` exactly as documented in the root README; the stale module is silently served. Marked low because a user can delete `generated/` manually and no wrong messages are produced for locales that still exist.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-14.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx14b'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales/en'), { recursive: true })
  fs.writeFileSync(path.join(root, 'locales/en.ts'), 'export default { hi: "Hi" }\n')
  fs.writeFileSync(path.join(root, 'locales/en/common.ts'), 'export default { save: "Save" }\n')
  fs.writeFileSync(path.join(root, 'locales/fr.ts'), 'export default { hi: "Salut" }\n')
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: { outDir: './generated' } }))

  const cfg = getConfig({}, root)
  await new Generator(cfg).compile()
  await new Generator(cfg).emitDts()
  const list = () => {
    const out: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else out.push(path.relative(path.join(root, 'generated'), p))
      }
    }
    walk(path.join(root, 'generated'))
    return out.sort()
  }
  console.log('build 1 files:', JSON.stringify(list()))

  fs.rmSync(path.join(root, 'locales/fr.ts'))
  fs.rmSync(path.join(root, 'locales/en/common.ts'))
  await new Generator(cfg).compile()
  await new Generator(cfg).emitDts()
  console.log('build 2 files:', JSON.stringify(list()))
  const dts = fs.readFileSync(path.join(root, 'generated/locales.kanjou.d.ts'), 'utf8')
  console.log('dts now     :', dts.match(/locale: .*/)?.[0], '|', dts.match(/namespace: .*/)?.[0] ?? 'namespace: (omitted)')
  const stale = await import(path.join(root, 'generated/fr.js') + '?stale')
  console.log('stale fr.js :', JSON.stringify(stale.default))
  ```
- **Actual output:**
  ```
  build 1 files: ["en.js","en/common.js","fr.js","locales.kanjou.d.ts"]
  build 2 files: ["en.js","en/common.js","fr.js","locales.kanjou.d.ts"]
  dts now     : locale: "en"; | namespace: (omitted)
  stale fr.js : {"hi":"Salut"}
  ```
  (after `fr.ts` and `en/common.ts` were deleted, their compiled modules are still there and still export the removed messages, while the d.ts no longer mentions `fr` or any namespace.)
- **Possible fix:** Before/after writing, remove stale files under `compile.outDir` that no longer correspond to a discovered locale/namespace (e.g. collect the intended output paths and unlink any `*.js` under `outDir` that is not in the set — carefully excluding anything outside the output dir), or add a `clean`/`--clean` option to the CLI and document it. At minimum, do not leave a stale module behind silently after `emitDts()` has already dropped the locale.
