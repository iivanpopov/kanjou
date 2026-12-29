# Manual API Layer (`src/api/`)

Reference for structuring hand-written HTTP clients, URL-mirrored endpoints, and request contracts in ROFD.

## URL-Mirrored Layer (`src/api/`)

Structure manual APIs as a dedicated `src/api/` layer (`#api/<path>`) whose file tree mirrors backend URL paths, with no root `index.ts`:

- **Dynamic segments:** prefix path parameters with `$` (`products/$id.ts`, `products/category/$slug.ts`) to distinguish parameters from static segments (`products/search.ts`).
- **Adaptive leaves:** store endpoints without child routes or companion files as flat files (`auth/login.ts`, `products/$id.ts`). Promote a segment to `<segment>/index.ts` once child routes or companion files appear, keeping consumer import paths unchanged.
- **Endpoint isolation:** each endpoint file exports exclusively the operations and DTOs of its own URL path (`products/index.ts` serves `/products` without re-exporting `search` or `$id`).

## Transport & IoC (`_/client.ts` + `client.ts`)

- Keep the configured HTTP client (`ofetch.create` with `timeout`, and `retry: 0` when a query cache manages retries) private inside `src/api/_/client.ts`.
- Expose only initialization (`initApi({ getAccessToken, onUnauthorized })`) and normalized error helpers (`isApiError`, `getApiErrorStatus`, `getApiErrorMessage`) from `src/api/client.ts`.
- Wire `initApi` once from the app entrypoint (`src/main.*`) so `src/api/` stays independent of `app/` and routing.

## Request, Query & DTO Contracts

- Name operations `<httpVerb><Resource>` in `camelCase` (`getProducts`, `getProductById`, `patchProductById`, `postAuthLogin`); drop the `get` prefix on query keys and options (`productByIdQueryKey`, `productByIdQueryOptions`).
- Use a single uniform options object (`{ path, query, body, options }`) for every operation and matching `*QueryOptions`, where `options?: RequestFetchOptions` carries fetch settings including `signal`, `headers`, `cache`, and `timeout`.
- Accept optional `Pick<Get*Options, 'path' | 'query'>` in `*QueryKey` so callers can pass `{ path, query }` for an exact key or omit arguments for prefix invalidation.
- Co-locate endpoint-specific request/response types in the endpoint file; export shared resource DTOs from the resource root (`products/index.ts`).
