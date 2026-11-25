# Low — cli (chunk 2)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs).

---

### BUG-cli-24: A multi-locale failure reports only the first broken locale; the remaining errors are silently discarded
- **Severity:** low
- **Location:** `packages/cli/src/commands/compile.ts:9-13` (`await generator.compile()`; only the rejecting error reaches `reportCliError`), `packages/cli/src/commands/compare.ts:48-56`, cause: `packages/generator/src/generator.ts:119-153` (`Promise.all` over per-locale load/compile) and `packages/generator/src/generator.ts:58-78` (`compileMessages` throws at the first invalid message)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-24`.
- **What's wrong:** `compile()`/`compare()` load and validate all locales concurrently with `Promise.all`. The first rejection wins; every other failing locale is dropped, and the error is printed exactly once. With 5 locales where 3 are broken, the user sees one file's problem, fixes it, and only then learns about the next one. The same applies within a single file: `compileMessages` iterates messages and throws on the first invalid one, so a file with three bad messages reports one per run. The reported locale also depends on which promise settles/rejects first (load errors win over message errors; among two invalid messages the order was `es` before `fr` consistently, but it is an implementation detail, not the source order).
- **Why it's a bug:** The command already has every error in hand; discarding them turns one actionable build failure into N fix/rebuild cycles and hides the true scope of the breakage (a user may "fix" one locale, re-run CI, and be blocked by a different one). `tsc`/eslint-style tools report the complete set for exactly this reason. (Not the same as BUG-cli-6/13, which are about partially *written* output; this is about the diagnostics.)
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r5/multi
  #   en.ts = { a: "A" }, it.ts = { a: "Ciao" }
  #   fr.ts = { a: "Bonjour {name" }   (invalid MF2)
  #   de.ts = { a: { nested: 1 } }     (non-string message)
  #   es.ts = { a: "Hola {x" }         (invalid MF2)
  cd /tmp/opencode/cli/r5/multi
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  rm -rf generated
  node $K compile; echo "exit=$?"; find generated -type f | sort
  # fix only de.ts and re-run
  printf 'export default { a: "Hallo" }\n' > src/assets/locales/de.ts
  node $K compile; echo "exit=$?"
  # a single file with three bad messages:
  printf 'export default { bad: "Hello {name", worse: "Hi {", third: "x {" }\n' > src/assets/locales/en.ts
  for i in 1 2 3 4; do node $K compile 2>&1 | grep ERROR; done
  ```
- **Actual output:**
  ```
  $ node $K compile; echo "exit=$?"; find generated -type f | sort

   ERROR  Invalid locale file "/tmp/opencode/cli/r5/multi/src/assets/locales/de.ts": message "a" must be a string, received object

  exit=1
  generated/en.js
  generated/it.js

  $ node $K compile          # after fixing only de.ts

   ERROR  Invalid message "a" in "src/assets/locales/es.ts": Missing ' ' at 7

  exit=1

  $ for i in 1 2 3 4; do node $K compile 2>&1 | grep ERROR; done
   ERROR  Invalid message "bad" in "src/assets/locales/en.ts": Missing ' ' at 11
   ERROR  Invalid message "bad" in "src/assets/locales/en.ts": Missing ' ' at 11
   ERROR  Invalid message "bad" in "src/assets/locales/en.ts": Missing ' ' at 11
   ERROR  Invalid message "bad" in "src/assets/locales/en.ts": Missing ' ' at 11
  ```
  (`fr.ts`, `de.ts` and `es.ts` are all broken, but only `de.ts` is named; after fixing `de.ts` only
  `es.ts` is named and `fr.ts` stays invisible; the three bad messages in one file surface one at a time.
  stdout was empty; the error went to stderr.)
- **Possible fix:** Use `Promise.allSettled` (or per-locale `try/catch`) in `compile()`/`compare()` and report every failure (each `KanjouError` message on its own line, or a summary `N locales failed:` followed by them), exiting non-zero; in `compileMessages`, collect `KanjouMessageError`s for all keys of a file and throw an `AggregateError`/multi-line error instead of aborting at the first one.

---

### BUG-cli-29: `engines.node: ">=20"` contradicts the dependency graph; engine-strict installs fail on Node 20.0–20.18 / 21 / 22.0–22.11 / 23

- **Severity:** low
- **Location:** `packages/cli/package.json:29` (`"cac": "^7.0.0"`), `packages/cli/package.json:37-39`
  (`"engines": { "node": ">=20" }`); the `messageformat` bound comes through
  `packages/cli/package.json:28` (`@kanjou/generator`) and `packages/generator/package.json` (`"messageformat": "catalog:"`,
  locked to 4.0.0). Docs: `skills/kanjou/SKILL.md:12` ("require **Node >= 20**").
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-29`.
- **What's wrong:** The package declares `node >= 20`, but its locked runtime dependencies require more:
  `cac@7.0.0` declares `"node": ">=20.19.0"` and `messageformat@4.0.0` (via `@kanjou/generator`) declares
  `"node": "^20.19 || ^22.12 || >=24"` (both read from `packages/cli/node_modules` /
  `packages/generator/node_modules`; `pnpm-lock.yaml` pins exactly those versions). `>=20` therefore claims
  support for Node 20.0–20.18, 21, 22.0–22.11 and 23, none of which satisfy the dependency graph; the
  intersection is `^20.19.0 || ^22.12.0 || >=24`. With engine checks enabled the install is refused outright
  (pnpm `--engine-strict`, or `.npmrc` `engine-strict=true`), and pnpm/npm ecosystems treat the publisher's
  `engines` as the contract. Even the runtime works on some of those versions (see BUG-cli-28: `compile`
  works on 20.0.0), which is why the mismatch is not caught locally.
- **Why it's a bug:** A consumer on Node 20.18 (or 22.11) is told by `@kanjou/cli` that it is supported, but
  installing it under `engine-strict` fails with `ERR_PNPM_UNSUPPORTED_ENGINE` naming a transitive package,
  and CI images that pin early 20.x cannot install the tool at all. The declared range is also what package
  managers and `npm view` display, so it is a public contract, not an internal detail. Fixing the range also
  documents the real minimum for BUG-cli-28.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r7/enginetest2/package.json
  #   {"name":"e2","private":true,"dependencies":{"@kanjou/cli":"0.7.0"}}
  cd /tmp/opencode/cli/r7/enginetest2
  # official binaries (see BUG-cli-28 for the download commands)
  PATH=/tmp/opencode/cli/r7/node-v20.0.0-linux-x64/bin:$PATH  pnpm install --engine-strict --ignore-scripts
  PATH=/tmp/opencode/cli/r7/node-v22.11.0-linux-x64/bin:$PATH pnpm install --engine-strict --ignore-scripts
  # the repo's exact locked versions of the constraining deps:
  cd /tmp/opencode/cli/r7/engine-deps   # {"dependencies":{"cac":"7.0.0","messageformat":"4.0.0"}}
  PATH=/tmp/opencode/cli/r7/node-v20.0.0-linux-x64/bin:$PATH pnpm install --engine-strict --ignore-scripts
  ```
- **Actual output:**
  ```
  ===== Node 20.0.0
  [ERR_PNPM_UNSUPPORTED_ENGINE] Unsupported environment (bad pnpm and/or Node.js version)

  This error happened while installing the dependencies of @kanjou/cli@0.7.0

  Your Node version is incompatible with "cac@7.1.1".

  Expected version: >=20.19.0
  Got: v20.0.0

  ===== Node 22.11.0
  [ERR_PNPM_UNSUPPORTED_ENGINE] Unsupported environment (bad pnpm and/or Node.js version)

  This error happened while installing the dependencies of @kanjou/cli@0.7.0
   at @kanjou/generator@0.7.0

  Your Node version is incompatible with "messageformat@4.1.0".

  Expected version: ^20.19 || ^22.12 || >=24
  Got: v22.11.0

  # engine-deps (locked cac 7.0.0 + messageformat 4.0.0), Node 20.0.0:
  Your Node version is incompatible with "messageformat@4.0.0".
  Expected version: ^20.19 || ^22.12 || >=24
  Got: v20.0.0
  ```
- **Possible fix:** Set `"engines": { "node": "^20.19.0 || ^22.12.0 || >=24" }` (the intersection of the
  dependency ranges), or relax/replace the deps that force it (`cac`, `messageformat`), and update
  `skills/kanjou/SKILL.md:12` to the same range. If the code-level fix in BUG-cli-28 lands, the lower bound
  can be chosen freely above 20.4; today the dependency graph already forces 20.19.

---

### BUG-cli-32: `compare`'s missing-key report is O(locales² × keys): one full key-set scan per locale pair, so 400 locales × 10k keys takes 13.3 s and the report phase grows with exponent ≈ 2.1

- **Severity:** low
- **Location:** `packages/cli/src/commands/compare.ts:4-38` (the nested `for (const other of locales)` at
  13-29 sits inside `for (const locale of locales)` at 7)
- **Repro:** [`repro/low-cli-2.mjs`](../repro/low-cli-2.mjs) — case `BUG-cli-32`.
- **What's wrong:** `reportMissingKeys()` computes, for each locale, which keys of *each other* locale it
  lacks by iterating `otherKeys` (a full `Set` of the other locale's keys) for every ordered locale pair.
  With `L` locales of `K` keys the input has `L·K` keys, but the scan performs `L·(L-1)·K` `Set.has`
  calls, i.e. it is quadratic in the number of locales. A single global pass (build `key → Set<locale>`
  once, then for each locale diff the global key set against its own set) computes the identical report in
  `O(L·K)`.
- **Why it's a bug:** It is a superlinear algorithm in the dimension users actually scale (adding locales
  to a translation platform). Measured report-phase cost (total minus load-only) for a fixed 2,000-key
  catalogue: **200 locales 0.38 s → 400 locales 1.71 s → 800 locales 7.24 s** — 4.5× and 4.2× per
  doubling, exponent `log2(7.24/0.38)/log2(4) ≈ 2.1`. With 10,000 keys the end-to-end command takes
  **13.3 s for 400 locales** on a workload whose actual data is 168 MB of locale source. The same data
  arranged as 100 locales × 10k keys takes 2.06 s, while 1,000 locales × 1k keys (the same 1 M keys)
  takes 5.19 s, showing the locale-count term is the driver. `tsc`-class work on this data is not the
  issue: `compare` only reads key names, so a linear implementation would be bounded by the ~2.5 s of
  file loading.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r8 — L locale files of K keys each; l000 has all keys, every other locale is
  # missing key_0..key_9, so the printed report stays constant per locale while the scan is L²·K.
  cat > /tmp/opencode/cli/r8/gen-compare.mjs <<'EOF'
  import fs from 'node:fs'; import path from 'node:path'
  const [L, K] = process.argv.slice(2).map(Number)
  const dir = `/tmp/opencode/cli/r8/cmp/${L}x${K}`
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'src/assets/locales'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'kanjou.config.json'),
    '{"baseLocale":"en","localesDir":"./src/assets/locales"}\n')
  const keys = Array.from({ length: K }, (_, i) => `key_${i}`)
  for (let l = 0; l < L; l++) {
    const name = `l${String(l).padStart(3, '0')}`
    const own = keys.filter((_, i) => i >= 10 || l === 0)
    fs.writeFileSync(path.join(dir, 'src/assets/locales', `${name}.ts`),
      `export default { ${own.map((k) => `${JSON.stringify(k)}: "Message for ${k} in ${name}"`).join(', ')} }\n`)
  }
  EOF
  # same load as compare() does, without the O(L²K) report loop:
  cat > /tmp/opencode/cli/r8/loadonly.mjs <<'EOF'
  import { performance } from 'node:perf_hooks'
  const { readAllLocales, loadMergedLocale } =
    await import('/home/user/architect/kanjou/packages/generator/src/loader.ts')
  const t0 = performance.now()
  const { locales, localeFiles, localeNamespaces } = await readAllLocales(process.argv[2])
  const fileByLocale = new Map(localeFiles.map((f) => [f.name, f]))
  const keysByLocale = new Map()
  await Promise.all(locales.map(async (locale) => {
    const messages = await loadMergedLocale(fileByLocale.get(locale), localeNamespaces[locale] ?? [])
    keysByLocale.set(locale, new Set(Object.keys(messages)))
  }))
  console.log(`load ${locales.length} locales: ${(performance.now() - t0).toFixed(0)} ms; total keys ${
    [...keysByLocale.values()].reduce((a, s) => a + s.size, 0)}; heapUsed ${
    (process.memoryUsage().heapUsed / 1048576).toFixed(0)} MB; rss ${
    (process.memoryUsage().rss / 1048576).toFixed(0)} MB`)
  EOF
  node /tmp/opencode/cli/r8/gen-compare.mjs 200  2000
  node /tmp/opencode/cli/r8/gen-compare.mjs 400  2000
  node /tmp/opencode/cli/r8/gen-compare.mjs 800  2000
  node /tmp/opencode/cli/r8/gen-compare.mjs 100 10000
  node /tmp/opencode/cli/r8/gen-compare.mjs 400 10000
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  for spec in 200x2000 400x2000 800x2000; do
    cd /tmp/opencode/cli/r8/cmp/$spec
    node $K compare >/dev/null 2>&1                  # warm the jiti cache
    echo "=== compare $spec (warm)"
    /usr/bin/time -f "$spec compare wall=%e maxrss=%MKB" node $K compare >/dev/null
    /usr/bin/time -f "$spec load-only wall=%e maxrss=%MKB" \
      node --import /tmp/opencode/_harness/register.mjs /tmp/opencode/cli/r8/loadonly.mjs \
      "$PWD/src/assets/locales"
    cd /tmp/opencode/cli/r8
  done
  for spec in 100x10000 400x10000; do
    cd /tmp/opencode/cli/r8/cmp/$spec
    node $K compare >/dev/null 2>&1
    echo "=== compare $spec (warm)"
    /usr/bin/time -f "$spec compare wall=%e maxrss=%MKB" node $K compare > out.txt
    wc -c out.txt | awk '{print "output bytes:", $1}'
    cd /tmp/opencode/cli/r8
  done
  ```
- **Actual output:**
  ```
  === compare 200x2000 (warm)
  L=200 K=2000 wall=0.98 user=0.99 sys=0.14 maxrss=260720KB
  load 200 locales: 468 ms; total keys 398010; heapUsed 113 MB; rss 260 MB
    loadonly wall=0.60 maxrss=266760KB
  === compare 400x2000 (warm)
  L=400 K=2000 wall=2.88 user=2.84 sys=0.27 maxrss=390528KB
  load 400 locales: 1032 ms; total keys 796010; heapUsed 220 MB; rss 383 MB
    loadonly wall=1.17 maxrss=392004KB
  === compare 800x2000 (warm)
  L=800 K=2000 wall=9.53 user=9.42 sys=0.47 maxrss=648156KB
  load 800 locales: 2106 ms; total keys 1592010; heapUsed 437 MB; rss 627 MB
    loadonly wall=2.29 maxrss=642460KB

  === compare 100x10000 (warm)
  compare wall=2.06 user=1.96 sys=0.25 maxrss=450356KB
  output bytes: 28215
  === compare 400x10000 (warm)
  compare wall=13.32 user=12.84 sys=0.78 maxrss=1341068KB
  output bytes: 56715
  ```
  Report phase = total − load-only: 0.38 s / 1.71 s / 7.24 s at 200 / 400 / 800 locales, i.e. exponent
  ≈ 2.1, while the printed report stays constant per locale (10 missing keys each; 2,189 output lines
  at 200 locales). Note also that the whole catalogue is held in memory at once by
  `compare`/`loadMergedLocale` (`Promise.all` over every locale): 1.34 GB peak RSS for the 400×10k case.
- **Possible fix:** Invert the loop: build `keyToLocales: Map<string, string[]>` in one pass over
  `keysByLocale` (`O(L·K)`), then for each locale emit the keys of that map whose origin list does not
  contain the locale (or, equivalently, `globalKeys − ownKeys` intersected with the origin map). Sort
  only the final per-locale list. This also removes the per-locale `Map`/array allocation churn.
