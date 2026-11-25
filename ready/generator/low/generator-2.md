# Low — generator (chunk 2)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs).

---

### BUG-generator-22: Empty-string path options are accepted and resolve to the project root, so the generator scans the whole source tree and writes artifacts into it
- **Severity:** low
- **Location:** `packages/generator/src/config.ts:45-57` (`localesDir: z.string().optional().default(…)`, `CompileOptionsSchema.outDir`, `DtsOptionsSchema.outDir` — no non-empty check), `packages/generator/src/config.ts:114-123` (`path.resolve(baseDir, parsed.localesDir)` / `.outDir`)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-22`.
- **What's wrong:** `localesDir`, `compile.outDir`, `dts.outDir` and `baseLocale` are plain `z.string()`s, so `""` is a valid value. `path.resolve(baseDir, "")` is exactly `baseDir`, so all three paths silently become the project root. With `localesDir: ""`, `readLocaleFiles()` discovers every top-level `.ts`/`.js`/`.mts`/`.mjs` file (`app.ts`, `vite.config.ts`, `eslint.config.js`, …) as a locale and every subdirectory (`src/`, `node_modules/`, …) as a namespace locale, then `compile()` writes `<locale>.js` into `compile.outDir` (also the root) — i.e. compiled modules are written next to the sources, and the next `emitDts()`/`compile()` sees those `.js` files as locale sources and fails with `Duplicate locale/namespace name "app"`. With `compile.outDir: ""`/`dts.outDir: ""` the artifacts (`<locale>.js`, `locales.kanjou.d.ts`) are written into the project root instead of a generated directory. A value like `localesDir: process.env.LOCALES_DIR ?? ""` therefore produces a poisoned tree instead of a config error.
- **Why it's a bug:** `""` is never a meaningful directory for these keys, and the schema is the only place that can reject it. Silently substituting the project root changes both the input set and the output location by accident, and can overwrite/emit modules inside `src/`. This is a different root cause from BUG-generator-5 (which is about a *valid* `compile.outDir` inside `localesDir`) — here the paths are equal because the string was empty and got resolved away.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-22.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const { readAllLocales }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')

  const root = '/tmp/opencode/generator/fx-22'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'app.ts'), "export default { title: 'My App' }\n")
  fs.writeFileSync(path.join(root, 'src/util.ts'), "export default { helper: 'H' }\n")
  fs.writeFileSync(path.join(root, 'kanjou.config.json'),
    JSON.stringify({ localesDir: '', compile: { outDir: '' }, dts: { outDir: '' }, prettier: false }))

  const cfg = getConfig({}, root)
  console.log('localesDir     =', JSON.stringify(cfg.localesDir))
  console.log('compile.outDir =', JSON.stringify(cfg.compile.outDir))
  console.log('dts.outDir     =', JSON.stringify((cfg.dts as any).outDir))

  const all = await readAllLocales(cfg.localesDir)
  console.log('discovered locales =', JSON.stringify(all.locales), '| namespace dirs =', JSON.stringify(Object.keys(all.localeNamespaces)))
  console.log('compile outputs    =', JSON.stringify((await new Generator(cfg).compile()).map((r: any) => path.relative(root, r.outputFile))))
  console.log('artifacts now in the source tree:', JSON.stringify(['app.js', 'src/util.js'].filter((f) => fs.existsSync(path.join(root, f)))))
  try {
    await new Generator(cfg).emitDts()
  } catch (e: any) {
    console.log('emitDts() after compile -> THREW', e.constructor.name + ':', e.message)
  }
  ```
- **Actual output:**
  ```
  localesDir     = "/tmp/opencode/generator/fx-22"
  compile.outDir = "/tmp/opencode/generator/fx-22"
  dts.outDir     = "/tmp/opencode/generator/fx-22"
  discovered locales = ["app","src"] | namespace dirs = ["src"]
  compile outputs    = ["app.js","src/util.js"]
  artifacts now in the source tree: ["app.js","src/util.js"]
  emitDts() after compile -> THREW KanjouLoadError: Duplicate locale/namespace name "app": conflicting files "/tmp/opencode/generator/fx-22/app.js" and "/tmp/opencode/generator/fx-22/app.ts"
  ```
  (a successful `compile()` has just written `app.js` into the project root and `src/util.js` next to the source it came from, and the following `emitDts()` can no longer read the tree.)
- **Possible fix:** Reject empty strings for `localesDir`, `compile.outDir`, `dts.outDir` (and `baseLocale`) in `ConfigSchema`, e.g. `z.string().min(1)` or `.refine((s) => s.trim() !== '')`. Optionally also reject a resolved `compile.outDir`/`dts.outDir` that equals or contains `localesDir` (extends BUG-generator-5's check).

---

### BUG-generator-23: `compile()` silently succeeds with zero output when `localesDir` does not exist, so a typo or an unexpanded `~` path passes CI
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:148-150` (`if (isEnoentError(err)) return []`) and `:187-189` (same for namespaces), used by `packages/generator/src/generator.ts:119-152` (`compile()`) and `:119` (`emitDts()` → `[]`)
- **Duplicates merged:** `BUG-cli-7` (missing `localesDir` treated as empty — same loader/CLI path)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-23`.
- **What's wrong:** `readLocaleFiles`/`readLocaleNamespaces` map `ENOENT` to "empty directory", so a misconfigured `localesDir` produces `locales: []` rather than an error. `Generator.compile()` then returns `[]`, the CLI prints no success lines and exits `0`, and no output directory is created. This is indistinguishable from a project that intentionally has no locales yet, and it applies to a plain typo (`./nope`) and to a path the user reasonably expects to be expanded (`~/locales`, which is resolved as `<rootDir>/~/locales`, not `$HOME/locales`). `emitDts()` also returns `[]`; only `kanjou generate` reports `Base locale "…" not found` (and only if `dts` is enabled), while `kanjou compile` is always green. The same silent-empty path is reachable with Windows separators on POSIX (`localesDir: 'locales\\'` is a literal directory named `locales\` and yields `[]`), so a config written for another OS looks like an empty project here.
- **Why it's a bug:** A build step whose only output is a directory of compiled modules should not exit successfully when it compiled nothing because its input directory is missing. `ENOENT`-as-empty is defensible for a directory that is *absent because it was never configured*, but the generator cannot distinguish that from an explicit `localesDir` pointing nowhere (the config always has a value, default or user-set), and the result is a silent no-op build that downstream tooling will happily consume.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-23.ts
  import { createJiti } from 'jiti'
  import { execFileSync } from 'node:child_process'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const { readAllLocales }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')

  const cli = '/home/user/architect/kanjou/packages/cli/dist/cli.mjs'
  const runCli = (cwd: string) => {
    try {
      const out = execFileSync('node', [cli, 'compile'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return { exit: 0, output: out.trim() }
    } catch (e: any) {
      return { exit: e.status, output: String(e.stderr ?? '').trim() }
    }
  }

  for (const [label, localesDir] of [
    ['typo/missing dir', './nope'],
    ['unexpanded tilde', '~/locales'],
  ] as const) {
    const root = `/tmp/opencode/generator/fx-23-${label.replaceAll(/[^a-z]/g, '')}`
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir, dts: false }))
    const cfg = getConfig({}, root)
    const all = await readAllLocales(cfg.localesDir)
    console.log(`[${label}] configured=${JSON.stringify(localesDir)} resolved=${JSON.stringify(cfg.localesDir)}`)
    console.log(`[${label}] discovered locales=${JSON.stringify(all.locales)} | compile() outputs=${JSON.stringify(await new Generator(cfg).compile())}`)
    console.log(`[${label}] CLI: ${JSON.stringify(runCli(root))}`)
  }
  ```
- **Actual output:**
  ```
  [typo/missing dir] configured="./nope" resolved="/tmp/opencode/generator/fx-23-typomissingdir/nope"
  [typo/missing dir] discovered locales=[] | compile() outputs=[]
  [typo/missing dir] CLI: {"exit":0,"output":""}
  [unexpanded tilde] configured="~/locales" resolved="/tmp/opencode/generator/fx-23-unexpandedtilde/~/locales"
  [unexpanded tilde] discovered locales=[] | compile() outputs=[]
  [unexpanded tilde] CLI: {"exit":0,"output":""}
  ```
- **Possible fix:** Only treat `ENOENT` as empty when `localesDir` was not configured (and is the built-in default), or when it is an empty directory; if a user-configured path does not exist, throw a `KanjouLoadError` (or have `compile()`/the CLI fail with a clear message) and mention `~` is not expanded (or expand `os.homedir()` explicitly in `getConfig`). At minimum, `kanjou compile` should warn when it discovered zero locales.

---

### BUG-generator-24: Invalid inline/plugin options are reported as `Invalid kanjou.config.json` and `configPath` points at a file that may not exist (or is valid)
- **Severity:** low
- **Location:** `packages/generator/src/config.ts:109-137` (the single `try`/`catch` around `ConfigSchema.parse`, which always builds `Invalid ${CONFIG_FILENAME}: …` with `configPath` and never records whether the failure came from the file or from `inlineConfig`)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-24`.
- **What's wrong:** `getConfig(inlineConfig, rootDir)` merges the JSON file with the inline object, validates the merged result, and wraps every `ZodError` (or any other thrown value) as `Invalid kanjou.config.json: <issue>` with `configPath = <rootDir>/kanjou.config.json` — even when there is no config file at all and the invalid value was passed programmatically. This is exactly the path the Vite/plugin options take (`kanjouPluginFactory` calls `getConfig(options, rootDir)`), so a typo in plugin options tells the user to fix a JSON file that either does not exist or is perfectly valid, and `error.configPath` points there too. The same happens for a valid file plus an invalid inline override, which is the normal plugin case (`kanjou.config.json` is valid, one option in `vite.config.ts` is wrong).
- **Why it's a bug:** The error is the only diagnostic a plugin user gets, and it names the wrong source. It also makes `KanjouConfigError.configPath` unreliable: consumers cannot tell whether the file was read, whether it was invalid, or whether the invalid key came from the in-code options. The message additionally says "Invalid kanjou.config.json" when the file may not even exist, which is misleading rather than merely terse.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-24.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-24'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  const configFile = path.join(root, 'kanjou.config.json')

  const report = (label: string, inline: any) => {
    try {
      getConfig(inline, root)
      console.log(label, '-> accepted (unexpected)')
    } catch (e: any) {
      console.log(label)
      console.log('  message     =', JSON.stringify(e.message))
      console.log('  configPath  =', JSON.stringify(e.configPath))
      console.log('  file exists =', fs.existsSync(e.configPath), '| file valid JSON =', (() => {
        try { JSON.parse(fs.readFileSync(e.configPath, 'utf8')); return true } catch { return false }
      })())
    }
  }

  console.log('--- no kanjou.config.json on disk ---')
  report('getConfig({ baseLocale: 42 }, root)', { baseLocale: 42 })

  console.log('--- a valid kanjou.config.json on disk ---')
  fs.writeFileSync(configFile, JSON.stringify({ baseLocale: 'en', localesDir: './locales' }))
  report('getConfig({ dts: { module: "@kanjou/nope" } }, root)', { dts: { module: '@kanjou/nope' } })
  ```
- **Actual output:**
  ```
  --- no kanjou.config.json on disk ---
  getConfig({ baseLocale: 42 }, root)
    message     = "Invalid kanjou.config.json: baseLocale: Expected string, received number"
    configPath  = "/tmp/opencode/generator/fx-24/kanjou.config.json"
    file exists = false | file valid JSON = false
  --- a valid kanjou.config.json on disk ---
  getConfig({ dts: { module: "@kanjou/nope" } }, root)
    message     = "Invalid kanjou.config.json: dts: Invalid input"
    configPath  = "/tmp/opencode/generator/fx-24/kanjou.config.json"
    file exists = true | file valid JSON = true
  ```
- **Possible fix:** Validate/attribute the two sources separately (validate the file object, then the inline object) and word the error accordingly ("Invalid options passed to kanjou" with the offending key), and only set `configPath` when the config file was actually read (or include both: `configPath` plus the source `"config file" | "inline options"`). When the file is valid but an inline key fails, the message should name the inline option, not the file.

---

### BUG-generator-29: `Register['namespace']` is derived only from the base locale, so it contradicts the emitted `localeNamespaces` map
- **Severity:** low
- **Location:** `packages/generator/src/generator.ts:261-262` (`namespaces = baseNamespaces.map(...)`), emitted at `packages/generator/src/generator.ts:399-401`
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-29`.
- **What's wrong:** `loadBaseLocaleData()` computes `namespaces` from `localeNamespaces[baseLocale]` only, while it computes `localeNamespaces` from every locale (`:287-292`). The generated d.ts therefore says `namespace: "common"` but `localeNamespaces: { "en": "common"; "uk": "auth" | "common" }` for a project where `locales/uk/auth.ts` exists and the base locale has no `auth` namespace. The public `Namespace` alias (used by the documented `Record<Locale, Record<Namespace, …>>` shape of `virtual:kanjou/namespaces`, `skills/kanjou/references/compilation-and-setup.md:53`) excludes `"auth"` even though `LocaleNamespaces['uk']` includes it, `virtual('uk/auth')` serves it, and the runtime namespace map contains it. This is not just narrowing: the two generated types disagree with each other.
- **Why it's a bug:** Both unions are emitted from the same `emitDts()` call and describe the same directory tree, so one of them is wrong. If the base locale is meant to define the canonical namespace set, the extra namespace should be diagnosed (it is not — the build succeeds); if it is not, `namespace` must be the union across all locales.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/r7-nsonly
  // locales/en/common.ts: export default { save: 'Save', title: 'Title' }
  // locales/uk/common.ts: export default { save: 'Зберегти', extra: 'Extra' }
  // locales/uk/auth.ts:   export default { extra: 'Extra' }        <- no en/auth.ts
  // getConfig({}, root).dts = { outDir: './generated', module: '@kanjou/core' }; emitDts()
  // src/app.ts:
  import type { Namespace, LocaleNamespaces } from '@kanjou/core'
  const ns: Namespace = 'auth'
  const uk: LocaleNamespaces['uk'] = 'auth'
  ```
- **Actual output:**
  ```
  generated:
            namespace: "common";
            localeNamespaces: { "en": "common"; "uk": "auth" | "common" };

  --- tsc (bundler and node16, both identical) ---
  src/app.ts(2,7): error TS2322: Type '"auth"' is not assignable to type '"common"'.
  exit=1
  (the same file's `LocaleNamespaces['uk'] = 'auth'` line compiles)
  ```
- **Possible fix:** Build `namespaces` from the union of `Object.values(localeNamespaces).flat().map(f => f.name)` (deduplicated and sorted) instead of `baseNamespaces`, or diagnose a non-base namespace that has no base counterpart (with a build error) before emitting either type so the two shapes cannot diverge.
