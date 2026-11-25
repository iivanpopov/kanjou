# High — generator

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/high-generator.mjs`](../repro/high-generator.mjs).

---

### BUG-generator-17: Compiled locale modules are always ESM in a plain `.js` file, so they cannot be loaded at all in a `"type": "commonjs"` project (and not on Node 20.0–20.18 even without `type`)

- **Severity:** high
- **Location:** `packages/generator/src/generator.ts:309-323` (`writeFile`/`emitCompiled` write `<outDir>/<name>.js` with no module-format marker), `packages/generator/src/config.ts` (`compile.outDir` default `./generated`)
- **Repro:** [`repro/high-generator.mjs`](../repro/high-generator.mjs) — case `BUG-generator-17`.
- **What's wrong:** `emitCompiled()` writes the compiled ESM source (`import … from '@kanjou/core'; export default {…}`) to `<compile.outDir>/<locale>.js`. Nothing sets the file's module format: no `.mjs` extension, no sibling/`package.json` with `"type": "module"` in the output tree, and no check of the host package's `type`. Node derives a `.js` file's format from the nearest `package.json`, so the emitted artefact inherits the *user's* format. In a project whose `package.json` says `"type": "commonjs"` (a normal setting for Express/SSR/older Next or Remix projects) the generated file is parsed as CommonJS and fails on its first token on **every** Node version tested (20.20.2, 24.18.0, 26.5.0) — even when it is imported from a real `.mjs` consumer, because the format is decided by the imported file's package scope. On Node 20.0–20.18 (all allowed by the package's `engines.node: ">=20"`) it also fails for a package with **no** `type` field at all, because module-syntax detection was only backported in 20.19. The documented CLI workflow (`README.md:85-105`: `pnpm kanjou compile` then `import en from './generated/en.js'`) is therefore unusable for CJS users, and the failure is a raw `SyntaxError` originating inside the generated file with no mention of kanjou or of the `"type"` requirement. There is no compile-time warning and the CLI exits 0.
- **Why it's a bug:** The generator owns `compile.outDir` and emits the artefact, so it is responsible for the artefact being loadable in the runtime the project declares. Emitting ESM syntax into a `.js` file is only safe in projects that happen to be ESM (or in typeless projects on Node ≥20.19); in the explicit-CJS case it works on no Node version at all, which is a total failure of the only bundler-less workflow the package documents. (This confirms and sharpens the Round 1 "Unconfirmed" note, which only speculated about Node 20 in typeless packages; the explicit `"type": "commonjs"` case fails even on Node 26, so it is not version-dependent.)
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/mk20.mjs  (run with node mk20.mjs <none|commonjs|module>)
  import fs from 'node:fs'
  import path from 'node:path'

  const root = '/tmp/opencode/generator/fx20'
  const type = process.argv[2]
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules/@kanjou'), { recursive: true })
  fs.symlinkSync('/home/user/architect/kanjou/packages/core', path.join(root, 'node_modules/@kanjou/core'))
  fs.writeFileSync(path.join(root, 'locales/en.ts'), 'export default { greet: "Hello {$name}" }\n')
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ localesDir: './locales', dts: false }))
  const pkg: any = { name: 'fx20', private: true }
  if (type !== 'none') pkg.type = type
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg))
  fs.writeFileSync(path.join(root, 'esm-consumer.mjs'), "import en from './generated/en.js'\nconsole.log('[esm import] keys =', Object.keys(en))\n")
  fs.writeFileSync(path.join(root, 'cjs-consumer.cjs'), "const en = require('./generated/en.js')\nconsole.log('[cjs require] keys =', Object.keys(en))\n")
  fs.writeFileSync(path.join(root, 'cjs-import.cjs'), "import('./generated/en.js').then(ns => console.log('[cjs import()] keys =', Object.keys(ns))).catch(e => console.log('[cjs import()] THREW', e.code || e.name, ':', e.message.split('\\n')[0]))\n")

  const { createJiti } = await import('/home/user/architect/kanjou/packages/generator/node_modules/jiti/lib/jiti.mjs')
  const jiti = createJiti(import.meta.url)
  const { Generator } = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig } = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  await new Generator(getConfig({}, root)).compile()
  console.log('generated for package type =', type, '| node', process.version)
  ```
  Then, with `node mk20.mjs commonjs` (project package.json `"type": "commonjs"`):
  `node esm-consumer.mjs`, `node cjs-consumer.cjs`, `node cjs-import.cjs` on Node 20.20.2 / 24.18.0 / 26.5.0;
  and with `node mk20.mjs none` on Node 20.18.3.
- **Actual output:**
  ```
  generated for package type = commonjs | node v26.5.0
  ===== v20.20.2 / v24.18.0 / v26.5.0 (identical) =====
  --- esm-consumer.mjs ---
  /tmp/opencode/generator/fx20/generated/en.js:1
  import {rtVal as _rv} from '@kanjou/core';
  ^^^^^^

  SyntaxError: Cannot use import statement outside a module
      at wrapSafe (node:internal/modules/cjs/loader:1464:18)
      ...
  --- cjs-consumer.cjs ---
  /tmp/opencode/generator/fx20/generated/en.js:1
  import {rtVal as _rv} from '@kanjou/core';
  ^^^^^^

  SyntaxError: Cannot use import statement outside a module
  --- cjs-import.cjs ---
  [cjs import()] THREW SyntaxError : Cannot use import statement outside a module
  ```
  and for a package with no `type` field on Node 20.18.3 (allowed by `engines.node: ">=20"`):
  ```
  generated for package type = none | node v26.5.0
  == v20.18.3, package type absent ==
  /tmp/opencode/generator/fx20/generated/en.js:1
  import {rtVal as _rv} from '@kanjou/core';
  ^^^^^^

  SyntaxError: Cannot use import statement outside a module
  -- require --
  ... SyntaxError: Cannot use import statement outside a module
  -- import() --
  [cjs import()] THREW SyntaxError : Cannot use import statement outside a module
  ```
  (Control: the same fixture with `"type": "module"` loads on all three Node versions, and on Node ≥20.19 a typeless package is rescued by module-syntax detection, with a `MODULE_TYPELESS_PACKAGE_JSON` warning.)
- **Possible fix:** Make the emitted module format explicit instead of inheriting the host's: write `compile.outDir/package.json` containing `{"type":"module"}` (once, like `tsc`-style tooling does) or emit `.mjs` files (and update the docs/dts example to `./generated/en.mjs`); alternatively detect the host `package.json` `type` at compile time and fail with a `KanjouConfigError` explaining that the AOT workflow requires ESM, or emit a CJS variant when the host is CJS. At minimum document the requirement and warn in `kanjou compile`.
