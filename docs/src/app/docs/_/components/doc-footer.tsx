"use client"

import type { FooterProps } from "fumadocs-ui/layouts/notebook/page"
import { usePathname } from "fumadocs-core/framework"
import { Link } from "fumadocs-core/link"
import { buttonVariants } from "fumadocs-ui/components/ui/button"
import { useFooterItems } from "fumadocs-ui/utils/use-footer-items"
import { useMemo } from "react"

type DocFooterProps = FooterProps

const normalizePath = (path: string) => path.replace(/\/+$/, "") || "/"

export const DocFooter = (props: DocFooterProps) => {
  const footerList = useFooterItems()
  const pathname = usePathname()

  const items = useMemo(() => {
    if (props.items) return props.items
    const current = normalizePath(pathname)
    const index = footerList.findIndex((item) => normalizePath(item.url) === current)
    if (index === -1) return { previous: undefined, next: undefined }
    return {
      previous: footerList[index - 1],
      next: footerList[index + 1],
    }
  }, [footerList, pathname, props.items])

  const buttonClass = buttonVariants({
    variant: "secondary",
    size: "sm",
    className: "gap-1.5 px-3 py-2 [&_svg]:size-3.5 [&_svg]:text-fd-muted-foreground",
  })

  return (
    <nav
      aria-label="Page navigation"
      className="flex flex-wrap items-center justify-between gap-3 pt-4"
    >
      {!!items.previous && (
        <Link href={items.previous.url} className={buttonClass}>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>{items.previous.name}</span>
        </Link>
      )}
      {!!items.next && (
        <Link href={items.next.url} className={`${buttonClass} ms-auto`}>
          <span>{items.next.name}</span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </Link>
      )}
    </nav>
  )
}
