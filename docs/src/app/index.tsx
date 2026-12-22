import { createFileRoute, Link } from "@tanstack/react-router"
import { HomeLayout } from "fumadocs-ui/layouts/home"

import { Brand } from "#app/_/components/brand"
import { APP_NAME, GITHUB_URL } from "#app/_/constants/site"

const Home = () => (
  <HomeLayout nav={{ title: <Brand /> }} githubUrl={GITHUB_URL}>
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <h1 className="text-2xl font-semibold">{APP_NAME}</h1>
      <p className="text-fd-muted-foreground">
        Internationalization for React powered by MessageFormat 2.
      </p>
      <Link
        to="/docs/$"
        params={{ _splat: "" }}
        className="mx-auto rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground"
      >
        Open Docs
      </Link>
    </div>
  </HomeLayout>
)

export const Route = createFileRoute("/")({
  component: Home,
})
