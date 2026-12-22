import { oxfmt } from "@iivanpopov/oxfmt"
import { defineConfig } from "vite-plus"

export default defineConfig({
  lint: {
    plugins: ["oxc", "typescript", "unicorn", "import"],
    jsPlugins: ["vite-plus/oxlint-plugin"],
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
  },
  fmt: oxfmt(),
})
