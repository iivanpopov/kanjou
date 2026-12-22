---
name: rofd
description: ROFD (Route-Oriented Fractal Design) architecture decisions not enforced by `@rofd/lint`. Use when placing new code (LCA), choosing `_/` vs `modules/`, organizing `lib/` files and validation schemas, designing manual `src/api/` endpoints, breaking module cycles, or handling async errors with `toResult`.
---

# ROFD Core Architecture

Architectural judgment and conventions beyond what `@rofd/lint` checks automatically.

## Placement (LCA) & Layer Discipline

Place every new unit at the **lowest common ancestor (LCA)** required by real consumers:

1. 100% domain-agnostic, portable across projects → `src/common/<slice>/`.
2. Manual HTTP endpoints & DTOs (when not fully code-generated) → `src/api/<url-path>.ts`.
3. Single page or route branch → `src/app/<route>/_/<slice>/` (default starting point).
4. Shared across 2+ independent route branches/roles or a cross-cutting domain → `src/modules/<domain>/`.
5. Private code shared only among siblings inside a container without `index.ts` → `<parent>/_/`.

- Check ancestor slices up to `app/_/` and `common/` before creating a new unit.
- Nest a child component used solely by one parent inside `<parent>/components/` (turning the parent into a folder with `index.ts`).
- Keep `common/` lean: consolidate tightly coupled helpers into one encapsulated submodule with `index.ts`, or promote them to `modules/` once domain logic enters.
- Co-locate domain types beside their source of truth (`lib/`, `constants/`, component files); reserve `common/types/` strictly for ambient `.d.ts` and generic TS utility types.
- Co-locate unit tests (`*.test.*`) beside source files (promoting single-file units into folders); place E2E/browser tests in root `test/`.
- Never hand-edit `gen/`; update generator schemas/configs instead.

### When to Use `_/`

Use `_/` inside containers that expose no `index.ts`:

- `common/components/_/` — private UI-kit internals
- `api/_/` — private HTTP transport
- `modules/<family>/_/` — private core shared across transit-family entries
- `app/_/` — app-wide infrastructure (query client, overlays, shell)
- `app/<route>/_/` — route- or branch-local code

Omit `_/` inside encapsulated units that already expose an `index.ts`.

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

Verify every created or moved unit sits at its LCA without ancestor duplicates, uses `_/` only where no `index.ts` exists, keeps `lib/` topic-focused, exports minimally, and follows `API.md` / `MODULES.md` where applicable.
