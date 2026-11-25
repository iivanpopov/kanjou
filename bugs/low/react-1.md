# Low — react (chunk 1)

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/low-react-1.mjs`](../repro/low-react-1.mjs).

---

### BUG-react-1: `t.rich()` output is pre-keyed with the message's part index, so independent calls collide as siblings
- **Severity:** low
- **Location:** `packages/react/src/rich.ts:26-30,67,78`
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-1`.
- **What's wrong:** Every markup node that `formatRich()` builds gets `key: index`, where `index` is the node's offset in the message's `parts` array, and `formatRich()` returns that element directly when the message produced exactly one top-level node (`toNode()` at `rich.ts:26-30`). The key therefore leaks out of the message and is used by React as the child key at the call site. Two independent `t.rich()` calls for the same (or even different) single-node messages produce elements whose keys are both `"0"` (or both whatever the first markup offset is). Rendering them as siblings — the natural `items.map((id) => t.rich('msg', { id }))` list pattern — gives React duplicate keys. For multi-node messages `toNode()` wraps them in an *unkeyed* `Fragment` instead, which React also rejects in a list.
- **Why it's a bug:** React requires sibling keys to be unique and explicitly documents duplicate keys as unsupported ("children may be duplicated and/or omitted"). The caller cannot fix this: the key is baked into the returned element by package code (`key: index`), and `React.cloneElement` is not something a `t.rich()` user is expected to do. A helper that is meant to be dropped anywhere in the tree should not attach its internal positional keys to the value it returns.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-1.mjs
  // t.rich() output carries internal part-index keys, so independent calls collide as siblings.
  import { JSDOM } from 'jsdom'
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const k of ['window','document','HTMLElement','Element','Node','Event','MutationObserver','Text','Comment'])
    globalThis[k] = dom.window[k]
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const { createElement: h, act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { enrich } = await import('/home/user/architect/kanjou/packages/react/dist/index.mjs')
  const { createTranslate } = await import('/home/user/architect/kanjou/packages/core/src/index.ts')

  const t = enrich(
    createTranslate({
      locale: 'en',
      messages: {
        single: { parts: () => [
          { type: 'markup', kind: 'open', name: 'b' },
          { type: 'text', value: 'x' },
          { type: 'markup', kind: 'close', name: 'b' },
        ] },
        multi: { parts: () => [
          { type: 'markup', kind: 'open', name: 'b' }, { type: 'text', value: '1' },
          { type: 'markup', kind: 'close', name: 'b' }, { type: 'text', value: ' ' },
          { type: 'markup', kind: 'open', name: 'i' }, { type: 'text', value: '2' },
          { type: 'markup', kind: 'close', name: 'i' },
        ] },
      },
    }),
    { b: 'b', i: 'i' },
  )

  const warnings = []
  const realError = console.error
  console.error = (...a) => warnings.push(a.map(String).join(' ').split('\n')[0])

  const el = t.rich('single')
  console.log('single-node output element key =', JSON.stringify(el.key), '| type =', el.type)
  console.log('multi-node output type is Fragment?',
    t.rich('multi').type === Symbol.for('react.fragment'), '| key =', JSON.stringify(t.rich('multi').key))

  async function render(label, tree) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    warnings.length = 0
    await act(async () => { root.render(tree) })
    console.log(label, '=>', container.innerHTML)
    console.log('  react warnings:', JSON.stringify(warnings))
    await act(async () => { root.unmount() })
  }

  await render("items.map(() => t.rich('single'))", h('ul', null, ['a','b'].map(() => t.rich('single'))))
  await render("items.map(() => t.rich('multi'))", h('ul', null, ['a','b'].map(() => t.rich('multi'))))

  console.error = realError
  ```
- **Actual output:**
  ```
  single-node output element key = "0" | type = b
  multi-node output type is Fragment? true | key = null
  items.map(() => t.rich('single')) => <ul><b>x</b><b>x</b></ul>
    react warnings: ["Encountered two children with the same key, `%s`. Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version. 0"]
  items.map(() => t.rich('multi')) => <ul><b>1</b> <i>2</i><b>1</b> <i>2</i></ul>
    react warnings: ["Each child in a list should have a unique \"key\" prop.%s%s See https://react.dev/link/warning-keys for more information. "]
  ```
- **Possible fix:** keep keys only *inside* the node tree (the `Fragment` that `toNode()` creates for sibling text/markup), and return an unkeyed element/`Fragment` from `formatRich()`; or expose the top-level node inside a wrapper component (so React, not the message layout, owns the outer identity). Document that callers must key `t.rich()` results in lists and stop returning a keyed element from a non-component helper.

---

### BUG-react-3: The package's 311-line test suite is never run: no `test` script, and it imports the gitignored `dist` build
- **Severity:** low
- **Location:** `packages/react/package.json:29-32`, `packages/react/src/react.test.ts:12-21`
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-3`.
- **What's wrong:** `packages/react/package.json` defines only `build` and `prepublishOnly`; there is no `test` script, so the workspace-wide `pnpm -r --if-present test` silently skips `@kanjou/react` (core, which does have `test: vitest run`, is the only package whose tests run). Additionally every import in `react.test.ts` targets `../dist/index.mjs` / `../dist/server.mjs`, and `dist/` is git-ignored, so even a manual `node --test src/react.test.ts` on a fresh checkout fails with `ERR_MODULE_NOT_FOUND` before running a single assertion. When `dist` does exist the suite validates the previously built bundle, not the sources under review.
- **Why it's a bug:** tests are the regression net for exactly the provider/rich/server behaviour this package exposes; today none of them execute in CI or in a clean checkout, and stale `dist` can hide source regressions. (`dist` is also generated by `prepublishOnly`, so a fresh clone has no `dist` at all.)
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-3.mjs
  import { copyFileSync, mkdirSync, rmSync, symlinkSync, readFileSync } from 'node:fs'
  import { execFileSync } from 'node:child_process'

  const pkg = JSON.parse(readFileSync('/home/user/architect/kanjou/packages/react/package.json', 'utf8'))
  const rootPkg = JSON.parse(readFileSync('/home/user/architect/kanjou/package.json', 'utf8'))
  console.log('packages/react scripts =', JSON.stringify(pkg.scripts))
  console.log('root test script       =', JSON.stringify(rootPkg.scripts.test))
  console.log('has "test" script?     =', Object.hasOwn(pkg.scripts, 'test'))

  // Simulate a fresh checkout: dist/ is gitignored and therefore absent.
  const dir = '/tmp/opencode/react/fresh'
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir + '/src', { recursive: true })
  copyFileSync('/home/user/architect/kanjou/packages/react/src/react.test.ts', dir + '/src/react.test.ts')
  symlinkSync('/home/user/architect/kanjou/packages/react/node_modules', dir + '/node_modules')

  try {
    execFileSync(process.execPath, ['--import', '/tmp/opencode/_harness/register.mjs', '--test', dir + '/src/react.test.ts'], { encoding: 'utf8', stdio: 'pipe' })
  } catch (e) {
    console.log(e.stdout || ''); console.log(e.stderr || ''); console.log('exit code:', e.status)
  }
  ```
- **Actual output:**
  ```
  packages/react scripts = {"build":"tsdown","prepublishOnly":"pnpm build"}
  root test script       = "pnpm -r --if-present test"
  has "test" script?     = false

  node:internal/modules/run_main:107
      triggerUncaughtException(
      ^
  Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/opencode/react/fresh/dist/index.mjs' imported from /tmp/opencode/react/fresh/src/react.test.ts
      at finalizeResolution (node:internal/modules/esm/resolve:272:11)
      at moduleResolve (node:internal/modules/esm/resolve:879:10)
      at defaultResolve (node:internal/modules/esm/resolve:1006:11)
      at nextResolve (node:internal/modules/esm/hooks:769:28)
      at resolve (file:///tmp/opencode/_harness/resolve-ts.mjs:3:18)
      at nextResolve (node:internal/modules/esm/hooks:769:28)
      at AsyncLoaderHooksOnLoaderHookWorker.resolve (node:internal/modules/esm/loader:265:30)
      at MessagePort.handleMessage (node:internal/modules/esm/worker:251:24)
      at [nodejs.internal.kHybridDispatch] (node:internal/event_target:856:20)
      at MessagePort.<anonymous> (node:internal/per_context/messageport:23:28) {
    code: 'ERR_MODULE_NOT_FOUND',
    url: 'file:///tmp/opencode/react/fresh/dist/index.mjs'
  }

  Node.js v26.5.0
  ✖ /tmp/opencode/react/fresh/src/react.test.ts (109.804845ms)
  ℹ tests 1
  ℹ suites 0
  ℹ pass 0
  ℹ fail 1
  ℹ cancelled 0
  ℹ skipped 0
  ℹ todo 0
  ℹ duration_ms 115.404013

  ✖ failing tests:

  test at fresh/src/react.test.ts:1:1
  ✖ /tmp/opencode/react/fresh/src/react.test.ts (109.804845ms)
    'test failed'


  exit code: 1
  ```
- **Possible fix:** add `"test": "node --test src/"` (or a vitest config) to `packages/react/package.json`, and import the sources under test (`./index`, `./server`, …) instead of `../dist/*`. If the build output really must be tested, add an explicit build step to the test script and document it.

---

### BUG-react-4: `<TranslateProvider>` accepts a missing `messages` object and fails later with an opaque core `TypeError` instead of the library's structured error
- **Severity:** low
- **Location:** `packages/react/src/react.tsx:65-68,91-103` (contrast `packages/react/src/server.ts:26-34`)
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-4`.
- **What's wrong:** `TranslateProvider` forwards `messages` to `createTranslate()` without checking it. If it is `undefined` (or `null`) the provider itself renders fine; the first `t(...)`/`t.rich(...)` call in a descendant then throws `TypeError: Cannot convert undefined or null to object` from core's `resolveMessage` (`Object.hasOwn(messages, id)`), with a stack that points into `@kanjou/core` and no mention of the provider or locale. The server entry validates the exact same situation and throws `KanjouReactError: No resources defined for locale "xx". Available locales: en.`
- **Why it's a bug:** this is reachable in a fully typed app because indexed access is unchecked: the repo's own Next.js example does `const locale = (cookie.get('locale')?.value as Locale) || 'en'` and then `messages={resources[locale]}` / `messages: Record<Locale, Record<string, Message>>`, so a bogus cookie value yields `undefined` with no TS error. The docs promise structured `KanjouError`s with locale context for missing resources; instead the client provider crashes with an unrelated `TypeError` on the consumer's first render (and would do the same on the server render, producing a 500). `defineTranslate` already shows the correct behaviour for the same input.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-4.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TranslateProvider, useTranslate, KanjouReactError } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { defineTranslate } from '/home/user/architect/kanjou/packages/react/dist/server.mjs'

  function Consumer() {
    const t = useTranslate()
    return h('span', null, t('hello'))
  }

  // Same shape as examples/next/app/page.tsx + intl-provider.tsx: locale comes from a cookie
  // (`as Locale`), so `resources[locale]` can be undefined while the type says otherwise.
  const resources = { en: { hello: 'Hi' } }
  const localeFromCookie = 'xx'

  try {
    console.log(renderToStaticMarkup(h(TranslateProvider, {
      locale: localeFromCookie, messages: resources[localeFromCookie], children: h(Consumer),
    })))
  } catch (error) {
    console.log('TranslateProvider ->', error.constructor.name + ':', error.message)
    console.log('  instanceof KanjouReactError =', error instanceof KanjouReactError)
  }

  const getTranslate = defineTranslate({ resources })
  try {
    getTranslate(localeFromCookie)
  } catch (error) {
    console.log('defineTranslate   ->', error.constructor.name + ':', error.message)
    console.log('  instanceof KanjouReactError =', error instanceof KanjouReactError)
  }
  ```
- **Actual output:**
  ```
  TranslateProvider -> TypeError: Cannot convert undefined or null to object
    instanceof KanjouReactError = false
  defineTranslate   -> KanjouReactError: No resources defined for locale "xx". Available locales: en.
    instanceof KanjouReactError = true
  ```
- **Possible fix:** validate `messages` in `TranslateProvider` (root or inherited) and throw a `KanjouReactError` with `locale`/`availableLocales` details, mirroring `defineTranslate`; ideally also validate that the resolved locale exists in the resolved messages object when it is known.

---

### BUG-react-5: `formatRich()` recurses once per open tag with no depth limit, so a valid compiled message with ~4000 nested tags throws `RangeError` in `t.rich()` while `t()` renders it
- **Severity:** low
- **Location:** `packages/react/src/rich.ts:42-90` (`consume` recurses at `rich.ts:75`, `rich.ts:96`)
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-5`.
- **What's wrong:** `consume()` handles an open tag by calling itself for the tag's children, so stack depth is proportional to markup nesting depth. Nothing limits that depth: the MF2 parser and generator accept arbitrarily deep nesting and `partsToString()` (the `t()` path) walks the resulting parts array iteratively. At ~4000 nested `{#b}` tags (tested 4000/4500/5000, all fail; 3000-3500 still works) the rich path dies with `RangeError: Maximum call stack size exceeded` from `findComponent`/`consume`. React's own server renderer is fine at 20 000 nested elements, so the limit is entirely the package's recursive tree builder. The `RangeError` also escapes as a raw error: it is not a `KanjouFormatError`, has no `messageId`/`locale`, and for SSR it becomes a 500 for the whole page.
- **Why it's a bug:** a message compiled from the project's own source syntax (`compileMessages`) is accepted by the compiler and renders correctly through `t()`/`t.parts()`, but `t.rich()` — the documented way to render markup — crashes. Because catalogs are frequently outside the app's code review, one deeply nested (e.g. generated or copy-pasted) entry takes the page down at render time with an error that does not identify the message. Either the parser should enforce a documented nesting limit with a structured error, or `consume` should be iterative.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-5.mjs
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { enrich } from '/home/user/architect/kanjou/packages/react/src/enrich.ts'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const depth = 4000
  const source = '{#b}'.repeat(depth) + 'y' + '{/b}'.repeat(depth)
  await writeFile('/tmp/opencode/react/nested.mjs', compileMessages({ deep: source }))
  const { default: messages } = await import('/tmp/opencode/react/nested.mjs')
  const parts = messages.deep.parts()
  console.log('compiled message kind:', Object.keys(messages.deep).join(','), '| parts:', parts.length)

  const t = enrich(createTranslate({ locale: 'en', messages }), { b: 'b' })
  console.log('t()      =>', JSON.stringify(t('deep')))
  try {
    console.log('t.rich() =>', renderToStaticMarkup(h('div', null, t.rich('deep'))).length, 'chars')
  } catch (error) {
    console.log('t.rich() => THREW', error.constructor.name + ':', error.message.split('\n')[0])
    console.log('  rich.ts frame:', (error.stack || '').split('\n').find((l) => l.includes('rich.ts'))?.trim())
  }
  ```
- **Actual output:**
  ```
  source length: 32001 | depth: 4000
  compiled message kind: parts
  parts count: 8001 | first: {"type":"markup","kind":"open","name":"b"} | last: {"type":"markup","kind":"close","name":"b"}
  t()         => "y"
  t.rich()    => THREW RangeError: Maximum call stack size exceeded
    rich.ts frame: at findComponent (file:///home/user/architect/kanjou/packages/react/src/rich.ts:34:23)
  ```
  (With `renderToStaticMarkup` on the same tree React renders 20 000 nested elements without error, and `formatRich()` alone throws the same `RangeError` before React is involved.)
- **Possible fix:** make `consume` iterative (an explicit open-tag stack), or cap nesting (e.g. `if (depth > MAX) throw new KanjouReactError(...)` naming the tag) and wrap rich failures in `KanjouFormatError` with `messageId`/`locale` like core's text path.

---

### BUG-react-6: A falsy entry in a message's parts array silently truncates the rich output, while `t()` reports the same message as a structured formatting error
- **Severity:** low
- **Location:** `packages/react/src/rich.ts:50-52` (`const part = parts[index]; if (!part) break`)
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-6`.
- **What's wrong:** `consume()` treats any falsy part (`undefined`, `null`, an array hole) as the end of the message and `break`s, discarding every remaining part. `t()` on the very same message (core `partsToString` → `partToText`) throws `KanjouFormatError: Failed to format message "m" for locale "en"` with a `TypeError` cause. So the text path refuses to render an invalid parts array, while `t.rich()` renders a *truncated* translation with no warning and no error. This is reachable through the documented `toParts()` hook: a custom function that returns a sparse array (the compiler spreads it, turning holes into `undefined` entries), or any producer that yields `undefined`, makes every part after the hole silently disappear from the UI — here both `TAIL` and ` after` are dropped.
- **Why it's a bug:** silently dropping the tail of a translation is worse than failing: the user sees a plausible but wrong string (`before `) and nothing in logs/errors points at the message. The two render paths disagree about whether the input is valid, so a test using `t()` passes while the UI rendered with `t.rich()` is wrong. If truncation is intentional defensive behaviour it must at least be the same on both paths (and documented), not silent data loss in only one.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-6b.mjs
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { enrich } from '/home/user/architect/kanjou/packages/react/src/enrich.ts'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  // The documented custom-function hook returns a sparse parts array.
  await writeFile('/tmp/opencode/react/msgs7.mjs', compileMessages({ m: 'before {:sparse} after' }))
  const { default: messages } = await import('/tmp/opencode/react/msgs7.mjs')
  const sparse = []
  sparse[1] = { type: 'text', value: 'TAIL' }
  const sparseFn = () => ({ type: 'x', toParts: () => sparse })

  const t = enrich(createTranslate({ locale: 'en', messages, options: { functions: { sparse: sparseFn } } }))
  console.log('parts:', JSON.stringify(t.parts('m')), '| length:', t.parts('m').length)
  try { console.log('t()      =>', JSON.stringify(t('m'))) }
  catch (e) { console.log('t()      => THREW', e.constructor.name + ':', e.message, '| messageId =', e.messageId) }
  console.log('t.rich() =>', renderToStaticMarkup(h('div', null, t.rich('m'))))
  ```
- **Actual output:**
  ```
  parts: [{"type":"text","value":"before "},null,{"type":"text","value":"TAIL"},{"type":"text","value":" after"}] | length: 4
  t()      => THREW KanjouFormatError: Failed to format message "m" for locale "en" | messageId = m
  t.rich() => <div>before </div>
  ```
  (Both `TAIL` and ` after` are silently lost. The same happens for a `{parts: ...}` message that yields a hole: `t.rich("hole")` renders `<div>first <b>bold</b></div>` while `t("hole")` throws `KanjouFormatError ... | cause = TypeError: Cannot read properties of undefined (reading 'type')`.)
- **Possible fix:** mirror the text path — throw `KanjouFormatError` (wrapped like `formatMessageParts`) on a non-object part, or skip just that entry (`index++; continue`) instead of ending the message, and only stop at `index >= parts.length`.

---

### BUG-react-8: `t.rich()` crashes with a raw `TypeError` when a catalog entry's `parts()` is not an array (and for primitive part entries), while `t()` reports a structured `KanjouFormatError`
- **Severity:** low
- **Location:** `packages/react/src/enrich.ts:35-37`, `packages/react/src/rich.ts:7`
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-8`.
- **What's wrong:** `enrich()`'s rich path does `const parts = t.parts(id, values); if (parts.length === 0) …` with no `Array.isArray` check, and `formatRich()`'s `toText()` does `'parts' in part` without checking that the entry is an object. A catalog entry whose `parts()` returns `undefined`/`null` (hand-written `Message` objects, JS/JSON catalogs, a custom-function `toParts` hook that returns nothing, or output from an older compiler) throws `TypeError: Cannot read properties of undefined (reading 'length')` from `enrich.ts:36`; an array containing a primitive part throws `TypeError: Cannot use 'in' operator to search for 'parts' in …` from `rich.ts:7`. `t()` on the *same* message wraps both failures as `KanjouFormatError` with `messageId`/`locale`, so the two render paths disagree about whether the catalog is usable.
- **Why it's a bug:** catalogs are data, not type-checked code at the point where they are consumed (JSON/JS loaders, CMS output, lazily merged catalogs, generated output from another version). A test that asserts with `t()` passes while the component that actually renders with `t.rich()` crashes the page; the crash is a raw `TypeError` with no `messageId`/`locale`, React reports only "The above error occurred in <Component>", and on SSR it becomes an opaque 500. At minimum the failure should be the same structured error on both paths, not a raw engine error on the one path that is used for markup.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-8.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { enrich } from '/home/user/architect/kanjou/packages/react/src/enrich.ts'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const messages = {
    ok: 'fine',
    // A hand-written / JS-loaded catalog entry that returns nothing from parts().
    noParts: { parts: () => undefined },
    // A parts array holding a primitive part.
    primitivePart: { parts: () => ['raw string part'] },
  }
  const t = enrich(createTranslate({ locale: 'en', messages }))

  for (const id of ['ok', 'noParts', 'primitivePart']) {
    try { console.log(`t(${id})         ->`, JSON.stringify(t(id))) }
    catch (e) { console.log(`t(${id})         -> THREW ${e.constructor.name}: ${e.message} | messageId=${e.messageId}`) }
    try { console.log(`t.rich(${id})    ->`, renderToStaticMarkup(h('div', null, t.rich(id)))) }
    catch (e) { console.log(`t.rich(${id})    -> THREW ${e.constructor.name}: ${e.message} | messageId=${e.messageId}`) }
  }
  ```
- **Actual output:**
  ```
  t(ok)         -> "fine"
  t.rich(ok)    -> <div>fine</div>
  t(noParts)         -> THREW KanjouFormatError: Failed to format message "noParts" for locale "en" | messageId=noParts
  t.rich(noParts)    -> THREW TypeError: Cannot read properties of undefined (reading 'length') | messageId=undefined
  t(primitivePart)         -> THREW KanjouFormatError: Failed to format message "primitivePart" for locale "en" | messageId=primitivePart
  t.rich(primitivePart)    -> THREW TypeError: Cannot use 'in' operator to search for 'parts' in raw string part | messageId=undefined
  ```
- **Possible fix:** treat a non-array `parts()` result like core's text path (`throw new KanjouFormatError(...)` with the id/locale and original error as `cause`) and validate/skip non-object part entries in `toText`/`consume` instead of using unguarded `in`/property access. Note this is separate from BUG-react-6 (which is about a *valid* array containing a hole being silently truncated at `rich.ts:50-52`).

---

### BUG-react-12: `TranslateProvider`'s locale check is a truthiness test, so a supplied empty locale is reported as a missing prop and every other invalid tag is accepted until `Intl` throws

- **Severity:** low
- **Location:** `packages/react/src/react.tsx:53-58`
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-12`.
- **What's wrong:** `resolvedLocale` is computed as `locale ?? parent?.locale` and then validated with `if (!resolvedLocale) throw new KanjouReactError('TranslateProvider requires a `locale` prop when not nested inside another TranslateProvider.')`. `Locale` is `string` (`packages/core/src/types.ts:222`), so `''` is a type-valid, reachable value — an empty `locale=` cookie read through `cookieStore.get('locale')?.value` (the pattern in `examples/next/app/page.tsx:12`), an empty env var, or `''` from a loader all produce it. `'' ?? parent` preserves `''`, the truthiness test then claims the prop is missing, and the thrown error's `locale` field is `undefined`. Conversely, every non-empty invalid tag (`' '`, `'not a locale'`, a lone surrogate) passes the check: the provider renders, `t('hi')` returns the message, and the first `t.number`/`t.date` in that subtree throws a raw `RangeError: Invalid language tag: …` from `Intl` *during render*. `defineTranslate` on the same input produces the structured `KanjouReactError: No resources defined for locale ""…`, so the two documented entry points diagnose the same bad input differently.
- **Why it's a bug:** the thrown message is factually wrong for a reachable input: the app did pass a `locale`, and the diagnosis sends the developer looking for a missing prop. The second half is the same lack of validation from the other side: nothing checks that the tag is a usable BCP-47 tag, so a bad value surfaces later as a raw `RangeError` inside a render with no `KanjouReactError`/`locale` (the raw-`Intl`-helper `RangeError` itself is already noted in `BUGS-core.md` Unconfirmed; the react-specific defect is that `TranslateProvider` advertises validation it does not do and mislabels its own failure). Both symptoms come from the same one-line falsiness check.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-12.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TranslateProvider, useTranslate } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { defineTranslate } from '/home/user/architect/kanjou/packages/react/dist/server.mjs'
  import { createTranslate } from '@kanjou/core'

  function Consumer() {
    const t = useTranslate()
    let number
    try { number = t.number(1234.5) } catch (e) { number = `THREW ${e.constructor.name}: ${e.message}` }
    return h('b', null, `locale=${JSON.stringify(t.locale)} hi=${JSON.stringify(t('hi'))} number=${number}`)
  }

  for (const locale of ['', ' ', 'not a locale', '\uD800']) {
    const label = `locale=${JSON.stringify(locale)}`
    try {
      console.log(`${label.padEnd(24)} provider =>`, renderToStaticMarkup(
        h(TranslateProvider, { locale, messages: { hi: 'Hi' } }, h(Consumer)),
      ))
    } catch (e) {
      console.log(`${label.padEnd(24)} provider => THREW ${e.constructor.name}: ${e.message.split('\n')[0]}`)
      console.log(`${''.padEnd(24)}            locale field = ${JSON.stringify(e.locale)}`)
    }
    try {
      const t = createTranslate({ locale, messages: { hi: 'Hi' } })
      let number; try { number = t.number(1234.5) } catch (e) { number = `THREW ${e.constructor.name}` }
      console.log(`${''.padEnd(24)} core     => t.locale=${JSON.stringify(t.locale)} hi=${JSON.stringify(t('hi'))} number=${number}`)
    } catch (e) { console.log(`${''.padEnd(24)} core     => THREW ${e.constructor.name}`) }
    try { defineTranslate({ resources: { en: { hi: 'Hi' } } })(locale) }
    catch (e) { console.log(`${''.padEnd(24)} server   => THREW ${e.constructor.name}: ${e.message}`) }
  }
  ```
- **Actual output:**
  ```
  locale=""                provider => THREW KanjouReactError: TranslateProvider requires a `locale` prop when not nested inside another TranslateProvider.
                                      locale field = undefined
                           core     => t.locale="" hi="Hi" number=THREW RangeError
                           server   => THREW KanjouReactError: No resources defined for locale "". Available locales: en.
  locale=" "               provider => <b>locale=&quot; &quot; hi=&quot;Hi&quot; number=THREW RangeError: Invalid language tag:  </b>
                           core     => t.locale=" " hi="Hi" number=THREW RangeError
                           server   => THREW KanjouReactError: No resources defined for locale " ". Available locales: en.
  locale="not a locale"    provider => <b>locale=&quot;not a locale&quot; hi=&quot;Hi&quot; number=THREW RangeError: Invalid language tag: not a locale</b>
                           core     => t.locale="not a locale" hi="Hi" number=THREW RangeError
                           server   => THREW KanjouReactError: No resources defined for locale "not a locale". Available locales: en.
  locale="\ud800"          provider => <b>locale=&quot;\ud800&quot; hi=&quot;Hi&quot; number=THREW RangeError: Invalid language tag: ���</b>
                           core     => t.locale="\ud800" hi="Hi" number=THREW RangeError
                           server   => THREW KanjouReactError: No resources defined for locale "�". Available locales: en.
  ```
- **Possible fix:** distinguish "absent" from "empty/invalid" explicitly (`locale === undefined` when there is no parent), then validate the value: reject a non-string/empty value with a `KanjouReactError` that includes the offending `locale`, and validate the tag once with `Intl.getCanonicalLocales(locale)` (or let `Intl` throw but wrap it) so an unusable tag fails at the provider boundary with a structured error instead of inside the first `t.number`/`t.date` render.
