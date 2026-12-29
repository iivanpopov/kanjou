---
name: rofd-styles
description: Semantic class naming, canonical role dictionary, collision resolution, and `data-*` state axes for CSS Modules (`*.module.css`) and scoped `<style>` beyond `@rofd/stylelint`. Use when naming CSS classes, resolving class collisions, deciding when to extract a child component from styles, or designing `data-*` variants and states.
---

# ROFD Styles Standard

Semantic naming, decomposition triggers, and `data-*` state design for component-scoped CSS beyond what `@rofd/stylelint` checks automatically.

## Semantic Naming & Redesign Test

Name classes after the element's **role, meaning, or feature** so they pass the **redesign test**: if the block moves to mobile, flips axis, or changes palette tomorrow, every class name remains true.

- Name the top-level wrapper `.root`; prefer single-word role names.
- Reserve global stylesheets strictly for design tokens, resets, font declarations, and shared keyframes/transitions; size and color icon components through a local `.icon` class.
- For structural wrappers without a domain entity: pick a semantic group first (`.author`, `.pricing`), otherwise use neutral structural words (`.group`, `.wrapper`, `.inner`, `.content`, `.body`). Layout-named classes (`.horizontal`, `.vertical`, `.centered`) belong exclusively inside layout primitives (`Stack`, `Grid`) where layout itself is the feature.

## Collision Resolution & Component Extraction Trigger

When two sub-blocks in one stylesheet need the same role (for example, a page `.title` and a card `.title`), resolve in order:

1. **Extract a component:** once a sub-block develops its own recurring roles (`.header`, `.title`, `.description`, `.actions`), extract it into a child component with its own scoped stylesheet and `.root`.
2. **Scope locally:** for small sub-blocks, nest inside a semantic container (`.section > .title`, `.card > .header`).
3. **Two-word name (last resort):** use a compound name (`.sectionTitle`) only when the element renders in a portal or nesting harms readability.

## Canonical Role Dictionary & Derivation

Pick from this compact core before inventing new class names:

| Role                 | Canonical classes                                                                     | Consolidates / usage                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Root container       | `.root`                                                                               | Top-level wrapper of every component or page (replaces `.page`, `.container`, component-named wrappers) |
| Text & labels        | `.title`, `.subtitle`, `.description`, `.label`, `.caption`, `.value`, `.empty`       | `.caption` for hints/notes; `.empty` for empty-state copy                                               |
| Structure & wrappers | `.header`, `.heading`, `.body`, `.content`, `.footer`, `.group`, `.wrapper`, `.inner` | `.heading` wraps `.title` + `.description`                                                              |
| Collections & choice | `.list`, `.item`, `.grid`, `.option`                                                  | `.item` for rows/entries/tiles; `.option` for selectable choices                                        |
| Actions & navigation | `.actions`, `.action`, `.tab`, `.link`, `.handle`                                     | `.actions` for button/control groups; `.handle` for drag/swipe grips                                    |
| Notices & statuses   | `.notice`, `.error`, `.badge`, `.indicator`                                           | `.notice` + `data-tone` for status banners/feedback; `.error` strictly for field validation text        |
| Media                | `.icon`, `.avatar`, `.artwork`, `.media`                                              | `.icon` for all icon slots (never `.actionIcon` / `.tabIcon`)                                           |

Derive names outside this core with three rules:

1. **Compound UI primitives:** match the primitive's API part (`.trigger`, `.popup`, `.overlay`, `.portal`, `.viewport`, `.positioner`).
2. **Nested containers & domain entities:** one role word for containers (`.section`, `.card`, `.panel`, `.form`, `.summary`, `.preview`, `.filters`, `.toolbar`) and one entity word for domain items (`.name`, `.meta`, `.date`, `.amount`, `.count`, `.price`).
3. **Single positioned action slots:** use `.actions` + `.action` (`data-variant`) for button groups; use role names (`.close`, `.back`, `.submit`) for a single positioned layout slot.

## States & Variants (`data-*` / `aria-*`)

Express states, visual variants, tones, sizes, orientations, alignments, and slot sides via `data-*` attributes (or standard `aria-*` such as `aria-pressed` and `aria-selected`) rather than modifier classes:

| Axis                     | Attribute pattern                                              |
| ------------------------ | -------------------------------------------------------------- |
| Size                     | `data-size="md"`                                               |
| Variant                  | `data-variant="light"`                                         |
| Semantic tone            | `data-tone="error"`                                            |
| Orientation / alignment  | `data-orientation="horizontal"`, `data-align="end"`            |
| Slot side                | `data-side="start"`                                            |
| Boolean state (presence) | `data-disabled`, `data-invalid`, `data-active`, `data-loading` |

In React CSS Modules, merge root classes with `cn(styles.root, className)` and pass boolean presence attributes as `data-loading={loading ? '' : undefined}`.

## Completion Check

Verify every touched stylesheet passes the redesign test, draws from the canonical role dictionary, resolves collisions via the extraction ladder, and models state axes through `data-*` / `aria-*`.
