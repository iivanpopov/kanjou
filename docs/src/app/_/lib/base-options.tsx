import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"

import { Logo } from "#app/_/components/logo"
import { appName, gitConfig } from "#app/_/lib/site"

export const baseOptions = (): BaseLayoutProps => ({
  nav: {
    title: (
      <span className="inline-flex items-center gap-2 font-semibold">
        <Logo className="size-5" aria-hidden="true" />
        {appName}
      </span>
    ),
  },
  githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
})
