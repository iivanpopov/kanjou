# Low — react (chunk 2)

Deduplicated from `BUGS-react.md`.

Chunk repro: [`repro/low-react-2.mjs`](../repro/low-react-2.mjs).

---

### BUG-react-14: `t.rich()` renders nothing for catalog entries that `t()` renders as the id, because the empty-result fallback tests for `undefined`/`null` instead of a recognized `Message` shape

- **Severity:** low
- **Location:** `packages/react/src/enrich.ts:23-27` (`fallbackForEmpty`)
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-14`.
- **What's wrong:** When `t.parts(id)` returns `[]`, `fallbackForEmpty` returns the id only if `resolveMessage(t.messages, id)` yields `undefined` or `null`; for any other value it returns `null` (render nothing). `t.parts()` returns `[]` not just for an empty message but for every catalog entry that is not one of the recognized shapes: core's `formatMessageParts` (`packages/core/src/runtime.ts:416,428`) returns `[]` for numbers, booleans, bigints, symbols, arrays, `Date`/`Map` instances, and objects whose `parts`/`render` is not a function. On those same entries `t(id)` returns the id string (core `formatMessage`'s `return id`), which is the library's visible "missing translation" convention. So `<p>{t.rich(id)}</p>` silently produces an empty paragraph where `<p>{t(id)}</p>` shows the id, and neither path throws or warns.
- **Why it's a bug:** a broken or version-skewed catalog entry becomes invisible in rich UI while the plain-text path still shows the id; the two render paths disagree about whether the same catalog is usable, and no error/log points at the id. This is distinct from BUG-react-6 (a falsy entry inside a valid parts array truncating the output), BUG-react-8 (`parts()` returning a non-array → raw `TypeError`) and the round-1 note about a *valid* empty message (`t()` also returns `''` there): here the entry itself is not a `Message`, `t()` returns the id, and the mechanism is the `msg !== undefined` test at `enrich.ts:26`, not the parts walker. The bug is data-shape dependent (`number`/`boolean`/`{ parts: 42 }` are type violations), hence low severity, but catalogs are data and JSON/CMS/hand-written catalogs are exactly where such shapes come from.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-14.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { enrich } from '/home/user/architect/kanjou/packages/react/src/enrich.ts'
  import { createTranslate } from '/home/user/architect/kanjou/packages/core/src/index.ts'

  const messages = {
    ok: 'Hello',
    number: 42,
    zero: 0,
    disabled: false,
    enabled: true,
    list: ['a'],
    date: new Date(0),
    map: new Map(),
    brokenParts: { parts: 42 },
    brokenRender: { render: 42 },
    emptyParts: { parts: () => [] },
    missingInCatalog: undefined,
  }
  const t = enrich(createTranslate({ locale: 'en', messages }))

  for (const id of Object.keys(messages)) {
    const plain = JSON.stringify(t(id))
    const rich = JSON.stringify(renderToStaticMarkup(h('i', null, t.rich(id))))
    const flag = plain === rich ? '' : '   <-- differs'
    console.log(id.padEnd(17), 't()=', plain.padEnd(10), 't.rich()=', rich.padEnd(10), flag)
  }

  // Same via the provider (the path app code uses):
  const { TranslateProvider, useTranslate } = await import('/home/user/architect/kanjou/packages/react/dist/index.mjs')
  function Probe({ id }) {
    const tr = useTranslate()
    return h('b', null, `t=${JSON.stringify(tr(id))} rich=${JSON.stringify(renderToStaticMarkup(h('i', null, tr.rich(id))))}`)
  }
  for (const id of ['number', 'disabled', 'brokenParts', 'ok']) {
    console.log('provider', id.padEnd(13), '=>', renderToStaticMarkup(h(TranslateProvider, { locale: 'en', messages }, h(Probe, { id }))))
  }
  ```
- **Actual output:**
  ```
  ok                t()= "Hello"    t.rich()= "<i>Hello</i>"    <-- differs
  number            t()= "number"   t.rich()= "<i></i>"     <-- differs
  zero              t()= "zero"     t.rich()= "<i></i>"     <-- differs
  disabled          t()= "disabled" t.rich()= "<i></i>"     <-- differs
  enabled           t()= "enabled"  t.rich()= "<i></i>"     <-- differs
  list              t()= "list"     t.rich()= "<i></i>"     <-- differs
  date              t()= "date"     t.rich()= "<i></i>"     <-- differs
  map               t()= "map"      t.rich()= "<i></i>"     <-- differs
  brokenParts       t()= "brokenParts" t.rich()= "<i></i>"     <-- differs
  brokenRender      t()= "brokenRender" t.rich()= "<i></i>"     <-- differs
  emptyParts        t()= ""         t.rich()= "<i></i>"     <-- differs
  missingInCatalog  t()= "missingInCatalog" t.rich()= "<i>missingInCatalog</i>"    <-- differs
  provider number        => <b>t=&quot;number&quot; rich=&quot;&lt;i&gt;&lt;/i&gt;&quot;</b>
  provider disabled      => <b>t=&quot;disabled&quot; rich=&quot;&lt;i&gt;&lt;/i&gt;&quot;</b>
  provider brokenParts   => <b>t=&quot;brokenParts&quot; rich=&quot;&lt;i&gt;&lt;/i&gt;&quot;</b>
  provider ok            => <b>t=&quot;Hello&quot; rich=&quot;&lt;i&gt;Hello&lt;/i&gt;&quot;</b>
  ```
  (`ok` "differs" only because the repro wraps the output in `<i>`; all other rows render an empty `<i>` while `t()` shows the id. `missingInCatalog`, a present key holding `undefined`, is the one shape where both paths return the id.)
- **Possible fix:** decide the fallback by shape, not null-ness: return the id unless the resolved value is a `string`, a `function`, or an object with a function `parts`/`render`. Alternatively have core expose "message missing" separately from "message rendered to zero parts" and use that in `fallbackForEmpty`, so an unrecognized entry produces the id on both paths (and, ideally, a dev warning).

---

### BUG-react-17: `t.rich()` discards the public `MessageFormattedPart.dir`/`locale` metadata, and no provider/translator API exposes text direction, so an RTL message part cannot reach the DOM as RTL
- **Severity:** low
- **Location:** `packages/react/src/rich.ts:6-24` (`toText` returns only `String(part.value)`/concatenated sub-values), `rich.ts:42-90` (`consume` never reads `dir`/`locale`), and `packages/react/src/react.tsx:91-104` (provider state/translator carry `locale` only)
- **Repro:** [`repro/low-react-2.mjs`](../repro/low-react-2.mjs) — case `BUG-react-17`.
- **What's wrong:** `MessageFormattedPart` (public `@kanjou/core` type, re-exported by this package) declares `dir?: 'ltr' | 'rtl' | 'auto'` and `locale?: string`. A custom message function can return such a part through `toParts()`; `t.parts()` faithfully returns it, e.g. `[{ "type": "dirpart", "value": "שלום", "dir": "rtl" }]`. Both `t()` and `t.rich()` flatten it through `toText`, which returns only the value, so `t.rich()` renders `<div>שלום</div>` — no `dir`, no `<bdi>`, no wrapper. The provider and `ReactTranslate` expose only `locale`/`messages`; there is no `dir`/`direction` on `TranslateProvider`, `useTranslate()` or `t.parts()` consumers, and no `dir`/`lang` is ever set on rendered output. The docs (`skills/kanjou/references/runtime-api.md`) do not mention direction at all, so an app rendering an RTL locale must derive direction from the locale string outside the library and cannot express a per-part direction.
- **Why it's a bug:** the package models direction on its formatted-part type (the React renderer is the only place where the field can be honoured) and then silently drops it, so a translator/custom function that declares `dir: 'rtl'` gets LTR/unmarked markup and no diagnostic. This is the concrete RTL gap behind "does the package expose or set direction anywhere": the answer is no, despite the type. Severity is low because the docs do not promise that `dir` is rendered and browsers' bidi algorithm often produces acceptable visual output from the characters themselves; it is still a silent loss of the only direction metadata the API has, and multi-language apps that mix LTR/RTL subtrees (the nested-provider case) have no supported way to mark either side.
- **Minimal repro:**
  ```js
  // /tmp/opencode/react/repro-17.mjs
  import { createElement as h } from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { enrich } from '/home/user/architect/kanjou/packages/react/dist/index.mjs'
  import { createTranslate, createTranslateCache, rtFn, rtParts } from '@kanjou/core'

  const rtlName = () => ({
    type: 'dirpart',
    value: 'שלום',
    dir: 'rtl',
    toParts: () => [{ type: 'dirpart', value: 'שלום', dir: 'rtl' }],
  })
  const t = enrich(createTranslate({
    locale: 'he',
    messages: { m: { parts: (v, r) => rtParts(rtFn(r, 'dirName')) } },
    cache: createTranslateCache(),
    options: { functions: { dirName: rtlName } },
  }))

  console.log('t.parts("m")      =', JSON.stringify(t.parts('m')))
  console.log('t("m")            =', JSON.stringify(t('m')))
  console.log('t.rich("m") html  =', renderToStaticMarkup(h('div', null, t.rich('m'))))
  console.log('t.rich("m") has dir/bdi? =', /dir=|bdi/.test(renderToStaticMarkup(h('div', null, t.rich('m')))))
  console.log('ReactTranslate keys:', Object.keys(t).join(', '))
  ```
- **Actual output:**
  ```
  t.parts("m")      = [{"type":"dirpart","value":"שלום","dir":"rtl"}]
  t("m")            = "שלום"
  t.rich("m") html  = <div>שלום</div>
  t.rich("m") has dir/bdi? = false
  ReactTranslate keys: unsafe, parts, number, date, plural, list, relative, duration, display, locale, messages, rich
  ```
- **Possible fix:** honour `dir` in `formatRich`/`consume` (for a formatted part with `dir`, wrap its text in `<bdi dir={part.dir}>` or apply `dir` to a wrapper element) and/or expose a documented direction API on `TranslateProvider`/`useTranslate` (e.g. `dir` derived from locale or an explicit prop) so nested LTR/RTL subtrees can be marked. If direction is intentionally out of scope, remove the dead fields from the public part type or document that consumers must handle direction outside the library.
