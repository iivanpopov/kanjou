import { createFileRoute } from "@tanstack/react-router"
import { createFromSource } from "fumadocs-core/search/server"

import { source } from "#app/_/lib/source"

const server = createFromSource(source, {
  language: "english",
})

export const Route = createFileRoute("/search.json")({
  server: {
    handlers: {
      GET: () => server.staticGET(),
    },
  },
})
