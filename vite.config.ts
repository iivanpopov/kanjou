import { oxfmt } from "@iivanpopov/oxfmt"
import { oxlint } from "@iivanpopov/oxlint"
import { recommendedRules } from "@rofd/lint/presets"
import { defineConfig } from "vite-plus"

const DOCS_GENERATED_IGNORES = [
  "docs/.output/**",
  "docs/.tanstack/**",
  "docs/.nitro/**",
  "docs/.source/**",
  "docs/.cloudflare/**",
  "docs/gen/**",
]

export default defineConfig({
  lint: oxlint(
    {
      vitePlus: true,
      vitest: true,
      react: true,
      tanstackRouter: true,
      ignorePatterns: DOCS_GENERATED_IGNORES,
    },
    {
      jsPlugins: [{ name: "rofd", specifier: "@rofd/lint" }],
      overrides: [
        {
          files: ["docs/**"],
          rules: {
            ...recommendedRules,
            "vite-plus/prefer-vite-plus-imports": "off",
          },
        },
      ],
    },
  ),
  fmt: oxfmt({
    ignorePatterns: DOCS_GENERATED_IGNORES,
  }),
})
