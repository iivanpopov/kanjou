# Critical — plugin

Deduplicated from `BUGS-plugin.md`.

Chunk repro: [`repro/critical-plugin.mjs`](../repro/critical-plugin.mjs).

---

### BUG-plugin-1: Webpack build cannot resolve any `virtual:kanjou/*` import (URI scheme is never passed to the resolver)

- **Severity:** critical
- **Location:** `packages/plugin/src/index.ts:20-23`, `packages/plugin/src/index.ts:178-182`
- **Repro:** [`repro/critical-plugin.mjs`](../repro/critical-plugin.mjs) — case `BUG-plugin-1`.
- **What's wrong:** The plugin registers its virtual modules under the `virtual:kanjou/...` prefix and relies on unplugin's webpack `resolveId` shim to rewrite that request to a virtual file. Webpack, however, parses any request that looks like `foo:bar` as a URI with scheme `virtual` and dispatches it through `NormalModuleFactory.hooks.resolveForScheme`; the normal resolver (where unplugin taps `resolveId`) is never called. `virtual:kanjou/en` therefore reaches `NormalModule.readResource` unresolved, and webpack fails with `UnhandledSchemeError`. A control probe with a scheme-less id (`\0kanjou-virtual-test`) built successfully with the same unplugin/webpack versions, so this is specific to the `virtual:` prefix, not a broken toolchain.
- **Why it's a bug:** `@kanjou/plugin/webpack` is a shipped public entry (`exports["./webpack"]`, and `skills/kanjou/references/compilation-and-setup.md` documents `import kanjou from '@kanjou/plugin/webpack'`), but no user code can import `virtual:kanjou/en`, `virtual:kanjou/locales`, or any generated dynamic import under webpack. The package's only webpack test uses a hand-written fake compiler stub, so nothing ever exercised real webpack resolution.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/repro-wp-scheme.ts
  import webpack from 'webpack'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/webpack.ts'
  import path from 'node:path'

  const root = '/tmp/opencode/plugin/proj5'
  const stats: any = await new Promise((resolve) =>
    webpack({
      mode: 'development', devtool: false, context: root, entry: './src/main.js',
      output: { path: path.join(root, 'dist'), filename: 'main.js' },
      plugins: [kanjou()],
    } as any, (_err, s) => resolve(s)),
  )
  console.log('hasErrors:', stats.hasErrors())
  console.log(stats.toString({ all: false, errors: true, errorDetails: false }))
  ```
  Project files: `kanjou.config.json` = `{ "localesDir": "./locales", "dts": false }`,
  `locales/en.ts` = `export default { hello: 'Hello' }`,
  `src/main.js` = `import en from 'virtual:kanjou/en'\nconsole.log(en.hello)`.
- **Actual output:**
  ```
  hasErrors: true
  ERROR in virtual:kanjou/en
  Module build failed (from ../../../../home/user/architect/kanjou/node_modules/.pnpm/unplugin@1.16.1/node_modules/unplugin/dist/webpack/loaders/load.js):
  UnhandledSchemeError: Reading from "virtual:kanjou/en" is not handled by plugins (Unhandled scheme).
  Webpack supports "data:" and "file:" URIs by default.
  You may need an additional plugin to handle "virtual:" URIs.
      at /tmp/opencode/plugin/wpdeps/node_modules/webpack/lib/module/NormalModule.js:1585:13
      ...
  ```
  Control (same script, same webpack/unplugin, a temporary plugin whose `resolveId` returns `'\0kanjou-virtual-test'` for `kanjou-virtual-test`): `errors: false`, `bundle OK: true`.
- **Possible fix:** For webpack (unplugin `meta.framework === 'webpack'`), resolve ids to a scheme-less absolute path (`\0`-prefixed ids cannot be emitted either, because `\0` is not a valid file name): e.g. map `virtual:kanjou/x` to `path.join(rootDir, 'node_modules/.kanjou-virtual/x')`-style ids, or emit virtual modules via `webpack-virtual-modules`/`resolveForScheme('virtual')` hook. At minimum stop advertising/exporting a webpack integration that cannot resolve its own ids.

---

### BUG-plugin-9: Virtual modules import `@kanjou/core`, but the documented install does not include it — dev and `vite build` fail to resolve the import

- **Severity:** critical
- **Location:** `packages/generator/src/compiler.ts:145-181` (`RUNTIME_IMPORT_SPECS` / `createRuntimeImports().emit()` hard-codes `from '@kanjou/core'`), served through `packages/plugin/src/index.ts:184-218` (`load` returns that source verbatim); `packages/plugin/package.json:49-59` declares `@kanjou/core` as an **optional** peer; `README.md:16-17` installs only `@kanjou/react` + `@kanjou/plugin`.
- **Repro:** [`repro/critical-plugin.mjs`](../repro/critical-plugin.mjs) — case `BUG-plugin-9`.
- **What's wrong:** Every message that needs the runtime — any interpolation (`'Hi {$name}'`), plural/`select`, `:number`/`:date`, or rich markup — is emitted as `import {rtVal as _rv, …} from '@kanjou/core'`. The virtual module id is `\0virtual:kanjou/en`, i.e. it has no directory, so Vite/Rolldown resolves that bare specifier from the project root. The documented setup installs only `@kanjou/react` (which *depends on* `@kanjou/core`) and `@kanjou/plugin`, so with pnpm's isolated `node_modules` there is no `node_modules/@kanjou/core` in the app (`@kanjou/plugin`'s `@kanjou/core` peer is marked `optional`, and pnpm does not auto-install optional peers). Both the dev server (`transformRequest`) and `vite build` then fail with `Failed to resolve import "@kanjou/core"`. This is not hypothetical: the repo's own `examples/react-vite-plugin/node_modules/@kanjou` contains exactly `plugin` and `react`, no `core`, and building that example with the current source plugin fails the same way.
- **Why it's a bug:** AOT compilation is the package's only supported path, and the emitted module is the package's product. The compiler itself introduces the import, so the plugin is responsible for making it resolvable (or for declaring the requirement). As shipped, following the README verbatim produces an app that cannot start in dev and cannot be built, for essentially every non-trivial catalog. Plain-text-only catalogs happen to work, which hides the problem in smoke tests.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/plugin/k-coreless.ts — layout copied from examples/react-vite-plugin:
  // app node_modules has @kanjou/react and @kanjou/plugin, but NOT @kanjou/core
  import fs from 'node:fs/promises'
  import path from 'node:path'
  import { createServer, build } from 'vite'
  import kanjou from '/home/user/architect/kanjou/packages/plugin/src/vite.ts'

  const repo = '/home/user/architect/kanjou/packages'
  const root = '/tmp/opencode/plugin/coreless'
  await fs.rm(root, { recursive: true, force: true })
  await fs.mkdir(path.join(root, 'locales'), { recursive: true })
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.mkdir(path.join(root, 'node_modules/@kanjou'), { recursive: true })
  await fs.symlink(path.join(repo, 'react'), path.join(root, 'node_modules/@kanjou/react'), 'dir')
  await fs.symlink(path.join(repo, 'plugin'), path.join(root, 'node_modules/@kanjou/plugin'), 'dir')
  await fs.writeFile(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
  await fs.writeFile(path.join(root, 'locales/en.ts'), "export default { greet: 'Hi {$name}', plain: 'Plain' }\n")
  await fs.writeFile(path.join(root, 'src/entry.js'), "import en from 'virtual:kanjou/en'\nexport const hi = en.greet\n")

  const server = await createServer({ root, configFile: false, logLevel: 'silent', appType: 'custom', server: { watch: {}, hmr: false }, plugins: [kanjou()] })
  await server.listen(0)
  const dev = await server.transformRequest('virtual:kanjou/en').catch((e: any) => ({ code: 'THREW ' + e.message }))
  console.log('dev:', String((dev as any)?.code).replace(/\n/g, ' ').slice(0, 200))
  await server.close()

  await build({ root, configFile: false, logLevel: 'silent', plugins: [kanjou()],
    build: { outDir: 'dist', minify: false, lib: { entry: 'src/entry.js', formats: ['es'], fileName: 'out' } } })
  ```
  Control: the identical script with an extra
  `await fs.symlink(path.join(repo, 'core'), path.join(root, 'node_modules/@kanjou/core'), 'dir')`
  passes. Repo-example confirmation (writes only to `/tmp`):
  `build({ root: 'examples/react-vite-plugin', configFile: false, plugins: [kanjou({ dts: false }), react()], build: { outDir: '/tmp/opencode/plugin/example-dist' } })`
  fails; the same call with `resolve: { alias: { '@kanjou/core': '<repo>/packages/core/dist/index.mjs' } }` prints `example build: OK`.
- **Actual output:**
  ```
  fixture: /tmp/opencode/plugin/coreless | app-level @kanjou: plugin,react
  dev virtual:kanjou/en -> THREW Failed to resolve import "@kanjou/core" from " virtual:kanjou/en". Does the file exist?
  build FAILED: Build failed with 1 error: | Error: [vite]: Rolldown failed to resolve import "@kanjou/core" from " virtual:kanjou/en". | This is most likely unintended because it can break your application at runtime. | If you do want to externalize this module explicitly add it to | `build.rolldownOptions.external`
  ```
  (the leading space before `virtual:kanjou/en` is the `\0` id prefix), and with `@kanjou/core` symlinked at app level:
  ```
  fixture: /tmp/opencode/plugin/coreless-with-core | app-level @kanjou: core,plugin,react
  dev virtual:kanjou/en -> import {rtVal as _rv} from "/@fs/home/user/architect/kanjou/packages/core/dist/index.mjs"; export default {greet:(v,r)=>`Hi ${_rv(r,v?.name,"{$name}")}`,plain:"Plain"}
  build OK
  ```
  The repo's own example:
  ```
  example build: FAILED
  Build failed with 1 error:
  Error: [vite]: Rolldown failed to resolve import "@kanjou/core" from " virtual:kanjou/uk".
  ```
  (Emitted by `packages/generator/dist/index.mjs` too — `grep -c "@kanjou/core"` finds it — so this is not a src/dist disagreement.)
- **Possible fix:** Make `@kanjou/core` a *required* peer of `@kanjou/plugin` (drop it from `peerDependenciesMeta.optional`, so pnpm/npm auto-install it) **and** have the plugin resolve the runtime import itself, e.g. in `resolveId` intercept `@kanjou/core` coming from a `virtual:kanjou/` importer and return the location resolved with `import.meta.resolve`/`createRequire(import.meta.url).resolve('@kanjou/core')` from the plugin package (which does not depend on it either — add it as a real dependency, or point at the generator's `@kanjou/core` peer). At minimum document `pnpm add @kanjou/core` in the README quick start and in `skills/kanjou`.
