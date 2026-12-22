import { createFileRoute } from "@tanstack/react-router"
import { generateOGImage } from "fumadocs-ui/og/takumi"
import { createElement } from "react"

import { Logo } from "#app/_/components/logo"
import { appName } from "#app/_/lib/site"
import { source } from "#app/_/lib/source"

export const Route = createFileRoute("/og/docs/$")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const slugs = (params._splat?.split("/") ?? []).filter((v) => v.length > 0).slice(0, -1)
        const page = source.getPage(slugs)
        if (!page) return new Response(undefined, { status: 404 })

        return generateOGImage({
          title: page.data.title,
          description: page.data.description,
          site: appName,
          icon: createElement(Logo, { width: 32, height: 32, style: { color: "#fafafa" } }),
          primaryColor: "rgba(255, 255, 255, 0.14)",
          primaryTextColor: "#fafafa",
          format: "webp",
        })
      },
    },
  },
})
