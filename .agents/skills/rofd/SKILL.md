---
name: rofd
description: ROFD (Route-Oriented Fractal Design) architecture decisions not enforced by `@rofd/lint`. Use when placing new code (LCA), encapsulating behavior in `_/modules/`, organizing `lib/` files and validation schemas, designing manual `src/api/` endpoints, breaking module cycles, or handling async errors with `toResult`.
---

# ROFD Core Architecture

Architectural judgment and conventions beyond what `@rofd/lint` checks automatically.

## Placement (LCA) & Layer Discipline

Use the directory tree under `src/app/` to find the lowest common ancestor (LCA) of the routes that use the code. Include every route directory, even when it adds no URL segment.

1. Keep private implementation inside its component. Keep page behavior in `app/<route>/_/<slice>/`. If several routes share code and their LCA is below `app/`, place it in `<lca>/_/<slice>/`. For example, `_authorized/catalog/` and `_authorized/favorites/` share `app/_authorized/_/`. The same rule applies to `(group)/`.
2. Apply the same placement rule at the root. Keep application wiring in `app/_/`. Use `<lca>/_/modules/<name>/` at any depth when a public API can hide related decisions that callers would otherwise have to coordinate. A single route may own a module. Shared code can stay a plain component, hook or topic file. See [module boundaries](MODULES.md).
3. Keep manual requests and wire DTOs in `src/api/<url-path>.ts`. Generated clients stay in `gen/`.
4. Use `src/common/<slice>/` only for portable code. Ask whether a different product could use it unchanged. Pass currency and locale to a generic formatter. Let `app/_/modules/products` choose USD and en-US for its prices.
5. Share private code between siblings of a container without an index via `<parent>/_/`.

- Check ancestor slices up to `app/_/` and `common/` before creating a new unit.
- Nest a child component used solely by one parent inside `<parent>/components/` (turning the parent into a folder with `index.ts`).
- If a portable helper acquires domain logic, move that logic to its closest consumer or existing domain owner.
- Co-locate domain types beside their source of truth (`lib/`, `constants/`, component files); reserve `common/types/` strictly for ambient `.d.ts` and generic TS utility types.
- Co-locate unit tests (`*.test.*`) beside source files (promoting single-file units into folders); place E2E/browser tests in root `test/`.
- Never hand-edit `gen/`; update generator schemas/configs instead.

### Reviewing nested components

At the third nested `components/`, check whether the child has its own workflow, validation, cache updates, or consumers outside the parent. Keep a purely visual child local. Move shared route UI to the nearest ancestor slice. A category selector can stay inside a product form even when it has a hook. Depth alone never justifies a new module. This is a review prompt with no maximum depth.

### When to Use `_/`

Use `_/` inside containers that expose no `index.ts`:

- `common/components/_/` — private UI-kit internals
- `api/_/` — private HTTP transport
- `app/<route>/_/modules/<family>/_/` — private core shared across transit-family entries
- `app/_/` — app-wide modules and infrastructure (query client, overlays, shell)
- `app/<route>/_/` — route- or branch-local code

Files directly under `src/` may import app infrastructure from `app/_/` without configuration. Route internals and private code in other layers stay scoped to their owner.

Omit `_/` inside encapsulated units that already expose an `index.ts`.

## Constants & Slice Ownership

Every declaration follows one rule: keep it private in its only consumer; once exported, move it to the matching slice at the LCA of its consumers. Composition containers (such as app shells and overlay mounts) only import and render domain units from their LCA rather than absorbing them.

| Right-hand side of `=`                                                                                                             | Category         | Naming                                                        | Export slice  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------- | ------------- |
| Literal data (primitive, array, object, regex, static view-map)                                                                    | Constant         | `SCREAMING_SNAKE_CASE`                                        | `constants/`  |
| `as const` string enum object + same-named `type`                                                                                  | Enum             | `PascalCase`                                                  | `constants/`  |
| Returns JSX (or component wrapper / compound namespace)                                                                            | Component        | `PascalCase`                                                  | `components/` |
| `use*` hook function                                                                                                               | Hook             | `useCamelCase`                                                | `hooks/`      |
| Functions, classes, `new` instances, factories (`queryClient`, `source`), Valibot schemas (`*Schema`), React contexts (`*Context`) | Logic / Instance | `camelCase` (`PascalCase` for classes, `*Schema`, `*Context`) | `lib/`        |

Global stylesheets belong in `src/assets/styles/`. Keep static values like `APP_NAME`, `DOCS_ROUTE`, and `GIT_CONFIG` together in `constants/site.ts`, and import them into `lib/site.ts` for URL builders and other functions.

## Topic-Based `lib/`, Schemas, and `toResult`

- **Topic-based `lib/`:** group pure TypeScript logic (helpers, types, parsers, mappers, clients, cache utilities) by a concrete domain noun (`lib/date.ts`, `lib/query.ts`, `lib/transaction.ts`) rather than one function per file. Split into two topics or a `lib/<topic>/index.ts` submodule once a file grows past ~150–250 lines or develops independent subtopics.
- **Validation schema LCA:** keep a single-consumer schema (one route, form, or model hook) private in that file; lift to the nearest shared `lib/<topic>.ts` once 2+ files consume it. Declare the inferred output type only when referenced, and store error messages as domain/i18n keys rather than pre-translated strings.
- **Enum view maps:** add a `RECORD_VIEW` map beside an `as const` enum only when attaching extra UI metadata (icons, tones, copy), not to fix casing. Re-export external non-PascalCase contracts under a `PascalCase` name while preserving original values.
- **Async errors (`toResult`):** let HTTP clients throw on 4xx/5xx and network failures so query/cache layers track errors accurately. Wrap fallible async calls (especially mutations) with `toResult` from `#common/lib/result` (`{ ok: true; data: T } | { ok: false; error: unknown }`), guard with a flat early return (`if (!result.ok) { ...; return }`), and run post-request steps linearly so post-request bugs surface normally. Centralize global reactions (401 logout, telemetry, fallback errors) in shared client/cache handlers.

## Formatting & Localization Boundary

Keep domain logic decoupled from display formatting and i18n:

- **Domain layer (`modules/`, domain hooks, pure `lib/` helpers, static schemas):** return raw domain values (numbers, timestamps/`Date`, enums) and store i18n keys in static schemas; keep global i18n singletons out of domain code.
- **Single fields in UI:** format and translate directly at render time (`formatMoney(order.price)`, `t('title')`).
- **Heterogeneous display lists (`[{ label, value }]`):** extract a pure view-mapper in the presentation layer accepting `t` and `locale` explicitly (`buildMetaItems(item, t, locale)`), called from the component subscribed to the reactive i18n hook.
- **Localized filtering/sorting and imperative notifications:** derive localized `{ value, label, searchKey }` options in a container hook from the reactive `t`, and pass translated strings into imperative UI APIs (`toast.add({ title: t(...) })`) from event handlers.

## Minimal Exports & Semantic Naming

- Keep declarations private by default; add `export` only when imported by another file.
- Name booleans positively (without `not*`/`no*`); prefix predicate functions with `is`/`has`/`can`/`should`.
- Use full domain entity names in collection callbacks (`items.map((item) => ...)`; `char`, `i`, `j` permitted).

## Disclosed References & Companion Skills

- Structuring manual HTTP clients, URL-mirrored `src/api/` endpoints, or request/query contracts: read [`API.md`](API.md).
- Designing domain submodules, transit families, cycle resolution, or IoC: read [`MODULES.md`](MODULES.md).
- React components, model hooks, TanStack Router/Query, and overlays: use `rofd-react`.
- Semantic class naming, collision resolution, and `data-*` design for CSS Modules / scoped `<style>`: use `rofd-styles` (omit for utility-CSS setups such as Tailwind).

## Completion Check

For each module, identify its consumers, check its location against their LCA and name the decision its public API hides. Verify each unit has a clear owner and the narrowest useful visibility without ancestor duplicates, uses `_/` only where no `index.ts` exists, keeps `lib/` topic-focused, exports minimally, and follows `API.md` / `MODULES.md` where applicable.
