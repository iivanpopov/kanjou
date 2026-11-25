# Medium — cli (chunk 2)

Deduplicated from `BUGS-cli.md`.

Chunk repro: [`repro/medium-cli-2.mjs`](../repro/medium-cli-2.mjs).

---

### BUG-cli-33: `unused` resolves the alias of every call site in the project one synchronous TypeScript-API round trip at a time — 200k ordinary calls make it 38 s vs `tsc`'s 0.7 s (53×), growing ~190 µs per call

- **Severity:** medium
- **Location:** `packages/cli/src/commands/unused.ts:112-120` (`unwrapAliasedSymbol` calls
  `checker.getAliasedSymbol(current)`, one `apiRequest` per loop iteration, `typescript/dist/api/sync/api.js:1128-1136`),
  reached unconditionally from the candidate loops at `unused.ts:638-649` (`candidateTranslatorExprs`),
  `unused.ts:651-668` (`candidateInlineCallees`) and `unused.ts:670-686` (`candidateFormatterCallees`),
  which are populated for *every* identifier/property-access call with 1 or ≥3 arguments at
  `unused.ts:593-609` (`collectCalls`)
- **Repro:** [`repro/medium-cli-2.mjs`](../repro/medium-cli-2.mjs) — case `BUG-cli-33`.
- **What's wrong:** `collectCalls()` treats almost every ordinary function call as a possible kanjou
  formatter/translator candidate (any identifier callee with one argument or three-plus arguments). All
  candidates are symbol-resolved in one batched `getSymbolsAtLocations` call, but then the code loops over
  them and calls `unwrapAliasedSymbol()` on each. That helper walks the alias chain with
  `checker.getAliasedSymbol()`, which is **not** batched: it issues a synchronous JSON-RPC request over a
  pipe to the native TypeScript server (`SyncRpcChannel.requestSync`) and blocks until the reply arrives.
  In a normal TypeScript codebase most calls go to imported functions, so the `while (current.flags &
  SymbolFlags.Alias)` loop fires for every call site, even if the project contains no `@kanjou/*` import
  or translator at all. The alias chain of an imported function is two hops long (import symbol → module
  export symbol → declaration), so each ordinary call site costs **two** synchronous
  `getAliasedSymbol` round trips. Instrumenting `Client.prototype.apiRequest` on a 500-file × 10-call
  fixture counts **10,000 `getAliasedSymbol` requests for 5,000 call sites** (10,007 API requests total)
  versus **7 total requests** for the byte-identical fixture with a locally declared callee.
- **Why it's a bug:** The cost is paid unconditionally on *every* project, at ~190 µs per call site, and
  it dominates the command. Measured on identical 2,000-file programs with 25 calls per file (50k call
  sites): **no calls 0.76 s, local callee 1.26 s, imported callee 9.66 s** — the only difference between
  the last two is `import { f } from './lib'` vs `const f = ...`, i.e. the alias RPC. Scaling is linear
  with a pathological constant: 10k calls 2.48 s, 50k 9.73 s, 100k 18.03 s, 200k 37.92 s (852 MB RSS).
  On the 200k-call project `tsc -p . --noEmit` (which actually type-checks everything) finishes in
  **0.71 s**, so `unused` is 53× slower than the compiler on the same tree, and the gap is a per-call
  constant. A CPU profile of the 50k-call run attributes ~7.9 s of 9.9 s to the blocking sync-channel
  `read`/`writeBuffer` frames (`apiRequest`), not to AST walking or type checking. Real applications
  have far more than 50k call sites; the 20,000-file scaling fixture in the Unconfirmed section (one
  call per file) already pays ~3.8 s of this cost, and the 200k-call fixture below needs 38 s, so the
  command spends tens of seconds on work that is irrelevant to the catalogue.
- **Minimal repro:**
  ```sh
  # /tmp/opencode/cli/r8 — 2000 files; `none` has no calls, `local` declares f locally,
  # `alias` imports it. No file imports @kanjou/* in any of the three.
  cat > /tmp/opencode/cli/r8/gen-calls.mjs <<'EOF'
  import fs from 'node:fs'; import path from 'node:path'
  const [files, callsPerFile, mode] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]]
  const dir = `/tmp/opencode/cli/r8/calls/${mode}-${files}x${callsPerFile}`
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'src/assets/locales'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'kanjou.config.json'),
    '{"baseLocale":"en","localesDir":"./src/assets/locales"}\n')
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    strict: true, module: 'ESNext', target: 'ES2022', moduleResolution: 'Bundler', skipLibCheck: true },
    include: ['src/**/*'] }))
  fs.writeFileSync(path.join(dir, 'src/assets/locales/en.ts'),
    'export default { k0: "M0", k1: "M1" }\n')
  if (mode === 'alias')
    fs.writeFileSync(path.join(dir, 'src/lib.ts'), 'export const f = (x: number) => x + 1\n')
  for (let i = 0; i < files; i++) {
    const lines = []
    if (mode === 'alias') lines.push(`import { f } from './lib'`)
    if (mode === 'local') lines.push('const f = (x: number) => x + 1')
    for (let c = 0; c < callsPerFile; c++)
      lines.push(mode === 'none' ? `export const v${i}_${c} = ${c} + 1` : `export const v${i}_${c} = f(${c})`)
    fs.writeFileSync(path.join(dir, 'src', `f${i}.ts`), lines.join('\n') + '\n')
  }
  EOF
  node /tmp/opencode/cli/r8/gen-calls.mjs 2000 25 none
  node /tmp/opencode/cli/r8/gen-calls.mjs 2000 25 local
  node /tmp/opencode/cli/r8/gen-calls.mjs 2000 25 alias
  node /tmp/opencode/cli/r8/gen-calls.mjs 2000 100 alias
  K=/home/user/architect/kanjou/packages/cli/dist/cli.mjs
  for m in none local alias; do
    cd /tmp/opencode/cli/r8/calls/$m-2000x25
    node $K unused >/dev/null
    /usr/bin/time -f "$m wall=%e user=%U sys=%S maxrss=%MKB" node $K unused >/dev/null
    cd /tmp/opencode/cli/r8
  done
  cd /tmp/opencode/cli/r8/calls/alias-2000x100
  node $K unused >/dev/null
  /usr/bin/time -f "alias 200k calls: wall=%e user=%U sys=%S maxrss=%MKB" node $K unused >/dev/null
  TSC=/home/user/architect/kanjou/packages/cli/node_modules/.bin/tsc
  /usr/bin/time -f "tsc: wall=%e maxrss=%MKB" $TSC -p . --noEmit >/dev/null
  # where the time goes (50k calls, 500 µs sampling):
  node --cpu-prof --cpu-prof-dir=/tmp/opencode/cli/r8/prof --cpu-prof-interval=500 $K unused >/dev/null
  # top self-time frames: read 5397 ms, writeBuffer 2076 ms, apiRequest (sync client) ...
  # count the API requests themselves (same 10-call fixture, 500 files):
  cat > /tmp/opencode/cli/r8/countrpc.mjs <<'EOF'
  const { Client } = await import(
    '/home/user/architect/kanjou/node_modules/.pnpm/typescript@7.0.2/node_modules/typescript/dist/api/sync/client.js')
  const orig = Client.prototype.apiRequest
  const counts = Object.create(null)
  Client.prototype.apiRequest = function (method, ...args) {
    counts[method] = (counts[method] ?? 0) + 1
    return orig.call(this, method, ...args)
  }
  const { findUnusedKeys } = await import('/home/user/architect/kanjou/packages/cli/dist/index.mjs')
  process.chdir(process.argv[2])
  const t = performance.now()
  findUnusedKeys({ allKeys: ['k0', 'k1'] })
  console.log(`total apiRequest calls=${Object.values(counts).reduce((a, b) => a + b, 0)} in ${(performance.now() - t).toFixed(0)}ms`)
  for (const [m, n] of Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6))
    console.log(`  ${m.padEnd(28)} ${n}`)
  EOF
  node /tmp/opencode/cli/r8/gen-calls.mjs 500 10 local
  node /tmp/opencode/cli/r8/gen-calls.mjs 500 10 alias
  node /tmp/opencode/cli/r8/countrpc.mjs /tmp/opencode/cli/r8/calls/local-500x10
  node /tmp/opencode/cli/r8/countrpc.mjs /tmp/opencode/cli/r8/calls/alias-500x10
  ```
- **Actual output:**
  ```
  === none 2000 files x 25 calls (50k call sites), warm:
    wall=0.76 user=0.50 sys=0.17 maxrss=206584KB
  === local 2000 files x 25 calls (50k call sites), warm:
    wall=1.26 user=0.83 sys=0.23 maxrss=297064KB
  === alias 2000 files x 25 calls (50k call sites), warm:
    wall=9.66 user=2.57 sys=2.74 maxrss=290344KB

  === alias 2000 files x 10000 call sites
    wall=2.48 user=0.94 sys=0.64 maxrss=190192KB
  === alias 2000 files x 50000 call sites
    wall=9.73 user=2.55 sys=2.72 maxrss=300692KB
  === alias 2000 files x 100000 call sites
    wall=18.03 user=5.14 sys=4.57 maxrss=424644KB
  === alias 2000 files x 200000 call sites
    wall=37.92 user=9.78 sys=10.46 maxrss=852044KB

  tsc 200k calls: wall=0.71 user=2.74 sys=0.54 maxrss=428556KB exit=0

  # CPU profile, 50k calls, total 9928 ms:
    5397ms read                       :-1
    2076ms writeBuffer                :-1
     364ms apiRequest                 sync/client.js:54
     217ms read                       :-1
     155ms read                       :-1
  ```
  Direct count of TypeScript-API requests (patching `Client.prototype.apiRequest`, 500 files × 10 calls
  = 5,000 call sites; same catalogue; `findUnusedKeys` called in-process):
  ```
  === local (500 files x 10 calls)
  total apiRequest calls=7 in 211ms
    getSymbolsAtLocations        2
    initialize                   1
    updateSnapshot               1
    getSourceFileNames           1
    getWellKnownSymbols          1
    release                      1
  === alias (500 files x 10 calls)
  total apiRequest calls=10007 in 1040ms
    getAliasedSymbol             10000
    getSymbolsAtLocations        2
    initialize                   1
    updateSnapshot               1
    getSourceFileNames           1
    getWellKnownSymbols          1
  ```
  (The three fixtures differ only in the callee declaration; all exit 0. `sys` time alone in the 200k
  run is 10.5 s, consistent with 200k synchronous pipe round trips.)
- **Possible fix:** Filter candidates before touching the type checker: `collectFileKanjouAliases()`
  already knows the local names of every imported factory/formatter per file, so only resolve symbols for
  callees whose (unwrapped) name is in `aliases.factories`/`formatters`/`namespaces` or in
  `translatorNames`/`factoryNames`, and only fall back to symbol resolution for names that are not in any
  local set. For the fallback, check `symbol.declarations` (available locally on the symbol) for an import
  from `@kanjou/*` *before* following the alias chain, and cache `symbolId → resolved symbol` in a `Map`
  so a repeated callee (the common case: `useState`, `console.log`, a shared helper) costs one RPC for
  the whole program instead of one per call site — in the 500×10 fixture above the same 5,000 call
  sites share one callee symbol, so the cache turns 10,000 `getAliasedSymbol` requests into 2. If the
  TS API's alias step is unavoidable, at minimum batch it (resolve the unique candidate symbol ids once)
  rather than looping per candidate, and follow the chain with a single round trip if the API ever
  exposes it.
