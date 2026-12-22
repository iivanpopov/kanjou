import { defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "kanjou-docs",
    compatibilityDate: "2026-12-22",
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page",
    },
  },
})
