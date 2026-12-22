import { oxfmt } from "@iivanpopov/oxfmt"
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
  lint: {
    ignorePatterns: DOCS_GENERATED_IGNORES,
    plugins: ["oxc", "typescript", "unicorn", "import", "react"],
    jsPlugins: ["vite-plus/oxlint-plugin", { name: "rofd", specifier: "@rofd/lint" }],
    categories: {
      perf: "error",
      correctness: "error",
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    env: {
      builtin: true,
    },
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
    },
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
  fmt: oxfmt({
    ignorePatterns: DOCS_GENERATED_IGNORES,
  }),
})
