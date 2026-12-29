import { DefaultNotFound } from "fumadocs-ui/layouts/home/not-found"

import { SiteHeader } from "#app/_/components/site-header"

export const NotFound = () => (
  <div className="flex min-h-screen flex-col bg-fd-background text-fd-foreground">
    <SiteHeader />
    <main className="flex flex-1 flex-col">
      <DefaultNotFound />
    </main>
  </div>
)
