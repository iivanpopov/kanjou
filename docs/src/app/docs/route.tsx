import { createFileRoute, Outlet } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { staticFunctionMiddleware } from "@tanstack/start-static-server-functions"
import { useFumadocsLoader } from "fumadocs-core/source/client"
import { DocsLayout } from "fumadocs-ui/layouts/docs"

import { Brand } from "#app/_/components/brand"
import { GITHUB_URL } from "#app/_/constants/site"
import { source } from "#app/_/lib/source"

const loadPageTree = createServerFn({ method: "GET" })
  .middleware([staticFunctionMiddleware])
  .handler(async () => ({
    pageTree: await source.serializePageTree(source.getPageTree()),
  }))

const Layout = () => {
  const data = useFumadocsLoader(Route.useLoaderData())

  return (
    <DocsLayout nav={{ title: <Brand /> }} githubUrl={GITHUB_URL} tree={data.pageTree}>
      <Outlet />
    </DocsLayout>
  )
}

export const Route = createFileRoute("/docs")({
  component: Layout,
  loader: () => loadPageTree(),
  // WHY: the page tree is identical for every docs page, so load it once
  staleTime: Infinity,
})
