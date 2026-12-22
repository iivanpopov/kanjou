"use client"

import { Link, useRouterState } from "@tanstack/react-router"
import { useSearchContext } from "fumadocs-ui/contexts/search"
import { useSyncExternalStore } from "react"

import { Brand } from "#app/_/components/brand"
import { ThemeToggle } from "#app/_/components/theme-toggle"
import { GITHUB_URL } from "#app/_/constants/site"

const subscribeNoop = () => () => {}

const getIsMacSnapshot = () => /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)

const getServerSnapshot = () => false

export const SiteHeader = () => {
  const search = useSearchContext()
  const routerState = useRouterState()
  const isMac = useSyncExternalStore(subscribeNoop, getIsMacSnapshot, getServerSnapshot)
  const isDocsActive = routerState.location.pathname.startsWith("/docs")

  const handleSearchClick = () => {
    search.setOpenSearch(true)
  }

  return (
    <header
      id="nd-subnav"
      data-sticky={isDocsActive}
      className="relative z-50 w-full [grid-area:header] data-[sticky=true]:sticky data-[sticky=true]:top-0 data-[sticky=true]:bg-fd-background"
    >
      <div className="mx-auto flex h-15 w-full max-w-(--fd-layout-width) items-center justify-between gap-4 px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-6">
          <Link to="/" className="inline-flex shrink-0 items-center gap-2 text-fd-foreground">
            <Brand />
          </Link>

          <nav aria-label="Main navigation" className="flex items-center gap-5">
            <Link
              to="/docs/$"
              params={{ _splat: "" }}
              data-active={isDocsActive}
              className="text-sm font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground data-[active=true]:text-fd-foreground"
            >
              Docs
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSearchClick}
            aria-label="Search documentation"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-fd-secondary text-sm text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground md:w-56 md:justify-between md:px-3"
          >
            <span className="inline-flex items-center gap-2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-3.5 shrink-0"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <span className="hidden md:inline">Search docs...</span>
            </span>
            <kbd className="hidden items-center gap-1 font-mono text-xs leading-none text-fd-muted-foreground md:inline-flex">
              {isMac && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-3 shrink-0"
                  aria-hidden="true"
                >
                  <path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3" />
                </svg>
              )}
              {!isMac && <span>Ctrl</span>}
              <span>K</span>
            </kbd>
          </button>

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

          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
