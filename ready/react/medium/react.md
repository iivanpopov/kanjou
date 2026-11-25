# Medium — react

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/medium-react.mjs`](../repro/medium-react.mjs).

---

### BUG-react-2: MF2 markup options are spread straight into React props — valid messages like `{#span style=|color:red|}…{/span}` crash rendering and `dangerouslySetInnerHTML` is honoured
- **Severity:** medium
- **Location:** `packages/react/src/rich.ts:63-79`
- **Repro:** [`repro/medium-react.mjs`](../repro/medium-react.mjs) — case `BUG-react-2`.
- **What's wrong:** `formatRich()` passes the message's `part.options` object through unchanged as JSX props (`{...part.options, key: index}`, with only `children` stripped for standalone tags). The compiled output of a perfectly valid MF2 markup attribute is a plain string (`@kanjou/generator` emits `options:{style:"color:red"}` for `{#span style=|color:red|}Hi{/span}`), but React's `style` prop must be an object and `ref` must be a function/ref object. Both throw during render. Because the crash happens in React's renderer, it also fails SSR (`renderToStaticMarkup` throws). The same pass-through also means a message can set `dangerouslySetInnerHTML`: a standalone `{#raw dangerouslySetInnerHTML=$html/}` with a registered `raw` element renders the caller-supplied `{ __html }` string as raw HTML, so catalog content can opt into HTML injection.
- **Why it's a bug:** the documented contract is "render MF2 markup using React components (`Fragment` fallback for unregistered tags)". Translators write MF2 attributes, not React props; `style`/`class`/`ref` are the normal HTML attribute names, and `style=|…|` is a legal MF2 literal that the project's own generator compiles without complaint. Today such a catalog entry takes the whole page down at render time (and hard-fails on the server), and no error points at the message or tag. The `dangerouslySetInnerHTML` pass-through additionally makes "which message ids can inject raw HTML" a property of the (often externally managed) catalog rather than of app code.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-2.mjs
  // Valid MF2 messages compiled by the real @kanjou/generator, then rendered with t.rich.
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { enrich } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const messages = {
    styled: '{#span style=|color:red|}Hi{/span}',
    raw: '{#raw dangerouslySetInnerHTML=$html/}',
    klass: '{#span class=|promo|}Hi{/span}',
  }
  await writeFile('/tmp/opencode/react/msgs.mjs', compileMessages(messages))
  const { default: compiled } = await import('/tmp/opencode/react/msgs.mjs')

  const t = enrich(createTranslate({ locale: 'en', messages: compiled }), { span: 'span', raw: 'div' })

  const warnings = []
  const realError = console.error
  console.error = (...a) => warnings.push(a.map(String).join(' ').split('\n')[0])

  console.log('parts for "styled":', JSON.stringify(compiled.styled.parts()))
  try {
    console.log('styled =>', renderToStaticMarkup(h('p', null, t.rich('styled'))))
  } catch (error) {
    console.log('styled THREW:', error.constructor.name, '-', error.message.split('\n')[0])
  }
  try {
    console.log('raw (untrusted value) =>', renderToStaticMarkup(
      h('p', null, t.rich('raw', { html: { __html: '<img src=x onerror=alert(1)>' } })),
    ))
  } catch (error) {
    console.log('raw THREW:', error.constructor.name, '-', error.message.split('\n')[0])
  }
  try {
    console.log('klass =>', renderToStaticMarkup(h('p', null, t.rich('klass'))))
  } catch (error) {
    console.log('klass THREW:', error.constructor.name, '-', error.message.split('\n')[0])
  }
  console.log('react warnings:', JSON.stringify(warnings))
  console.error = realError
  ```
- **Actual output:**
  ```
  parts for "styled": [{"type":"markup","kind":"open","name":"span","options":{"style":"color:red"}},{"type":"text","value":"Hi"},{"type":"markup","kind":"close","name":"span"}]
  styled THREW: Error - The `style` prop expects a mapping from style properties to values, not a string. For example, style={{marginRight: spacing + 'em'}} when using JSX.
  raw (untrusted value) => <p><div><img src=x onerror=alert(1)></div></p>
  klass => <p><span class="promo">Hi</span></p>
  react warnings: ["Invalid DOM property `%s`. Did you mean `%s`? class className"]
  ```
- **Possible fix:** normalise/allow-list markup options before handing them to React (at minimum drop or special-case React-only names such as `ref`, `key`, `dangerouslySetInnerHTML`, `children`; coerce `style` strings into objects, or document that options are React props and map HTML attribute names). Never let catalog-controlled names reach `dangerouslySetInnerHTML` implicitly; require an explicit component for that. Wrap failures in a `KanjouFormatError` that names the message id and tag so a bad catalog entry is diagnosable.

---

### BUG-react-21: Every nested `<TranslateProvider>` clones the whole inherited catalog into a new object, so mount/SSR cost and memory scale with catalog size × nesting depth (quadratically when each level adds its own keys), even when the nested provider adds no messages

- **Severity:** medium
- **Location:** `packages/react/src/react.tsx:61-68` (`const parentMessages = parent?.messages`; `mergedMessages = useMemo(() => (parentMessages ? { ...parentMessages, ...messages } : messages), …)`)
- **Repro:** [`repro/medium-react.mjs`](../repro/medium-react.mjs) — case `BUG-react-21`.
- **What's wrong:** A nested provider always evaluates `{ ...parentMessages, ...messages }` whenever it has a parent — there is no "child adds nothing" fast path and no identity check, unlike `mergeRecord()` used two lines below for `functions`/`components` (`mergeRecord` returns the parent object untouched when the child value is absent). The spread enumerates every own key of the parent's *already merged* catalog and copies it into a fresh dictionary-mode object, which the provider then keeps alive in `providerState.messages`, passes to `createTranslate`, and exposes to `useTranslate().messages`. Consequences, all measured with a 100 000-key catalog and **one** consumer:
  - each nesting level adds ~6 MB of retained memory and ~30–120 ms of mount time even though the level passes `messages={{}}` (the shape the type forces on anyone who only wants to scope `locale`/`components`, see BUG-react-19) or even the *same catalog object* as its parent;
  - 10 nested levels cost 546 ms and 60.1 MB retained on the client, and 542 ms + 135 MB transient heap **per `renderToString` request**; the same tree with no nested provider costs 0.2 ms and 0.1 MB;
  - when catalogues are feature-scoped (each level adds its own 5 000 keys, the documented nesting use case) the tree stores 5 000·depth·(depth+1)/2 entries — 20 levels = 1 050 000 stored entries, 407.8 ms and 49.5 MB for one consumer, vs 1.8 ms / 0.19 MB for one level — i.e. quadratic total time and memory in nesting depth;
  - a re-render that replaces the `messages` prop with a new (equal) object — the normal SSR/loader/route pattern — redoes the whole copy at every level (541 ms, 203.6 MB heap for 10 levels × 100k), whereas a locale switch with a stable catalog object stays at 1.9 ms.
- **Why it's a bug:** the documented semantics are a *shallow merge of the child's catalog over the parent's* (`skills/kanjou/references/runtime-api.md`: "Nested `<TranslateProvider>` … shallow-merges `messages` … with the parent provider"), so the only work a level should do is merging the keys it contributes; here every level pays for the entire ancestor catalog, and a level that contributes zero keys still pays the full price. The API encourages deep nesting (locale/component scoping, feature catalogs) and BUG-react-19 forces `messages={{}}` for the inherit-only case, so the worst case is also the shape users are pushed into. Unlike a leak, the copies are released after unmount, but during SSR they are live per request: 10 levels × 100k keys allocates ~135 MB and blocks the event loop for ~0.5 s per request, which is a direct availability problem for concurrent server rendering (and a client-side long task on mount). The three-branch `mergeRecord` directly below shows the intended pattern; `messages` is the only merged field that always copies.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-21.mjs
  // One 100k-key catalog inherited through 0/1/5/10 providers (each nested level contributes {}),
  // plus the per-level-catalog case and a check that every level keeps its own copy.
  import { JSDOM } from 'jsdom'
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const k of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'MutationObserver', 'Text', 'Comment'])
    globalThis[k] = dom.window[k]
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const { createElement: h, act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { renderToString } = await import('react-dom/server')
  const { TranslateProvider, useTranslate } = await import('/home/user/architect/kanjou/packages/react/dist/index.mjs')

  const heapMB = () => +(process.memoryUsage().heapUsed / 1048576).toFixed(2)
  function catalog(prefix, n) {
    const m = {}
    for (let i = 0; i < n; i++) m[prefix + '.' + i] = 'message text ' + i
    return m
  }
  function Consumer({ id = 'key.0' }) { const t = useTranslate(); return h('span', null, t(id)) }
  const EMPTY = {}

  function tree(depth, messages) {
    let node = h(Consumer)
    for (let d = 0; d < depth; d++) node = h(TranslateProvider, { locale: 'en', messages: EMPTY }, node)
    return h(TranslateProvider, { locale: 'en', messages }, node)
  }

  const BIG = catalog('key', 100000)
  console.log('--- client mount (jsdom, act), one 100k-key catalog inherited at every level ---')
  for (const depth of [0, 1, 5, 10]) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    global.gc(); global.gc()
    const h0 = heapMB()
    const t0 = performance.now()
    await act(async () => { root.render(tree(depth, BIG)) })
    const ms = performance.now() - t0
    global.gc(); global.gc()
    console.log(`nested levels=${String(depth).padStart(2)}: mount ${ms.toFixed(1).padStart(7)} ms, retained ${(heapMB() - h0).toFixed(2).padStart(7)} MB, text=${JSON.stringify(container.textContent)}`)
    await act(async () => root.unmount())
    container.remove()
  }

  console.log('\n--- SSR renderToString, same tree, per request ---')
  for (const depth of [0, 1, 5, 10]) {
    renderToString(tree(depth, BIG))
    global.gc(); global.gc()
    const h0 = heapMB()
    const t0 = performance.now()
    for (let i = 0; i < 3; i++) renderToString(tree(depth, BIG))
    console.log(`nested levels=${String(depth).padStart(2)}: ${((performance.now() - t0) / 3).toFixed(1).padStart(7)} ms/request, transient heap ${(heapMB() - h0).toFixed(1).padStart(6)} MB`)
  }

  console.log('\n--- client mount, each level contributes its own 5k-key catalog ---')
  for (const depth of [1, 5, 10, 20]) {
    const cats = []
    for (let d = 1; d <= depth; d++) cats.push(catalog('l' + d, 5000))
    let node = h(Consumer, { id: 'l1.0' })
    for (let d = 0; d < depth; d++) node = h(TranslateProvider, { locale: 'en', messages: cats[d] }, node)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    global.gc(); global.gc()
    const h0 = heapMB()
    const t0 = performance.now()
    await act(async () => { root.render(node) })
    const ms = performance.now() - t0
    global.gc(); global.gc()
    console.log(`levels=${String(depth).padStart(2)}: merged entries stored = ${String(5000 * depth * (depth + 1) / 2).padStart(8)}, mount ${ms.toFixed(1).padStart(7)} ms, retained ${(heapMB() - h0).toFixed(2).padStart(7)} MB`)
    await act(async () => root.unmount())
    container.remove()
  }

  console.log('\n--- proof each level keeps its own full copy of the inherited catalog ---')
  {
    let node = h(function Tap() {
      const t = useTranslate()
      return h('b', null, `messages object has ${Object.keys(t.messages).length} own keys; same object as root catalog? ${t.messages === BIG}`)
    })
    for (let d = 0; d < 3; d++) node = h(TranslateProvider, { locale: 'en', messages: EMPTY }, node)
    node = h(TranslateProvider, { locale: 'en', messages: BIG }, node)
    console.log(renderToString(node))
  }
  ```
- **Actual output:**
  ```
  $ node --expose-gc /tmp/opencode/react/repro-21.mjs
  --- client mount (jsdom, act), one 100k-key catalog inherited at every level ---
  nested levels= 0: mount     9.1 ms, retained    0.28 MB, text="message text 0"
  nested levels= 1: mount    61.4 ms, retained    6.15 MB, text="message text 0"
  nested levels= 5: mount   300.5 ms, retained   30.22 MB, text="message text 0"
  nested levels=10: mount   546.1 ms, retained   60.10 MB, text="message text 0"

  --- SSR renderToString, same tree, per request ---
  nested levels= 0:     0.2 ms/request, transient heap    0.1 MB
  nested levels= 1:    56.1 ms/request, transient heap   10.2 MB
  nested levels= 5:   242.9 ms/request, transient heap   81.1 MB
  nested levels=10:   541.9 ms/request, transient heap  134.9 MB

  --- client mount, each level contributes its own 5k-key catalog (docs: feature-scoped providers) ---
  levels= 1: merged entries stored =     5000, mount     1.8 ms, retained    0.19 MB
  levels= 5: merged entries stored =    75000, mount    21.2 ms, retained    2.96 MB
  levels=10: merged entries stored =   275000, mount    97.9 ms, retained   12.13 MB
  levels=20: merged entries stored =  1050000, mount   407.8 ms, retained   49.49 MB

  --- proof each level keeps its own full copy of the inherited catalog ---
  <b>messages object has 100000 own keys; same object as root catalog? false</b>
  ```
  (Output is identical for `messages={{}}` and for `messages={BIG}` at the nested level; `messages` omitted in JS also copies, because `{ ...parentMessages, ...undefined }` still enumerates the parent. For reference, the same measurements with a *stable* catalog object on update: locale flip = 1.9 ms, new equal 100k catalog object = 541.2 ms / 203.6 MB heap. The production React build gives the same SSR cost — `NODE_ENV=production`: depth 0 = 0.1 ms/request, depth 10 = 338.5 ms/request with 132.8 MB transient heap — so the numbers are not a development-build artefact.)
- **Possible fix:** avoid cloning when the child contributes nothing or nothing changed: `const mergedMessages = useMemo(() => (!messages || messages === parentMessages ? parentMessages : { ...parentMessages, ...messages }), …)` — this covers the inherit-only (`messages={{}}`/omitted) and same-object cases and makes the identity behave like `mergeRecord` — and, for the general case, resolve through a parent chain (a small layered lookup or a `Proxy` with `getOwnPropertyDescriptor`/`get`/`ownKeys` over `[parent, own]`, given core's `resolveMessage` uses `Object.hasOwn`) so a level stores only its own keys instead of a full snapshot. If the copy is kept, document that nesting cost is O(ancestor catalog) per level and warn against deep provider stacks over large catalogs.
