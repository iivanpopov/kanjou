import { Link } from "@tanstack/react-router"

import { Brand } from "#app/_/components/brand"
import { APP_NAME, GIT_CONFIG, GITHUB_URL } from "#app/_/constants/site"

const AUTHOR_URL = `https://github.com/${GIT_CONFIG.user}`
const ISSUES_URL = `${GITHUB_URL}/issues`

export const SiteFooter = () => (
  <footer className="mt-auto bg-fd-background">
    <div className="mx-auto w-full max-w-(--fd-layout-width) px-4 py-16 lg:px-6">
      <div className="grid gap-12 lg:grid-cols-[1.4fr_2fr] lg:gap-16">
        <div className="max-w-sm">
          <Link to="/" className="inline-flex items-center gap-2 text-fd-foreground">
            <Brand />
          </Link>

          <div className="mt-4 flex items-center gap-2">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="GitHub repository"
              className="inline-flex size-8 items-center justify-center rounded-full text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="size-4.5"
                aria-hidden="true"
              >
                <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
              </svg>
            </a>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          <div>
            <p className="text-sm font-semibold text-fd-foreground">Docs</p>
            <ul className="mt-4 space-y-3">
              <li>
                <Link
                  to="/docs/$"
                  params={{ _splat: "" }}
                  className="text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  Documentation
                </Link>
              </li>
              <li>
                <a
                  href="/llms.txt"
                  className="text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  llms.txt
                </a>
              </li>
              <li>
                <a
                  href="/llms-full.txt"
                  className="text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  llms-full.txt
                </a>
              </li>
            </ul>
          </div>

          <div>
            <p className="text-sm font-semibold text-fd-foreground">Project</p>
            <ul className="mt-4 space-y-3">
              <li>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a
                  href={ISSUES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-fd-muted-foreground transition-colors hover:text-fd-foreground"
                >
                  Issues
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-16 pt-8">
        <p className="text-xs text-fd-muted-foreground">
          © 2026 {APP_NAME}. Released under the ISC License. Made by{" "}
          <a
            href={AUTHOR_URL}
            target="_blank"
            rel="noreferrer"
            className="text-fd-foreground transition-colors hover:text-fd-muted-foreground"
          >
            {GIT_CONFIG.user}
          </a>
          .
        </p>
      </div>
    </div>
  </footer>
)
