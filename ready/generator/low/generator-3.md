# Low — generator (chunk 3)

Deduplicated from `BUGS-generator.md`.

Chunk repro: [`repro/low-generator-3.mjs`](../repro/low-generator-3.mjs).

---

### BUG-generator-33: the exported `ConfigSchema` is typed as `z.ZodType`, hiding the runtime `ZodObject` API (`extend`/`shape`/`strict`)
- **Severity:** low
- **Location:** `packages/generator/src/config.ts:45` (`export const ConfigSchema: z.ZodType<Config, z.ZodTypeDef, ConfigInput> = z.object({...})`)
- **Repro:** [`repro/low-generator-3.mjs`](../repro/low-generator-3.mjs) — case `BUG-generator-33`.
- **What's wrong:** `ConfigSchema` is a public value export, but the annotation narrows it from `ZodObject<…>` to the generic `ZodType`. At runtime it is a full `ZodObject` (`ConfigSchema.extend`, `.shape`, `.strict` all exist), yet any consumer that wants to derive a schema (for example a plugin that augments the accepted options, or a test that inspects `.shape`) gets `TS2339: Property 'extend' does not exist on type 'ZodType<Config, ZodTypeDef, ConfigInput>'`.
- **Why it's a bug:** This is a declaration/runtime mismatch in a public export: type-level capabilities that exist are unusable. It is safe (it does not accept wrong values), hence low; but it means "every named export from `src/index.ts`" is not actually described by its declaration. If `ConfigSchema` is not intended as a stable public export, exporting it from the root entry is itself the contract problem.
- **Minimal repro:**
  ```ts
  // /tmp/opencode/generator/r7-npm/src/schema.ts
  import { ConfigSchema } from '@kanjou/generator'
  export const extended = ConfigSchema.extend({ extra: {} })
  // runtime: node -e "import('@kanjou/generator').then(m => console.log(typeof m.ConfigSchema.extend))"
  ```
- **Actual output:**
  ```
  src/schema.ts(2,38): error TS2339: Property 'extend' does not exist on type 'ZodType<Config, ZodTypeDef, ConfigInput>'.
  tsc exit=2

  runtime: typeof ConfigSchema.extend === "function"
  ```
- **Possible fix:** Export the schema with its concrete type (`export const ConfigSchema = z.object({...})`, or `as z.ZodObject<…>`), and only widen at the `getConfig()` call site if the generic `ZodType` is needed for the annotation.
