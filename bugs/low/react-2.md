# Low — react (chunk 2)

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/low-react-2.mjs`](../repro/low-react-2.mjs).

---

### BUG-react-15: `defineTranslate` keys resources by the raw locale string, so a valid BCP-47 tag with different case (`EN`, `En`) throws while `Intl` and the client provider accept exactly the same tag
- **Severity:** low
- **Location:** `packages/react/src/server.ts:26-35` (validation at `:27`, bundle read at `:35`)
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-15`.
- **What's wrong:** The server entry checks `Object.hasOwn(config.resources, locale)` against the caller-supplied string verbatim. Language tags are case-insensitive in BCP-47 and `Intl` canonicalises them (`Intl.getCanonicalLocales('EN')` → `["en"]`, `new Intl.NumberFormat('EN')` works), but `getTranslate('EN')`/`getTranslate('En')` for a `resources: { en, uk }` config throw `KanjouReactError: No resources defined for locale "EN". Available locales: en, uk.` The same string rendered through `<TranslateProvider locale="EN" messages={resources.en}>` works and formats with `Intl` in English, because the provider takes the catalogue as a prop and never looks a locale up by key. So the exact same locale value is valid on the client/SSR path and a hard error on the `defineTranslate` path.
- **Why it's a bug:** locale tags routinely come from `Accept-Language`, a route segment, a cookie or `navigator.language`; the repo's own Next example does `const locale = (cookie.get('locale')?.value as Locale) || 'en'` and passes it to `defineTranslate`, so `EN`/`En` are reachable without a type error (the `Locale` union only makes the *default* casing likely). BCP-47 §2.1.1 makes the tag case-insensitive, so `EN` and `en` name the same locale; a library that hands the value to `Intl` for formatting but treats it case-sensitively for resource lookup produces a 500 for a tag the platform considers valid, and disagrees with its own client entry point. `en-US` when only `en` exists is arguably a missing-resource/fallback choice, but `EN` is the *same* resource key and should not be a missing one.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-15.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TranslateProvider, useTranslate } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { defineTranslate } from '/home/user/architect/kanjou/packages/react/dist/server.mjs'

  console.log('Intl.getCanonicalLocales("EN")     =', JSON.stringify(Intl.getCanonicalLocales('EN')))
  console.log('Intl.getCanonicalLocales("EN-us")  =', JSON.stringify(Intl.getCanonicalLocales('EN-us')))
  console.log('new Intl.NumberFormat("EN").format =', new Intl.NumberFormat('EN').format(1234.5))

  const resources = { en: { hello: 'Hello' }, uk: { hello: 'Привіт' } }
  const getTranslate = defineTranslate({ resources })
  for (const locale of ['en', 'EN', 'En', 'eN']) {
    try {
      const t = getTranslate(locale)
      console.log(`getTranslate(${JSON.stringify(locale)}) => ok: ${JSON.stringify(t('hello'))}, t.locale=${JSON.stringify(t.locale)}, number=${t.number(1234.5)}`)
    } catch (e) {
      console.log(`getTranslate(${JSON.stringify(locale)}) => THREW ${e.constructor.name}: ${e.message}`)
    }
  }

  function Consumer() {
    const t = useTranslate()
    return h('b', null, `${JSON.stringify(t.locale)}|${t('hello')}|${t.number(1234.5)}`)
  }
  for (const locale of ['en', 'EN']) {
    console.log(`provider(${JSON.stringify(locale)}) =>`, renderToStaticMarkup(
      h(TranslateProvider, { locale, messages: resources.en }, h(Consumer)),
    ))
  }
  ```
- **Actual output:**
  ```
  Intl.getCanonicalLocales("EN")     = ["en"]
  Intl.getCanonicalLocales("EN-us")  = ["en-US"]
  new Intl.NumberFormat("EN").format = 1,234.5
  getTranslate("en") => ok: "Hello", t.locale="en", number=1,234.5
  getTranslate("EN") => THREW KanjouReactError: No resources defined for locale "EN". Available locales: en, uk.
  getTranslate("En") => THREW KanjouReactError: No resources defined for locale "En". Available locales: en, uk.
  getTranslate("eN") => THREW KanjouReactError: No resources defined for locale "eN". Available locales: en, uk.
  provider("en") => <b>&quot;en&quot;|Hello|1,234.5</b>
  provider("EN") => <b>&quot;EN&quot;|Hello|1,234.5</b>
  ```
- **Possible fix:** canonicalise with `Intl.getCanonicalLocales(locale)` inside a `try` (converting a `RangeError` into the existing `KanjouReactError` with `locale`), use the canonical tag for the resource lookup and the cached translator key, and canonicalise the `resources` keys once when `defineTranslate` is created (or document that `resources` keys must be canonical tags). At minimum, make the provider and server agree on whether a tag is looked up exactly or canonically.

---

### BUG-react-18: `t.rich()` types `values` as unconditionally optional, so a call that omits a message's required interpolations compiles and renders the `{$name}` placeholder

- **Severity:** low
- **Location:** `packages/react/src/enrich.ts:18-21` (`FormatRich`) and `packages/react/src/enrich.ts:52-54` (the wrapped `t`); the same shape exists for `Translate` in `packages/core/src/translate.ts:41-43`
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-18`.
- **What's wrong:** `FormatRich` declares `<Id extends MessageId>(id: Id, values?: MessageValues<Id>, options?: FormatRichOptions)`. `MessageValues<'greet'>` resolves to the required object `{ name: DefaultMessageValue }`, and the generic does reject `t('greet', {})` and `t('greet', { name: 1 })` — but because the *parameter itself* is `?`, omitting values altogether is accepted: `t('greet')` and `t.rich('greet')` both typecheck. At runtime core formats with `values === undefined` and `rtVal` substitutes the literal fallback token, so the UI shows `Hello {$name}!`. The same optionality also means that for a message with no values (`MessageValues` = `{}`) any object literal is accepted, so `t('plain', { typo: 1 })`/`t.rich('plain', { typo: 1 })` compile and are silently ignored. This is exactly the declaration the generated `locales.kanjou.d.ts` feeds (`Register['messages']` exists solely to type these values), so the required-values half of the contract is not enforced on the most common call shape.
- **Why it's a bug:** the type models values as required (and correctly rejects a present-but-wrong values object), so the omitted case succeeding is inconsistent within the same declaration rather than a documented looseness. The failure mode is user-visible: a required interpolation ships as `{$name}` instead of a value, with no compile error, no runtime error and no fallback marker in the `id` position. Expressing "values required iff the message has values" is exactly what a conditional rest tuple is for, and the same pattern already works for every other part of the generic chain (ids, value types, `InferPartsType`, function inputs).
- **Minimal repro:**
  ```tsx
  // /tmp/opencode/react/repro/types/repro-18.tsx
  import { useTranslate } from '@kanjou/react'
  import type { DefaultMessageValue } from '@kanjou/react'

  declare module '@kanjou/react' {
    interface Register {
      messages: {
        greet: { name: DefaultMessageValue }
        plain: {}
      }
    }
  }

  export function C() {
    const t = useTranslate()
    // @ts-expect-error (1) 'greet' has a required value 'name'
    t('greet')
    // @ts-expect-error (2) rich() has the same required value
    t.rich('greet')
    // @ts-expect-error (3) 'plain' has no value called 'typo'
    t('plain', { typo: 1 })
    return null
  }
  ```
  ```js
  // /tmp/opencode/react/repro/repro-18.mjs
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { compileMessages } from '/home/user/architect/kanjou/packages/generator/dist/index.mjs'
  import { enrich } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslate, createTranslateCache } from '@kanjou/core'

  await writeFile('/tmp/opencode/react/repro/msgs.mjs',
    compileMessages({ greet: 'Hello {$name}!', plain: 'Static text' }))
  const { default: messages } = await import('/tmp/opencode/react/repro/msgs.mjs')
  const t = enrich(createTranslate({ locale: 'en', messages, cache: createTranslateCache() }))

  // All four calls typecheck (see repro-18.tsx); Register declares greet -> { name: DefaultMessageValue }.
  console.log('t("greet")                  =', JSON.stringify(t('greet')))
  console.log('t.rich("greet")             =', renderToStaticMarkup(h('i', null, t.rich('greet'))))
  console.log('t("plain", { typo: 1 })     =', JSON.stringify(t('plain', { typo: 1 })))
  console.log('t.rich("plain", { typo: 1 }) =', renderToStaticMarkup(h('i', null, t.rich('plain', { typo: 1 }))))
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json   # include: repro-18.tsx
  repro-18.tsx(16,3): error TS2578: Unused '@ts-expect-error' directive.
  repro-18.tsx(18,3): error TS2578: Unused '@ts-expect-error' directive.
  repro-18.tsx(20,3): error TS2578: Unused '@ts-expect-error' directive.
  exit code: 1
  ```
  ```
  $ node --import /tmp/opencode/_harness/register.mjs repro-18.mjs
  t("greet")                  = "Hello {$name}!"
  t.rich("greet")             = <i>Hello {$name}!</i>
  t("plain", { typo: 1 })     = "Static text"
  t.rich("plain", { typo: 1 }) = <i>Static text</i>
  ```
  (With `repro-18.tsx` exactly as above and the three `@ts-expect-error` lines removed, `tsc` exits 0 and prints nothing, i.e. the calls are accepted.)
- **Possible fix:** make the values argument conditional on the message actually declaring values, e.g. `type ValuesArgs<Id extends MessageId> = keyof Messages[Id] extends never ? [] : [values: MessageValues<Id>]` and `<Id extends MessageId>(id: Id, ...args: [...ValuesArgs<Id>, options?: FormatRichOptions]): ReactNode`; use `Record<string, never>` (or `never`) for the no-values case so excess literals are rejected too. Apply the same shape to `Translate` in core so `t()` and `t.rich()` agree.

---

### BUG-react-20: the client entry re-exports `@kanjou/core` only with `export type *`, so the `KanjouFormatError` that `t()`/`t.rich()` throw cannot be imported as a value by a `@kanjou/react`-only app

- **Severity:** low
- **Location:** `packages/react/src/index.ts:6` (`export type * from '@kanjou/core'`), `packages/react/package.json:6-15` (`files`/`exports`, `dependencies`)
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-20`.
- **What's wrong:** `src/index.ts` re-exports the whole core surface with `export type *`, which deliberately drops every core *value*: the built entry exports only `KanjouReactError, TranslateContext, TranslateProvider, enrich, formatRich, useTranslate`. Formatting failures from the public translate function are core's `KanjouFormatError` (round 5 confirmed it reaches consumers through both `t()` and `t.rich()` with `messageId`/`locale`), so an app that wants the documented `instanceof KanjouError` / `instanceof KanjouFormatError` handling has no value to import: `import { KanjouFormatError } from '@kanjou/react'` is `TS1362` ("cannot be used as a value because it was exported using 'export type'"), and `import … from '@kanjou/core'` does not resolve in a pnpm-strict app whose `node_modules` contains only `@kanjou/react` (the README quick start installs `@kanjou/react` and `@kanjou/plugin` only; `@kanjou/core` lives under `packages/react/node_modules`, not at the app root) — `TS2307`. `@kanjou/react/server` is no help either: it exports only `KanjouReactError`/`defineTranslate`. So in the documented setup the *only* exported error class is `KanjouReactError`, while the errors actually thrown by `t()` are instances of a class the app cannot name.
- **Why it's a bug:** `skills/kanjou/references/runtime-api.md:64-66` tells users that Kanjou surfaces structured `KanjouError` subclasses with `locale`/`messageId`/`cause` "when … runtime translation fails", and round 3/5 established that those failures are exactly `KanjouFormatError`s from `t()`/`t.rich()`. A contract that names a class hierarchy but makes its base/formatting classes unreachable from the package that throws them (without adding an undeclared dependency) means error-boundary code cannot implement the documented contract by `instanceof`; it has to string-match `e.name` or add `@kanjou/core` to `package.json` and hope the bundler resolves it. Re-exporting the two classes is a one-line fix, and the asymmetry (types re-exported wholesale, values selectively) looks unintentional.
- **Minimal repro:**
  ```tsx
  // /tmp/opencode/react/repro/pnpm-app/app.tsx
  import { KanjouFormatError } from '@kanjou/react'

  export function isFormatError(e: unknown): boolean {
    return e instanceof KanjouFormatError
  }
  ```
  ```tsx
  // /tmp/opencode/react/repro/pnpm-app/core.tsx
  import { KanjouFormatError } from '@kanjou/core'
  export const e = KanjouFormatError
  ```
  ```js
  // /tmp/opencode/react/repro/repro-20.mjs
  import { writeFile } from 'node:fs/promises'
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import * as client from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { KanjouFormatError, createTranslateCache, createTranslate } from '@kanjou/core'

  console.log('client entry keys                  :', Object.keys(client).join(', '))
  console.log('has KanjouFormatError (value)?     :', Object.hasOwn(client, 'KanjouFormatError'))
  console.log('has KanjouError (value)?           :', Object.hasOwn(client, 'KanjouError'))

  // A catalog entry whose parts() throws is the standard "bad translation" case.
  await writeFile('/tmp/opencode/react/repro/broken.mjs',
    "export default { boom: { parts: () => { throw new Error('parts exploded') } } }\n")
  const { default: messages } = await import('/tmp/opencode/react/repro/broken.mjs')
  const t = client.enrich(createTranslate({ locale: 'en', messages, cache: createTranslateCache() }))

  for (const [label, fn] of [['t()', () => t('boom')], ['t.rich()', () => renderToStaticMarkup(h('i', null, t.rich('boom')))]]) {
    try { fn() } catch (e) {
      console.log(`${label.padEnd(34)}: ${e.constructor.name} | name=${e.name}`)
      console.log(`${''.padEnd(34)}  instanceof KanjouFormatError (from @kanjou/core) = ${e instanceof KanjouFormatError}`)
      console.log(`${''.padEnd(34)}  instanceof client.KanjouReactError                 = ${e instanceof client.KanjouReactError}`)
    }
  }
  ```
- **Actual output:**
  ```
  $ tsc -p tsconfig.json   # node_modules/@kanjou contains only `react` (pnpm-strict app)
  app.tsx(5,23): error TS1362: 'KanjouFormatError' cannot be used as a value because it was exported using 'export type'.
  core.tsx(1,35): error TS2307: Cannot find module '@kanjou/core' or its corresponding type declarations.
  exit code: 1
  ```
  ```
  $ node --import /tmp/opencode/_harness/register.mjs repro-20.mjs
  client entry keys                  : KanjouReactError, TranslateContext, TranslateProvider, enrich, formatRich, useTranslate
  has KanjouFormatError (value)?     : false
  has KanjouError (value)?           : false
  t()                               : KanjouFormatError | name=KanjouFormatError
                                      instanceof KanjouFormatError (from @kanjou/core) = true
                                      instanceof client.KanjouReactError                 = false
  t.rich()                          : KanjouFormatError | name=KanjouFormatError
                                      instanceof KanjouFormatError (from @kanjou/core) = true
                                      instanceof client.KanjouReactError                 = false
  ```
  (For the `tsc` run the shared harness dependency directory `/tmp/opencode/react/node_modules` — which happens to contain an `@kanjou/core` link — was moved aside so that module resolution matched a pnpm app that declares only `@kanjou/react`.)
- **Possible fix:** re-export the error values from the client (and ideally the server) entry, e.g. `export { KanjouError, KanjouFormatError } from '@kanjou/core'`, or change `export type *` to `export *` if the rest of core's value surface is intentionally public; alternatively document `@kanjou/core` as a required direct dependency and show the import next to the `KanjouError` paragraph in `runtime-api.md`.
