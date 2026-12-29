# Domain Modules & IoC

Reference for `src/modules/` architecture: submodules, transit families, breaking cycles, and dependency inversion.

## Module Scope & Documentation

- Promote a domain to `src/modules/<name>/` once it serves 2+ independent route branches/roles or acts as a cross-cutting domain (`auth`, `billing`, `permissions`).
- Large or non-trivial modules may include a concise `README.md` at the module root documenting responsibility, public API, and usage.

## Private Submodules vs Transit Families

- **Private submodules (`src/modules/<parent>/modules/<child>/index.ts`):** use when a subordinate domain belongs conceptually to a parent module. Submodules may read parent internal types/contracts without forming cycles; external consumers interact solely through the parent's `index.ts`.
- **Transit families (`src/modules/<family>/`):** use when a domain needs multiple independent public entry points for tree-shaking, code splitting, or distinct provider contracts (`#modules/oauth/google`, `#modules/oauth/apple`). Place shared private implementation in `modules/<family>/_/` and expose each entry through its own `index.ts`.

## Breaking Cross-Module Cycles

Unidirectional imports between sibling modules are valid; resolve mutual coupling in order:

1. **Hierarchy:** demote the subordinate module into a private submodule (`modules/<parent>/modules/<child>/`).
2. **Transit family:** extract a private `_/` core shared across sibling public entries.
3. **IoC:** invert mutual or upward dependencies from `app/` at the composition root.

## Inversion of Control (IoC) & Role-Free Composition

`modules/` and `common/` stay independent of `app/` and free of `role` flags:

- Export headless logic and composable primitives from modules; assemble role-specific layouts and app wiring inside `src/app/`.
- Inject app capabilities (routing, navigation, notifications, role actions) from `app/` through composition or callbacks rather than importing `app/` inside a module.
- Apply IoC pragmatically — only where an actual upward dependency or cycle exists.
