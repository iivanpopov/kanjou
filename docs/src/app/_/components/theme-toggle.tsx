"use client"

import type { MouseEvent } from "react"
import { useTheme } from "next-themes"
import { useSyncExternalStore } from "react"
import { flushSync } from "react-dom"

const subscribeNoop = () => () => {}

const getClientSnapshot = () => true

const getServerSnapshot = () => false

export const ThemeToggle = () => {
  const theme = useTheme()
  const isMounted = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot)

  const isDark = isMounted ? theme.resolvedTheme !== "light" : true

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const nextTheme = isDark ? "light" : "dark"
    const isReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    if (!document.startViewTransition || isReducedMotion) {
      theme.setTheme(nextTheme)
      return
    }

    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX || rect.left + rect.width / 2
    const y = event.clientY || rect.top + rect.height / 2
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    )

    const transition = document.startViewTransition(() => {
      flushSync(() => {
        theme.setTheme(nextTheme)
      })
    })

    const animateTransition = async () => {
      await transition.ready
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
        },
        {
          duration: 300,
          easing: "ease-out",
          pseudoElement: "::view-transition-new(root)",
        },
      )
    }

    void animateTransition()
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Toggle theme"
      data-theme-toggle=""
      className="inline-flex size-8 items-center justify-center rounded-full text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-4.5"
        aria-hidden="true"
      >
        <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
        <path d="M12 3l0 18" />
        <path d="M12 9l4.65 -4.65" />
        <path d="M12 14.3l7.37 -7.37" />
        <path d="M12 19.6l8.85 -8.85" />
      </svg>
    </button>
  )
}
