import { glob } from "node:fs/promises"

import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { createGetUrl, getSlugs } from "fumadocs-core/source"
import { fumadocsMdx } from "fumadocs-mdx/vite"
import { nitro } from "nitro/vite"
import { defineConfig, runnerImport } from "vite"

import type * as SourceModule from "./src/app/_/lib/source.ts"
import { docsRoute, getPageImageUrl } from "./src/app/_/lib/site.ts"

const getDocsUrl = createGetUrl(docsRoute)

// WHY: TanStack Start prerenders responses as text, which breaks images, and requests files with a trailing slash
const docsPages: Array<{ path: string; prerender?: { outputPath?: string } }> = [
  { path: "/" },
  { path: "/api/search" },
  { path: "/404", prerender: { outputPath: "/404.html" } },
]
const nitroRoutes: string[] = []

for await (const entry of glob("**/*.{md,mdx}", { cwd: "content/docs" })) {
  const slugs = getSlugs(entry)
  docsPages.push({ path: getDocsUrl(slugs) })
  nitroRoutes.push(getPageImageUrl({ slugs }).url)
}

const { docsLlms } = (
  await runnerImport<typeof SourceModule>("./src/app/_/lib/source.ts", {
    plugins: [fumadocsMdx()],
    resolve: { tsconfigPaths: true },
  })
).module
nitroRoutes.push(...(await docsLlms.files()))

export default defineConfig({
  server: {
    port: 3000,
  },
  plugins: [
    fumadocsMdx(),
    tailwindcss(),
    tanstackStart({
      router: {
        routesDirectory: "app",
        routeFileIgnorePattern: "^_$",
        generatedRouteTree: "../gen/route-tree.gen.ts",
      },
      prerender: {
        enabled: true,
        crawlLinks: true,
      },
      pages: docsPages,
    }),
    react(),
    nitro({
      prerender: { routes: nitroRoutes },
    }),
  ],
  resolve: {
    tsconfigPaths: true,
    alias: {
      tslib: "tslib/tslib.es6.js",
    },
  },
})
