# Low — generator (chunk 2)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs).

---

### BUG-generator-15: Emitted text containing an unpaired surrogate is silently corrupted to U+FFFD (template-literal path), while the same text in the fast path survives
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:4` + `211-213` (`TEMPLATE_ESCAPE_RE`/`escapeTemplateChunk` do not escape lone surrogates), consumed by `packages/generator/src/generator.ts:309-323` (`fs.writeFile(..., 'utf-8')`)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-15`.
- **What's wrong:** `compileMessage()` returns a plain `JSON.stringify(...)` literal when a message is a single text part, and `JSON.stringify` escapes unpaired UTF-16 surrogates (`\ud800`), so that path round-trips. For any message that goes through the template-literal path (`compileSimpleMessage` or `compilePatternToString`, i.e. any message with an expression, declaration, select, or markup), text chunks are only escaped for `` ` ``, `\`, CR, LF and `${`. An unpaired surrogate is left raw in the generated source, and `fs.writeFile(..., 'utf-8')` replaces it with U+FFFD when encoding, so the compiled module renders `�` where the source message contained the original code unit. The same happens to `Generator.virtual()` output when a bundler writes it to disk. This is an inconsistency *inside* the same emitter: identical text survives in one message and is destroyed in another depending only on whether the message has an expression.
- **Why it's a bug:** `compileMessages()` is a source-to-source transform; it must be lossless for every JS string the loader can hand it (the loader only requires the values to be `string`s). A message authored with a `'\uD800'` escape (or produced by a translation pipeline that splits surrogate pairs) silently changes its rendered output in the AOT path with no warning. Lone surrogates also matter for byte-size/round-trip tooling even when a human never types one.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-15.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { createTranslate }: any = await import('/home/user/architect/kanjou/packages/core/src/index.ts')

  const single = 'A\uD800B' // no expressions: JSON.stringify fast path
  const templated = 'A\uD800B {$x} C\uDC00D' // template-literal path
  const code = compileMessages({ single, templated }, 'sur.ts')

  console.log('emitted source has raw U+D800/U+DC00:', code.includes('\uD800'), code.includes('\uDC00'))
  fs.mkdirSync('/tmp/opencode/generator/out', { recursive: true })
  const file = '/tmp/opencode/generator/out/surrogates.mjs'
  fs.writeFileSync(file, code.replaceAll("'@kanjou/core'", "'/home/user/architect/kanjou/packages/core/src/index.ts'"))
  const mod = await import(file + '?1')
  const t = createTranslate({ locale: 'en', messages: mod.default })
  const expected = templated.replace('{$x}', 'X')
  console.log('single in/out   :', JSON.stringify(single), JSON.stringify(t('single', {})))
  console.log('templated in    :', JSON.stringify(expected))
  console.log('templated out   :', JSON.stringify(t('templated', { x: 'X' })))
  console.log('templated equal :', t('templated', { x: 'X' }) === expected)
  ```
- **Actual output:**
  ```
  emitted source has raw U+D800/U+DC00: true true
  single in/out   : "A\ud800B" "A\ud800B"
  templated in    : "A\ud800B X C\udc00D"
  templated out   : "A�B X C�D"
  templated equal : false
  ```
- **Possible fix:** Escape lone surrogates (and ideally all non-printable/format code points) in `escapeTemplateChunk`, e.g. replace `/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g` with a `\uXXXX` escape, or run text chunks through `JSON.stringify(...).slice(1, -1)` and then re-apply the template-specific escapes (`` ` `` and `${`), which handles every escape the JSON encoder performs (surrogates, U+2028/2029, NUL, …).

---

### BUG-generator-16: Deep `.match` selector lists overflow the compiler stack and escape as a raw `RangeError` without file/message context
- **Severity:** low
- **Location:** `packages/generator/src/compiler.ts:1022-1125` (`compileVariants` recursion, one frame group per selector), called from `compileMessage` (`packages/generator/src/compiler.ts:1135-1217`); `packages/generator/src/generator.ts:66-71` runs `compileMessage` outside the `parseAndValidateMessage` try/catch
- **Duplicates merged:** `BUG-core-6` (recursive `.match` compiler stack overflow — same compiler code)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-16`.
- **What's wrong:** `parseAndValidateMessage()` wraps parse+validate errors in `KanjouMessageError` with `filePath`/`messageKey`, but the very next step in `compileMessages()` — `compileMessage(ast, ...)` — is not wrapped. `compileVariants()` consumes selectors recursively and needs several stack frames per selector level (through `compileGroup` → `compileVariants` → `compilePattern`), so a message with roughly 1200+ `.match` selectors throws `RangeError: Maximum call stack size exceeded` out of `compileMessages()` (and therefore out of `Generator.compile()`/`virtual()`). The raw error has no `filePath`, no `messageKey` and is not a `KanjouError`, so a programmatic caller that follows the package's documented error hierarchy cannot attribute the failure to a locale/message, and the CLI prints a bare stack overflow. The input is valid: `parseMessage()` + `validate()` accept the 1500-selector message used below (it is only 50 KB of source). Any *other* exception thrown by the compiler (a future codegen bug, an unexpected AST shape) would escape the same way, so the defect is the missing wrapper as much as the recursion depth.
- **Why it's a bug:** Every other compile-time failure the user can trigger (invalid syntax, bad option, duplicate variant, unreadable file) is reported as a `KanjouMessageError`/`KanjouLoadError` naming the file and message key; this one is not, which breaks the package's public error contract for a class of valid inputs. Marked low because the trigger is a pathological (but legal) message and the process does fail rather than emit wrong code.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-16.ts
  import { createJiti } from 'jiti'
  import { parseMessage, validate } from 'messageformat'

  const jiti = createJiti(import.meta.url)
  const { compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')

  const n = 1500
  const decls = Array.from({ length: n }, (_, i) => `.input {$v${i} :number}`)
  const sels = Array.from({ length: n }, (_, i) => `$v${i}`)
  const allStar = sels.map(() => '*').join(' ')
  const oneStar = sels.map((_, i) => (i === 0 ? 'one' : '*')).join(' ')
  const src = `${decls.join('\n')}\n.match ${sels.join(' ')}\n${allStar} {{any}}\n${oneStar} {{one}}`

  const ast = parseMessage(src)
  validate(ast)
  console.log('parse+validate OK: selectors =', ast.type === 'select' ? ast.selectors.length : -1, '| source bytes =', src.length)

  try {
    compileMessages({ m: src }, 'deep.ts')
    console.log('compiled (unexpected)')
  } catch (e: any) {
    console.log('compileMessages THREW:', e.constructor.name + ':', e.message)
    console.log('  KanjouMessageError:', e.constructor.name === 'KanjouMessageError')
    console.log('  filePath:', e.filePath, '| messageKey:', e.messageKey)
  }
  ```
- **Actual output:**
  ```
  parse+validate OK: selectors = 1500 | source bytes = 50304
  compileMessages THREW: RangeError: Maximum call stack size exceeded
    KanjouMessageError: false
    filePath: undefined | messageKey: undefined
  ```
  (threshold measured on this Node 26 build: 1000 selectors compile in ~10 ms, 1500 overflow; `Generator.compile()` propagates the same raw error.)
- **Possible fix:** Wrap the `compileMessage(ast, …)` call in the same `try/catch` used for parse/validate (or create a `KanjouMessageError` with `{ cause }` for any non-`KanjouError` thrown by the compiler), so every failure is attributable. Optionally convert the selector recursion in `compileVariants` to an iterative worklist, or impose a documented limit on `.match` selectors, to avoid the stack overflow entirely.

---

### BUG-generator-20: Output files are written with `fs.writeFile` (truncate-then-write), so an interrupted write replaces the last good artifact with a truncated, unparsable module
- **Severity:** low
- **Location:** `packages/generator/src/generator.ts:309-312` (`writeFile` → `fs.writeFile`), used by `emitCompiled` at `packages/generator/src/generator.ts:314-323` and by `emitDts` at `packages/generator/src/generator.ts:170-176`
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-20`.
- **What's wrong:** Every generated artifact is written in place with `fs.writeFile`, which opens the destination with `O_TRUNC` and then writes. If the write does not complete — process killed (CI timeout, `SIGKILL`, container preemption), disk/quota full (`ENOSPC`/`EFBIG`), I/O error — the previous, valid file has already been truncated and is replaced by a byte prefix of the new one. The emitted `.js` module is then syntactically invalid (`Unexpected end of input` on import), and the same helper is used for `locales.kanjou.d.ts`, so a truncated declaration file can take `tsc` down with it. There is no `.tmp` + `rename`, no staging, and no cleanup of the partial file; the failed write also surfaces as a raw Node error (`ENOTDIR`/`EACCES`/`EFBIG`) with no `filePath` and no kanjou error class.
- **Why it's a bug:** `compile.outDir`/`dts.outDir` are owned by the generator and the artifacts are consumed by bundlers and `tsc`; a build tool must not destroy the previous good output on a failed write. This is distinct from BUG-generator-13 (a *successful* write for some locales after another locale failed to parse) and BUG-generator-14 (stale files for removed locales): here a single write is torn and the last known-good artifact is lost unconditionally. The package already shows it cares about this class of problem (`emitDts()` compares content before writing), so the non-atomic write is an oversight.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-20.ts  (one locale with 600 interpolated messages -> ~65 KB module)
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-20'
  const phase = process.argv[2]
  if (phase === 'setup') {
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
    const msgs = Array.from(
      { length: 600 },
      (_, i) => `m${i}: "Message number ${i} with {$x} and {$y} and some trailing text"`,
    ).join(',\n')
    fs.writeFileSync(path.join(root, 'locales/en.ts'), `export default {\n${msgs}\n}\n`)
    fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
    process.exit(0)
  }

  const gen = new Generator(getConfig({}, root))
  const out = path.join(root, 'generated/en.js')
  const state = (tag: string) => {
    const text = fs.readFileSync(out, 'utf8')
    console.log(tag, 'bytes =', fs.statSync(out).size, '| ends with "}" =', text.trimEnd().endsWith('}'), '| tail =', JSON.stringify(text.slice(-55)))
  }

  if (phase === 'first') {
    await gen.compile()
    state('after successful build :')
  } else if (phase === 'rebuild') {
    try { await gen.compile(); console.log('rebuild completed (unexpected)') }
    catch (e: any) { console.log('rebuild THREW:', e.constructor.name + ':', e.message.split('\n')[0], '| code =', e.code) }
    state('after interrupted write:')
  } else if (phase === 'check') {
    state('on disk now          :')
    try { await import('file://' + out + '?t=' + Date.now()); console.log('import: ok') }
    catch (e: any) { console.log('import THREW:', e.constructor.name + ':', e.message.split('\n')[0]) }
  }
  ```
  Run with a file-size limit so the second write is interrupted by the OS halfway through (the same state a
  kill/`ENOSPC` produces):
  ```
  node --import /tmp/opencode/_harness/register.mjs repro-20.ts setup
  node --import /tmp/opencode/_harness/register.mjs repro-20.ts first
  bash -c 'ulimit -f 16; node --import /tmp/opencode/_harness/register.mjs repro-20.ts rebuild'
  node --import /tmp/opencode/_harness/register.mjs repro-20.ts check
  ```
- **Actual output:**
  ```
  after successful build : bytes = 65239 | ends with "}" = true | tail = "}\")} and ${_rv(r,v?.y,\"{$y}\")} and some trailing text`}"
  rebuild THREW: Error: EFBIG: file too large, write | code = EFBIG
  after interrupted write: bytes = 16384 | ends with "}" = false | tail = " with ${_rv(r,v?.x,\"{$x}\")} and ${_rv(r,v?.y,\"{$y}\")} a"
  on disk now          : bytes = 16384 | ends with "}" = false | tail = " with ${_rv(r,v?.x,\"{$x}\")} and ${_rv(r,v?.y,\"{$y}\")} a"
  import THREW: SyntaxError: Unexpected end of input
  ```
  (the previously valid 65 239-byte module is gone; the file is now a 16 384-byte prefix that cannot be
  imported, and the thrown error is a bare `Error` with `code: 'EFBIG'`, not a `KanjouError`.)
- **Possible fix:** Write each artifact to a sibling temporary file (same directory, e.g. `<name>.js.<pid>.tmp`), `fsync` if desired, then `fs.rename` over the destination — rename is atomic on the same filesystem, so readers see either the old or the new module, never a prefix. Do the same in `emitDts()`. Wrap `mkdir`/`write`/`rename` failures in a `KanjouError` that carries the output path (`filePath`) and the underlying `code`, so ENOSPC/EACCES/ENOTDIR are attributable like the loader's errors.

---

### BUG-generator-21: A throwing getter (or Proxy trap) in a locale catalog escapes as a raw `Error` with no file/message context
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:106` (`for (const [key, value] of Object.entries(result))`), `packages/generator/src/generator.ts:66` (`for (const [key, value] of Object.entries(messages))`)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-21`.
- **What's wrong:** `load()` validates the default export by enumerating it with `Object.entries(result)`, and `compileMessages()` enumerates the catalog a second time. Both reads happen *outside* any `try/catch` (the only `try` in `load()` wraps `jiti.import`, and in `compileMessages()` the `try` is inside `parseAndValidateMessage`). A catalog that is a plain object but uses an own enumerable getter (`{ get boom() { throw … } }`) is a legal default export per the loader's own check (`Object.getPrototypeOf === Object.prototype`), yet the getter's exception propagates unchanged. The caller gets a bare `Error`, not a `KanjouLoadError`/`KanjouMessageError`, with `filePath`/`messageKey` undefined, so the documented error contract ("structured `KanjouError` subclasses with contextual metadata such as `filePath` and `cause` when message compilation fails") is bypassed on every entry point: `load()`, `Generator.compile()`, `Generator.virtual()`, `emitDts()`, `compileMessages()` and the CLI/plugin that call them. Proxied catalogs (`ownKeys`/`getOwnPropertyDescriptor` traps) and revoked proxies fail the same way. `Object.entries` is also evaluated before the loop that checks `typeof value`, so the getter is read every time the catalog is enumerated; the loader never snapshots the values it validated.
- **Why it's a bug:** A getter is just a property of a plain object, and the package accepts plain objects as catalogs; one throwing getter makes the whole build fail with an unattributable error (which locale? which key?) that programmatic consumers cannot catch via `instanceof KanjouLoadError` / `KanjouMessageError`, unlike every other load failure (invalid value, duplicate name, parse error).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-21.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const E: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/errors.ts')
  const { load }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const { Generator, compileMessages }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-21'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.writeFileSync(path.join(root, 'locales/en.ts'),
    "export default {\n  good: 'Hi',\n  get boom() { throw new Error('catalog getter exploded') },\n}\n")
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))

  const show = (label: string, e: any) => {
    console.log(`${label} -> ${e.constructor.name}: ${e.message}`)
    console.log(`  instanceof KanjouLoadError=${e instanceof E.KanjouLoadError} KanjouMessageError=${e instanceof E.KanjouMessageError} KanjouError=${e instanceof E.KanjouError} | filePath=${JSON.stringify(e.filePath)} messageKey=${JSON.stringify(e.messageKey)}`)
  }
  try { await load(path.join(root, 'locales/en.ts')) } catch (e: any) { show('load()          ', e) }
  try { await new Generator(getConfig({}, root)).virtual('en') } catch (e: any) { show('virtual("en")   ', e) }
  try { await new Generator(getConfig({}, root)).compile() } catch (e: any) { show('compile()       ', e) }

  const direct: any = { good: 'Hi' }
  Object.defineProperty(direct, 'boom', { enumerable: true, get() { throw new Error('direct getter exploded') } })
  try { compileMessages(direct, 'inline.ts') } catch (e: any) { show('compileMessages ', e) }
  ```
- **Actual output:**
  ```
  load()           -> Error: catalog getter exploded
    instanceof KanjouLoadError=false KanjouMessageError=false KanjouError=false | filePath=undefined messageKey=undefined
  virtual("en")    -> Error: catalog getter exploded
    instanceof KanjouLoadError=false KanjouMessageError=false KanjouError=false | filePath=undefined messageKey=undefined
  compile()        -> Error: catalog getter exploded
    instanceof KanjouLoadError=false KanjouMessageError=false KanjouError=false | filePath=undefined messageKey=undefined
  compileMessages  -> Error: direct getter exploded
    instanceof KanjouLoadError=false KanjouMessageError=false KanjouError=false | filePath=undefined messageKey=undefined
  ```
- **Possible fix:** In `load()`, copy the own enumerable properties once inside a `try/catch` (`const entries = Object.entries(result)`), validate the copy, return the snapshot, and wrap any thrown value in `KanjouLoadError` with `filePath` and `{ cause }`; do the same around the enumeration in `compileMessages()` (wrap as `KanjouMessageError` with `filePath`, or let `load()` be the only reader of live getters). Guarding `Object.getPrototypeOf` the same way also covers revoked proxies.

---

### BUG-generator-27: Extension matching is case-sensitive, so `fr.TS`/`de.JS` are silently dropped from compile, dts and the virtual maps while `kanjou compile` reports success
- **Severity:** low
- **Location:** `packages/generator/src/loader.ts:40` (`LOCALE_EXTENSIONS` is a set of lowercase strings) + `packages/generator/src/loader.ts:129` (`LOCALE_EXTENSIONS.has(file.ext)`, where `path.extname` preserves the on-disk case)
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-27`.
- **What's wrong:** Discovery accepts a locale file only when its extension is exactly `.ts`/`.js`/`.mts`/`.mjs`. A file stored as `fr.TS`, `de.JS`, `es.MTS` or `it.MJS` — the same file on a case-insensitive file system, and a plausible result of cross-platform archives, "capitalize" tooling or hand-renaming — is skipped without any message. `readLocaleFiles` returns without it, so the locale is absent from `readAllLocales`, from `kanjou compile` output, from `Register['locale']`/`flatLocales` and from `virtual:kanjou/locales`; `kanjou compile` still prints success and exits 0 (the same CLI success path as BUG-generator-23). Namespace files are affected identically (`readNamespaceFiles` → `readLocaleFiles`), so a whole `fr/` directory can disappear if every file in it uses `.TS`. The plugin's own `isLocaleSourceFile` (`packages/plugin/src/index.ts:71-73`) reuses the same set, so the dev server ignores those files too. The neighbouring loader error paths understand "duplicate locale/namespace name" and "reserved locale name", i.e. the scanner does diagnose files it *does* look at; this one is dropped before any check.
- **Why it's a bug:** A file that sits in `localesDir`, is named exactly like the documented layout and contains a valid catalog produces no output and no diagnostic. Nothing in the docs says extensions are case-sensitive, and silently ignoring a source file is the failure mode BUG-generator-1 was filed for. Severity is low because the practical harm is a missing locale (loud at runtime as raw message ids) and uppercase extensions are uncommon; but the generator silently succeeds, which is the worst way to fail a build.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-27.ts  (fixture: locales/en.ts, locales/fr.TS, locales/de.JS)
  import { createJiti } from 'jiti'
  import { execFileSync } from 'node:child_process'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url, { fsCache: false })
  const GEN = '/home/user/architect/kanjou/packages/generator/src'
  const { Generator }: any = await jiti.import(`${GEN}/generator.ts`)
  const { getConfig }: any = await jiti.import(`${GEN}/config.ts`)
  const { readAllLocales, LOCALE_EXTENSIONS }: any = await jiti.import(`${GEN}/loader.ts`)

  const root = '/tmp/opencode/generator/repro-27'
  // ... writes en.ts, fr.TS, de.JS, kanjou.config.json (see file)
  const cli = '/home/user/architect/kanjou/packages/cli/dist/cli.mjs'
  const run = () => {
    try {
      const out = execFileSync('node', [cli, 'compile'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return { exit: 0, out: out.trim().split('\n').filter(Boolean) }
    } catch (e: any) { return { exit: e.status, out: String(e.stderr ?? '').trim() } }
  }
  console.log('LOCALE_EXTENSIONS      =', JSON.stringify([...LOCALE_EXTENSIONS]))
  console.log('discovered             =', JSON.stringify((await readAllLocales(path.join(root, 'locales'))).locales))
  const dts = (await new Generator(getConfig({}, root)).emitDts())[0]
  console.log('dts locale union       =', (fs.readFileSync(dts, 'utf8').match(/locale: .*/) ?? [''])[0].trim())
  console.log('CLI (fr.TS present)    =', JSON.stringify(run()))
  console.log('generated dir          =', JSON.stringify(fs.readdirSync(path.join(root, 'generated')).sort()))
  fs.renameSync(path.join(root, 'locales/fr.TS'), path.join(root, 'locales/fr.ts'))
  console.log('CLI (fr.ts present)    =', JSON.stringify(run()))
  console.log('generated dir          =', JSON.stringify(fs.readdirSync(path.join(root, 'generated')).sort()))
  ```
- **Actual output:**
  ```
  LOCALE_EXTENSIONS      = [".ts",".js",".mts",".mjs"]
  discovered             = ["en"]
  dts locale union       = locale: "en";
  CLI (fr.TS present)    = {"exit":0,"out":["✔ locales/en.ts -> generated/en.js"]}
  generated dir          = ["en.js","locales.kanjou.d.ts"]
  CLI (fr.ts present)    = {"exit":0,"out":["✔ locales/en.ts -> generated/en.js","✔ locales/fr.ts -> generated/fr.js"]}
  generated dir          = ["en.js","fr.js","locales.kanjou.d.ts"]
  ```
  (`fr.TS` and `de.JS` exist in `locales/` with valid catalogs; only `en` is discovered and compiled, and the CLI reports success.)
- **Possible fix:** Compare lowercase extensions (`LOCALE_EXTENSIONS.has(file.ext.toLowerCase())` in `readLocaleFiles` and in the plugin's `isLocaleSourceFile`), or reject unknown-case extensions explicitly with a `KanjouLoadError` that names the file and the supported extensions, so a dropped file is never silent.

---

### BUG-generator-30: `prettier` config accepts a `parser` that the generator then lets override its own `typescript` parser, so a type-valid config makes `emitDts()` throw a raw `SyntaxError`
- **Severity:** low
- **Location:** `packages/generator/src/generator.ts:450-453` (`{ parser: 'typescript', ...config.prettier }`), config surface at `packages/generator/src/config.ts:28-34/53-56`
- **Repro:** [`repro/low-generator-2.mjs`](../repro/low-generator-2.mjs) — case `BUG-generator-30`.
- **What's wrong:** `ConfigInput.prettier` is `boolean | Partial<PrettierOptions>`, and the config file type accepts any Prettier option, including `parser`. `dtsToString()` builds `{ parser: 'typescript', ...userOptions }`, so a user-provided `parser` replaces the hard-coded one and the generated TypeScript source is parsed as another language. `prettier: { parser: 'json' }` is accepted by `tsc` and by `getConfig()`, then `emitDts()` fails with a bare `SyntaxError` from Prettier (`'import' can only be used in 'import()' …`) that is not a `KanjouConfigError`; `parser: 'markdown'` does not fail and silently writes the unformatted source. The option is a documented part of the config surface (`skills/kanjou/references/compilation-and-setup.md:29`, `prettier: boolean | PrettierOptions`), so this is a type-accepted configuration that cannot work.
- **Why it's a bug:** Either the generator owns the parser (then the user value must be ignored or rejected with a `KanjouConfigError`) or `parser` must not be part of the accepted type. As written, a valid `PrettierOptions` value changes the semantics of the generated-file emitter and escapes the package's error hierarchy (contrast every other config error, which is a `KanjouConfigError`).
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/r7-npm/src/parser.ts
  import type { ConfigInput } from '@kanjou/generator'
  export const input: ConfigInput = { prettier: { parser: 'json' } } // tsc: exit 0

  // /tmp/opencode/generator/r7-dotted/probe-parser.ts
  const cfg = getConfig({ prettier: { parser: 'json' } }, '/tmp/opencode/generator/r7-dotted')
  try { await new Generator(cfg).emitDts() } catch (e: any) {
    console.log('THREW', e.constructor.name + ':', String(e.message).split('\n')[0])
  }
  ```
- **Actual output:**
  ```
  tsc -p tsconfig.parser.json
  exit=0

  THREW SyntaxError: `import` can only be used in `import()` or `import.meta`. (4:7)
  ```
- **Possible fix:** Spread the user options first and then force the generator's parser (`{ ...config.prettier, parser: 'typescript' }`), or drop `parser`/`filepath` from the accepted `prettier` type and validate/reject them in `getConfig` with a `KanjouConfigError`.
