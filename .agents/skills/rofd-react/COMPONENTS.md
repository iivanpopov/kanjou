# UI Primitives, Compound Components, and Overlay Lifecycle

Reference for React UI primitives, flat vs compound composition, and animated overlay lifecycles in `rofd-react`.

## Headless Primitives & Icons

- Build interactive controls (dialogs, alert dialogs, drawers, popovers, selects, comboboxes, tabs, fields, toasts) as thin styled wrappers around an accessible headless library (such as `@base-ui/react`) so focus management, keyboard navigation, ARIA semantics, and portals stay battle-tested.
- Keep private wrapper adapters (such as merging Base UI's functional `className` prop with CSS Modules) inside `common/components/_/`.
- Import icons as components via `unplugin-icons` (`~icons/<collection>/<name>`) instead of Unicode glyphs or hand-written SVGs; keep icons decorative (`aria-hidden`) and label icon-only controls with `aria-label`.

## Flat vs Compound Components

- **Flat component:** atomic controls with fixed internal structure (`Button`, `Input`, `Badge`, `Skeleton`).
- **Compound component:** controls or layout containers with optional or variable sub-elements (`Dialog`, `AlertDialog`, `Drawer`, `Select`, `Tabs`, `Field`, `Card`, `SectionHeader`). Compose parts at the call site (`Card.Root`, `Card.Header`, `Card.Body`, `Card.Footer`) instead of multiplying slot/flag props (`headerExtra`, `leftIcon`, `hideFooter`) or render props (`renderTitle`, `renderActions`).
- Export compound parts as a single plain namespace object (`export const Select = { Root, Trigger, Value, Content, Item }`) without attaching subcomponents via `Object.assign`.
- Share implicit state across parts (`Root` → `Trigger`/`Item`) through a private internal React `Context` scoped strictly to that component folder.

## Animated Overlay Lifecycle

When an overlay animates on exit (Base UI `Dialog`, `AlertDialog`, `Drawer` with default `keepMounted={false}`):

- Render the overlay body unconditionally inside `Content` so exit transitions keep titles, descriptions, and forms intact until unmount.
- On `close()`, flip `isOpen` to `false` while keeping the active target payload mounted so `data-ending-style` exit transitions run.
- Clear/unmount the active target inside `onOpenChangeComplete` when `!isNextOpen` (guarding against clearing a newly opened overlay), and reset transient form/selection state there or via `key` per target entity.
