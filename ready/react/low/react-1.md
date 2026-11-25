# Low — react (chunk 1)

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/low-react-1.mjs`](../repro/low-react-1.mjs).

---

### BUG-react-7: A nested `<TranslateProvider>` that overrides `locale` still shallow-merges the parent-locale catalog, so the rendered text and `t.locale` silently disagree
- **Severity:** low
- **Location:** `packages/react/src/react.tsx:53,61-68`
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-7`.
- **What's wrong:** `mergedMessages` is computed as `{ ...parentMessages, ...messages }` purely from the two message objects; `resolvedLocale` is not consulted. When a nested provider sets a *different* `locale` (a prop the type explicitly allows: `locale?: Locale`), every parent message whose id is missing from the child catalog stays in the merged object even though it was authored for the parent's language. The child's consumers then get `t.locale === 'de'`, `Intl` formatting in `de`, but parent-language strings for the inherited ids. With `messages={{}}` the whole parent catalog is inherited, so a "German" subtree is 100% English while formatting German numbers. There is no supported way to scope a locale: passing an empty object does not help, and shadowing a key with `undefined` makes it render the raw message id instead.
- **Why it's a bug:** the documented nesting contract (`skills/kanjou/references/runtime-api.md:34`: "Nested `<TranslateProvider>` inherits `locale` and `cache`, and shallow-merges `messages` …") describes inheriting *the same* locale plus feature-scoped catalogs. The provider can prove the merge is cross-locale (`parent.locale !== resolvedLocale`) but merges anyway, producing mixed-language UI with no warning and no fallback marker. A subtree rendered in another language (message previews, embedded widgets, per-recipient content) is exactly the reason the `locale` override exists, and today it renders the parent's language for every key the new catalog does not translate.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-7.mjs
  import { JSDOM } from 'jsdom'
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  for (const k of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'MutationObserver', 'Text', 'Comment'])
    globalThis[k] = dom.window[k]
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const { createElement: h, act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { TranslateProvider, useTranslate } = await import('/home/user/architect/kanjou/packages/react/dist/index.mjs')

  const en = { title: 'Title EN', onlyEn: 'Only EN' }
  const de = { title: 'Titel DE' }

  function Consumer() {
    const t = useTranslate()
    return h('p', null,
      `locale=${t.locale} | title="${t('title')}" | onlyEn="${t('onlyEn')}" | price=${t.number(1234.5)}`)
  }

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(TranslateProvider, { locale: 'en', messages: en },
      h(TranslateProvider, { locale: 'de', messages: de }, h(Consumer))))
  })
  console.log(container.textContent)
  await act(async () => root.unmount())
  ```
- **Actual output:**
  ```
  locale=de | title="Titel DE" | onlyEn="Only EN" | price=1.234,5
  ```
  (German locale and German number formatting, but `onlyEn` is still the English string from the parent catalog. With `messages={{}}` on the child the entire output is English while `t.locale` is `"de"`.)
- **Possible fix:** when `locale` is provided and differs from `parent.locale`, do not inherit `parentMessages` (merge with nothing / require an explicit `inheritMessages` opt-in), or at minimum emit a dev warning when a locale-overriding nested provider inherits a catalog. Document that `messages` merging is only defined for the inherited locale.

---

### BUG-react-10: The provider's default formatter cache is a process-wide singleton keyed only by locale + options, so `t.*()` keeps using the time zone (or `Intl` implementation) that was current when the formatter was first created
- **Severity:** low
- **Location:** `packages/react/src/react.tsx:78,91-103` (provider passes `cache: resolvedCache`, `undefined` by default → core `createTranslate` falls back to `getSharedTranslateCache()`) and `packages/core/src/formatters.ts:48` (key = `locale` / `locale + serialised options`, no runtime-default time zone)
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-10`.
- **What's wrong:** `<TranslateProvider>` without a `cache` prop does not create a cache of its own; it forwards `cache: undefined` to `createTranslate()`, which substitutes the module-level `getSharedTranslateCache()` (`packages/core/src/cache.ts:85-87`). That cache is keyed only by the requested locale and Intl options string, and the cached value is an `Intl.DateTimeFormat` instance created with `timeZone` omitted — i.e. resolved from the runtime's **default time zone at construction time**. Any later change of the runtime default (`process.env.TZ` in Node, OS time-zone change in a browser) is invisible: all subsequent providers in the process keep formatting with the formatter built earlier. A provider that is given its own `cache={createTranslateCache()}` (or a fresh process) formats in the new zone, and so does plain `Intl`, so the output is demonstrably cache-induced, not Intl behaviour. This also makes the default truly process-global: two roots, two requests, or two test files share these formatter objects and inherit each other's warm-up environment. `defineTranslate()` deliberately creates its own cache (`packages/react/src/server.ts:23`), so the server-side path users are told to prefer is isolated while `<TranslateProvider>` — which is what the docs' basic Next.js example uses — is not.
- **Why it's a bug:** a formatter's behaviour depends on more than locale + options; the runtime default time zone is an input, and it is mutable in both supported runtimes (Node documents runtime `process.env.TZ` changes; browsers re-resolve the OS zone). Because the provider's default is a shared, never-invalidated cache, a correct call (`t.date`/`{$d :time}` without an explicit `timeZone`) renders a stale wall-clock time while a fresh cache renders the correct one, and there is no API to clear or rebuild the default cache — the only workarounds are passing a per-root cache or restarting the process. The library's default should either be per-provider (as `defineTranslate` already is) or the key must include the resolved default time zone.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-10.mjs
  // (react src is .tsx, so the repro imports dist/index.mjs; src/react.tsx:78,91-103 is identical)
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { TranslateProvider, useTranslate } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslateCache } from '@kanjou/core'

  await writeFile('/tmp/opencode/react/clock.mjs',
    compileMessages({ clock: 'Call at {$d :time hour=2-digit minute=2-digit}' }))
  const { default: messages } = await import('/tmp/opencode/react/clock.mjs')

  const when = new Date('2026-03-15T14:30:45Z')

  function Clock() {
    const t = useTranslate()
    return h('span', null, t('clock', { d: when }))
  }
  const app = () => h(TranslateProvider, { locale: 'en', messages }, h(Clock))
  const isolated = createTranslateCache()
  const appIsolated = () =>
    h(TranslateProvider, { locale: 'en', messages, cache: isolated }, h(Clock))

  process.env.TZ = 'UTC'
  console.log('request 1 (TZ=UTC)               :', renderToStaticMarkup(h(app)))

  process.env.TZ = 'America/New_York'
  console.log('request 2 (TZ=America/New_York)  :', renderToStaticMarkup(h(app)))
  console.log('request 2 with its own cache     :', renderToStaticMarkup(h(appIsolated)))
  console.log('plain Intl in this TZ            :',
    new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(when))
  process.env.TZ = 'UTC'
  ```
- **Actual output:**
  ```
  request 1 (TZ=UTC)               : <span>Call at 02:30 PM</span>
  request 2 (TZ=America/New_York)  : <span>Call at 02:30 PM</span>
  request 2 with its own cache     : <span>Call at 10:30 AM</span>
  plain Intl in this TZ            : 10:30 AM
  ```
  (With the default provider the second render is 4 hours off; the same component with an explicit per-provider cache, and plain `Intl`, are correct.)
- **Possible fix:** give `<TranslateProvider>` a per-provider/per-root cache when the `cache` prop is absent (mirroring `defineTranslate`), or include the resolved runtime default (e.g. `Intl.DateTimeFormat().resolvedOptions().timeZone`, or `process.env.TZ` where available) in the cache key for the date/time sub-caches; at minimum document that the default cache is process-global and must be reset/avoided when the runtime default time zone can change.

---

### BUG-react-11: The public `TranslateContext` escape hatch is invisible to `<TranslateProvider>` nesting, so a provider under an injected translator either throws "not nested inside another TranslateProvider" or silently loses the injected locale/catalog
- **Severity:** low
- **Location:** `packages/react/src/react.tsx:15-16` (`TranslateContext` export), `26-27` + `52-55,61-78` (`TranslateProvider` reads only the private `TranslateProviderContext`)
- **Repro:** [`repro/low-react-1.mjs`](../repro/low-react-1.mjs) — case `BUG-react-11`.
- **What's wrong:** The package exports **two** contexts: `TranslateContext`, the public one `useTranslate()` reads and which the package's own test documents as injectable (`react.test.ts:44-67`), and the private `TranslateProviderContext` that carries `locale`/`messages`/`functions`/`components`/`cache` for nesting. `TranslateProvider` only consults the private one. A tree that injects a translator the supported way — `<TranslateContext value={t}>…</TranslateContext>` — therefore renders `useTranslate()` consumers with `t`, but any nested `<TranslateProvider>` below it ignores `t` completely: with no `locale` prop it throws `KanjouReactError: TranslateProvider requires a locale prop when not nested inside another TranslateProvider` even though it *is* under a translator; with its own `locale` it does not inherit the injected translator's `messages` (or `cache`/`functions`), so ids that exist only in the injected catalog render as their raw id string (`hello`, `farewell`) inside the nested provider while the sibling above it renders the translated text.
- **Why it's a bug:** `TranslateContext` is a public export and the only public, programmatic way to supply a translator without a provider (it is exercised as such in the package's test suite). Its value is the whole point of `useTranslate()`, so a Provider that claims to build the root of a translator tree but neither recognises nor inherits that value splits the tree into two independent, silently disagreeing states: the same subtree can show German in one component and raw message ids one level deeper, and the error message for the no-locale case is actively misleading. Either `TranslateProvider` should treat a `TranslateContext` value as its parent state, or the two-context design should be documented and the nested provider should refuse the combination explicitly.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-11.mjs
  // (react src is .tsx, so the repro imports dist/index.mjs; src/react.tsx:15-16,52-78 is identical)
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import {
    TranslateContext,
    TranslateProvider,
    useTranslate,
  } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslate, createTranslateCache } from '@kanjou/core'

  function Show({ ids }) {
    const t = useTranslate()
    return h('b', null, `${t.locale}:${ids.map((id) => t(id)).join(',')}`)
  }

  // A translate injected exactly the way the package's own test does it:
  const custom = createTranslate({
    locale: 'de',
    messages: { hello: 'Hallo', farewell: 'Tschüss' },
    cache: createTranslateCache(),
  })
  const tree = (child) =>
    h(TranslateContext, { value: custom }, h('div', null, h(Show, { ids: ['hello', 'farewell'] }), child))

  const cases = {
    'nested provider without locale (must inherit locale/messages)':
      h(TranslateProvider, { messages: { extra: 'Extra' } }, h(Show, { ids: ['hello', 'farewell', 'extra'] })),
    'nested provider with its own locale, expecting inherited catalog':
      h(TranslateProvider, { locale: 'de', messages: { extra: 'Extra' } }, h(Show, { ids: ['hello', 'farewell', 'extra'] })),
  }

  for (const [label, child] of Object.entries(cases)) {
    try {
      console.log(label, '=>', renderToStaticMarkup(tree(child)))
    } catch (error) {
      console.log(label, '=> THREW', `${error.constructor.name}: ${error.message}`)
    }
  }
  ```
- **Actual output:**
  ```
  nested provider without locale (must inherit locale/messages) => THREW KanjouReactError: TranslateProvider requires a `locale` prop when not nested inside another TranslateProvider.
  nested provider with its own locale, expecting inherited catalog => <div><b>de:Hallo,Tschüss</b><b>de:hello,farewell,Extra</b></div>
  ```
  (Sibling `useTranslate()` renders `de:Hallo,Tschüss`; one level deeper the same hook renders `de:hello,farewell,Extra` — the injected catalog is gone.)
- **Possible fix:** in `TranslateProvider`, fall back to the public `TranslateContext` when `TranslateProviderContext` is absent (derive `locale`/`messages`/`cache`/`functions` from the injected `ReactTranslate`, remembering that `components` are not exposed on it), or export a documented mechanism for injecting provider state and make the no-locale error name the actual ancestor situation.
