# Medium — generator

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/medium-generator.mjs`](../repro/medium-generator.mjs).

---

### BUG-generator-1: Symlinked locale files and symlinked locale/namespace directories are silently ignored
- **Severity:** medium
- **Location:** `packages/generator/src/loader.ts:122-159` (`readLocaleFiles`, `readLocaleNamespaces`), also `packages/generator/src/loader.ts:166-191`
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-1`.
- **What's wrong:** Both scanners use `fs.readdir(..., { withFileTypes: true })` and then keep only `entry.isFile()` (locale files) / `entry.isDirectory()` (namespace dirs). For a `Dirent`, a symlink has `isSymbolicLink() === true` and `isFile()/isDirectory() === false`, so a locale file that is a symlink (e.g. `locales/en.ts -> ../shared/en.ts`, common in monorepos/design-token setups) and a namespace directory that is a symlink (`locales/de -> ../shared-ns`) are dropped without any warning or error. The plugin explicitly supports a symlinked `localesDir` (there is a test for it), so symlinked *entries* being ignored is inconsistent. Consequence: `compile()` emits nothing for them, `readAllLocales()` omits the locale, and if the base locale itself is a symlink `emitDts()` returns `[]` so `kanjou generate` fails with `Base locale "en" not found` even though the file exists and is readable.
- **Why it's a bug:** A symlink to a regular file/dir is indistinguishable from the target for a reader; the loader silently produces a different set of locales than what is on disk. All other project tools (tsc, Vite watcher via `realpath`) follow these links.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-symlink.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-symlink'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true })
  fs.mkdirSync(path.join(root, 'shared-ns'), { recursive: true })

  fs.writeFileSync(path.join(root, 'shared/en.ts'), 'export default { hi: "Hi" }')
  fs.writeFileSync(path.join(root, 'shared-ns/common.ts'), 'export default { save: "Save" }')
  fs.writeFileSync(path.join(root, 'locales/fr.ts'), 'export default { hi: "Salut" }')

  fs.symlinkSync(path.join(root, 'shared/en.ts'), path.join(root, 'locales/en.ts'))
  fs.symlinkSync(path.join(root, 'shared-ns'), path.join(root, 'locales/de'))

  const config = getConfig({ localesDir: path.join(root, 'locales') }, root)
  const { locales, localeFiles, localeNamespaces } = await loader.readAllLocales(config.localesDir)
  console.log('locales            =', JSON.stringify(locales))
  console.log('localeFiles        =', JSON.stringify(localeFiles.map((f: any) => f.name)))
  console.log('localeNamespaces   =', JSON.stringify(Object.keys(localeNamespaces)))

  const gen = new Generator(config)
  const results = await gen.compile()
  console.log('compiled outputs   =', JSON.stringify(results.map((r: any) => path.relative(root, r.outputFile))))
  console.log('emitted dts        =', JSON.stringify((await gen.emitDts()).map((p: string) => path.relative(root, p))))
  console.log('virtual:kanjou/en  =', JSON.stringify((await gen.virtual('en'))?.code ?? null))
  ```
- **Actual output:**
  ```
  locales            = ["fr"]
  localeFiles        = ["fr"]
  localeNamespaces   = []
  compiled outputs   = ["generated/fr.js"]
  emitted dts        = []
  virtual:kanjou/en  = null
  ```
  (`en.ts` and `de/` exist on disk in `locales/`; only the non-symlinked `fr.ts` is seen.)
- **Possible fix:** Also accept symlinks: use `entry.isSymbolicLink()` and `fs.stat`/`fs.realpath` to decide, e.g. `if (!(entry.isFile() || entry.isSymbolicLink())) continue` then `stat()` and check `isFile()`, similarly for directories. Keep the duplicate-name detection working for symlink names.

---

### BUG-generator-19: `.mjs` locale files and JSON/`.cjs`/`.mjs` modules imported by locale files are loaded through Node's permanent module caches, so edits are never seen in the same process
- **Severity:** medium
- **Location:** `packages/generator/src/loader.ts:38` (the process-wide `createJiti(import.meta.url, { moduleCache: false, tryNative: false })` singleton) with `packages/generator/src/loader.ts:77-96` (`load()` → `jiti.import(filePath, { default: true })`); `.mjs` is an accepted locale extension at `packages/generator/src/loader.ts:40`
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-19`.
- **What's wrong:** `moduleCache: false` only disables jiti's own cache for modules that jiti **transpiles and evaluates itself** (`.ts`, `.mts`, `.js` with ESM syntax). For modules that jiti hands to Node's native loaders, the flag has no effect:
  - `load()` on a **`.mjs` locale file** goes through native `import()`, so the evaluated module is cached in the ESM registry forever. Compiling again after editing `locales/fr.mjs` emits the *old* messages, and `virtual('fr')` returns the old code — even from a brand-new `Generator` instance, because the cache belongs to the process (the module-level jiti singleton). Only a new process sees the edit.
  - A **`.json` payload imported by a `.ts` locale** (a natural way to keep catalogs in JSON: `import data from '../data/en.json'; export default {...}`) is loaded with `nativeRequire`, i.e. Node's `require` cache. It is never re-read and not even invalidated when the file is deleted: the edit is silently ignored for the rest of the process. `.cjs`/`.mjs` *dependencies* behave the same way.
  - Consequence: `kanjou compile` in a long-lived process, a test runner, and — most importantly — the Vite dev server (the plugin's `load` calls `generator.virtual()`, which calls this same `load()`) keep serving/build the messages from the first import. `emitDts()` reads through the same loader, so the generated `.d.ts` is equally stale.
- **Why it's a bug:** The loader was explicitly configured with `moduleCache: false`, i.e. re-reading is the intended contract, and the dev-server/watch integration is built on the assumption that a second `virtual()` after a file change returns the new content (the plugin even invalidates its Vite modules on `watchChange`). One supported extension (`.mjs` is in the exported `LOCALE_EXTENSIONS`) and the common "locale file imports its catalog JSON" pattern silently break that contract: the build succeeds, exits 0 and writes/returns stale translation text, with no warning.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-19.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const { kanjouPluginFactory }: any = await jiti.import('/home/user/architect/kanjou/packages/plugin/src/index.ts')

  const root = '/tmp/opencode/generator/fx-19'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.mkdirSync(path.join(root, 'data'), { recursive: true })
  const mjs = path.join(root, 'locales/fr.mjs')
  const ts = path.join(root, 'locales/en.ts')
  const json = path.join(root, 'data/en.json')
  fs.writeFileSync(json, JSON.stringify({ hi: 'Hello (json v1)' }))
  fs.writeFileSync(mjs, 'export default { hi: "Bonjour v1" }\n')
  fs.writeFileSync(ts, 'import data from "../data/en.json"\nexport default { hi: data.hi }\n')
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))

  const cfg = getConfig({}, root)
  const gen = new Generator(cfg)
  const out = (l: string) => fs.readFileSync(path.join(root, 'generated', `${l}.js`), 'utf8').trim()

  await gen.compile()
  console.log('[1] fr.mjs ->', out('fr'), '| en.ts (json dep) ->', out('en'))

  fs.writeFileSync(mjs, 'export default { hi: "Bonjour v2" }\n')
  fs.writeFileSync(json, JSON.stringify({ hi: 'Hello (json v2)' }))
  await gen.compile()
  console.log('[2] after edit, same instance : fr.mjs ->', out('fr'), '| en.ts ->', out('en'))
  await new Generator(getConfig({}, root)).compile()
  console.log('[3] after edit, new instance  : fr.mjs ->', out('fr'), '| en.ts ->', out('en'))
  console.log('[4] virtual("fr")             :', JSON.stringify((await gen.virtual('fr'))?.code))
  console.log('[5] disk fr.mjs               :', JSON.stringify(fs.readFileSync(mjs, 'utf8').trim()))

  // the same stale module is what a Vite dev server keeps serving after an edit
  const plugin: any = kanjouPluginFactory({})
  plugin.vite.configResolved({ root })
  const ctx: any = { addWatchFile() {}, error(m: string) { throw new Error(m) } }
  console.log('[6] plugin load #1 :', await plugin.load.call(ctx, '\0virtual:kanjou/fr'))
  fs.writeFileSync(mjs, 'export default { hi: "Bonjour v3 (edited again)" }\n')
  console.log('[7] plugin load #2 :', await plugin.load.call(ctx, '\0virtual:kanjou/fr'))
  ```
- **Actual output:**
  ```
  [1] fr.mjs -> export default {hi:"Bonjour v1"} | en.ts (json dep) -> export default {hi:"Hello (json v1)"}
  [2] after edit, same instance : fr.mjs -> export default {hi:"Bonjour v1"} | en.ts -> export default {hi:"Hello (json v1)"}
  [3] after edit, new instance  : fr.mjs -> export default {hi:"Bonjour v1"} | en.ts -> export default {hi:"Hello (json v1)"}
  [4] virtual("fr")             : "export default {hi:\"Bonjour v1\"}"
  [5] disk fr.mjs               : "export default { hi: \"Bonjour v2\" }"
  [6] plugin load #1 : export default {hi:"Bonjour v1"}
  [7] plugin load #2 : export default {hi:"Bonjour v1"}
  ```
  (the file on disk says `Bonjour v2`/`Hello (json v2)`, every generation in the process still produces v1;
  the plugin's dev-server `load` keeps returning v1 after a third edit. The matrix of extensions was checked
  separately: `.ts`, `.js`, `.mts` locale files are fresh; `.mjs` locale files are stale, and `.json`,
  `.cjs` and `.mjs` dependencies of any locale file are stale, even after the dependency is deleted. Same
  output with `packages/generator/dist/index.mjs`, so the published build is affected too.)
- **Possible fix:** Do not let non-transpiled modules hit Node's caches. Either force every locale file through jiti's eval path (read the source and `jiti.evalModule(source, { filename })`, which is what `moduleCache: false` already does for `.ts`), or bust the caches explicitly per load: `fs.readFile` + a fresh evaluation for `.mjs`, `delete nativeRequire.cache[resolved]` before importing `.cjs`/`.json` (for JSON, read + `JSON.parse` directly), keyed by `realpath`. Add a regression test that edits a `.mjs` locale and a JSON import between two `compile()`/`virtual()` calls on one instance.

---

### BUG-generator-26: Locale names are used verbatim as i18n identifiers — never validated or normalized — so `pt_BR`/`sr@latin`/non-ASCII filenames become type-blessed `Locale` values that every `Intl`-backed message rejects at runtime
- **Severity:** medium
- **Location:** `packages/generator/src/loader.ts:122-133` (locale names come from `path.parse(entry.name).name`, no validation), `packages/generator/src/loader.ts:166-191` (namespace directory names, same), `packages/generator/src/config.ts:45-57` (`baseLocale: z.string()`), consumed by `packages/generator/src/generator.ts:391-397` (emits `Register['locale']`/`flatLocales` from those names)
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-26`.
- **What's wrong:** The whole package defines "a locale" as "the basename of a file (or the name of a directory) inside `localesDir`" — the docs and the `Locale` type make that the only supported way to declare locales (`skills/kanjou/references/compilation-and-setup.md:33-34`: `en.ts`, `es.ts`; `Register['locale']` is generated from those names). No BCP-47 check, no `Intl.getCanonicalLocales` canonicalization, no `_`→`-` mapping, no ASCII/whitespace/dot restriction is applied anywhere, and the `Locale`/`FlatLocale`/`Namespace` unions in `locales.kanjou.d.ts` then *assert* that those strings are valid locale identifiers for `createTranslate({ locale })`/`<TranslateProvider locale>`. But the runtime feeds that string straight into the `Intl` constructors (`packages/core/src/translate.ts:62,81-96` → `getIntlFormatter` → `new Intl.NumberFormat(locale, …)`), and `Intl` only accepts BCP-47 tags. Common, perfectly reasonable filename conventions therefore produce a type-checked build that throws on the first formatted message: `pt_BR.ts`/`en_US.ts` (gettext, Java/ICU, Laravel, i18next), `sr@latin.ts` (gettext script variants), `en.UTF-8.ts`, ` en.ts`, `en US.ts`, `en..ts` (name `en.`), and any human-readable filename such as `日本語.ts`/`עברית.ts`/`🗣️.ts` become `Locale` members that `Intl` rejects with `RangeError: Invalid language tag: …`, surfaced as `KanjouFormatError`. `pt_BR` is the worst case because it is the single most common non-BCP-47 convention and `Intl` *does* accept `pt-BR`, so a one-character fix would make it work. (BCP-47 tags that ICU itself refuses — private-use `x-private`, grandfathered `i-klingon` — fail the same way; see the table in the repro.) Note `EN-us`/`en-US` both work in `Intl` but are emitted as two *distinct* locale members, and the generator never canonicalizes, so exact-string matching in `Register`/`localeNamespaces` and the closest-to-BCP-47 name can disagree. This is separate from BUG-generator-22 (empty-string *paths*) and from the `BUGS-core.md:206` Unconfirmed note: core only sees a string it was handed; the generator is the component that manufactures that string from a filename and publishes it as the valid `Locale` type.
- **Why it's a bug:** The generated declaration file is the user-facing contract for locale identifiers, and it says `'pt_BR'` is valid. Following the documented layout (`<localesDir>/<locale>.ts` + `baseLocale`) is exactly what produces the broken value, and nothing warns at build time — `kanjou compile`/`kanjou generate` exit 0 and the failure appears only at render time for every message that touches `Intl` (number, plural, date, currency, list, relative, duration, display), i.e. most real catalogs. A build tool that derives an identifier from a filename owns the job of checking that the identifier is usable by the runtime it generates code for (and of normalizing `_`→`-`, which the CLDR/ICU ecosystem treats as equivalent).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-26.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const GEN = '/home/user/architect/kanjou/packages/generator/src'
  const { Generator }: any = await jiti.import(`${GEN}/generator.ts`)
  const { getConfig }: any = await jiti.import(`${GEN}/config.ts`)
  const { readAllLocales }: any = await jiti.import(`${GEN}/loader.ts`)
  const { createTranslate }: any = await import('/home/user/architect/kanjou/packages/core/src/index.ts')

  const root = '/tmp/opencode/generator/repro-26'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  const MSG = '.input {$n :number}\n.match $n\none {{one apple}}\n* {{# apples}}'
  for (const name of ['en', 'pt_BR', 'sr@latin', '日本語']) {
    fs.writeFileSync(path.join(root, 'locales', `${name}.ts`), `export default { apples: ${JSON.stringify(MSG)} }\n`)
  }
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'en', localesDir: './locales', dts: { outDir: './generated' }, prettier: false }))

  console.log('discovered locales =', JSON.stringify((await readAllLocales(path.join(root, 'locales'))).locales))
  const gen = new Generator(getConfig({}, root))
  console.log('compiled modules   =', JSON.stringify((await gen.compile()).map((r: any) => path.basename(r.outputFile))))
  const dts = fs.readFileSync((await gen.emitDts())[0], 'utf8')
  console.log('Register locale    =', (dts.match(/locale: .*/) ?? [''])[0].trim())

  for (const name of ['en', 'pt_BR', 'sr@latin', '日本語']) {
    const emitted = fs.readFileSync(path.join(root, 'generated', `${name}.js`), 'utf8')
      .replaceAll("'@kanjou/core'", JSON.stringify('/home/user/architect/kanjou/packages/core/src/index.ts'))
    const file = path.join(root, `m-${Buffer.from(name).toString('hex')}.mjs`)
    fs.writeFileSync(file, emitted)
    const mod = await import(file + '?1')
    const t = createTranslate({ locale: name as any, messages: mod.default })
    try { console.log(`render with locale ${JSON.stringify(name).padEnd(12)} ->`, JSON.stringify(t('apples', { n: 1 }))) }
    catch (e: any) { console.log(`render with locale ${JSON.stringify(name).padEnd(12)} -> THREW ${e.constructor.name}: ${e.cause?.constructor?.name}: ${e.cause?.message}`) }
  }
  console.log('Intl.getCanonicalLocales("pt_BR") ->', (() => { try { return JSON.stringify(Intl.getCanonicalLocales('pt_BR')) } catch (e: any) { return `THREW ${e.constructor.name}: ${e.message}` } })())
  ```
- **Actual output:**
  ```
  discovered locales = ["en","pt_BR","sr@latin","日本語"]
  compiled modules   = ["en.js","pt_BR.js","sr@latin.js","日本語.js"]
  Register locale    = locale: "en" | "pt_BR" | "sr@latin" | "日本語";
  render with locale "en"         -> "one apple"
  render with locale "pt_BR"      -> THREW KanjouFormatError: RangeError: Invalid language tag: pt_BR
  render with locale "sr@latin"   -> THREW KanjouFormatError: RangeError: Invalid language tag: sr@latin
  render with locale "日本語"        -> THREW KanjouFormatError: RangeError: Invalid language tag: 日本語
  Intl.getCanonicalLocales("pt_BR") -> THREW RangeError: Invalid language tag: pt_BR
  ```
  The per-name matrix from `/tmp/opencode/generator/r6-names.ts` (each name compiled and rendered through the emitted module) is:
  ```
  "en"        render="many items"     "en-US"              render="many items"
  "en_US"     THREW Invalid language tag: en_US
  "EN-us"     render="many items"     "ast"                render="many items"
  "zh-Hant-TW" render="many items"    "de-DE-u-co-phonebk" render="many items"
  "x-private" THREW Invalid language tag: x-private
  "i-klingon" THREW Invalid language tag: i-klingon
  "sr@latin"  THREW Invalid language tag: sr@latin
  "en.UTF-8"  THREW Invalid language tag: en.UTF-8
  "en US"     THREW Invalid language tag: en US
  "日本語"      THREW Invalid language tag: 日本語
  "עברית"     THREW Invalid language tag: עברית
  "🗣️"        THREW Invalid language tag: 🗣️
  "e\u0301" (NFD) THREW Invalid language tag: é     "é" (NFC) THREW Invalid language tag: é
  "__proto__" THREW    "constructor" THREW    " " (single space) THREW
  ```
  and every one of them was accepted by `readAllLocales`, compiled to `<name>.js` and inserted into `Register['locale']`/`flatLocales`.
- **Possible fix:** Validate/normalize at discovery time in `loader.ts` (`readLocaleFiles`/`readLocaleNamespaces` and `getConfig` for `baseLocale`): canonicalize with `Intl.getCanonicalLocales(name.replaceAll('_', '-'))` (or a small BCP-47 regex plus a strict subtag whitelist) and either throw a `KanjouLoadError` naming the offending file or emit the canonical tag in `Register`/virtual ids; reject whitespace-only names. Rejecting is safer than silently rewriting, but `_`→`-` is worth doing because it is unambiguous. Document the requirement in `compilation-and-setup.md`.

---

### BUG-generator-36: `emitDts()` formats the whole declaration file in one default-on Prettier pass, costing 2.8 GB peak RSS / 14–16 s at 100k keys and re-running on every call even when nothing changed
- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:448-455` (`return await prettier.format(code, prettierOptions)` for the entire generated source), reached from `packages/generator/src/generator.ts:155-176` (`emitDts`); default `prettier: true` at `packages/generator/src/config.ts:53-56`
- **Duplicates merged:** `BUG-plugin-28` (dts recomputed/reformatted before the change check — same `emitDts` path)
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-36`.
- **What's wrong:** The generated `locales.kanjou.d.ts` is built as one string and passed to `prettier.format()` in a single call, with no size limit, batching or memoisation. Prettier's TypeScript parse + doc IR for a 12 MB file needs ~2.8 GB of transient memory and ~14–16 s; the same dts without formatting takes ~0.9 s warm (3.3 s including the cold jiti transform of the 7.5 MB locale) and ~0.8 GB. The cost also recurs on every `emitDts()` call even when the emitted content is byte-identical: `dtsToString()` (and therefore `prettier.format`) runs *before* the `existing !== code` comparison at `generator.ts:172-174`, so the plugin's `buildStart` and the base-locale `watchChange`/`hotUpdate` paths reformat the entire file on every build (measured 14.2 s on the second, unchanged call at 100k keys, mtime unchanged). The formatted output is also 40% larger than the unformatted source (8.4 MB → 11.7 MB at 100k keys), which every downstream `tsc` parse then pays for.
- **Why it's a bug:** `prettier: true` is the default, so a project with a large base catalog (100k keys is ~8 MB of source, not exotic for a product catalog) cannot run `kanjou generate` or a Vite `buildStart` on a 2 GB CI runner — it OOMs while formatting a file that is machine-generated and immediately type-stripped. The peak is ~215× the size of the dts and cannot be bounded by the user except by disabling formatting globally. The "unchanged dts" fast path exists but only avoids the write, not the work, so a dev server pays the full multi-second/GB cost on every rebuild for zero output change. Expected behaviour: formatting should not multiply build memory by two orders of magnitude, and an unchanged dts should not be regenerated/formatted at all.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator-r8/bench-dts-one.ts  (args: number of keys, prettier true|false)
  // fixture: locales/en.ts with N messages `k<i>: "Message number <i> for {$user} with {$n :number} and {$d :date}"`
  // run: node --expose-gc --import /tmp/opencode/_harness/register.mjs bench-dts-one.ts 100000 true
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const n = Number(process.argv[2])
  const prettier = process.argv[3] === 'true'
  // ... write fx-dts-<n>-<prettier>/locales/en.ts with n messages, kanjou.config.json { localesDir: './locales', dts: { outDir: './generated' } }

  const peak = (): number => {
    const s = fs.readFileSync('/proc/self/status', 'utf8')
    const m = s.match(/VmHWM:\s+(\d+) kB/)
    return m ? Number(m[1]) / 1024 : NaN
  }
  const jiti = createJiti(import.meta.url, { fsCache: false, moduleCache: false })
  const { Generator }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/generator.ts',
  )
  const { getConfig }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/config.ts',
  )
  const cfg = getConfig({ localesDir: './locales', prettier, dts: { outDir: './generated' } }, root)
  const gen = new Generator(cfg)
  const base = peak()

  let t = process.hrtime.bigint()
  await gen.emitDts()
  const ms1 = Number(process.hrtime.bigint() - t) / 1e6
  const bytes = fs.statSync(path.join(root, 'generated/locales.kanjou.d.ts')).size

  t = process.hrtime.bigint()
  await gen.emitDts() // identical content -> write is skipped, formatting is not
  const ms2 = Number(process.hrtime.bigint() - t) / 1e6

  console.log(
    `n=${n} prettier=${prettier} emit1=${ms1.toFixed(0)}ms emit2=${ms2.toFixed(0)}ms dtsKB=${(bytes / 1024).toFixed(0)} peakMB=${peak().toFixed(0)} (base ${base.toFixed(0)})`,
  )
  ```
- **Actual output:**
  ```
  n=8000 prettier=false emit1=340ms emit2=50ms dtsKB=663 peakMB=229 (base 171)
  n=8000 prettier=true emit1=1342ms emit2=990ms dtsKB=929 peakMB=599 (base 172)
  n=32000 prettier=false emit1=1081ms emit2=219ms dtsKB=2677 peakMB=316 (base 186)
  n=32000 prettier=true emit1=5051ms emit2=3839ms dtsKB=3739 peakMB=1058 (base 185)
  n=100000 prettier=false emit1=3285ms emit2=896ms dtsKB=8388 peakMB=838 (base 223)
  n=100000 prettier=true emit1=16112ms emit2=14229ms dtsKB=11708 peakMB=3038 (base 223)
  ```
  (100k keys: +2.8 GB peak and 16.1 s with the default `prettier: true` vs +0.6 GB / 3.3 s with `prettier: false`; the second, content-identical call still spends 14.2 s formatting, and the formatted file is 3.3 MB/40% larger. Memory is transient — heap after GC is 85 MB — but peak RSS is what kills a build container.)
- **Possible fix:** Do not format machine-generated declaration output by default, or format only bounded chunks (e.g. one Prettier call per message block / per N keys) and concatenate; at minimum skip formatting when the generated source is unchanged (cache the unformatted source hash / the formatted result next to the output and compare before formatting), and/or emit already-pretty output directly from `dtsToString`. Consider `prettier: false` as the default for the dts (or document the memory cost for large catalogs) and add a size-based bypass.
