---
name: rofd-react
description: React and TanStack Router/Query design patterns for ROFD beyond `@rofd/lint`. Use when deciding model hook boundaries, building headless/compound UI components, structuring URL search state, choosing loaders vs Suspense, wiring global animated overlays, or writing `queryOptions` and `toResult` mutations.
---

# ROFD React Adapter

React, TanStack Router, and TanStack Query design patterns beyond what `@rofd/lint` checks automatically.

## Framework Mapping & Companion Skills

- **Reactive slice:** `hooks/` (`use-*`).
- **Route tree (`src/app/`):** TanStack Router file routing (`_layout`, `$param`, `__root.tsx`, `(group)`); `_/` is ignored by route discovery (`^_$`).
- Placement (LCA), `_/` semantics, `src/api/`, modules, or `lib/` organization: use `rofd`.
- CSS Modules semantic naming and collision resolution: use `rofd-styles`.

## Hooks & Context Discipline

- Return plain objects (not tuples) from custom hooks and functions.
- Reserve React Context as a last resort when prop drilling exceeds 2–3 levels and `children` composition cannot solve it (or for implicit state inside a compound component).

## Container Model Hooks

Extract a model hook to separate non-trivial orchestration logic from large JSX in **stateful containers** — not as a ritual for every component or page.

### When to Extract vs Keep Inline

- **Extract:** validated forms with mutations, queries coordinated with URL state, complex drawers/overlays, pages with cross-section coordination.
- **Keep inline:** presentational components (`common/components/`, cards), small blocks with 1–2 states or one handler, simple single-section pages (keep logic in `index.tsx`), and layout-composition pages whose autonomous sections own their own logic.

### Zero Arguments First & Local DOM Mechanics

- Prefer **0 arguments** by reading route, cache, or store context via `getRouteApi('<routeId>')`, React Query cache, or app stores.
- When arguments are needed, accept narrow domain `Options` (IDs, entity, completion callbacks) — never mirror component visual props (`className`, `variant`, `title`).
- Keep local DOM/visual mechanics (`useDraggable`, scroll refs, visual tone calculation) inside the component.

### Decomposition Ceiling (~120–150 Lines)

When a model hook approaches ~120–150 lines, decompose:

1. Pure computations, mappers, schemas, cache updaters, reducers → `lib/<topic>.ts`.
2. Self-contained form or section → autonomous container component with its own model hook.
3. Isolated complex mechanic (batch runner, optimistic cancel, debounced save) → flat capability hook composed by the model hook.

Capability hooks and `common/hooks/` return flat objects rather than the 6 container model groups.

## Disclosed References

- Headless UI primitives, `unplugin-icons`, flat vs compound composition, and animated overlay lifecycle: read [`COMPONENTS.md`](COMPONENTS.md).
- URL search bus, `loader` vs `<Suspense>`, global overlays, `queryOptions`, and `toResult` mutations: read [`ROUTING.md`](ROUTING.md).

## Completion Check

Verify every touched React unit respects model-hook extraction criteria and ~120–150 line ceiling, returns objects from custom hooks, avoids unnecessary Context, and follows `COMPONENTS.md` / `ROUTING.md` where applicable.
