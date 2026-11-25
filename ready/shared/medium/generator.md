# Medium — generator

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/medium-generator.mjs`](../repro/medium-generator.mjs).

---

### BUG-generator-2: `Generator.compile()` emits `.js` modules with no type declarations, so the documented CLI import fails `tsc`
- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:314-323` (`emitCompiled`); public workflow documented in `README.md:93-103`
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-2`.
- **What's wrong:** The CLI/AOT workflow (`kanjou compile`, then `import en from './generated/en.js'` as shown in the README) writes only `<locale>.js` files. No sibling `.d.ts`/`.d.mts` is emitted and the ambient `virtual:kanjou/*` declarations do not cover relative imports. In a normal `strict` TypeScript project (`allowJs` left at its default `false`), importing the compiled module is an error: `TS7016: Could not find a declaration file for module '../generated/en.js'`. `locales.kanjou.d.ts` only augments `Register` (message-key types for `t()`), it does not type the compiled module itself.
- **Why it's a bug:** The package's own README instructs users to import the generated `.js` module, but doing exactly that makes the project fail typechecking, and the imported `messages` value is `any`, so all the generated type information is unusable through that path.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/proj-cli/run.ts (fixture project: locales/en.ts, kanjou.config.json)
  import { createJiti } from 'jiti'
  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')
  const cfg = getConfig({}, '/tmp/opencode/generator/proj-cli')
  console.log('dts ->', await new Generator(cfg).emitDts())
  console.log('js  ->', (await new Generator(cfg).compile()).map((r: any) => r.outputFile))

  // /tmp/opencode/generator/proj-cli/src/use.ts (tsconfig: strict, bundler resolution)
  // import { createTranslate } from '@kanjou/core'
  // import en from '../generated/en.js'
  // const t = createTranslate({ locale: 'en', messages: en })
  // export const msg = t('hello', { name: 'Ann' })
  ```
- **Actual output:**
  ```
  dts -> [ '/tmp/opencode/generator/proj-cli/generated/locales.kanjou.d.ts' ]
  js  -> [ '/tmp/opencode/generator/proj-cli/generated/en.js' ]
  --- tsc ---
  src/use.ts(3,16): error TS7016: Could not find a declaration file for module '../generated/en.js'. '/tmp/opencode/generator/proj-cli/generated/en.js' implicitly has an 'any' type.
  exit=1
  ```
- **Possible fix:** Emit a declaration file per compiled module (e.g. `en.d.ts` containing `declare const messages: Readonly<Record<string, import('@kanjou/core').Message>>; export default messages`, or a precise `Messages`-backed type), or document/support `allowJs`, or document the `virtual:kanjou/*` path as the only supported typed import.

---

### BUG-generator-3: Generated `locales.kanjou.d.ts` hard-references `@kanjou/plugin/client`, which the generator cannot guarantee is installed
- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:427-433` (`clientTypes` + `/// <reference types="${clientTypes}" />` in `dtsToString`)
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-3`.
- **What's wrong:** Every generated declaration file starts with `/// <reference types="@kanjou/plugin/client" />` (or `@kanjou/plugin/client/core`), but `@kanjou/generator` and `@kanjou/cli` do not depend on `@kanjou/plugin` (the dependency goes the other way: plugin → generator). A user who follows the README's "compile ahead-of-time without a bundler plugin" workflow installs `@kanjou/cli` + `@kanjou/react` only, generates the dts, and — with TypeScript's default `skipLibCheck: false` — `tsc` fails with `TS2688: Cannot find type definition file for '@kanjou/plugin/client'`. Nothing in the CLI docs says the plugin package must also be installed. (`skipLibCheck: true` hides the error, but that is not the default and the skill docs only recommend it "when using `@kanjou/plugin`".)
- **Why it's a bug:** The generator emits an artifact that requires an optional unrelated package to typecheck. The reference exists only to declare `virtual:kanjou/*` modules, which the CLI-compile workflow does not use.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/repro-plugin-ref.ts
  // Fixture: CLI-only project — node_modules/@kanjou contains core+react but NOT plugin.
  import { createJiti } from 'jiti'
  import { execFileSync } from 'node:child_process'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-cli-only'
  const repo = '/home/user/architect/kanjou/packages'
  fs.rmSync(root, { recursive: true, force: true })
  for (const d of ['locales', 'src', 'node_modules/@kanjou']) fs.mkdirSync(path.join(root, d), { recursive: true })
  fs.symlinkSync(path.join(repo, 'core'), path.join(root, 'node_modules/@kanjou/core'))
  fs.symlinkSync(path.join(repo, 'react'), path.join(root, 'node_modules/@kanjou/react'))
  fs.symlinkSync(path.join(repo, 'react/node_modules/react'), path.join(root, 'node_modules/react'))
  fs.writeFileSync(path.join(root, 'locales/en.ts'), 'export default { hello: "Hello {$name}" }\n')
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'en', localesDir: './locales', dts: { outDir: './generated' } }))
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'esnext', module: 'esnext', moduleResolution: 'bundler', strict: true, noEmit: true, types: [] },
    include: ['src/**/*', 'generated/**/*'],
  }))
  fs.writeFileSync(path.join(root, 'src/app.ts'), "import type { Locale } from '@kanjou/core'\nexport const loc: Locale = 'en'\n")

  const cfg = getConfig({}, root)
  console.log('emitted dts:', await new Generator(cfg).emitDts())
  console.log('first line  :', fs.readFileSync(path.join(root, 'generated/locales.kanjou.d.ts'), 'utf8').split('\n')[0])
  try {
    console.log('tsc output  :', execFileSync('/home/user/architect/kanjou/node_modules/.bin/tsc', ['-p', root], { encoding: 'utf8' }).trim())
  } catch (err: any) {
    console.log('tsc output  :', String(err.stdout).trim())
    console.log('tsc exit    :', err.status)
  }
  ```
- **Actual output:**
  ```
  emitted dts: [ '/tmp/opencode/generator/fx-cli-only/generated/locales.kanjou.d.ts' ]
  first line  : /// <reference types="@kanjou/plugin/client" />
  tsc output  : fx-cli-only/generated/locales.kanjou.d.ts(1,23): error TS2688: Cannot find type definition file for '@kanjou/plugin/client'.
  tsc exit    : 1
  ```
- **Possible fix:** Only emit the triple-slash reference when it is actually resolvable/needed (e.g. plugin mode), ship the `virtual:kanjou/*` `declare module` blocks from a package the generator depends on (or inline them in the generated file), or document `@kanjou/plugin` as a hard requirement of the generated dts and add it to the CLI docs.

---

### BUG-generator-18: A locale/namespace whose messages object has a callable `then` message makes the emitted lazy loaders hang forever (thenable fork of `Promise<Messages>`)

- **Severity:** medium
- **Location:** `packages/generator/src/generator.ts:458-463` (`virtualLocalesToString`) and `packages/generator/src/generator.ts:466-475` (`virtualNamespacesToString`), both emitting `() => import(…).then((module) => module.default)`
- **Repro:** [`repro/medium-generator.mjs`](../repro/medium-generator.mjs) — case `BUG-generator-18`.
- **What's wrong:** The generated `virtual:kanjou/locales` map is `{ [locale]: () => import("virtual:kanjou/<locale>").then((module) => module.default) }`, and the same `.then((module) => module.default)` shape is used per namespace in `virtual:kanjou/namespaces`. A `.then` callback that returns the messages object makes the promise *adopt* that object; if the object has an own callable `then` (i.e. the catalog contains a message with the key `then` whose compiled value is a function — any message with an interpolation, markup, or select), the object is treated as a thenable and the promise machinery calls `messages.then(resolve, reject)` instead of resolving with it. The compiled message function is invoked as `then(resolve, reject)` (its `(values, context)` parameters), returns a string without calling `resolve`, and the promise **never settles**. `await locales[locale]()` / `await namespaces[l][ns]()` then hangs forever with no error, no timeout and no rejection. `then: 'Then'` (plain string, no expressions) is safe, so the failure depends only on the *message shape*, which makes it hard to spot in review. The emitted `locales` map object itself is also thenable if a locale is named `then` (its loader function becomes the map's `then`), so `await Promise.resolve(locales)`/`await import('virtual:kanjou/locales').then(m => m.default)` resolves to the wrong value/hangs as well.
- **Why it's a bug:** The generator's own documented lazy loader contract is `() => Promise<Messages>`, and the type is `Record<FlatLocale, () => Promise<Messages>>`. A perfectly legal catalog key (`then` is not reserved anywhere, and the loader engine accepts it) breaks that contract with an unbounded hang. A language switcher calling `await locales.next()` will leave the UI stuck on a spinner forever; no `KanjouError` is thrown, so the package's structured-error contract does not help. The same object would be fine if the generator returned it through a non-adopting wrapper.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/p9.ts
  import { createJiti } from 'jiti'
  import fs from 'node:fs'
  import path from 'node:path'

  const jiti = createJiti(import.meta.url)
  const { Generator }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/generator.ts')
  const { getConfig }: any = await jiti.import('/home/user/architect/kanjou/packages/generator/src/config.ts')

  const root = '/tmp/opencode/generator/fx-then'
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, 'locales/en'), { recursive: true })
  fs.writeFileSync(path.join(root, 'locales/en.ts'), `export default { hello: 'Hello', then: 'Then {$step}' } as const\n`)
  fs.writeFileSync(path.join(root, 'locales/fr.ts'), `export default { hello: 'Bonjour', then: 'Ensuite' } as const\n`)
  fs.writeFileSync(path.join(root, 'locales/en/common.ts'), `export default { save: 'Save' } as const\n`)
  fs.writeFileSync(path.join(root, 'locales/en/checkout.ts'), `export default { then: 'Then pay {$amount}' } as const\n`)
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'en', localesDir: './locales', dts: false }))
  fs.mkdirSync(path.join(root, 'node_modules/@kanjou'), { recursive: true })
  fs.symlinkSync('/home/user/architect/kanjou/packages/core', path.join(root, 'node_modules/@kanjou/core'))
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'fx-then', private: true, type: 'module' }))

  const gen = new Generator(getConfig({}, root))
  await gen.compile()
  const localesVm = await gen.virtual('locales')
  const namespacesVm = await gen.virtual('namespaces')
  console.log(localesVm.code)
  console.log(namespacesVm.code)

  // the emitted code is verbatim generator output; only the virtual ids are rewritten to real files
  const genDir = path.join(root, 'generated')
  fs.writeFileSync('/tmp/opencode/generator/then-locales.mjs', localesVm.code
    .replaceAll('"virtual:kanjou/en"', JSON.stringify(path.join(genDir, 'en.js')))
    .replaceAll('"virtual:kanjou/fr"', JSON.stringify(path.join(genDir, 'fr.js'))))
  fs.writeFileSync('/tmp/opencode/generator/then-namespaces.mjs', namespacesVm.code
    .replaceAll('"virtual:kanjou/en/common"', JSON.stringify(path.join(genDir, 'en/common.js')))
    .replaceAll('"virtual:kanjou/en/checkout"', JSON.stringify(path.join(genDir, 'en/checkout.js'))))

  const { default: locales } = await import('/tmp/opencode/generator/then-locales.mjs')
  const { default: namespaces } = await import('/tmp/opencode/generator/then-namespaces.mjs')
  const timeout = (ms: number) => new Promise((r) => setTimeout(() => r('<TIMEOUT>'), ms))
  const show = async (label: string, p: any) => {
    const v = await Promise.race([p, timeout(300)])
    console.log(label.padEnd(42), v === '<TIMEOUT>' ? '<promise never settles>' : JSON.stringify(v))
  }
  await show('locales["fr"]()', locales.fr())
  await show('locales["en"]()', locales.en())
  await show('namespaces.en.common()', namespaces.en.common())
  await show('namespaces.en.checkout()', namespaces.en.checkout())
  ```
- **Actual output:**
  ```
  export default {
    ["en"]: () => import("virtual:kanjou/en").then((module) => module.default),
    ["fr"]: () => import("virtual:kanjou/fr").then((module) => module.default)
  }
  export default {
    ["en"]: {
      ["checkout"]: () => import("virtual:kanjou/en/checkout").then((module) => module.default),
      ["common"]: () => import("virtual:kanjou/en/common").then((module) => module.default)
    }
  }
  en.default.then     typeof = function | is callable = true
  checkout.default.then typeof = function
  locales["fr"]() (plain `then` message)     {"hello":"Bonjour","then":"Ensuite"}
  locales["en"]() (`then` message with expr) <promise never settles>
  namespaces.en.common() (no then key)       {"save":"Save"}
  namespaces.en.checkout() (`then` w/ expr)  <promise never settles>
  control loader, no callable `then`         {"save":"Save"}
  ```
- **Possible fix:** Do not let the messages object be adopted by the promise. Return it wrapped, e.g. `() => import(…).then((module) => ({ messages: module.default }))` (and type the map as `() => Promise<{ messages: Messages }>`), or make the loader `async () => { const module = await import(…); return { messages: module.default } }`; or materialise the default export into a `null`-prototype/`then`-sanitised object (`{ ...module.default }` is not enough — spreading a callable `then` keeps it; `Object.assign(Object.create(null), module.default)` or `JSON`-like copy would, but loses message identity/functions semantics, so a wrapper is preferable). A generator-level check that rejects the id `then` (like the reserved `locales`/`namespaces` names) would also prevent the trap but is a breaking restriction on legal catalogs.
