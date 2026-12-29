import { createFileRoute } from "@tanstack/react-router"

import { NotFound } from "#app/_/components/not-found"

export const Route = createFileRoute("/404")({
  component: NotFound,
})
