import { createFileRoute, notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { staticFunctionMiddleware } from "@tanstack/start-static-server-functions"
import { Suspense } from "react"

import { getPageImageUrl } from "#app/_/lib/site"
import { docsClient, source } from "#app/_/lib/source"
import { DocContent } from "#app/docs/_/components/doc-content"

const loadPage = createServerFn({ method: "GET" })
  .validator((slugs: string[]) => slugs)
  .middleware([staticFunctionMiddleware])
  .handler(async ({ data: slugs }) => {
    const page = source.getPage(slugs)
    if (!page) throw notFound()

    return {
      path: page.path,
      title: page.data.title,
      description: page.data.description,
      markdownUrl: `${page.url}.md`,
      imageUrl: getPageImageUrl(page).url,
    }
  })

const Page = () => {
  const data = Route.useLoaderData()

  return (
    <Suspense>
      <DocContent {...data} />
    </Suspense>
  )
}

export const Route = createFileRoute("/docs/$")({
  component: Page,
  loader: async ({ params }) => {
    const slugs = params._splat?.split("/") ?? []
    const data = await loadPage({ data: slugs })
    await docsClient.getPage(data.path)?.preload()
    return data
  },
  head: ({ loaderData }) => ({
    meta: loaderData ? [{ property: "og:image", content: loaderData.imageUrl }] : [],
  }),
})
