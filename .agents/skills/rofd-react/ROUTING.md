# Routing, Data Loading, Overlays, and Mutations

Reference for TanStack Router, loading boundaries, app-wide overlays, and TanStack Query mutations in `rofd-react`.

## URL as Cross-Section Bus

- Read and write route state from nested sections and hooks with `getRouteApi('<routeId>')` (`useSearch`, `useParams`, `useNavigate`, `useLoaderData`, `useRouteContext`) without importing `route.tsx`/`index.tsx` or prop-drilling from the page.
- Store shareable UI state (filters, search query, active tab, pagination) in URL search params instead of duplicating it in a client store.
- Guard search schemas with fallback/catch defaults (`v.fallback` / `.catch`) so malformed URLs degrade safely, and strip defaults with `search: { middlewares: [stripSearchParams(DEFAULT_SEARCH)] }`.
- Validate and parse dynamic path params at the route boundary via `params: { parse, stringify }` (or a `createRouteParams(schema)` helper in `common/lib/` that throws `notFound()` on invalid input) so `useParams()` and `<Link params>` stay typed without manual conversions.

## Loading Strategy: `loader + pendingComponent` vs Per-Section `<Suspense>`

- **`beforeLoad` / `loader` + `pendingComponent`:** use when primary data gates the route or drives `throw notFound()` / auth `throw redirect(...)` (detail pages `$slug`/`$id`, auth guards via `queryClient.query({ ...options, staleTime: 'static' })`).
- **Per-section `<Suspense>` + `useSuspenseQuery`:** use for pages composed of independent sections (dashboards, profiles, feeds) so the shell renders immediately, each section streams under its own `<Suspense fallback={<SectionSkeleton />}>`, and query data is guaranteed defined inside the section. Optionally trigger non-blocking `void queryClient.query(options).catch(() => {})` in `loader` to start requests early without blocking render.

## Global Overlays (`app/_/components/overlays/`)

- Manage global modals, confirmations, and drawers via a typed discriminated-union store (`{ active, isOpen }` with `open`, `close`, `clear`) rendered once by `<Overlays />` in `app/__root.tsx`.
- Keep the active overlay mounted while `isOpen` flips to `false` on `close()`, then call `clear()` from `onOpenChangeComplete` once `!isNextOpen` so exit animations complete before unmount and state resets automatically (see [`COMPONENTS.md`](COMPONENTS.md)); key overlays by target entity so switching directly between entities remounts cleanly.
- Keep drawers tied strictly to a single page local under that page's `./_/components/`.

## Query Options & Data Hooks

- Co-locate `queryKey` and `queryOptions` helpers beside GET functions in `src/api/` (sharing `{ path, query, options }`; compose local TanStack Query options like `enabled`, `staleTime`, or `select` via object spread at the call site) without wrapper `use*Query`, `use*SuspenseQuery`, or `use*Mutation` hooks inside `src/api/`.
- Consume `queryOptions` directly in `useSuspenseQuery`, `useQuery`, `queryClient.query`, and `queryClient.invalidateQueries`; pass raw mutation functions directly to `useMutation({ mutationFn })`.
- Extract a domain `use*` hook at LCA (`modules/<domain>/hooks/` or `app/<route>/_/hooks/`) only when adding domain behavior (auth gating, derived selectors, shared cache coordination).

## Mutations & Error Handling

- Trigger mutations inside async `handleX` handlers with `await toResult(mutation.mutateAsync(...))` from `#common/lib/result`:

```ts
const handleSubmit = form.handleSubmit(async (values) => {
  const result = await toResult(updateProfileMutation.mutateAsync({ body: values }))
  if (!result.ok) {
    showError(result.error)
    return
  }

  await invalidateProfileQueries(queryClient)
  onClose()
})
```

- Run post-request work (cache invalidation, navigation, modal close, local error feedback) linearly after the `!result.ok` guard rather than splitting flow across `onSuccess`/`onError` callbacks.
- Keep global error reactions (401 logout, telemetry, fallback notifications) centralized in `MutationCache.onError` / `QueryCache.onError` (`app/_/lib/query.ts`). Reserve mutation callbacks for centralized cache handlers and optimistic `onMutate` updates; use `Promise.allSettled` for parallel batches.
