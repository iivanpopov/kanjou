# Баги, перенесённые в ready

Отчёты и репро этих 69 ID находятся только в очереди реализации. Статус
`agreed` означает согласованное направление, а не исправленный баг.
Остальные записи — в [`bugs/`](../bugs/README.md).

## core (9)

- [BUG-core-1](core/medium/core.md): `t.duration()` throws a raw `TypeError` when the runtime has no `Intl.DurationFormat`
- [BUG-core-4](core/medium/core.md): Intl cache key only serialises own enumerable option properties, so inherited/non-enumerable options silently poison (or are ignored by) the shared formatter cache
- [BUG-core-16](core/medium/core.md): Formatter cache keys do not identify the formatter kind, so a `TranslateCache` that shares one `Cache` across categories silently formats values with the wrong `Intl` type
- [BUG-core-8](core/low/core-1.md): `createTranslateCache({ maxSize: NaN })` silently disables eviction and grows without bound
- [BUG-core-9](core/low/core-1.md): The `Intl` helpers do not validate operands, so the same runtime value crashes `t.date()`/`t.relative()`/`t.duration()` with a raw `RangeError` or silently renders "today"/`NaN`, while a compiled message degrades to its fallback
- [BUG-core-11](core/low/core-1.md): `t.locale` / `t.messages` are writable, enumerable data properties, so reassigning them (or `Object.assign`-ing a translate) silently desynchronises the documented metadata from what `t()`/`t.parts()` actually format
- [BUG-core-12](core/low/core-1.md): `Intl.DateTimeFormat` formatters are cached without the host default time zone, so date/time output goes stale and becomes call-order dependent after `process.env.TZ` changes
- [BUG-core-15](core/low/core-2.md): A failing cache backend aborts formatting (and is reported as a message failure) even though the formatter was constructed successfully
- [BUG-core-26](core/low/core-2.md): The "bounded" formatter cache bounds entry *count*, not key size, and the key embeds the serialised options verbatim — 500 entries with 1 MB option values retain 501 MB in the process-wide default cache

## generator (15)

- [BUG-cli-27](generator/medium/cli-1.md): Locale identity is compared by raw code units, so NFC/NFD spellings of the same locale become two locales, or make an existing base locale "not found"
- [BUG-generator-1](generator/medium/generator.md): Symlinked locale files and symlinked locale/namespace directories are silently ignored
- [BUG-generator-19](generator/medium/generator.md): `.mjs` locale files and JSON/`.cjs`/`.mjs` modules imported by locale files are loaded through Node's permanent module caches, so edits are never seen in the same process
- [BUG-generator-26](generator/medium/generator.md): Locale names are used verbatim as i18n identifiers — never validated or normalized — so `pt_BR`/`sr@latin`/non-ASCII filenames become type-blessed `Locale` values that every `Intl`-backed message rejects at runtime
- [BUG-generator-36](generator/medium/generator.md): `emitDts()` formats the whole declaration file in one default-on Prettier pass, costing 2.8 GB peak RSS / 14–16 s at 100k keys and re-running on every call even when nothing changed
- [BUG-generator-4](generator/low/generator-1.md): Inline config replaces nested config-file objects instead of deep-merging them
- [BUG-generator-5](generator/low/generator-1.md): `compile.outDir` inside `localesDir` makes compiled output be re-scanned as locale sources
- [BUG-generator-7](generator/low/generator-1.md): Locales named `functions` and namespaces under `fn/` shadow the removed virtual modules instead of being rejected
- [BUG-generator-10](generator/low/generator-1.md): Directory-scan errors other than ENOENT escape the package's error taxonomy as raw Node errors
- [BUG-generator-14](generator/low/generator-1.md): `compile()` never removes compiled modules for locales/namespaces that were deleted or renamed
- [BUG-generator-22](generator/low/generator-2.md): Empty-string path options are accepted and resolve to the project root, so the generator scans the whole source tree and writes artifacts into it
- [BUG-generator-23](generator/low/generator-2.md): `compile()` silently succeeds with zero output when `localesDir` does not exist, so a typo or an unexpanded `~` path passes CI
- [BUG-generator-24](generator/low/generator-2.md): Invalid inline/plugin options are reported as `Invalid kanjou.config.json` and `configPath` points at a file that may not exist (or is valid)
- [BUG-generator-29](generator/low/generator-2.md): `Register['namespace']` is derived only from the base locale, so it contradicts the emitted `localeNamespaces` map
- [BUG-generator-33](generator/low/generator-3.md): the exported `ConfigSchema` is typed as `z.ZodType`, hiding the runtime `ZodObject` API (`extend`/`shape`/`strict`)

## react (8)

- [BUG-react-2](react/medium/react.md): MF2 markup options are spread straight into React props — valid messages like `{#span style=|color:red|}…{/span}` crash rendering and `dangerouslySetInnerHTML` is honoured
- [BUG-react-21](react/medium/react.md): Every nested `<TranslateProvider>` clones the whole inherited catalog into a new object, so mount/SSR cost and memory scale with catalog size × nesting depth (quadratically when each level adds its own keys), even when the nested provider adds no messages
- [BUG-react-7](react/low/react-1.md): A nested `<TranslateProvider>` that overrides `locale` still shallow-merges the parent-locale catalog, so the rendered text and `t.locale` silently disagree
- [BUG-react-10](react/low/react-1.md): The provider's default formatter cache is a process-wide singleton keyed only by locale + options, so `t.*()` keeps using the time zone (or `Intl` implementation) that was current when the formatter was first created
- [BUG-react-11](react/low/react-1.md): The public `TranslateContext` escape hatch is invisible to `<TranslateProvider>` nesting, so a provider under an injected translator either throws "not nested inside another TranslateProvider" or silently loses the injected locale/catalog
- [BUG-react-13](react/low/react-2.md): `defineTranslate` only rejects `undefined` bundles and reads the bundle unguarded, so `null`, getter-backed and Proxy-backed resource maps bypass its structured error path
- [BUG-react-16](react/low/react-2.md): `findComponent` compares markup names byte-for-byte, so a canonically equivalent NFD component key never matches the NFC name produced by the MF2 parser and silently falls back to a text-only Fragment
- [BUG-react-19](react/low/react-2.md): `TranslateProviderProps.messages` is required even though a nested provider inherits and merges the parent catalog when it is omitted

## plugin (9)

- [BUG-plugin-2](plugin/medium/plugin.md): `vite build --watch` never notices newly added locale files (create events are never delivered; `addWatchFile(dir)` is ineffective)
- [BUG-plugin-18](plugin/medium/plugin.md): Adding a locale/namespace file in dev invalidates the aggregate maps but never notifies the browser — the new locale stays invisible in the running app
- [BUG-plugin-20](plugin/medium/plugin.md): A locale/namespace that fails to compile is never registered as a dependency, so neither dev HMR nor `vite build --watch` recovers after the file is fixed
- [BUG-plugin-21](plugin/medium/plugin.md): With `dts` enabled (the default) a message error aborts dev lifecycle hooks: `vite dev` refuses to start, and a live edit produces no overlay/HMR
- [BUG-plugin-15](plugin/low/plugin-1.md): `dts.outDir` inside the Vite `build.outDir` silently loses the generated declarations — `emitDts` runs at `buildStart`, before the bundler empties the output directory
- [BUG-plugin-16](plugin/low/plugin-1.md): The plugin reads `kanjou.config.json` from `process.cwd()` at construction time, so a broken config in an unrelated cwd aborts every Vite server/build, even for a root that has a valid config
- [BUG-plugin-22](plugin/low/plugin-2.md): The most common failure ("file for locale … not found") bypasses `KanjouPluginError` and all kanjou error classes, and the build surfaces it as `RolldownError`
- [BUG-plugin-23](plugin/low/plugin-2.md): An invalid `kanjou.config.json` saved while the dev server is running throws out of `watchChange` (raw stack, no overlay) and the server silently keeps serving the previous config
- [BUG-plugin-31](plugin/low/plugin-2.md): Changing `localesDir` in `kanjou.config.json` adds a new watcher every time and never removes the old one — 40 config edits leave 40 directories watched and +80 handles

## cli (4)

- [BUG-cli-16](cli/medium/cli-1.md): TypeScript project diagnostics are never surfaced — a broken `extends` (or an `include` that matches nothing) silently reports every key unused with exit 0
- [BUG-cli-8](cli/low/cli-1.md): `unused` reports every key as unused when a dynamic key is typed `string`, unlike an equivalent full-catalog union
- [BUG-cli-15](cli/low/cli-1.md): `--ignore-full-catalog-union` uses union *cardinality* instead of coverage, so an unrelated union of the same size discards a real use
- [BUG-cli-23](cli/low/cli-2.md): `Base locale "…" not found` drops the `localesDir` that the error object carries, so a wrong `localesDir` is indistinguishable from a missing file

## shared (24)

- [BUG-plugin-1](shared/critical/plugin.md): Webpack build cannot resolve any `virtual:kanjou/*` import (URI scheme is never passed to the resolver)
- [BUG-plugin-9](shared/critical/plugin.md): Virtual modules import `@kanjou/core`, but the documented install does not include it — dev and `vite build` fail to resolve the import
- [BUG-generator-17](shared/high/generator.md): Compiled locale modules are always ESM in a plain `.js` file, so they cannot be loaded at all in a `"type": "commonjs"` project (and not on Node 20.0–20.18 even without `type`)
- [BUG-cli-6](shared/medium/cli-1.md): `kanjou compile` leaves partially generated output when one locale fails
- [BUG-cli-22](shared/medium/cli-1.md): A locale load that never settles makes every command exit 0 with no output (and can leave a partially written `generated/` tree)
- [BUG-cli-28](shared/medium/cli-2.md): `kanjou unused` and `findUnusedKeys` crash on Node 20.0–20.3 with `TypeError: Object is not disposable`
- [BUG-core-17](shared/medium/core.md): `@kanjou/core` and `@kanjou/generator`/`@kanjou/cli`/`@kanjou/plugin` ship two unrelated `KanjouError` hierarchies, so the documented "catch `KanjouError`" contract misses every build-time error in a normal app
- [BUG-core-18](shared/medium/core.md): The generated `Register.messages` types for dotted variables cannot describe the nested values the runtime accepts (and literal-operand custom functions record no parts type)
- [BUG-generator-2](shared/medium/generator.md): `Generator.compile()` emits `.js` modules with no type declarations, so the documented CLI import fails `tsc`
- [BUG-generator-3](shared/medium/generator.md): Generated `locales.kanjou.d.ts` hard-references `@kanjou/plugin/client`, which the generator cannot guarantee is installed
- [BUG-generator-18](shared/medium/generator.md): A locale/namespace whose messages object has a callable `then` message makes the emitted lazy loaders hang forever (thenable fork of `Promise<Messages>`)
- [BUG-plugin-8](shared/medium/plugin.md): Modules imported by a locale file are not watch dependencies — editing them leaves the virtual module (and dev HMR / build watch) stale
- [BUG-cli-24](shared/low/cli-2.md): A multi-locale failure reports only the first broken locale; the remaining errors are silently discarded
- [BUG-cli-29](shared/low/cli-2.md): `engines.node: ">=20"` contradicts the dependency graph; engine-strict installs fail on Node 20.0–20.18 / 21 / 22.0–22.11 / 23
- [BUG-cli-32](shared/low/cli-2.md): `compare`'s missing-key report is O(locales² × keys): one full key-set scan per locale pair, so 400 locales × 10k keys takes 13.3 s and the report phase grows with exponent ≈ 2.1
- [BUG-core-19](shared/low/core-2.md): The public `Message`/`CompiledMessage` declarations do not match the renderers the generator emits: `runtime` is declared optional (type-legal call → `TypeError`) and `CompiledRichMessage.render` rejects the generated union-returning implementation
- [BUG-core-21](shared/low/core-2.md): `package.json` has no top-level `types`/`main`, so TypeScript `moduleResolution: node10` (still the default in many TS 4/5 `tsconfig.json` files) cannot resolve `@kanjou/core` at all
- [BUG-mf2-20](shared/low/mf2-2.md): No bidi isolation is ever emitted and there is no way to request it, so interpolated RTL/LTR values in mixed-direction messages diverge from the reference default and can render in the wrong visual order
- [BUG-plugin-3](shared/low/plugin-1.md): `functions` locale / `virtual:kanjou/fn/*` types disagree with runtime (one is typed as removed but served, the other is typed as messages but throws)
- [BUG-plugin-11](shared/low/plugin-1.md): Generated `locales`/`namespaces` import specifiers are not URL-encoded, so locale names containing `#`, `%` or `..` are unusable in dev (wrong locale / 404 / 500) while `vite build` succeeds
- [BUG-plugin-13](shared/low/plugin-1.md): Editing one namespace file invalidates every namespace module of that locale (and the flat locale module) in dev HMR
- [BUG-plugin-25](shared/low/plugin-2.md): The `namespaces` map and `Register['namespace']` advertise namespace ids (`.`, `..`) that `virtualNamespace()` always rejects, so the advertised modules can never load
- [BUG-react-14](shared/low/react-2.md): `t.rich()` renders nothing for catalog entries that `t()` renders as the id, because the empty-result fallback tests for `undefined`/`null` instead of a recognized `Message` shape
- [BUG-react-17](shared/low/react-2.md): `t.rich()` discards the public `MessageFormattedPart.dir`/`locale` metadata, and no provider/translator API exposes text direction, so an RTL message part cannot reach the DOM as RTL
