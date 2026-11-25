# Medium — generator

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/medium-generator.mjs`](../repro/medium-generator.mjs).

---

### BUG-generator-34: `compile()` fans out one concurrent load+write per locale/namespace file, so a project with more modules than the fd limit fails with a raw `EMFILE`
- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:126-150` (two `Promise.all`s over *all* `localeFiles` and *all* `namespaceEntries`), `packages/generator/src/generator.ts:309-323` (`writeFile`/`emitCompiled`, one `fs.writeFile` per module, all in flight together); same fan-out in `packages/generator/src/loader.ts:226-234` (`loadMessages` → `Promise.all` over every locale, `loadMergedLocale` → `Promise.all` over every file)
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-34`.
- **What's wrong:** `compile()` builds a `Promise.all` entry for every discovered top-level locale file and another one for every namespace file of every locale, and nothing limits how many of those chains are in flight. Each chain opens its locale module (through jiti) and its output file at the same time, so the number of simultaneously open descriptors scales with the size of the project instead of staying constant. On an ordinary fd limit the build dies with `EMFILE: too many open files` — a bare Node `Error` (`code: 'EMFILE'`, `errno: -24`), not a `KanjouError`, with `filePath` undefined — after having written an arbitrary prefix of the output tree. This is not a jiti limitation and not inherent to the work: the identical load→compile→write sequence executed one file at a time peaks at 28 descriptors and succeeds under the same limit.
- **Why it's a bug:** The generator owns the whole build; a `localesDir` with 600 files or 50 locales × 25 namespaces (1250 modules) is a plausible project, and `ulimit -n 1024` is the Docker/CI default, so this turns a normal build into a hard crash. Because the failure is not a `KanjouError` and arrives mid-tree, callers cannot catch/attribute it, and the partial write is the BUG-generator-13 state. The same unbounded fan-out doubles peak RSS for large builds (measured below), so the defect is the missing concurrency bound, not just the descriptor count.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator-r8/repro-emfile.ts
  // fixture: locales/l0000.ts ... l0599.ts (600 files, 3 messages each), dts:false
  // run parallel mode:   bash -c 'ulimit -n 256; node --import /tmp/opencode/_harness/register.mjs repro-emfile.ts parallel'
  // run control mode:    bash -c 'ulimit -n 256; node --import /tmp/opencode/_harness/register.mjs repro-emfile.ts sequential'
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import fsp from 'node:fs/promises'
  import path from 'node:path'

  const root = '/tmp/opencode/generator-r8/fx-emfile'
  // ... writes 600 tiny locale files + kanjou.config.json { localesDir: './locales', dts: false }

  const jiti = createJiti(import.meta.url, { fsCache: false, moduleCache: false })
  const { Generator, compileMessages }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/generator.ts',
  )
  const { getConfig }: any = await jiti.import(
    '/home/user/architect/kanjou/packages/generator/src/config.ts',
  )
  const loader: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/loader.ts')

  const cfg = getConfig({ localesDir: './locales', dts: false }, root)
  fs.rmSync(cfg.compile.outDir, { recursive: true, force: true })

  let maxFd = 0
  const timer = setInterval(() => {
    try {
      const n = fs.readdirSync('/proc/self/fd').length
      if (n > maxFd) maxFd = n
    } catch {}
  }, 2)

  try {
    if (process.argv[2] === 'parallel') {
      const results = await new Generator(cfg).compile()
      console.log(`compile() ok: ${results.length} outputs, maxOpenFd=${maxFd}`)
    } else {
      // same work, one file at a time
      const { localeFiles } = await loader.readAllLocales(cfg.localesDir)
      for (const file of localeFiles) {
        const messages = await loader.load(file)
        const outPath = path.join(cfg.compile.outDir, `${file.name}.js`)
        await fsp.mkdir(path.dirname(outPath), { recursive: true })
        await fsp.writeFile(outPath, compileMessages(messages, file.relative), 'utf-8')
      }
      console.log(`sequential loop ok: ${localeFiles.length} outputs, maxOpenFd=${maxFd}`)
    }
  } catch (e: any) {
    clearInterval(timer)
    console.log(`THREW ${e.constructor.name}: ${String(e.message).split('\n')[0]}`)
    console.log(`  errno=${e.errno} code=${e.code} syscall=${e.syscall} instanceofKanjou=${e?.name?.startsWith?.('Kanjou') === true}`)
    let written = 0
    for (let i = 0; i < 600; i++) {
      if (fs.existsSync(path.join(cfg.compile.outDir, `l${String(i).padStart(4, '0')}.js`))) written++
    }
    console.log(`  maxOpenFd=${maxFd} writtenOutputs=${written}/600`)
    process.exit(0)
  }
  clearInterval(timer)
  ```
- **Actual output:**
  ```
  === ulimit 256, Generator.compile() ===
  THREW Error: EMFILE: too many open files, open '/tmp/opencode/generator/fx-emfile/generated/l0229.js'
    errno=-24 code=EMFILE syscall=open instanceofKanjou=false
    maxOpenFd=256 writtenOutputs=231/600
  === ulimit 256, sequential same work ===
  sequential loop ok: 600 outputs, maxOpenFd=28
  ```
  Larger variants (same script, more files, default Docker limit):
  ```
  # 1000 flat locale files, ulimit 1024
  compile() THREW Error: EMFILE: too many open files, open '.../generated/l0997.js'
    errno=-24 code=EMFILE syscall=open
    instanceof KanjouError=false filePath=undefined
    maxOpenFd=1024
    written outputs before failure=997 of 1000

  # 50 locales x 25 namespace files = 1250 modules, ulimit 1024
  compile() THREW Error: EMFILE EMFILE: too many open files, open '.../generated/l39/ns12.js'
    instanceof KanjouLoadError=false | maxOpenFd=988
    written outputs before failure = 51
  ```
  Same-root-cause memory measurements (peak RSS delta, `/proc/self/status VmHWM`, `--expose-gc`):
  ```
  50 locales x 10,000 msgs (500k msgs, 49.5 MB output): compile() +515 MB, 9.8 s, maxFd=77
                                                        sequential +253 MB, 10.1 s, maxFd=28
  1000 locales x 1,000 msgs (1M msgs, 125.9 MB output): compile() +1090 MB (8.7x output), 21.3 s
  ```
- **Possible fix:** Bound the fan-out: process locale/namespace files through a fixed-size worker pool (e.g. `os.availableParallelism()` or a small explicit limit such as 8–32) instead of one `Promise.all` over the entire project, and/or stream each module (load → compile → write → release) so at most `poolSize` files are open at once. The same bound should be applied in `loader.loadMessages`. Wrap `fs.open`/`writeFile` failures in a `KanjouError` carrying the output path so `EMFILE` is attributable.
