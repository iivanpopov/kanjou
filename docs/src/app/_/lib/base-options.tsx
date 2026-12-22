import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"

import { Logo } from "#app/_/components/logo"
import { APP_NAME, GIT_CONFIG } from "#app/_/constants/site"

export const baseOptions = (): BaseLayoutProps => ({
  nav: {
    title: (
      <span className="inline-flex items-center gap-2 font-semibold">
        <Logo className="size-5" aria-hidden="true" />
        {APP_NAME}
      </span>
    ),
  },
  githubUrl: `https://github.com/${GIT_CONFIG.user}/${GIT_CONFIG.repo}`,
})
