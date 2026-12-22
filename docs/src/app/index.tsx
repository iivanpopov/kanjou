import { createFileRoute, Link } from "@tanstack/react-router"

import { DitherBackdrop } from "#app/_/components/dither-backdrop"
import { SiteFooter } from "#app/_/components/site-footer"
import { SiteHeader } from "#app/_/components/site-header"
import { APP_NAME, GITHUB_URL } from "#app/_/constants/site"

const Home = () => (
  <div className="flex min-h-screen flex-col bg-fd-background text-fd-foreground">
    <SiteHeader />
    <main className="relative -mt-15 flex min-h-[75vh] flex-1 flex-col justify-center overflow-hidden pt-44 pb-28">
      <DitherBackdrop />
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(65%_65%_at_50%_42%,transparent,var(--color-fd-background))]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-[linear-gradient(to_top,var(--color-fd-background)_15%,transparent)]"
        aria-hidden="true"
      />
      <div className="relative z-10 mx-auto flex w-full max-w-(--fd-layout-width) flex-col items-start gap-12 px-4 text-left lg:px-6">
        <h1 className="font-display text-[clamp(2.25rem,11.2vw,8.5rem)] font-extrabold leading-[0.9] tracking-[-0.03em] uppercase text-fd-foreground">
          {APP_NAME}
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/docs/$"
            params={{ _splat: "" }}
            className="rounded-full bg-fd-primary px-6 py-2.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90"
          >
            Get started
          </Link>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-full bg-fd-secondary px-6 py-2.5 text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent"
          >
            GitHub
          </a>
        </div>
      </div>
    </main>
    <SiteFooter />
  </div>
)

export const Route = createFileRoute("/")({
  component: Home,
})
