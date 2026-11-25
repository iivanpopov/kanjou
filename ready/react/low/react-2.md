# Low — react (chunk 2)

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/low-react-2.mjs`](../repro/low-react-2.mjs).

---

### BUG-react-13: `defineTranslate` only rejects `undefined` bundles and reads the bundle unguarded, so `null`, getter-backed and Proxy-backed resource maps bypass its structured error path

- **Severity:** low
- **Location:** `packages/react/src/server.ts:26-35`
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-13`.
- **What's wrong:** The validation predicate is `!Object.hasOwn(config.resources, locale) || config.resources[locale] === undefined`, and line 35 reads `config.resources[locale]` again to build the translator. (a) A `null` bundle — the natural JSON/CMS representation of "no translations for this locale" — is treated as valid: `getTranslate('en')` returns a translator and the first `t('hi')` throws core's raw `TypeError: Cannot convert undefined or null to object`, with `instanceof KanjouError === false`, `messageId`/`locale` `undefined`. This is the exact situation the check exists to turn into `KanjouReactError`. (b) `{ en: undefined }` throws `No resources defined for locale "en". Available locales: en.` — the hint advertises the locale that just failed, so following it throws again. (c) Because the property is read twice, a getter-backed bundle (a lazy loader) is invoked twice per `defineTranslate(locale)` call and a getter that throws on the second read escapes as a raw `Error` (`lazy bundle load failed on read 2`, `instanceof KanjouError === false`). (d) A `Proxy` implementing the common `has`/`get` lazy-map pattern is reported as `No resources defined for locale "en". Available locales: (none).` even though `'en' in resources` is `true` and `resources.en` returns the bundle.
- **Why it's a bug:** `defineTranslate` is the documented server entry whose whole job (see `skills/kanjou/references/runtime-api.md:64-66`, and the `KanjouReactError` it builds for a missing locale) is to turn resource problems into structured, contextual errors. Here the same class of input produces a raw core `TypeError` on a later request (a 500 with no locale), a raw user error during config access, a wrong "available locales" hint, or a false "no resources" diagnosis. `resources` is typed, but `null` bundles and getter/Proxy-backed records are ordinary at the data-loader boundary (JSON, lazy per-locale imports), which is why the predicate bothers to handle `undefined` at all. This is not a duplicate of BUG-react-4 (the provider performs no validation at all) nor of BUG-react-9 (per-id catalog access at `t()` time): the defect here is `defineTranslate`'s own validation/resolution predicate.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-13.mjs
  import { defineTranslate } from '/home/user/architect/kanjou/packages/react/dist/server.mjs'
  import { KanjouReactError } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { KanjouError } from '@kanjou/core'

  function attempt(label, config, locale = 'en') {
    let t
    try { t = defineTranslate(config)(locale) }
    catch (e) {
      console.log(`${label.padEnd(30)} getTranslate => THREW ${e.constructor.name}: ${e.message.split('\n')[0]}`)
      console.log(`${''.padEnd(30)} typed KanjouError=${e instanceof KanjouError} KanjouReactError=${e instanceof KanjouReactError} availableLocales=${JSON.stringify(e.availableLocales)}`)
      return
    }
    try { console.log(`${label.padEnd(30)} getTranslate => ok; t('hi')=${JSON.stringify(t('hi'))}`) }
    catch (e) {
      console.log(`${label.padEnd(30)} getTranslate => ok; t('hi') THREW ${e.constructor.name}: ${e.message.split('\n')[0]}`)
      console.log(`${''.padEnd(30)} typed KanjouError=${e instanceof KanjouError} messageId=${JSON.stringify(e.messageId)} locale=${JSON.stringify(e.locale)}`)
    }
  }

  attempt('resources.en = undefined', { resources: { en: undefined } })
  attempt('resources.en = null', { resources: { en: null } })
  attempt('resources.en missing', { resources: { en: { hi: 'Hi' } } }, 'fr')

  // Getter-backed resources bundle (a lazy loader that fails).
  let reads = 0
  const flaky = { get en() { if (++reads > 1) throw new Error('lazy bundle load failed on read ' + reads); return { hi: 'Hi' } } }
  try { defineTranslate({ resources: flaky })('en') }
  catch (e) { console.log(`getter-backed resources`.padEnd(30), `THREW ${e.constructor.name}: ${e.message.split('\n')[0]} | typed KanjouError=${e instanceof KanjouError} | reads=${reads}`) }

  // Proxy-backed resources with the common has/get lazy pattern.
  const store = new Map([['en', { hi: 'Hi from lazy map' }]])
  const proxyResources = new Proxy({}, { has: (_t, k) => store.has(k), get: (_t, k) => store.get(k) })
  console.log(`\n'en' in proxyResources =`, 'en' in proxyResources, '| proxyResources.en =', JSON.stringify(proxyResources.en))
  attempt('Proxy (has/get) resources', { resources: proxyResources })
  ```
- **Actual output:**
  ```
  resources.en = undefined       getTranslate => THREW KanjouReactError: No resources defined for locale "en". Available locales: en.
                                 typed KanjouError=true KanjouReactError=true availableLocales=["en"]
  resources.en = null            getTranslate => ok; t('hi') THREW TypeError: Cannot convert undefined or null to object
                                 typed KanjouError=false messageId=undefined locale=undefined
  resources.en missing           getTranslate => THREW KanjouReactError: No resources defined for locale "fr". Available locales: en.
                                 typed KanjouError=true KanjouReactError=true availableLocales=["en"]
  getter-backed resources        THREW Error: lazy bundle load failed on read 2 | typed KanjouError=false | reads=2

  'en' in proxyResources = true | proxyResources.en = {"hi":"Hi from lazy map"}
  Proxy (has/get) resources      getTranslate => THREW KanjouReactError: No resources defined for locale "en". Available locales: (none).
                                 typed KanjouError=true KanjouReactError=true availableLocales=[]
  ```
- **Possible fix:** resolve the bundle exactly once into a local (`const messages = config.resources[locale]`), treat `null` like `undefined`, and guard the read with a `try`/`catch` that rethrows `KanjouReactError` with `{ locale, availableLocales }` and the original error as `cause`. Build `availableLocales` from entries that actually hold a non-null value, and document that `resources` must be a plain own-property record (or support `has`/`get` lookups if lazy maps are meant to work).

---

### BUG-react-16: `findComponent` compares markup names byte-for-byte, so a canonically equivalent NFD component key never matches the NFC name produced by the MF2 parser and silently falls back to a text-only Fragment
- **Severity:** low
- **Location:** `packages/react/src/rich.ts:33-39` (`findComponent` → `Object.hasOwn(c, name) && c[name]`), reached from `rich.ts:63,78`
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-16`.
- **What's wrong:** The MF2 parser NFC-normalises markup names (`{#cafe\u0301}` compiles to `{ name: 'café' }` with the precomposed `é`), but `findComponent` looks the name up exactly in the `components` map. A component map whose key is the canonically equivalent NFD spelling (`'cafe\u0301'`) — the spelling produced by some macOS file systems, JSON/CMS payloads and form pipelines — therefore never matches: `t.rich()` renders the tag's children as plain text with no component, no warning and no error. Supplying the key as NFC works, and per-call `t.rich(id, values, { components })` behaves the same way. Because the parser always emits NFC names, an NFD key is permanently dead code.
- **Why it's a bug:** the public API is `Components = Record<string, ElementType>`, i.e. arbitrary string keys; nothing documents that keys must be NFC-normalised, while the package itself normalises the other side of the comparison. The result is a silent loss of rich markup for visually identical identifiers — exactly the kind of failure catalogs/config loaded from external files encounter — and `t()`/`t.rich()` still agree on the *text*, so tests do not catch it. Severity is low because plain hand-written component maps are usually already NFC and because the documented fallback for an unregistered tag is a text-only `Fragment`; the defect is that a registered, canonically equal name is treated as unregistered.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-16.mjs
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { enrich } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslate, createTranslateCache } from '@kanjou/core'

  const NFC = '\u00e9'
  const NFD = 'e\u0301'
  const nameNFC = `caf${NFC}`
  const nameNFD = `caf${NFD}`
  console.log('NFC === NFD ?', nameNFC === nameNFD, '| code points:', [...nameNFC].length, 'vs', [...nameNFD].length)

  // The tag is written in NFD; the parser normalises it.
  await writeFile('/tmp/opencode/react/msgs-nfd.mjs', compileMessages({ m: `{#${nameNFD}}hello{/${nameNFD}}` }))
  const { default: messages } = await import('/tmp/opencode/react/msgs-nfd.mjs')
  console.log('compiled parts:', JSON.stringify(messages.m.parts()))

  const tNfc = enrich(createTranslate({ locale: 'en', messages, cache: createTranslateCache() }), { [nameNFC]: 'mark' })
  const tNfd = enrich(createTranslate({ locale: 'en', messages, cache: createTranslateCache() }), { [nameNFD]: 'mark' })
  console.log('components key NFC =>', renderToStaticMarkup(h('div', null, tNfc.rich('m'))))
  console.log('components key NFD =>', renderToStaticMarkup(h('div', null, tNfd.rich('m'))))
  console.log('per-call NFD components =>', renderToStaticMarkup(h('div', null, tNfd.rich('m', undefined, { components: { [nameNFD]: 'mark' } }))))
  console.log('hasOwn(NFD map, NFC tag) =', Object.hasOwn({ [nameNFD]: 'mark' }, nameNFC))
  ```
- **Actual output:**
  ```
  NFC === NFD ? false | code points: 4 vs 5
  compiled parts: [{"type":"markup","kind":"open","name":"café"},{"type":"text","value":"hello"},{"type":"markup","kind":"close","name":"café"}]
  components key NFC => <div><mark>hello</mark></div>
  components key NFD => <div>hello</div>
  per-call NFD components => <div>hello</div>
  hasOwn(NFD map, NFC tag) = false
  ```
- **Possible fix:** match canonically equivalent names: try `c[name]`, then `c[name.normalize()]` (and, if arbitrary input keys must be supported, build a normalised lookup once per `components` map — normalising the lookup key only is enough when keys are NFC, and a `Map` cache keyed by the input map can handle the general case). Document the normalisation contract alongside the existing NFC handling of MF2 tag names.

---

### BUG-react-19: `TranslateProviderProps.messages` is required even though a nested provider inherits and merges the parent catalog when it is omitted

- **Severity:** low
- **Location:** `packages/react/src/react.tsx:29-36` (`TranslateProviderProps`), `61-68` (merge), `78` (`cache` inheritance)
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-19`.
- **What's wrong:** `messages: Readonly<Record<string, Message>>` is a required prop, but the runtime treats it as optional for any provider nested under another one: `mergedMessages` is `parentMessages ? { ...parentMessages, ...messages } : messages`, and spreading `undefined` is a no-op, so a nested `<TranslateProvider locale="en">` (no `messages`) renders exactly the same output as `<TranslateProvider locale="en" messages={{}}>` — the parent catalog is inherited. The type therefore rejects the natural shape for a provider that only scopes `components`/`functions` (or simply re-establishes a subtree), with `Property 'messages' is missing … but required in type 'TranslateProviderProps'`. The only way to express it is `messages={{}}`, which is a fresh object on every parent render and so defeats `useMemo` at `react.tsx:65-68` and rebuilds the translator (and every memoized consumer) on unrelated renders, whereas the omitted-prop form would have stable memo inputs. `locale`, the prop that *is* genuinely required at the root, is optional in the same interface, so the two props' optionality is inverted relative to where they are actually required.
- **Why it's a bug:** the package documents provider nesting as "Nested `<TranslateProvider>` inherits `locale` and `cache`, and shallow-merges `messages`, `functions`, and `components` with the parent provider" (`skills/kanjou/references/runtime-api.md:34`); inheriting means not passing it, and the implementation supports that. A public props type that forbids a supported runtime path is a contract bug, and the workaround it forces has a real cost. The correct type is `messages?: …`, with the root requirement enforced at the root (which is where `resolvedLocale`/BUG-react-4 validation lives).
- **Minimal repro:**
  ```tsx
  // /tmp/opencode/react/repro/types/repro-19.tsx
  import type { ReactNode } from 'react'
  import { TranslateProvider } from '@kanjou/react'

  export function Nested({ children }: { children: ReactNode }) {
    return <TranslateProvider locale="en">{children}</TranslateProvider>
  }
  ```
  ```js
  // /tmp/opencode/react/repro/repro-19.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TranslateProvider, useTranslate } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'

  function Consumer() {
    const t = useTranslate()
    return h('b', null, `${t.locale}:${t('only')}`)
  }

  const tree = (nestedProps) =>
    h(TranslateProvider, { locale: 'en', messages: { only: 'Inherited text' } },
      h(TranslateProvider, nestedProps, h(Consumer)))

  console.log('nested, messages omitted =>', renderToStaticMarkup(tree({})))
  console.log('nested, messages={{}}    =>', renderToStaticMarkup(tree({ messages: {} })))
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json   # include: repro-19.tsx
  repro-19.tsx(6,11): error TS2741: Property 'messages' is missing in type '{ locale: string; children: ReactNode; }' but required in type 'TranslateProviderProps'.
  exit code: 1
  ```
  ```
  $ node --import /tmp/opencode/_harness/register.mjs repro-19.mjs
  nested, messages omitted => <b>en:Inherited text</b>
  nested, messages={{}}    => <b>en:Inherited text</b>
  ```
  (`src/react.tsx` is TSX, so the runtime repro uses `dist/index.mjs`, which is in sync with `src` line-for-line in this area; the `h(TranslateProvider, {})` call is the JS equivalent of the rejected JSX.)
- **Possible fix:** declare `messages?: Readonly<Record<string, Message>> | undefined` and treat "no parent and no messages" as the error case (together with BUG-react-4's missing-catalog validation), so nesting without `messages` is both supported at runtime and expressible in the type.
