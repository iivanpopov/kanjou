import { createRouter } from "@tanstack/react-router"

import { routeTree } from "#gen/route-tree.gen"

export const getRouter = () =>
  createRouter({
    routeTree,
    defaultPreload: "intent",
    scrollRestoration: true,
  })
