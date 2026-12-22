import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router"
import { RootProvider } from "fumadocs-ui/provider/tanstack"

import { NotFound } from "#app/_/components/not-found"
import { DocsSearchDialog } from "#app/_/components/search-dialog"
import { APP_NAME } from "#app/_/constants/site"

import css from "#assets/styles/app.css?url"

const RootComponent = () => (
  <html suppressHydrationWarning>
    <head>
      <HeadContent />
    </head>
    <body className="flex min-h-screen flex-col">
      <RootProvider theme={{ defaultTheme: "dark" }} search={{ SearchDialog: DocsSearchDialog }}>
        <Outlet />
      </RootProvider>
      <Scripts />
    </body>
  </html>
)

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", type: "image/svg+xml", href: "/logo.svg" },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
})
